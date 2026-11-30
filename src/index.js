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
import { createEngine } from '../vendor/mood-tone/src/index.mjs'
import { NudgeStore } from './nudge-store.js'
import { STORE_DIR, loadState, saveState, freshState } from './state.js'
import { loadConfig } from './config.js'
import { buildInjection } from './inject.js'
import { nudgeMessage, deliver } from './delivery.js'
import { nudgeTool } from './tool.js'
import { limitsOf, driftStep } from './drift.js'
import { registerPanel } from './panel.js'

export const name = 'dsh-moodpulse'
export const inject = ['agents', 'tools', 'systemPrompt', 'timer', 'webServer']

const MOUNT_SCAN_MS = 5_000
const SWEEP_MS = 60_000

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
    const out = engine.tick(st.mood, { text, recentTexts: st.recentTexts, gapHours, now })
    st.mood = out.state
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

  /** 60 秒一拍：情绪回落 + 到点的钟投一条。 */
  async function sweep() {
    try {
      const st = loadState()
      if (st && st.mood) {
        const now = Date.now()
        let dirty = false

        // ① 回落：有情绪 → 变淡
        const after = engine.decay(st.mood, now)
        if (after && after.emotion !== st.mood.emotion) {
          st.mood = after
          dirty = true
          diag('情绪自行回落：' + after.emotion)
        }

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
          }
        }

        if (dirty) saveState(st)
      }
    } catch { /* 回落/漂移失败这拍跳过 */ }

    try {
      const due = store.takeDue(Date.now(), 1)
      if (due.length) {
        const item = due[0]
        const agent = (lastAgent && typeof lastAgent.followup === 'function')
          ? lastAgent
          : (ctx.agents?.list?.() ?? [])[0]
        const text = nudgeMessage(item, Date.now())
        const r = await deliver(agent, text)
        if (r.ok) {
          const st = loadState() ?? freshState(engine.initialState())
          st.lastNudgeAt = Date.now()
          st.lastNudgeText = text
          saveState(st)
          diag('投递：' + text)
        } else {
          // 已知代价：条目已取走，不重试（README 记明）
          diag('投递失败：' + r.reason)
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
