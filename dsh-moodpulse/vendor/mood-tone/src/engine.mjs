// ============================================================================
// engine.mjs —— 把三层拼起来：情绪 + 口吻 + 信号；对外只暴露 createEngine
// ----------------------------------------------------------------------------
// 私聊（scope:'private'，默认）：
//   关键词 → 信号 → 回落 → 时间 → 抽口吻 → 生成提示词；返回新 state（要保存）
//
// 群聊（scope:'group'）：
//   ① **只读不写**：情绪永远用 state 里的（跟随私聊），本函数不改它
//   ② 放大只放强度：追加"可以表现得更明显"的提示
//   ③ 亲密只对用户：亲密口吻被过滤掉，也不提私聊的事
//   返回的 state 原样返回，调用方**不要**把它写回存储。
//
// 设计原则：引擎不碰 IO。读数据用 import，存状态由调用方负责。
// ============================================================================
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { stablePick, matchKeywords, inferByTime, decayMood } from './mood.mjs';
import { createTonePicker } from './tone.mjs';
import { createSignalLayer } from './signals.mjs';
import { renderGroupPrompt } from './group.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(HERE, '..', 'data');

/** 读一份数据；坏文件给明确报错（AI 安装时最容易卡在这） */
function loadJson(name) {
  const file = path.join(DATA_DIR, name);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`读取 ${file} 失败：${e.message}。请确认 data/${name} 存在且是合法 JSON。`);
  }
}

/**
 * 创建引擎。
 * @param {object} [opt]
 * @param {object} [opt.emotions] 覆盖 data/emotions.json
 * @param {object} [opt.tones] 覆盖 data/tones.json
 * @param {object} [opt.signals] 覆盖 data/signals.json
 * @param {object} [opt.cfg] 概率配置 { sameClassProbability, matchProbability, refreshMin }
 * @param {string} [opt.note] 注入行末尾的提示文案
 */
export function createEngine(opt = {}) {
  const emotions = { ...loadJson('emotions.json'), ...(opt.emotions || {}) };
  const tonesData = { ...loadJson('tones.json'), ...(opt.tones || {}) };
  const signalsData = { ...loadJson('signals.json'), ...(opt.signals || {}) };
  // 口吻强度：优先 data/intensity.json（用户/AI 可直接改），opt.cfg 可覆盖
  const intensityData = (() => { try { return loadJson('intensity.json'); } catch { return {}; } })();
  const cfg = {
    sameClassProbability: 0.6,
    matchProbability: 0.75,
    refreshMin: 30,
    intensity: Number(intensityData.default) || 3,
    intensityByEmotion: intensityData.byEmotion || {},
    ...(opt.cfg || {}),
  };
  const note = opt.note ?? '（这是状态提示，不用记、不用写进记忆；也别说出这是提示里的东西。）';

  // ---- 情绪大类：classes 的键是英文代码，口吻层按中文名比较，先转一份 ----
  const classesCn = {};
  for (const [code, cls] of Object.entries(emotions.classes || {})) classesCn[emotions.labels[code] || code] = cls;

  // ---- 私聊用的口吻层 ----
  const tonePicker = createTonePicker({ data: tonesData, dataEmotions: { classes: classesCn }, cfg });

  // ---- 群聊用的口吻层：把亲密口吻从池子里拿掉 ----
  const intimate = new Set(tonesData.intimateTones || []);
  const publicPool = tonesData.publicPool || ['咋呼', '玩梗', '夸张', '直球'];
  const publicPools = {};
  for (const [emotion, pool] of Object.entries(tonesData.pools || {})) {
    const filtered = pool.filter((t) => !intimate.has(t));
    publicPools[emotion] = filtered.length ? filtered : publicPool.slice();
  }
  const publicTonesData = {
    ...tonesData,
    pools: publicPools,
    all: (tonesData.all || []).filter((t) => !intimate.has(t)),
  };
  const groupTonePicker = createTonePicker({ data: publicTonesData, dataEmotions: { classes: classesCn }, cfg });

  // ---- 信号层（私聊才用；群聊不掷信号）----
  const allEmotionCodes = Object.keys(emotions.labels);
  const signalLayer = createSignalLayer({ data: { ...signalsData, allEmotions: allEmotionCodes } });

  const labelOf = (code) => emotions.labels[code] || code;
  const tendencyOf = (code) => emotions.tendency[code] || '';
  // 群聊版倾向：亲密感重的情绪换个说法，避免在公开场合说"黏"这种话
  const publicTendencyOf = (code) => (emotions.publicTendency && emotions.publicTendency[code]) || tendencyOf(code);

  /** 初始状态（每个会话一份） */
  function initialState() {
    return { emotion: 'content', at: Date.now(), reason: '', tones: [], toneAt: 0, lastUserAt: 0, fired: {} };
  }

  /** 只做回落（后台定时器用；群聊不要调用） */
  function decay(state, now = Date.now()) {
    const next = { ...state };
    const target = decayMood(state, emotions.decay, now);
    if (target && target !== state.emotion) {
      next.emotion = target;
      next.at = now;
      next.reason = '自行回落';
      next.tones = [];
    }
    return next;
  }

  /**
   * 处理一条消息。
   * @param {object} state 私聊状态（群聊时传"用户的私聊状态"）
   * @param {object} input
   * @param {string} input.text 这段话
   * @param {'private'|'group'} [input.scope] 场景，默认 private
   * @param {string[]} [input.recentTexts] 最近几条（群聊请只传同一个人的）
   * @param {number} [input.gapHours] 距上次该说话的小时数
   * @param {object} [input.flags] 布尔标记（watchedRecently / wroteNoteRecently）
   * @param {number} [input.now]
   * @returns {{emotion,label,reason,tones,moodLine,toneLine,state,scope}}
   */
  function tick(state, input = {}) {
    const scope = input.scope === 'group' ? 'group' : 'private';
    const now = Number(input.now ?? Date.now());
    const label = labelOf(state.emotion || 'content');

    // ================= 群聊：只读 + 放大 + 屏蔽亲密 =================
    if (scope === 'group') {
      // 上一轮如果是私聊抽的亲密口吻，不能带进群：先过滤
      const prevPublic = (state.tones || []).filter((t) => !intimate.has(t));
      const tone = groupTonePicker.decide({
        emotion: label,
        prevEmotion: label,
        prevTones: prevPublic,
        toneAt: Number(state.toneAt) || 0,
        now,
      });
      const moodLine = `【心情】${label}——${publicTendencyOf(state.emotion)}。${note}`;
      const toneLine = groupTonePicker.render(tone.action === 'clear' ? [] : tone.tones, { note });
      return {
        scope,
        emotion: state.emotion,
        label,
        reason: state.reason || '',
        tones: tone.action === 'clear' ? [] : tone.tones,
        moodLine,
        toneLine,
        prompt: renderGroupPrompt(moodLine, toneLine),
        // 群聊不写状态：原样返回，调用方不要存
        state,
      };
    }

    // ================= 私聊：完整链路 =================
    const gapHours = Number(input.gapHours ?? (state.lastUserAt ? (now - state.lastUserAt) / 3600000 : 24));
    const text = String(input.text || '');
    const recentTexts = input.recentTexts || (text ? [text] : []);

    const prevEmotion = state.emotion || 'content';
    const keyword = matchKeywords(text);
    const signal = signalLayer.infer({ text, recentTexts, gapHours, flags: input.flags || {}, fired: state.fired || {}, now });
    const decayed = decayMood(state, emotions.decay, now);

    // 优先级：关键词 > 信号 > 回落 > 时间
    let emotion; let reason = '';
    if (keyword) { emotion = keyword.emotion; reason = keyword.reason; }
    else if (signal) { emotion = signal.emotion; reason = signal.reason; }
    else if (decayed && decayed !== prevEmotion) { emotion = decayed; reason = '自行回落'; }
    else { const byTime = inferByTime({ now, gapHours }); emotion = byTime.emotion; reason = byTime.reason; }

    const moodLabel = labelOf(emotion);
    const tone = tonePicker.decide({
      emotion: moodLabel,
      prevEmotion: labelOf(prevEmotion),
      prevTones: state.tones || [],
      toneAt: Number(state.toneAt) || 0,
      now,
    });

    const fired = { ...(state.fired || {}) };
    if (signal?.signal) fired[signal.signal] = now;

    const nextState = {
      ...state,
      emotion,
      at: emotion !== prevEmotion ? now : Number(state.at) || now,
      reason,
      tones: tone.action === 'clear' ? [] : tone.tones,
      toneAt: tone.action === 'draw' ? now : Number(state.toneAt) || now,
      lastUserAt: now,
      fired,
    };

    const moodLine = `【心情】${moodLabel}——${tendencyOf(emotion)}。${note}`;
    const intensity = cfg.intensityByEmotion?.[moodLabel] ?? cfg.intensity;
    const toneLine = tonePicker.render(nextState.tones, { note, intensity });

    return {
      scope,
      emotion,
      label: moodLabel,
      reason,
      tones: nextState.tones,
      moodLine,
      toneLine,
      prompt: [moodLine, toneLine].filter(Boolean).join('\n'),
      state: nextState,
    };
  }

  return {
    initialState,
    tick,
    decay,
    decideTones: tonePicker.decide,
    renderTone: tonePicker.render,
    labelOf,
    tendencyOf,
    data: { emotions, tones: tonesData, signals: signalsData, cfg },
  };
}
