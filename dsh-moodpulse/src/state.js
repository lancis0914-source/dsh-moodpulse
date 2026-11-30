// ============================================================================
// state.js —— 情绪状态落盘
// ----------------------------------------------------------------------------
// state.json 存：引擎 state（mood-tone 的 out.state）+ 最近几条用户消息
// （供短句连击信号）+ 主动投递回执（供下一轮认领「那是我自己说的」）。
// 损坏当初始（引擎自己会算回来），写回 tmp + rename 原子写。
// 写只落 ~/.dsh/moodpulse/，路径固定，不收外部路径。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

export const STORE_DIR = path.join(os.homedir(), '.dsh', 'moodpulse')
const STATE_FILE = path.join(STORE_DIR, 'state.json')
const RECENT_MAX = 6

export function freshState(mood) {
  return {
    version: 1,
    mood: mood ?? null,
    recentTexts: [],
    lastTickAt: 0,
    lastNudgeAt: 0,
    lastNudgeText: '',
    // 心情漂移（drift.js）：上次检查、上次真漂、当天漂了几次
    lastDriftCheckAt: 0,
    lastDriftAt: 0,
    driftDay: '',
    driftCount: 0,
  }
}

/** 读不到或坏了返回 null，调用方用 freshState(engine.initialState()) 补。 */
export function loadState() {
  try {
    const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
    if (j && typeof j === 'object' && j.mood && typeof j.mood === 'object') {
      return {
        version: 1,
        mood: j.mood,
        recentTexts: Array.isArray(j.recentTexts) ? j.recentTexts.map(String).slice(-RECENT_MAX) : [],
        lastTickAt: Number(j.lastTickAt) || 0,
        lastNudgeAt: Number(j.lastNudgeAt) || 0,
        lastNudgeText: String(j.lastNudgeText || ''),
        lastDriftCheckAt: Number(j.lastDriftCheckAt) || 0,
        lastDriftAt: Number(j.lastDriftAt) || 0,
        driftDay: String(j.driftDay || ''),
        driftCount: Number(j.driftCount) || 0,
      }
    }
  } catch { /* 首次或损坏 */ }
  return null
}

export function saveState(st) {
  try {
    fs.mkdirSync(STORE_DIR, { recursive: true })
    const tmp = STATE_FILE + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(st))
    fs.renameSync(tmp, STATE_FILE)
  } catch { /* 写失败不致命：下一轮消息重算 */ }
}
