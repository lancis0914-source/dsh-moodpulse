// ============================================================================
// mood.mjs —— 情绪层：16 种情绪、关键词判定、时间判定、到期回落
// ----------------------------------------------------------------------------
// 纯函数，不依赖任何框架；数据从 ../data/emotions.json 读入（由 engine 传进来）。
// 公开包的约定：**情绪存英文代码**（affectionate），**给人看的用中文**（亲近）。
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';

// 判定关键词：优先读 data/keywords.json（用户或 AI 可直接改），读不到回退内置表
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const KEYWORDS_FILE = path.join(HERE, '..', 'data', 'keywords.json');
function loadKeywordRules() {
  try {
    const raw = JSON.parse(fs.readFileSync(KEYWORDS_FILE, 'utf8'));
    const list = Array.isArray(raw?.rules) ? raw.rules : Array.isArray(raw) ? raw : [];
    return list.filter((r) => r && r.pattern && r.emotion).length ? list : null;
  } catch { return null; }
}

/**
 * 确定性伪随机（0~1）。
 * 为什么不用 Math.random：时间规则（"刚聊过→亲近 60%"）如果每轮重掷，
 * 同一段聊天里情绪会疯狂横跳。用「日期 + key」当种子，一天之内结果固定。
 * @param {number} now 时间戳
 * @param {string} key 区分不同规则的种子
 * @returns {number} 0~1
 */
export function stablePick(now, key) {
  let h = 2166136261;
  const seed = `${Math.floor(now / 86400000)}|${key}`;
  for (let i = 0; i < seed.length; i += 1) { h ^= seed.charCodeAt(i); h = Math.imul(h, 16777619); }
  return ((h >>> 0) % 1000) / 1000;
}

/**
 * 关键词判定：整轮所有用户消息合并后跑一遍正则。
 * 顺序 = 优先级，前面的赢。
 * @param {string} text 用户这一轮说的话（多句合并）
 * @param {object} rules 关键词规则（默认见 DEFAULT_KEYWORD_RULES，可由调用方覆盖）
 * @returns {{emotion:string, reason:string}|null}
 */
export function matchKeywords(text, rules = loadKeywordRules() || DEFAULT_KEYWORD_RULES) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  for (const rule of rules) {
    // skipIf：命中这个词就不算——用来排除"不累/不困/好多了"这类否定说法
    if (rule.skipIf && new RegExp(rule.skipIf, rule.flags || '').test(t)) continue;
    if (new RegExp(rule.pattern, rule.flags || '').test(t)) {
      return { emotion: rule.emotion, reason: rule.reason };
    }
  }
  return null;
}

/**
 * 默认关键词规则。pattern 是正则字符串，emotion 是情绪英文代码。
 * 注意：这些是"通用陪伴向"的词，接入方可以按自己人设改。
 */
export const DEFAULT_KEYWORD_RULES = [
  { emotion: 'affectionate', reason: '他刚说了好听的话', pattern: '好看|可爱|漂亮|乖|喜欢你|想你了|宝贝|宝宝|爱你|表白|在一起|嫁给我|亲亲|我的女人' },
  { emotion: 'jealous', reason: '他提到别的女生', pattern: '那个女生|别的女|学姐|女同学|前女友' },
  { emotion: 'letdown', reason: '他回得很敷衍', pattern: '^(嗯|哦|额|啊|随便|都行|还行|不知道|emmm?)[。.!！~～ ]*$', flags: 'i' },
  {
    emotion: 'worried',
    reason: '他说他不舒服',
    pattern: '累|困|加班|没睡|熬夜|不舒服|不太舒服|不太爽|不爽|头疼|难受|没吃',
    // 否定说法不算（不累/不困/好多了/没事/我没说不舒服）
    skipIf: '不累|不困|不难受|不疼|没事|好多了|好点(了|儿)?|没说不舒服|没说不累|没说不困|没有不舒服|没不舒服|不难受了',
  },
  { emotion: 'letdown', reason: '计划泡汤了', pattern: '取消|不去了|改天|算了|不聊了' },
  { emotion: 'curious', reason: '他说了我不懂的事', pattern: '为什么|原理|怎么做到|教我|你懂' },
  { emotion: 'amused', reason: '他把我逗笑了', pattern: '哈哈|笑死|绷不住|乐' },
  { emotion: 'expectant', reason: '他说了约定', pattern: '约好|明天|到点|说好|答应' },
];

/**
 * 时间判定：没命中关键词时，看「隔了多久 / 几点」决定心情。
 * @param {object} p
 * @param {number} p.now 时间戳
 * @param {number} p.gapHours 距上次用户消息的小时数
 * @param {number[]} [p.nightHours] 深夜区间 [开始, 结束)，默认 [22, 2]
 * @returns {{emotion:string, reason:string}}
 */
export function inferByTime({ now = Date.now(), gapHours = 0, nightHours = [22, 2] } = {}) {
  const hour = new Date(now).getHours();
  const [start, end] = nightHours;
  const isNight = start < end ? (hour >= start && hour < end) : (hour >= start || hour < end);

  if (gapHours >= 24) return stablePick(now, 'd') < 0.7
    ? { emotion: 'letdown', reason: '一整天没怎么聊' }
    : { emotion: 'lonely', reason: '有点想他' };
  if (gapHours >= 8) return stablePick(now, 'c') < 0.65
    ? { emotion: 'clingy', reason: '隔了好久没说话' }
    : { emotion: 'affectionate', reason: '想靠他近一点' };
  if (isNight && gapHours >= 1) return stablePick(now, 'h') < 0.15
    ? { emotion: 'hungry', reason: '夜里有点馋' }
    : { emotion: 'affectionate', reason: '夜里想他' };
  if (gapHours <= 3 && stablePick(now, 'a') < 0.6) return { emotion: 'affectionate', reason: '刚聊得挺好' };
  return { emotion: 'content', reason: '' };
}

/**
 * 到期回落：每种情绪有保质期，过了就降到目标情绪（最多降一级，不连锁）。
 * @param {object|null} prev 上一轮状态 {emotion, at}
 * @param {object} decayTable 回落表 {emotion: [目标, 毫秒]}
 * @param {number} now 时间戳
 * @returns {string|null} 回落后的情绪代码；没到期返回原情绪；无状态返回 null
 */
export function decayMood(prev, decayTable, now = Date.now()) {
  if (!prev || !prev.emotion) return null;
  const rule = decayTable[prev.emotion];
  if (!rule) return prev.emotion;
  const [target, ttl] = rule;
  return now - Number(prev.at || 0) >= ttl ? target : prev.emotion;
}
