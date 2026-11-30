// ============================================================================
// tone.mjs —— 口吻层：38 个表达变量、按情绪抽签、互斥/强绑定/反差
// ----------------------------------------------------------------------------
// 纯函数。数据从 ../data/tones.json 读入（由 engine 传进来）。
// 五条规则：
//   ① 情绪 = 平静 → 永不抽（清空）
//   ② 情绪不变 → 保留；超过 refreshMin 分钟强制换一个
//   ③ 同大类变化 → sameClassProbability（默认 60%）换一个
//   ④ 跨大类    → 重抽 2 个全新
//   ⑤ 口吻为空  → 任何变化都补抽
// ============================================================================

/** 按权重抽一个键（权重不必和为 100） */
function pickWeighted(pool) {
  const total = pool.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of pool) { r -= w; if (r <= 0) return k; }
  return pool[0][0];
}

/**
 * 创建口吻抽签器（绑定一份数据 + 配置）。
 * @param {object} p
 * @param {object} p.data data/tones.json 的内容
 * @param {object} [p.dataEmotions] data/emotions.json 的内容（取 classes 判大类）
 * @param {object} [p.cfg] 概率覆盖
 * @returns {{decide:Function, render:Function}}
 */
export function createTonePicker({ data, dataEmotions, cfg = {} } = {}) {
  const ALL = data.all;
  const HINTS = data.hints;
  const POOLS = data.pools;
  const CONFLICTS = data.conflicts || [];
  const BINDINGS = data.bindings || [];
  const CLASSES = (dataEmotions && dataEmotions.classes) || {};

  const conflict = (a, b) => CONFLICTS.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const pickOne = (pool) => (pool.length ? pool[Math.floor(Math.random() * pool.length)] : null);
  const pickNew = (pool, existing) => pickOne(pool.filter((t) => !existing.includes(t) && !existing.some((k) => conflict(k, t))));

  /** 抽 count 个；matchProbability 决定「本情绪池」还是「全池反差」 */
  function drawFrom(pool, matchP, count) {
    const useMatch = Math.random() < matchP;
    const source = useMatch ? pool : ALL.filter((t) => t !== '平静');
    const tones = [];
    for (let i = 0; i < count; i += 1) {
      const t = pickNew(source, tones);
      if (!t) break;
      tones.push(t);
    }
    return { tones, mismatched: !useMatch };
  }

  /** 情绪强绑定：例如吃醋必须有占有欲。返回修正后的口吻数组。 */
  function bind(emotion, arr) {
    const rule = BINDINGS.find((b) => b.emotion === emotion);
    if (!rule) return arr;
    if (arr.includes(rule.tone)) return arr;
    if (arr.length >= 2) return [arr[0], rule.tone];
    return [...arr, rule.tone];
  }

  /**
   * 决定这一轮的口吻。
   * @param {object} p
   * @param {string} p.emotion 当前情绪（中文名，如 '亲近'）
   * @param {string} [p.prevEmotion] 上一轮情绪（中文名）
   * @param {string[]} [p.prevTones] 上一轮口吻
   * @param {number} [p.toneAt] 上次抽签时间戳（用于 refreshMin）
   * @param {number} [p.now]
   * @returns {{action:'keep'|'draw'|'clear', tones:string[], mismatched:boolean, reason:string}}
   */
  function decide({ emotion, prevEmotion = '', prevTones = [], toneAt = 0, now = Date.now() } = {}) {
    const sameClassP = Number(cfg.sameClassProbability ?? 0.6);
    const matchP = Number(cfg.matchProbability ?? 0.75);
    const refreshMin = Number(cfg.refreshMin ?? 30);
    const old = (prevTones || []).filter(Boolean);

    // ① 平静：永不抽
    if (!emotion || emotion === '平静') return { action: 'clear', tones: [], mismatched: false, reason: '情绪回到平静' };

    const pool = POOLS[emotion];
    if (!pool || !pool.length) return { action: old.length ? 'keep' : 'clear', tones: bind(emotion, old), mismatched: false, reason: '这个情绪没有候选' };

    const stale = toneAt && now - toneAt >= refreshMin * 60e3;

    // ② 情绪没变
    if (!prevEmotion || prevEmotion === emotion) {
      if (!old.length) {
        const d = drawFrom(pool, matchP, 2);
        return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '首次进入该情绪，抽 2 个' };
      }
      if (stale) {
        const kept = [old[old.length - 1]];
        const fresh = pickNew(pool.filter((t) => !kept.includes(t)), kept);
        return { action: 'draw', tones: bind(emotion, fresh ? [...kept, fresh] : kept), mismatched: false, reason: `情绪没变但超过 ${refreshMin} 分钟，换一个` };
      }
      return { action: 'keep', tones: bind(emotion, old), mismatched: false, reason: '情绪没变，保留口吻' };
    }

    // ③ 跨不跨大类
    const sameClass = CLASSES[prevEmotion] === CLASSES[emotion];

    if (!sameClass) {
      const d = drawFrom(pool, matchP, 2);
      return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '跨大类，重抽 2 个' };
    }

    if (!old.length) {
      const d = drawFrom(pool, matchP, 2);
      return { action: 'draw', ...d, tones: bind(emotion, d.tones), reason: '口吻为空，补抽' };
    }

    if (Math.random() >= sameClassP) {
      return { action: 'keep', tones: bind(emotion, old), mismatched: false, reason: `同类变化未抽中（${(sameClassP * 100).toFixed(0)}%）` };
    }
    const dropIdx = Math.floor(Math.random() * old.length);
    const kept = old.filter((_, i) => i !== dropIdx);
    const fresh = pickNew(pool.filter((t) => !kept.includes(t)), kept);
    return { action: 'draw', tones: bind(emotion, fresh ? [...kept, fresh] : kept), mismatched: false, reason: `同类变化，替换掉「${old[dropIdx]}」` };
  }

  /**
   * 生成注入文本（口吻行）。
   * @param {string[]} tones 口吻名数组
   * @param {object} [opt]
   * @param {string} [opt.note] 末尾提示，默认自带"这是状态提示…"
   * @returns {string} 空字符串表示不注入
   */
  const INTENSITY = {
    1: { lead: '轻轻带一点', extra: '几乎不用刻意，能感觉到就够了', particles: 1 },
    2: { lead: '带一点', extra: '能让人听出来，但别整段都在演', particles: 2 },
    3: { lead: '带着', extra: '**要让人明显感觉到**，一两处夸张点也没关系，但别整段都在演', particles: 3 },
    4: { lead: '明显带着', extra: '**要让人一眼看出来**，可以多带一点，别怕过', particles: 4 },
    5: { lead: '放开带着', extra: '**味道要重**，怎么明显怎么来，偶尔过一点也不收', particles: 5 },
  };

  function render(tones, opt = {}) {
    if (!tones || !tones.length) return '';
    const note = opt.note ?? '（这是状态提示，不用记、不用写进记忆；也别说出这是提示里的东西。）';
    const lv = Number(opt.intensity ?? cfg.intensity ?? 3);
    const it = INTENSITY[lv] || INTENSITY[3];
    const names = tones.map((x) => `「${x}」`).join('');
    const hints = tones.map((x) => `· ${x}：${HINTS[x] || '按这个味道说话'}`).join('\n');
    return `【口吻】这轮说话${it.lead}${names}的味道——${it.extra}：
${hints}
· 情绪写在脸上：用词、标点、语气都能外露，别只放在心里
· 语气词别堆：一句话里最多一个"呀/啊/吧/嘛"，整轮别超过${it.particles}处
` + note;
  }

  return { decide, render, pickWeighted };
}
