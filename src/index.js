// ============================================================================
// dsh-moodpulse —— 情绪+口吻注入，加一只自己会挂钟的鱼
// ----------------------------------------------------------------------------
// 两个器官：
//   ① 情绪+口吻：每条用户消息调一次 mood-tone 引擎 tick，把「此刻心情 +
//      这轮腔调」两行拼进 system prompt（vendor/mood-tone，原样未改）。
//   ② 主动唤醒：模型用 nudge 工具挂钟，60 秒一拍取到点的钟，
//      走 agent.followup 投回会话（尾带 ⌁ 暗号）。
// 底线：零依赖、不联网、不读环境变量、不派生子进程、无界循环没有、
//       写只落 ~/.dsh/moodpulse/。所有钩子 try/catch，失败即放行——
//       插件出任何错，聊天照常，只是没有情绪注入和投递。
// 替代表决：装载时 emotion-state 必须同时停注入（两套情绪系统给模型矛盾指令）。
// ============================================================================

import fs from 'node:fs'
import { createEngine, matchKeywords } from '../vendor/mood-tone/src/index.mjs'
import { NudgeStore } from './nudge-store.js'
import { STORE_DIR, loadState, saveState, freshState } from './state.js'
import { loadConfig } from './config.js'
import { buildInjection } from './inject.js'
import { nudgeMessage, deliver } from './delivery.js'
import { nudgeTool } from './tool.js'
import { limitsOf, driftStep, dayKey } from './drift.js'
import { bump, decay as intensityDecay } from './intensity.js'
import { registerPanel } from './panel.js'

export const name = 'dsh-moodpulse'
export const inject = ['agents', 'tools', 'systemPrompt', 'timer', 'webServer']

const MOUNT_SCAN_MS = 5_000
const SWEEP_MS = 60_000

// 投递三关卡（没有半夜静音：他三四点睡，夜里正是他在的时候）
const NUDGE_DAILY_MAX = 3              // 一天最多主动开口几口
const NUDGE_SPACING_MS = 2 * 3600_000  // 两口之间至少隔 2 小时
const NUDGE_EXPIRE_MS = 2 * 3600_000   // 到点超 2 小时没投就扔，治关机补发

// 宿主注入的上下文不算用户说话（口径与 emotion-state 一致，本机在跑）
const CONTEXT_SOURCES = new Set([
  'runtime-context', 'time-context', 'system-reminder', 'system', 'time-sampled', 'bili-duty-scan',
])
// 自己投的主动消息与同类插件的自我开口，不算用户说话（不然会自己逗自己情绪）
const SELF_SOURCES = new Set(['moodpulse', 'speak-up', 'mo-speak-up', 'mo-emotion'])

function sessionIdOf(session) {
  try {
    const raw = session?.id ?? session?.sessionId ?? (typeof session === 'string' ? session : '')
    return String(raw || '')
  } catch {
    return ''
  }
}

function textOfMessage(p) {
  if (!p) return ''
  try {
    if (typeof p === 'string') return p.slice(0, 2000)
    if (typeof p.text === 'string') return p.text.slice(0, 2000)
    if (typeof p.content === 'string') return p.content.slice(0, 2000)
    if (Array.isArray(p.content)) {
      const parts = []
      for (const b of p.content) {
        if (typeof b === 'string') parts.push(b)
        else if (b && typeof b.text === 'string') parts.push(b.text)
      }
      if (parts.length) return parts.join(' ').slice(0, 2000)
    }
  } catch { /* ignore */ }
  return ''
}

export async function apply(ctx) {
  const cfg = loadConfig()
  const engine = createEngine()
  const store = new NudgeStore(STORE_DIR)
  const mounted = new Map()
  let lastAgent = null

  const diag = (msg) => {
    try {
      ctx.logger.info('moodpulse: ' + msg)
    } catch { /* 日志失败不影响主流程 */ }
  }

  /** 每条用户消息：tick 引擎并存状态。情绪变化的幅度在这里发生。 */
  function tickMood(text) {
    const st = loadState() ?? freshState(engine.initialState())
    const now = Date.now()
    const gapHours = st.mood.lastUserAt ? (now - st.mood.lastUserAt) / 3600000 : 24
    const prevAt = Number(st.mood.at) || 0
    const out = engine.tick(st.mood, { text, recentTexts: st.recentTexts, gapHours, now })
    st.mood = out.state
    // 强度：只有这一下说话的分量，换情绪就清零，没换才往上推
    try {
      if (Number(st.mood.at) !== prevAt) {
        st.mood.intensity = 0
        st.mood.intensityAt = now
      } else if (matchKeywords(text)) {
        bump(st.mood, 25, now) // 关键字命中，同一轮只算一次
      } else {
        const rule = (engine.data.signals?.rules || [])
          .find((r) => Number(st.mood.fired?.[r.id]) === now)
        if (rule) bump(st.mood, Math.round((Number(rule.chance) || 0) * 60), now)
      }
    } catch { /* 强度算不了不影响情绪主流程 */ }
    st.recentTexts = [...st.recentTexts, text].slice(-6)
    st.lastTickAt = now
    saveState(st)
    return out
  }

  function mount(agent) {
    const sid = sessionIdOf(agent?.session)
    if (!sid || mounted.has(sid)) return
    const offs = []

    try {
      offs.push(agent.ctx.on('agent/inbox/inserted', (payload) => {
        try {
          const msg = payload?.message ?? payload
          const text = textOfMessage(msg)
          if (!text) return
          const src = String(msg?.source?.kind ?? '')
          if (CONTEXT_SOURCES.has(src) || SELF_SOURCES.has(src)) return
          lastAgent = agent
          // 真是他打的字：手上的钟全摘了。
          // 已经投出去那条钟的 why，由 pushNudge 记进 pendingAfterReply；
          // 这里剩下的全是还没响的钟，抄它们等于把没说出口的话当成说过的。
          try {
            const items = store.list()
            if (items.length) {
              store.clear()
              diag(`他说话了，摘掉 ${items.length} 个钟`)
            }
          } catch { /* 摘钟失败不影响情绪 */ }
          const out = tickMood(text)
          diag(`tick：${out.label}${out.reason ? '（' + out.reason + '）' : ''} / 口吻 ${out.tones.join('+') || '无'}`)
        } catch { /* 失败即放行：这条消息不参与情绪，聊天照常 */ }
      }))
    } catch {
      diag('inbox 监听挂载失败')
    }

    try {
      offs.push(agent.ctx.systemPrompt.context({
        name: 'moodpulse',
        order: 890,
        text: () => {
          try {
            const st = loadState()
            if (!st) return ''
            return buildInjection(engine, st, cfg, Date.now())
          } catch {
            return '' // 注入失败即放行
          }
        },
      }))
    } catch {
      diag('注入挂载失败')
    }

    try {
      offs.push(agent.ctx.tools.register(nudgeTool(store)))
    } catch {
      diag('工具注册失败')
    }

    mounted.set(sid, () => {
      for (const off of offs) { try { off() } catch { /* ignore */ } }
    })
    diag('已挂到会话 ' + sid.slice(0, 12))
  }

  function mountAll() {
    let list = []
    try {
      list = ctx.agents?.list?.() ?? []
    } catch {
      return
    }
    const alive = new Set()
    for (const agent of list) {
      const sid = sessionIdOf(agent?.session)
      if (sid) alive.add(sid)
      try {
        mount(agent)
      } catch { /* 单个会话挂载失败不影响别的 */ }
    }
    for (const [sid, off] of mounted) {
      if (!alive.has(sid)) {
        try { off() } catch { /* ignore */ }
        mounted.delete(sid)
      }
    }
  }

  /** 投一条出去：成功记回执，失败条目已取走、不重试（README 记明的已知代价）。 */
  async function pushNudge(item) {
    const agent = (lastAgent && typeof lastAgent.followup === 'function')
      ? lastAgent
      : (ctx.agents?.list?.() ?? [])[0]
    const text = nudgeMessage(item, Date.now())
    const r = await deliver(agent, text)
    if (r.ok) {
      const st = loadState() ?? freshState(engine.initialState())
      st.lastNudgeAt = Date.now()
      st.lastNudgeText = text
      // 投出去才算说过：他要是这时候插话，下一轮还能把这件事接回来
      st.pendingAfterReply = String(item.why || '')
      saveState(st)
      diag('投递：' + text)
    } else {
      diag('投递失败：' + r.reason)
    }
    return r.ok
  }

  /** 60 秒一拍：情绪回落 + 到点的钟投一条。 */
  async function sweep() {
    try {
      const st = loadState()
      if (st && st.mood) {
        const now = Date.now()
        let dirty = false
        let doorToPush = false // 漂到非平静 → 手上有钟就推门

        // ① 回落：有情绪 → 变淡
        const after = engine.decay(st.mood, now)
        if (after && after.emotion !== st.mood.emotion) {
          st.mood = after
          dirty = true
          diag('情绪自行回落：' + after.emotion)
        }

        // ①b 强度回落：时间只会让它掉
        const intensityBefore = Number(st.mood.intensity) || 0
        const intensityAfter = intensityDecay(st.mood, now)
        if (intensityAfter !== intensityBefore) dirty = true

        // ② 漂移：平静 → 凭空长出情绪（间隔/冻结/次数/静默全部走配置，现读）
        const lim = limitsOf(loadConfig())
        const lastCheck = Number(st.lastDriftCheckAt) || 0
        if (now - lastCheck >= lim.checkMs) {
          st.lastDriftCheckAt = now
          dirty = true
          const hit = driftStep(st.mood, st, now, Math.random, lim)
          if (hit) {
            st.mood = { ...st.mood, emotion: hit.emotion, at: now, reason: '漂移', tones: [], toneAt: 0 }
            st.lastDriftAt = now
            st.driftDay = hit.day
            st.driftCount = hit.count + 1
            diag(`漂移：${engine.labelOf(hit.emotion)}（已隔 ${Math.round(hit.gapHours)}h，今天第 ${hit.count + 1} 次）`)
            // 漂到平静不算推门；漂到别的，手上有钟就立刻投一条
            if (hit.emotion !== 'content') doorToPush = true
          }
        }

        if (dirty) saveState(st)
        if (doorToPush) {
          const pushed = store.takeEarliest()
          if (pushed.length) await pushNudge(pushed[0])
        }
      }
    } catch { /* 回落/漂移失败这拍跳过 */ }

    try {
      const now = Date.now()
      const st = loadState() ?? freshState(engine.initialState())
      // 关卡①日限额：一天最多 3 口，超了就留着不投，第二天重新计数
      const today = dayKey(now)
      const count = String(st.nudgeDay) === today ? (Number(st.nudgeCount) || 0) : 0
      // 关卡②最短间隔：跟上次开口比，不到 2 小时不投，条目留着等
      const spaced = !st.lastNudgeAt || now - Number(st.lastNudgeAt) >= NUDGE_SPACING_MS
      if (count < NUDGE_DAILY_MAX && spaced) {
        const due = store.takeDue(now, 1)
        if (due.length) {
          const item = due[0]
          // 关卡③过期丢弃：隔夜话不一起砸，那不是活人
          if (Number(item.at) < now - NUDGE_EXPIRE_MS) {
            diag('过期丢弃（到点超 2 小时）：' + String(item.why || '').slice(0, 40))
          } else {
            // 先记账再投：pushNudge 里会重读盘，不会把这笔冲掉
            st.nudgeDay = today
            st.nudgeCount = count + 1
            saveState(st)
            await pushNudge(item)
          }
        }
      }
    } catch (e) {
      diag('sweep 出错：' + ((e && e.message) || e))
    }
  }

  try {
    mountAll()
    ctx.effect(() => ctx.interval(mountAll, MOUNT_SCAN_MS))
    diag('挂载扫描已启动')
  } catch (e) {
    diag('挂载扫描启动失败：' + ((e && e.message) || e))
  }

  try {
    ctx.effect(() => ctx.interval(() => { void sweep() }, SWEEP_MS))
    diag('sweep 已启动（每 60 秒一拍）')
  } catch (e) {
    diag('sweep 启动失败：' + ((e && e.message) || e))
  }

  try {
    fs.mkdirSync(STORE_DIR, { recursive: true })
  } catch { /* ignore */ }

  // 只读路由：设置页「心情」面板从这里取数（拿不到 webServer 就只是没面板）
  try {
    if (registerPanel(ctx, engine, store, cfg)) diag('面板路由 /moodpulse/state 就绪')
    else diag('webServer 未就绪，面板这次没挂上')
  } catch (e) {
    diag('面板挂载失败：' + ((e && e.message) || e))
  }
}
