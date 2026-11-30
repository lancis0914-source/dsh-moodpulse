// ============================================================================
// drift.js —— 心情漂移（「平静 → 凭空长出情绪」）
// ----------------------------------------------------------------------------
// 原型 docs/RULES.md 第三章写了漂移，但 src 里没有实现（grep drift 零命中），
// 结果是不说话时情绪永远钉在平静。这份是按第三章补的，不碰 vendor。
//
// 规则（第三章原文）：
//   ① 检查间隔 35 分钟；启动时先跑一次（关机期间按真实时间差补齐）
//   ② 当前情绪必须是「平静」
//   ③ 距上次漂移 ≥ 2 小时（冻结）
//   ④ 当天漂移次数 < 3 次
//   ⑤ 距上次聊天 ≥ 8 小时
//   ⑥ 按「隔了多久」选池子，22:00–02:00 另有叠盖
//
// 与原型唯一的差别：池子里「生气」拿掉了（羽 2026-12-01 决定）。
// 三天不来就凭空生你气，那是记账不是心情；其余权重原样保留。
//
// 漂移只改情绪、清空口吻，不抽口吻——下次真开口时会按「首次进入该情绪」重抽。
// ============================================================================

// 这四个数只是默认值，真正生效的走 limitsOf(cfg)——配置文件里改完即刻生效。
export const DRIFT_CHECK_MS = 35 * 60 * 1000
export const DRIFT_FREEZE_MS = 2 * 3600 * 1000
export const DRIFT_DAILY_MAX = 3
export const DRIFT_QUIET_MS = 60 * 60 * 1000

export const DEFAULT_LIMITS = Object.freeze({
  checkMs: DRIFT_CHECK_MS,
  freezeMs: DRIFT_FREEZE_MS,
  dailyMax: DRIFT_DAILY_MAX,
  quietMs: DRIFT_QUIET_MS,
})

/**
 * 把配置（分钟 / 次数）翻成毫秒。缺项、非法值一律退回默认，不让手滑的负数把漂移关死。
 */
export function limitsOf(cfg) {
  const num = (v, def, min) => {
    const n = Number(v)
    return Number.isFinite(n) && n >= min ? n : def
  }
  return {
    checkMs: num(cfg?.driftCheckMin, 35, 1) * 60000,
    freezeMs: num(cfg?.driftFreezeMin, 120, 0) * 60000,
    dailyMax: Math.floor(num(cfg?.driftDailyMax, 3, 0)),
    quietMs: num(cfg?.driftQuietMin, 60, 0) * 60000,
  }
}

// 池子按「距上次聊天多少小时」分档。权重不必加起来等于 100，抽的时候按总和归一。
const POOLS = [
  {
    hours: 8,
    pool: [
      ['content', 35], ['affectionate', 20], ['clingy', 15],
      ['bored', 15], ['curious', 10], ['expectant', 5],
    ],
  },
  {
    hours: 24,
    pool: [
      ['content', 25], ['bored', 20], ['lonely', 20], ['letdown', 15],
      ['curious', 5], ['expectant', 5], ['worried', 5], ['clingy', 5],
    ],
  },
  {
    // 原表：平静25 失落20 寂寞20 无聊15 生气10 担心5 好奇5（共100）；去生气后剩 90
    hours: 48,
    pool: [
      ['content', 25], ['letdown', 20], ['lonely', 20], ['bored', 15],
      ['worried', 5], ['curious', 5],
    ],
  },
  {
    // 原表：平静30 失落25 寂寞20 生气10 无聊10 担心5（共100）；去生气后剩 90
    hours: 72,
    pool: [
      ['content', 30], ['letdown', 25], ['lonely', 20],
      ['bored', 10], ['worried', 5],
    ],
  },
]

/** 本地日期键，用来数「当天漂移了几次」。 */
export function dayKey(now = Date.now()) {
  const d = new Date(now)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

function pickWeighted(pool, rand) {
  let total = 0
  for (const [, w] of pool) total += w
  if (!(total > 0)) return 'content'
  let r = rand() * total
  for (const [emotion, w] of pool) {
    r -= w
    if (r < 0) return emotion
  }
  return pool[pool.length - 1][0]
}

export function poolFor(gapHours) {
  if (gapHours >= 72) return POOLS[3].pool
  if (gapHours >= 48) return POOLS[2].pool
  if (gapHours >= 24) return POOLS[1].pool
  return POOLS[0].pool
}

/** 22:00–02:00 叠盖：15% 饿 / 35% 亲近 / 其余 50% 按表。 */
export function pickEmotion(gapHours, now = Date.now(), rand = Math.random) {
  const h = new Date(now).getHours()
  const late = h >= 22 || h < 2
  if (late) {
    const r = rand()
    if (r < 0.15) return 'hungry'
    if (r < 0.5) return 'affectionate'
  }
  return pickWeighted(poolFor(gapHours), rand)
}

/**
 * 判断这一拍到底漂不漂。
 * @param {object} mood 引擎 state（要读 emotion / lastUserAt）
 * @param {object} st   moodpulse 的整份 state（读 lastDriftAt / driftDay / driftCount）
 * @returns {null|{emotion:string,gapHours:number,day:string,count:number}}
 */
export function driftStep(mood, st, now = Date.now(), rand = Math.random, limits = DEFAULT_LIMITS) {
  if (!mood || typeof mood !== 'object') return null
  if ((mood.emotion || 'content') !== 'content') return null // 只有平静才会凭空长出情绪

  const freezeMs = Number.isFinite(limits?.freezeMs) ? limits.freezeMs : DRIFT_FREEZE_MS
  const dailyMax = Number.isFinite(limits?.dailyMax) ? limits.dailyMax : DRIFT_DAILY_MAX
  const quietMs = Number.isFinite(limits?.quietMs) ? limits.quietMs : DRIFT_QUIET_MS

  const lastDriftAt = Number(st?.lastDriftAt) || 0
  if (now - lastDriftAt < freezeMs) return null // 冻结期内不漂

  const day = dayKey(now)
  const count = String(st?.driftDay || '') === day ? (Number(st?.driftCount) || 0) : 0
  if (count >= dailyMax) return null // 一天到顶

  const lastUserAt = Number(mood.lastUserAt) || 0
  if (lastUserAt && now - lastUserAt < quietMs) return null // 刚聊过就不漂

  const gapHours = lastUserAt ? (now - lastUserAt) / 3600000 : 1e6
  return { emotion: pickEmotion(gapHours, now, rand), gapHours, day, count }
}
