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
