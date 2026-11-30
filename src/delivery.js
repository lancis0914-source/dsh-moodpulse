// ============================================================================
// delivery.js —— 主动投递
// ----------------------------------------------------------------------------
// DSH 硬限制：插件主动开口那句只能以 user 消息身份回到下一轮。
// emotion-state 2026-11-10 真栽过：对着自己那句「你是不是又把明天的也挪了」
// 认了一通错，以为是用户在质问。所以两道保险：
//   ① 文本自带身份标记（「你之前想过」是第三人称提醒自己，不是用户在问）；
//   ② 末尾挂可见暗号 ⌁（零宽字符会在分词那步被吃掉，必须可见），
//      下一轮注入里同时带一句「那是我自己说的」。
// followup 必须 await 且 catch：Node 22+ 未处理 rejection 会当成致命错误
// 直接退出整个宿主进程（speak-up 2026-10-21 栽过）。
// ============================================================================

export function nudgeMessage(item, now = Date.now()) {
  const d = new Date(Number(item?.at) || now)
  const hhmm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  const why = String(item?.why || '').trim()
  const body = why
    ? `你之前想过：『${why}』`
    : '之前挂的钟到点了'
  return `这会儿 ${hhmm}，${body}。说与不说你自己定。`
}

export async function deliver(agent, text, source = 'moodpulse') {
  if (!agent || typeof agent.followup !== 'function') {
    return { ok: false, reason: '现在没有活着的会话' }
  }
  try {
    await agent.followup({
      id: 'mp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8),
      role: 'user',
      content: [{ type: 'text', text: String(text).trimEnd() + ' ⌁' }],
      source: { kind: source },
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, reason: (e && e.message) || String(e) }
  }
}
