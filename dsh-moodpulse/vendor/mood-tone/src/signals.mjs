// ============================================================================
// signals.mjs —— 概率信号：先掷骰子，中了才改情绪
// ----------------------------------------------------------------------------
// 数据驱动：规则全部写在 ../data/signals.json，这里只负责按 when 条件判断。
// 支持的条件（when）：
//   minGapHours       距上次用户消息 ≥ N 小时
//   pattern           正则（字符串），匹配用户这一轮的话
//   shortStreak/maxLen 最近 N 条消息都 ≤ maxLen 字
//   flag              调用方传入的布尔标记（如 watchedRecently / wroteNoteRecently）
// ============================================================================

/** 按权重从 {键: 权重} 里抽一个键 */
function pickWeightedMap(map) {
  const entries = Object.entries(map);
  if (!entries.length) return 'content';
  const total = entries.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of entries) { r -= w; if (r <= 0) return k; }
  return entries[0][0];
}

/**
 * 创建信号判定器。
 * @param {object} p
 * @param {object} p.data data/signals.json 的内容
 * @returns {{infer:Function}}
 */
export function createSignalLayer({ data } = {}) {
  const RULES = data.rules || [];
  const COOLDOWN = Number(data.cooldownMs ?? 600000);
  const ALL_EMOTIONS = data.allEmotions || null; // 随机开局用；不传则用规则内 fallback

  /**
   * 判断这一轮是否被信号改情绪。
   * @param {object} p
   * @param {string} p.text 用户这一轮的话
   * @param {string[]} [p.recentTexts] 最近几条用户消息（判断短句连击）
   * @param {number} [p.gapHours] 距上次用户消息的小时数
   * @param {object} [p.flags] 布尔标记，如 { watchedRecently: true }
   * @param {object} [p.fired] 各信号上次触发时间 { id: 时间戳 }
   * @param {number} [p.now]
   * @returns {{emotion:string, reason:string, signal:string}|null}
   */
  function infer({ text = '', recentTexts = [], gapHours = 0, flags = {}, fired = {}, now = Date.now() } = {}) {
    const t = String(text || '');
    for (const rule of RULES) {
      // 冷却
      const at = Number(fired?.[rule.id] || 0);
      if (at && now - at <= COOLDOWN) continue;

      const when = rule.when || {};
      if (typeof when.minGapHours === 'number' && gapHours < when.minGapHours) continue;
      if (when.flag && !flags[when.flag]) continue;
      if (typeof when.pattern === 'string' && !new RegExp(when.pattern).test(t)) continue;
      if (when.shortStreak) {
        const need = when.shortStreak;
        const maxLen = Number(when.maxLen ?? 4);
        const tail = (recentTexts || []).slice(-need);
        if (tail.length < need || !tail.every((x) => String(x).trim().length > 0 && String(x).trim().length <= maxLen)) continue;
      }

      // 掷骰子
      if (Math.random() >= Number(rule.chance ?? 0)) continue;

      let emotion;
      if (rule.random) {
        const pool = ALL_EMOTIONS || ['curious', 'excited', 'lonely', 'worried', 'proud', 'affectionate', 'bored', 'amused', 'content', 'jealous', 'clingy', 'expectant', 'letdown', 'hungry', 'angry'];
        emotion = pool[Math.floor(Math.random() * pool.length)];
      } else {
        emotion = pickWeightedMap(rule.outcomes || { content: 1 });
      }
      // 支持 {gap} 占位
      const reason = String(rule.reason || '').replace('{gap}', String(Math.round(gapHours)));
      return { emotion, reason, signal: rule.id };
    }
    return null;
  }

  return { infer };
}
