// ============================================================================
// _env.mjs —— 必须是 selfcheck 里第一个 import。
// 把家目录指到临时盘：state.js 在 import 时就算 STORE_DIR（os.homedir()），
// 这里先改 USERPROFILE，整个自检（含 apply 全链）都落在临时目录，
// 不碰真的 ~/.dsh/moodpulse/。
// ============================================================================
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'moodpulse-home-'))
process.env.USERPROFILE = HOME
