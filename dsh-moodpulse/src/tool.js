// ============================================================================
// tool.js —— nudge 工具：模型自己给未来的自己挂钟
// ----------------------------------------------------------------------------
// 三个动作：schedule（挂）/ list（看还挂着几个）/ clear（全清）。
// why 截 200 字符（store 里再截一次，这里也截，双保险）。
// ============================================================================

const WHY_MAX = 200

export function nudgeTool(store) {
  return {
    name: 'nudge',
    description:
      '给未来的自己挂一个钟。说完话之后如果想「过一会儿主动找他」，' +
      '在这里挂一个：到点后插件会把一句提醒投回会话，说不说由你自己定。\n' +
      '例：他说「等我忙完」，你可以挂 60 分钟后「问问忙完没」。',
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
      const r = store.add({ inMinutes: a.inMinutes, at: a.at, why })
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
