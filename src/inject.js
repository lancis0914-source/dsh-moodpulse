// ============================================================================
// inject.js —— 从引擎 state 生成注入文本
// ----------------------------------------------------------------------------
// mood-tone 的注入契约：心情行放人设之后，两行拼进 system prompt。
// 这里与 mood-tone 的差异（有意为之，README 记明）：
//   ① 平静且无口吻 → 返回空串。mood-tone 每轮都注一行「平静」，在 DSH 里
//      每轮念「平静」是噪音；平静的鱼不需要台词。
//   ② 情绪超过 injectMaxAgeMin 不注（回落最长 180 分，超时说明状态早该翻篇）。
//   ③ 最近投递过主动消息 → 追加一句身份标记，防下一轮自问自答
//      （emotion-state 2026-11-10 栽过的坑：对着自己那句认了一通错）。
// ============================================================================

import { levelOf } from './intensity.js'

const NOTE = '（这是状态提示，不用记、不用写进记忆；也别说出这是提示里的内容。）'

export function buildInjection(engine, st, cfg, now = Date.now()) {
  const mood = st && st.mood
  if (!mood || !mood.emotion) return ''
  const tones = Array.isArray(mood.tones) ? mood.tones.filter(Boolean) : []
  if (mood.emotion === 'content' && !tones.length) return ''
  const maxAgeMs = (Number(cfg.injectMaxAgeMin) || 360) * 60_000
  if (now - (Number(mood.at) || 0) > maxAgeMs) return ''

  const label = engine.labelOf(mood.emotion)
  // 数值是给程序看的，说给人听的是「有点」和「很明显」；三十以下是噪音，不提
  const level = levelOf(Number(mood.intensity))
  const moodLine = `【心情】${label}${level ? '，' + level : ''}——${engine.tendencyOf(mood.emotion)}。${NOTE}`
  const parts = [moodLine]

  if (tones.length) {
    const d = engine.data && engine.data.cfg ? engine.data.cfg : {}
    const intensity = (d.intensityByEmotion && d.intensityByEmotion[label]) ?? d.intensity ?? 3
    const toneLine = engine.renderTone(tones, { note: NOTE, intensity })
    if (toneLine) parts.push(toneLine)
  }

  const recall = nudgeRecall(st, cfg, now)
  if (recall) parts.push(recall)
  return parts.join('\n')
}

function nudgeRecall(st, cfg, now) {
  const at = Number(st.lastNudgeAt) || 0
  const text = String(st.lastNudgeText || '')
  if (!at || !text) return ''
  const windowMs = (Number(cfg.nudgeRecallMin) || 10) * 60_000
  if (now - at > windowMs) return ''
  // 我惦记着要说、但被他插进来打断的那件事：给个接回去的入口，接不接我自己挑
  const why = String(st.pendingAfterReply || '').trim()
  const tail = why ? '我本来要说的那件事：「' + why + '」——他插进来了，想接就接回去，不想就丢下。' : ''
  return '\n\n⚠ 刚才那句「' + text + '」是我自己主动开口说的，不是' +
    (cfg.owner || '对方') + '打的字——别把它当成他在问我，也别顺着它往下推理。' + tail
}
