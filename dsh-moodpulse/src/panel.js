// ============================================================================
// panel.js —— 只读路由，给设置页「心情」面板供数
// ----------------------------------------------------------------------------
// 面板只读，不写状态：所有数字都是现算的（decay + 漂移可能性预览在内存里跑，
// 不落盘），免得界面上的数和注入的文本对不上。
// 唯一的写操作是 /moodpulse/nudges/clear —— 手动清掉还没到点的钟。
// ============================================================================

import { loadState, freshState } from './state.js'
import { loadConfig } from './config.js'
import { buildInjection } from './inject.js'
import { DRIFT_CHECK_MS, DRIFT_FREEZE_MS, DRIFT_DAILY_MAX, DRIFT_QUIET_MS, dayKey } from './drift.js'

function sendJson(res, code, obj) {
  try {
    const body = JSON.stringify(obj)
    res.statusCode = code
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(body)
  } catch { /* 连接已断 */ }
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > 64 * 1024) throw new Error('body too large')
    chunks.push(c)
  }
  if (!chunks.length) return {}
  const raw = Buffer.concat(chunks).toString('utf8')
  return raw ? JSON.parse(raw) : {}
}

/** 漂移条件逐条对照，给面板显示「为什么还没漂」。 */
function driftView(engine, st, now) {
  const mood = st && st.mood ? st.mood : engine.initialState()
  const lastUserAt = Number(mood.lastUserAt) || 0
  const gapHours = lastUserAt ? (now - lastUserAt) / 3600000 : 0
  const lastDriftAt = Number(st?.lastDriftAt) || 0
  const day = dayKey(now)
  const sameDay = String(st?.driftDay || '') === day
  const count = sameDay ? (Number(st?.driftCount) || 0) : 0
  const reasons = []
  if (mood.emotion !== 'content') reasons.push('现在不是平静（' + engine.labelOf(mood.emotion) + '），不漂')
  if (lastDriftAt && now - lastDriftAt < DRIFT_FREEZE_MS) {
    reasons.push('距上次漂移不到 2 小时（还差 ' + Math.ceil((DRIFT_FREEZE_MS - (now - lastDriftAt)) / 60000) + ' 分）')
  }
  if (count >= DRIFT_DAILY_MAX) reasons.push('今天已经漂了 ' + count + ' 次，到顶了')
  const quietLeft = DRIFT_QUIET_MS - (lastUserAt ? now - lastUserAt : DRIFT_QUIET_MS)
  if (lastUserAt && now - lastUserAt < DRIFT_QUIET_MS) {
    reasons.push('距上次说话不到 8 小时（还差 ' + Math.ceil(quietLeft / 60000) + ' 分）')
  }
  const nextCheckAt = (Number(st?.lastDriftCheckAt) || 0) + DRIFT_CHECK_MS
  return {
    day,
    count,
    maxPerDay: DRIFT_DAILY_MAX,
    lastDriftAt,
    lastCheckAt: Number(st?.lastDriftCheckAt) || 0,
    nextCheckAt,
    checkEveryMs: DRIFT_CHECK_MS,
    gapHours,
    blockedBy: reasons,
    canDriftNow: reasons.length === 0,
  }
}

export function registerPanel(ctx, engine, store, cfg) {
  if (typeof ctx.inject !== 'function') return false
  let attached = false
  try {
    ctx.inject(['webServer'], (c) => {
      const ws = c?.webServer ?? (typeof c?.get === 'function' ? c.get('webServer') : undefined)
      if (!ws || typeof ws.register !== 'function') return
      mountRoutes(ws, engine, store, cfg)
      attached = true
    })
  } catch {
    return false
  }
  return attached
}

function mountRoutes(ws, engine, store, cfg) {
  ws.register({
    kind: 'exact',
    path: '/moodpulse/state',
    handler: (_req, res) => {
      try {
        const now = Date.now()
        const st = loadState() ?? freshState(engine.initialState())
        // 现算回落（只在内存里），界面数才跟注入一致
        let mood = st.mood
        try {
          const after = engine.decay(mood, now)
          if (after && after.emotion !== mood.emotion) mood = after
        } catch { /* 回落算不出来就显示原值 */ }

        const view = { ...st, mood }
        let injection = ''
        try {
          injection = buildInjection(engine, view, cfg, now)
        } catch { /* 注入预览失败不挡面板 */ }

        const catalog = []
        try {
          const em = (engine.data && engine.data.emotions) || {}
          for (const code of Object.keys(em)) {
            catalog.push({
              code,
              label: engine.labelOf(code),
              tendency: engine.tendencyOf(code),
              cls: em[code] && em[code].cls ? em[code].cls : '',
            })
          }
        } catch { /* 目录拿不到就空着 */ }

        sendJson(res, 200, {
          ok: true,
          now,
          version: cfg.version || '0.1.0',
          config: cfg,
          mood: {
            emotion: mood.emotion,
            label: engine.labelOf(mood.emotion),
            tendency: engine.tendencyOf(mood.emotion),
            at: Number(mood.at) || 0,
            reason: String(mood.reason || ''),
            tones: Array.isArray(mood.tones) ? mood.tones : [],
            toneAt: Number(mood.toneAt) || 0,
            lastUserAt: Number(mood.lastUserAt) || 0,
          },
          drift: driftView(engine, st, now),
          nudges: store.list().map((it) => ({
            id: it.id,
            at: Number(it.at) || 0,
            why: String(it.why || ''),
            createdAt: Number(it.createdAt) || 0,
          })),
          lastNudgeAt: Number(st.lastNudgeAt) || 0,
          lastNudgeText: String(st.lastNudgeText || ''),
          recentTexts: Array.isArray(st.recentTexts) ? st.recentTexts : [],
          injection,
          catalog,
          storeDir: cfg.storeDir || '',
        })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: (e && e.message) || String(e) })
      }
    },
  })

  ws.register({
    kind: 'exact',
    path: '/moodpulse/nudges/clear',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' })
      try {
        await readBody(req)
        const n = store.clear()
        sendJson(res, 200, { ok: true, removed: typeof n === 'number' ? n : 0 })
      } catch (e) {
        sendJson(res, 500, { ok: false, error: (e && e.message) || String(e) })
      }
    },
  })

  return true
}
