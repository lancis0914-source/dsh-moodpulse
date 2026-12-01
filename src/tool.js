// ============================================================================
// tool.js —— nudge 工具：模型自己给未来的自己挂钟
// ----------------------------------------------------------------------------
// 三个动作：schedule（挂）/ list（看还挂着几个）/ clear（全清）。
// why 截 200 字符（store 里再截一次，这里也截，双保险）。
// 强度门槛只在设钟那一刻算一次：不够重不许开口；够重了钟提前，
// 算完的分钟数直接传给 store，落盘之后不再改——不然情绪一高钟就越跑越早。
// ============================================================================

import { loadState } from './state.js'
import { NUDGE_GATE, NUDGE_HALF, NUDGE_RUSH } from './intensity.js'

const WHY_MAX = 200

export function nudgeTool(store, readIntensity) {
  return {
    name: 'nudge',
    description:
      '给未来的自己挂一个钟。说完话之后如果想「过一会儿主动找他」，' +
      '在这里挂一个：到点后插件会把一句提醒投回会话，说不说由你自己定。\n' +
      '例：他说「等我忙完」，你可以挂 60 分钟后「问问忙完没」。\n' +
      '设钟之前先把前面几轮翻一遍，想清楚到底要说什么，再存 why。why 是一句话，不是逐字稿。',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['schedule', 'list', 'clear'], description: '默认 schedule。' },
        inMinutes: { type: 'number', description: '多少分钟后响（与 at 二选一，最多 7 天）。' },
        at: { type: 'string', description: '绝对时间「YYYY-MM-DD HH:mm」（与 inMinutes 二选一）。' },
        why: { type: 'string', description: '到点想说的那件事，一段话，最多 200 字。给处境，别写台词。' },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
      render: (_args, v) => [{ type: 'text', text: String((v && v.text) || '') }],
    },
    async execute(args) {
      const a = args || {}
      const action = String(a.action || 'schedule')
      if (action === 'list') {
        const items = store.list()
        if (!items.length) return { text: '现在没有挂着的钟。' }
        return { text: items.map(fmtItem).join('\n') }
      }
      if (action === 'clear') {
        const n = store.clear()
        return { text: n ? `清了，${n} 个钟都摘了。` : '本来就没有挂着的钟。' }
      }
      const why = String(a.why || '').trim().slice(0, WHY_MAX)
      // 强度门槛：设钟那一刻算一次，算完就是最终时间
      const intensity = Number((readIntensity ? readIntensity() : loadState()?.mood?.intensity) || 0)
      if (intensity < NUDGE_GATE) {
        return { text: '没挂上：话还不够重，这会儿不该开口。' }
      }
      let inMinutes = a.inMinutes
      let at = a.at
      if (intensity >= NUDGE_RUSH) {
        inMinutes = 15
        at = undefined
      } else if (intensity >= NUDGE_HALF) {
        if (Number.isFinite(inMinutes) && inMinutes > 0) {
          inMinutes = inMinutes / 2
        } else if (typeof at === 'string') {
          const m = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/)
          if (m) {
            const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
            inMinutes = Math.max(1, (due - Date.now()) / 120_000) // 砍一半
            at = undefined
          }
        }
      }
      const r = store.add({ inMinutes, at, why })
      if (!r.ok) return { text: '没挂上：' + r.reason + '。' }
      return { text: `挂上了：${fmtTime(r.item.at)}（${r.min} 分钟后）。` }
    },
  }
}

function fmtItem(it) {
  return `${fmtTime(it.at)}  ${it.why || '（没写为什么）'}`
}

function fmtTime(ms) {
  const d = new Date(Number(ms))
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}
