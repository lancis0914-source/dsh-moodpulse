// 情绪强度：这一下的分量，不是账本。
// 只有羽说话能往上推；时间只会让它掉。
export const MAX = 100
export const DECAY_PER_MIN = 1
export const LOWER = 30          // 低于这个，注入时不提强度
export const MIDDLE = 70         // 高于这个，注入时说「很明显」
export const NUDGE_GATE = 60     // 低于这个不许挂钟
export const NUDGE_HALF = 80     // 高于这个，钟提前一半
export const NUDGE_RUSH = 100    // 满值，钟压到 15 分钟

export function bump(mood, delta, now) {
  const cur = Number.isFinite(mood?.intensity) ? mood.intensity : 0
  mood.intensity = Math.max(0, Math.min(MAX, cur + delta))
  mood.intensityAt = now
  return mood.intensity
}

export function decay(mood, now) {
  const cur = Number.isFinite(mood?.intensity) ? mood.intensity : 0
  if (cur <= 0) return 0
  const at = Number.isFinite(mood?.intensityAt) ? mood.intensityAt : now
  const mins = Math.floor((now - at) / 60000)
  if (mins <= 0) return cur
  mood.intensity = Math.max(0, cur - mins * DECAY_PER_MIN)
  mood.intensityAt = now
  return mood.intensity
}

export function levelOf(n) {
  if (!Number.isFinite(n) || n < LOWER) return ''
  if (n < MIDDLE) return '有点'
  return '很明显'
}
