// ============================================================================
// nudge-store.js —— 给未来的自己挂钟（状态层）
// ----------------------------------------------------------------------------
// 设计按 self-nudge（MIT）重写，未复制其代码。规矩：
//   ① 两个写手（工具挂钟 / sweep 取钟）并发改同一份文件 → 必须拿锁；
//   ② 锁超 10 秒当陈锁清掉（上个进程挂了）；
//   ③ 拿锁后必须重读（不能拿着旧数据覆盖刚挂的新钟）；
//   ④ 写回走 tmp + rename 原子写；
//   ⑤ 取钟一拍最多一条（takeDue(now, 1)），到点三口不一次砸人；
//   ⑥ 先写回再投递：投递失败条目已删，不重试（已知代价，README 记明）。
// 底线：纯 fs，不联网，不读环境变量，不派生子进程，写只落本插件固定目录。
// ============================================================================

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const WHY_MAX = 200
const LOCK_STALE_MS = 10_000
const LOCK_WAIT_MS = 3_000
const MAX_AHEAD_MS = 7 * 24 * 3600_000 // 最多挂 7 天后的钟

function waitMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
  } catch {
    const end = Date.now() + ms
    while (Date.now() < end) { /* 退化忙等，几十毫秒无所谓 */ }
  }
}

export class NudgeStore {
  constructor(dir) {
    this.dir = dir
    this.file = path.join(dir, 'nudges.json')
    this.lock = this.file + '.lock'
  }

  _read() {
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      if (j && Array.isArray(j.items)) {
        return { updatedAt: Number(j.updatedAt) || 0, items: j.items.filter(isItem) }
      }
    } catch { /* 首次或损坏，当空 */ }
    return { updatedAt: 0, items: [] }
  }

  _write(data) {
    fs.mkdirSync(this.dir, { recursive: true })
    data.updatedAt = Date.now()
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(data))
    fs.renameSync(tmp, this.file)
  }

  /** 拿锁 → 重读 → 改 → 原子写回 → 解锁。拿不到锁返回 null（这拍放弃，下拍再来）。 */
  _mutate(fn) {
    fs.mkdirSync(this.dir, { recursive: true })
    const deadline = Date.now() + LOCK_WAIT_MS
    for (;;) {
      let locked = false
      try {
        const fd = fs.openSync(this.lock, 'wx')
        fs.writeSync(fd, String(process.pid))
        fs.closeSync(fd)
        locked = true
      } catch (e) {
        if (e.code !== 'EEXIST') throw e
        try {
          const st = fs.statSync(this.lock)
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) {
            fs.rmSync(this.lock, { force: true })
            continue // 陈锁已清，立刻重试
          }
        } catch { continue } // 锁刚好被人删了，重试
      }
      if (!locked) {
        if (Date.now() >= deadline) return null
        waitMs(50)
        continue
      }
      try {
        const data = this._read()
        const out = fn(data)
        this._write(data)
        return out
      } finally {
        try { fs.rmSync(this.lock, { force: true }) } catch { /* 下次的陈锁清理兜底 */ }
      }
    }
  }

  /** 挂新钟。inMinutes 或 at（「YYYY-MM-DD HH:mm」本地时间）二选一。 */
  add({ inMinutes, at, why, now = Date.now() } = {}) {
    let due = 0
    if (Number.isFinite(inMinutes) && inMinutes > 0) {
      due = now + Math.round(inMinutes) * 60_000
    } else if (typeof at === 'string') {
      const m = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/)
      if (!m) return { ok: false, reason: '时间看不懂：要「YYYY-MM-DD HH:mm」' }
      due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
      if (!Number.isFinite(due)) return { ok: false, reason: '时间看不懂' }
    } else {
      return { ok: false, reason: '没说什么时候：给 inMinutes 或 at' }
    }
    if (due <= now) return { ok: false, reason: '那是过去，挂不了' }
    if (due - now > MAX_AHEAD_MS) return { ok: false, reason: '最多挂 7 天' }
    const item = {
      id: crypto.randomUUID().slice(0, 8),
      at: due,
      why: String(why || '').trim().slice(0, WHY_MAX),
      createdAt: now,
    }
    const r = this._mutate((data) => {
      data.items.push(item)
      data.items.sort((a, b) => a.at - b.at)
      return item
    })
    if (!r) return { ok: false, reason: '忙，没挂上（锁被占了），再试一次' }
    return { ok: true, item, min: Math.round((due - now) / 60_000) }
  }

  list() {
    return this._read().items
  }

  /** 取到点的钟，一次最多 max 条（默认 1）。取走即删。 */
  takeDue(now = Date.now(), max = 1) {
    const taken = this._mutate((data) => {
      const due = data.items.filter((it) => it.at <= now).sort((a, b) => a.at - b.at)
      const take = due.slice(0, Math.max(1, max))
      if (take.length) data.items = data.items.filter((it) => !take.includes(it))
      return take
    })
    return taken || []
  }

  /** 不管到没到点，取最早的一条（漂移推门用）。取走即删。 */
  takeEarliest() {
    const taken = this._mutate((data) => {
      if (!data.items.length) return []
      const earliest = data.items.reduce((a, b) => (a.at <= b.at ? a : b))
      data.items = data.items.filter((it) => it !== earliest)
      return [earliest]
    })
    return taken || []
  }

  clear() {
    return this._mutate((data) => {
      const n = data.items.length
      data.items = []
      return n
    })
  }
}

function isItem(it) {
  return it && typeof it === 'object' && Number.isFinite(Number(it.at)) && Number(it.at) > 0
}
