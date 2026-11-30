// ============================================================================
// config.js —— 配置
// ----------------------------------------------------------------------------
// 只读 ~/.dsh/moodpulse/config.json，没有就用默认值。白名单键，别的字段不认。
// 不读环境变量（自动执行代码的底线），不联网。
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

export function loadConfig() {
  const out = { ...DEFAULTS }
  try {
    const j = JSON.parse(fs.readFileSync(path.join(STORE_DIR, 'config.json'), 'utf8'))
    if (j && typeof j === 'object') {
      for (const k of Object.keys(DEFAULTS)) {
        if (j[k] !== undefined) out[k] = j[k]
      }
    }
  } catch { /* 没配置文件，用默认 */ }
  return out
}
