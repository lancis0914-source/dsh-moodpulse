// ============================================================================
// config.js —— 配置
// ----------------------------------------------------------------------------
// 只读 ~/.dsh/moodpulse/config.json，没有就用默认值。白名单键，别的字段不认。
// 不读环境变量（自动执行代码的底线），不联网。
// saveConfig 只接受白名单里的键，数值按键自己的上下限夹一遍再落盘。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import { STORE_DIR } from './state.js'

const DEFAULTS = Object.freeze({
  owner: '羽', // 他怎么称呼（注入文本与投递回执里用）
  injectMaxAgeMin: 360, // 情绪多久不注（分钟）。回落最长 180 分，6 小时足够宽
  nudgeRecallMin: 10, // 主动投递后几分钟内，注入里带一句「那是我自己说的」

  // —— 心情漂移的四个数字，全部可调（分钟 / 次数），改完下一拍就生效 ——
  driftCheckMin: 35, // 多久查一次「该不该漂」
  driftFreezeMin: 120, // 两次漂移之间至少隔多久
  driftDailyMax: 3, // 一天最多漂几次
  driftQuietMin: 60, // 多久没人说话才算「安静够了」，可以凭空长出情绪
})

// 数值键的合法区间。写配置时按这个夹，越界的直接退回默认，不让人手滑把漂移关死。
const RANGE = Object.freeze({
  injectMaxAgeMin: [0, 10080],
  nudgeRecallMin: [0, 1440],
  driftCheckMin: [1, 1440],
  driftFreezeMin: [0, 10080],
  driftDailyMax: [0, 48],
  driftQuietMin: [0, 10080],
})

export const CONFIG_PATH = path.join(STORE_DIR, 'config.json')

function clampNum(key, value) {
  const range = RANGE[key]
  if (!range) return value
  const n = Number(value)
  if (!Number.isFinite(n)) return DEFAULTS[key]
  const lo = Math.min(range[0], range[1])
  const hi = Math.max(range[0], range[1])
  return Math.min(hi, Math.max(lo, Math.round(n)))
}

export function loadConfig() {
  const out = { ...DEFAULTS }
  try {
    const j = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))
    if (j && typeof j === 'object') {
      for (const k of Object.keys(DEFAULTS)) {
        if (j[k] !== undefined) out[k] = j[k]
      }
    }
  } catch { /* 没配置文件，用默认 */ }
  return out
}

/**
 * 把 patch 里认识的键写进 config.json（其余键保留原样，白名单外的一律忽略）。
 * 返回落盘后的完整配置。写盘走 tmp + rename，中途崩了不会剩半个文件。
 */
export function saveConfig(patch) {
  const cur = loadConfig()
  const next = { ...cur }
  if (patch && typeof patch === 'object') {
    for (const k of Object.keys(DEFAULTS)) {
      if (patch[k] === undefined) continue
      if (k === 'owner') {
        const s = String(patch[k]).trim()
        if (s) next.owner = s.slice(0, 32)
      } else {
        next[k] = clampNum(k, patch[k])
      }
    }
  }
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true })
    const tmp = CONFIG_PATH + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf8')
    fs.renameSync(tmp, CONFIG_PATH)
  } catch { /* 写不进去就保持内存里的值，下次 loadConfig 还是旧盘 */ }
  return next
}
