// ============================================================================
// selfcheck.mjs —— 不依赖 DSH 宿主的自检
// ----------------------------------------------------------------------------
// node test/selfcheck.mjs
// 覆盖：引擎判定/回落、注入文本形状、投递措辞、nudge store 的锁与原子性、
//       工具的 schedule/list/clear。全绿退出码 0，任何一项失败退出码 1。
// ============================================================================

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { createEngine } from '../vendor/mood-tone/src/index.mjs'
import { buildInjection } from '../src/inject.js'
import { nudgeMessage, deliver } from '../src/delivery.js'
import { NudgeStore } from '../src/nudge-store.js'
import { nudgeTool } from '../src/tool.js'
import { driftStep, pickEmotion, poolFor, dayKey, limitsOf, DEFAULT_LIMITS } from '../src/drift.js'

const engine = createEngine()
const cfg = { owner: '羽', injectMaxAgeMin: 360, nudgeRecallMin: 10 }
let passed = 0

function check(name, fn) {
  try {
    fn()
    passed += 1
    console.log('  ✓ ' + name)
  } catch (e) {
    console.error('  ✗ ' + name + '：' + e.message)
    process.exitCode = 1
  }
}

async function checkAsync(name, fn) {
  try {
    await fn()
    passed += 1
    console.log('  ✓ ' + name)
  } catch (e) {
    console.error('  ✗ ' + name + '：' + e.message)
    process.exitCode = 1
  }
}

// ---------- 引擎 ----------

console.log('引擎（vendor/mood-tone）')

check('关键词判定：说累 → 担心', () => {
  const out = engine.tick(engine.initialState(), { text: '今天好累啊', gapHours: 0.1 })
  assert.equal(out.emotion, 'worried')
})

check('关键词判定：敷衍 → 失落', () => {
  const out = engine.tick(engine.initialState(), { text: '嗯', gapHours: 0.1 })
  assert.equal(out.emotion, 'letdown')
})

check('口吻带强绑定：吃醋必有占有欲', () => {
  for (let i = 0; i < 30; i++) {
    const d = engine.decideTones({ emotion: '吃醋', prevEmotion: '平静', prevTones: [] })
    assert.ok(d.tones.includes('占有欲'), '抽到：' + d.tones.join('+'))
  }
})

check('回落：担心 120 分钟后 → 平静', () => {
  const s0 = engine.initialState()
  const out = engine.tick(s0, { text: '今天好累啊', gapHours: 0.1 })
  const later = engine.decay(out.state, Date.now() + 121 * 60_000)
  assert.equal(later.emotion, 'content')
})

// ---------- 注入 ----------

console.log('注入（src/inject.js）')

check('平静且无口吻 → 空串（不每轮念平静）', () => {
  const st = { mood: { ...engine.initialState(), emotion: 'content', tones: [] } }
  assert.equal(buildInjection(engine, st, cfg), '')
})

check('有情绪 → 心情行 + 口吻行', () => {
  const out = engine.tick(engine.initialState(), { text: '你真好看', gapHours: 0.1 })
  const st = { mood: out.state }
  const text = buildInjection(engine, st, cfg)
  assert.ok(text.includes('【心情】'), text)
  assert.ok(text.includes('【口吻】'), text)
  assert.ok(text.includes('不用记'), text)
})

check('情绪超 6 小时不注', () => {
  const out = engine.tick(engine.initialState(), { text: '你真好看', gapHours: 0.1 })
  const st = { mood: { ...out.state, at: Date.now() - 7 * 3600_000 } }
  assert.equal(buildInjection(engine, st, cfg), '')
})

check('刚投递过 → 带身份标记（防自问自答）', () => {
  const out = engine.tick(engine.initialState(), { text: '今天好累啊', gapHours: 0.1 })
  const st = { mood: out.state, lastNudgeAt: Date.now() - 60_000, lastNudgeText: '这会儿 14:30，之前挂的钟到点了。说与不说你自己定。' }
  const text = buildInjection(engine, st, cfg)
  assert.ok(text.includes('我自己主动开口'), text)
  assert.ok(text.includes('不是羽打的字'), text)
})

check('投递回执超 10 分钟 → 不再带标记', () => {
  const out = engine.tick(engine.initialState(), { text: '今天好累啊', gapHours: 0.1 })
  const st = { mood: out.state, lastNudgeAt: Date.now() - 11 * 60_000, lastNudgeText: 'x' }
  assert.equal(buildInjection(engine, st, cfg).includes('我自己主动开口'), false)
})

// ---------- 投递 ----------

console.log('投递（src/delivery.js）')

check('措辞自带身份标记：你之前想过 + 说与不说你自己定', () => {
  const text = nudgeMessage({ at: new Date(2026, 10, 30, 14, 30).getTime(), why: '问问忙完没' })
  assert.ok(text.includes('14:30'), text)
  assert.ok(text.includes('你之前想过：『问问忙完没』'), text)
  assert.ok(text.includes('说与不说你自己定'), text)
})

check('followup 不可用 → 失败不抛', async () => {
  const r = await deliver(null, '测试')
  assert.equal(r.ok, false)
  const r2 = await deliver({}, '测试')
  assert.equal(r2.ok, false)
})

// ---------- store ----------

console.log('钟表（src/nudge-store.js）')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodpulse-check-'))

check('挂钟 + 列表', () => {
  const store = new NudgeStore(path.join(tmp, 's1'))
  const r = store.add({ inMinutes: 5, why: '测试' })
  assert.equal(r.ok, true)
  assert.equal(store.list().length, 1)
})

check('过去的时间挂不了', () => {
  const store = new NudgeStore(path.join(tmp, 's2'))
  const r = store.add({ inMinutes: -1, why: '测试' })
  assert.equal(r.ok, false)
})

check('到点才取、取了就删、一拍一条', () => {
  const store = new NudgeStore(path.join(tmp, 's3'))
  store.add({ inMinutes: 5, why: '早的' })
  store.add({ inMinutes: 10, why: '晚的' })
  assert.equal(store.takeDue(Date.now(), 1).length, 0)
  const t1 = store.takeDue(Date.now() + 6 * 60_000, 1)
  assert.equal(t1.length, 1)
  assert.equal(t1[0].why, '早的')
  assert.equal(store.takeDue(Date.now() + 6 * 60_000, 1).length, 0) // 晚的还没到
  const t2 = store.takeDue(Date.now() + 11 * 60_000, 1)
  assert.equal(t2.length, 1)
  assert.equal(t2[0].why, '晚的')
})

check('陈锁清理：锁文件超 10 秒能照常挂钟', () => {
  const dir = path.join(tmp, 's4')
  const store = new NudgeStore(dir)
  fs.mkdirSync(dir, { recursive: true })
  const lock = dir + '/nudges.json.lock'
  fs.writeFileSync(lock, '999999')
  const past = new Date(Date.now() - 60_000)
  fs.utimesSync(lock, past, past)
  const r = store.add({ inMinutes: 5, why: '陈锁测试' })
  assert.equal(r.ok, true)
})

check('拿不到锁不硬等死（3 秒上限）', () => {
  const dir = path.join(tmp, 's5')
  const store = new NudgeStore(dir)
  fs.mkdirSync(dir, { recursive: true })
  const lock = dir + '/nudges.json.lock'
  fs.writeFileSync(lock, '999999') // 新锁，不算陈
  const t0 = Date.now()
  const r = store.add({ inMinutes: 5, why: '锁测试' })
  const cost = Date.now() - t0
  assert.equal(r.ok, false)
  assert.ok(cost < 5000, '耗时 ' + cost + 'ms')
})

check('并发挂钟不丢（拿锁后重读）', () => {
  const dir = path.join(tmp, 's6')
  const a = new NudgeStore(dir)
  const b = new NudgeStore(dir)
  a.add({ inMinutes: 5, why: 'A' })
  b.add({ inMinutes: 6, why: 'B' })
  const items = a.list()
  assert.equal(items.length, 2, '实际 ' + items.length + ' 条')
})

check('why 截 200 字符', () => {
  const store = new NudgeStore(path.join(tmp, 's7'))
  const r = store.add({ inMinutes: 5, why: '长'.repeat(500) })
  assert.ok(r.item.why.length <= 200)
})

// ---------- 工具 ----------

console.log('工具（src/tool.js）')

await checkAsync('schedule / list / clear 全链', async () => {
  const store = new NudgeStore(path.join(tmp, 's8'))
  const tool = nudgeTool(store)
  const r1 = await tool.execute({ action: 'schedule', inMinutes: 5, why: '工具测试' })
  assert.ok(r1.text.includes('挂上了'), r1.text)
  const r2 = await tool.execute({ action: 'list' })
  assert.ok(r2.text.includes('工具测试'), r2.text)
  const r3 = await tool.execute({ action: 'clear' })
  assert.ok(r3.text.includes('清了'), r3.text)
  const r4 = await tool.execute({ action: 'list' })
  assert.ok(r4.text.includes('没有挂着的钟'), r4.text)
})

await checkAsync('坏参数给明话，不抛', async () => {
  const store = new NudgeStore(path.join(tmp, 's9'))
  const tool = nudgeTool(store)
  const r = await tool.execute({ action: 'schedule', why: 'x' })
  assert.ok(r.text.includes('没挂上'), r.text)
  const r2 = await tool.execute({ action: 'schedule', at: '昨天', why: 'x' })
  assert.ok(r2.text.includes('没挂上'), r2.text)
})

await checkAsync('入口能加载，inject 声明完整', async () => {
  // 这一项是补的坑：之前 selfcheck 全绿而 index.js 根本 import 不了（相对路径错到 src\vendor），
  // 只有真去加载入口才看得见。
  const mod = await import('../src/index.js')
  assert.ok(typeof mod.apply === 'function', 'export apply 缺失')
  assert.ok(Array.isArray(mod.inject), 'export inject 不是数组')
  // 入口用了 ctx.interval，Cordis 下没声明 timer 就拿不到这个服务。
  assert.ok(mod.inject.includes('timer'), 'inject 缺 timer')
})

// ---------- 漂移 ----------

console.log('心情漂移（src/drift.js）')

const HOUR = 3600 * 1000
// 平静、20 小时前聊过——这是能漂的标准起点
const driftBase = (over = {}) => ({
  mood: { ...engine.initialState(), lastUserAt: Date.now() - 20 * HOUR, ...(over.mood || {}) },
  st: { lastDriftAt: 0, driftDay: '', driftCount: 0, ...(over.st || {}) },
})

check('隔 20h 的平静会漂出非平静', () => {
  const { mood, st } = driftBase()
  const hit = driftStep(mood, st, Date.now(), () => 0.99)
  assert.ok(hit, '该漂没漂')
  assert.notEqual(hit.emotion, 'content')
  assert.equal(hit.count, 0)
})

check('不平静就不漂', () => {
  const { mood, st } = driftBase({ mood: { emotion: 'lonely' } })
  assert.equal(driftStep(mood, st, Date.now(), () => 0.99), null)
})

check('两小时冻结期内不漂', () => {
  const { mood, st } = driftBase({ st: { lastDriftAt: Date.now() - HOUR } })
  assert.equal(driftStep(mood, st, Date.now(), () => 0.99), null)
})

check('当天满三次不漂', () => {
  const day = dayKey(Date.now())
  const { mood, st } = driftBase({ st: { driftDay: day, driftCount: 3, lastDriftAt: Date.now() - 3 * HOUR } })
  assert.equal(driftStep(mood, st, Date.now(), () => 0.99), null)
})

check('隔着两天也算新的一天，次数归零', () => {
  const { mood, st } = driftBase({ st: { driftDay: '2000-01-01', driftCount: 3, lastDriftAt: Date.now() - 3 * HOUR } })
  const hit = driftStep(mood, st, Date.now(), () => 0.99)
  assert.ok(hit)
  assert.equal(hit.count, 0)
})

check('一小时内聊过就不漂（默认 driftQuietMin=60）', () => {
  const { mood, st } = driftBase({ mood: { lastUserAt: Date.now() - 0.5 * HOUR } })
  assert.equal(driftStep(mood, st, Date.now(), () => 0.99), null)
})

check('配成五分钟，十分钟前聊过就漂得起来', () => {
  const lim = limitsOf({ driftQuietMin: 5 })
  const { mood, st } = driftBase({ mood: { lastUserAt: Date.now() - 10 * 60 * 1000 } })
  const hit = driftStep(mood, st, Date.now(), () => 0.99, lim)
  assert.ok(hit, '配置没吃到，五分钟后还被拦着')
})

check('配置项非法值退回默认，不会把漂移关死', () => {
  assert.equal(limitsOf({}).quietMs, DEFAULT_LIMITS.quietMs)
  assert.equal(limitsOf({ driftQuietMin: -5 }).quietMs, DEFAULT_LIMITS.quietMs)
  assert.equal(limitsOf({ driftQuietMin: 'abc' }).quietMs, DEFAULT_LIMITS.quietMs)
  assert.equal(limitsOf({ driftDailyMax: 0 }).dailyMax, 0)
  assert.equal(limitsOf({ driftFreezeMin: 0 }).freezeMs, 0)
})

check('深夜 22–02 叠盖：15% 饿', () => {
  const d = new Date()
  d.setHours(23, 0, 0, 0)
  assert.equal(pickEmotion(20, d.getTime(), () => 0.1), 'hungry')
})

check('深夜 22–02 叠盖：35% 亲近', () => {
  const d = new Date()
  d.setHours(23, 0, 0, 0)
  assert.equal(pickEmotion(20, d.getTime(), () => 0.3), 'affectionate')
})

check('池子里没有「生气」', () => {
  for (const h of [8, 24, 48, 72]) {
    assert.ok(!poolFor(h).some(([e]) => e === 'angry'), h + 'h 池里还有生气')
  }
})

check('隔得越久池子分档越高', () => {
  assert.deepEqual(poolFor(2), poolFor(8))
  assert.notDeepEqual(poolFor(8), poolFor(24))
  assert.notDeepEqual(poolFor(24), poolFor(48))
  assert.notDeepEqual(poolFor(48), poolFor(72))
})

// ---------- 收尾 ----------

fs.rmSync(tmp, { recursive: true, force: true })
console.log('')
if (process.exitCode) {
  console.log('自检有失败项。')
} else {
  console.log('全部通过（' + passed + ' 项）。')
}
