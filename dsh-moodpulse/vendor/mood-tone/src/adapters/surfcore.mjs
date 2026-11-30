// ============================================================================
// adapters/surfcore.mjs —— 让 surfcore 的 bridge.js 直接吃这个包
// ----------------------------------------------------------------------------
// bridge.js 原来 import 的是 './tone.js' 和 './emotion-signals.js'，
// 这里提供**同名同签名**的导出，所以接线只需要改一行 import 路径。
//
// 参数与线上保持一致（用户要求"参数按我原来的来定"）：
//   matchProbability 0.75（反差 25%）、sameClassProbability 0.6、refreshMin 30
//   信号：随机 12% / 提到别人 55% / 连续短句 55% / 久别 60% / 看完片 70% / 写完成长 65%
//   冷却 10 分钟；口吻池与强绑定（吃醋→占有欲）与线上一致
// ============================================================================
import { createEngine } from '../index.mjs';
import { createTonePicker } from '../tone.mjs';
import { createSignalLayer } from '../signals.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(HERE, '..', '..', 'data');
// 注意：这个文件是给 surfcore 用的适配器；因为 vendor/mood-tone 是 junction，
// Node 会把 import.meta.url 解析成 E 盘真实路径，所以 config 路径必须写死（或读环境变量）。
const BRIDGE_CONFIG = process.env.SURFCORE_CONFIG || path.join(process.env.USERPROFILE || process.env.HOME || '.', 'surfcore', 'config.json');
const readJson = (n) => JSON.parse(readFileSync(path.join(DATA_DIR, n), 'utf8'));

const emotions = readJson('emotions.json');
const tonesData = readJson('tones.json');
const signalsData = readJson('signals.json');

// 情绪：英文代码 → 中文名（包内部一律用中文做键）
const classesCn = {};
for (const [code, cls] of Object.entries(emotions.classes || {})) classesCn[emotions.labels[code] || code] = cls;

// 线上参数（和她 config.json 一致）
const CFG = { matchProbability: 0.75, sameClassProbability: 0.6, refreshMin: 30 };
const tonePicker = createTonePicker({ data: tonesData, dataEmotions: { classes: classesCn }, cfg: CFG });

// 信号层：包里的 id 和 bridge 里的 signal 名不一样，做一层映射
const SIGNAL_TO_LOCAL = {
  randomOpener: 'random',
  mentionsOthers: 'jealous',
  shortReplies: 'short',
  longGap: 'gap',
  watchRecent: 'watch',
  noteRecent: 'growth',
};
const LOCAL_TO_SIGNAL = Object.fromEntries(Object.entries(SIGNAL_TO_LOCAL).map(([a, b]) => [b, a]));
const signalLayer = createSignalLayer({ data: signalsData });

// 口吻强度 1~5：控制"要演多明显"和"语气词能堆几个"
// 配置在 bridge config：socialV2.mood.tone.intensity（默认 3）
const INTENSITY_TABLE = {
  1: { lead: '轻轻带一点', extra: '几乎不用刻意，能感觉到就够了', particles: 1 },
  2: { lead: '带一点', extra: '能让人听出来，但别整段都在演', particles: 2 },
  3: { lead: '带着', extra: '**要让人明显感觉到**，一两处夸张点也没关系，但别整段都在演', particles: 3 },
  4: { lead: '明显带着', extra: '**要让人一眼看出来**，可以多带一点，别怕过', particles: 4 },
  5: { lead: '放开带着', extra: '**味道要重**，怎么明显怎么来，偶尔过一点也不收', particles: 5 },
};
function intensityOf(emotionLabel = '') {
  try {
    const cfg = JSON.parse(fs.readFileSync(BRIDGE_CONFIG, 'utf8'));
    const tone = cfg?.socialV2?.mood?.tone || {};
    // 优先级：该情绪的单独设置 > 默认档 > 3
    const byEmotion = tone.intensityByEmotion || {};
    const own = Number(byEmotion[emotionLabel]);
    if (Number.isFinite(own) && own >= 1 && own <= 5) return Math.round(own);
    const n = Number(tone.intensity);
    return Number.isFinite(n) && n >= 1 && n <= 5 ? Math.round(n) : 3;
  } catch { return 3; }
}

const NOTE = '（这是状态提示，不用记、不用写进记忆或成长层；也别说出这是提示里的东西。）';

/**
 * 兼容 bridge.js 的 decideTones 签名。
 * @param {object} p 与 tone.js 完全一致：{emotion, prevEmotion, prevTones, toneAt, now, cfg}
 */
export function decideTones({ emotion, prevEmotion = '', prevTones = [], toneAt = 0, now = Date.now(), cfg = {} } = {}) {
  return tonePicker.decide({
    emotion,
    prevEmotion,
    prevTones,
    toneAt,
    now,
    cfg: { ...CFG, ...(cfg || {}) }, // 桥接 config 里的概率优先
  });
}

/** 兼容 bridge.js 的 moodInjectLine */
export function moodInjectLine(label, tendency) {
  return `【心情】${label}——${tendency}。${NOTE}`;
}

/** 兼容 bridge.js 的 toneInjectLine（文案与线上逐字一致） */
export function toneInjectLine(tones, opt = {}) {
  if (!tones || !tones.length) return '';
  const lv = intensityOf(opt.emotion || '');
  const t = INTENSITY_TABLE[lv] || INTENSITY_TABLE[3];
  const names = tones.map((x) => `「${x}」`).join('');
  const hintLines = tones.map((x) => `· ${x}：${tonesData.hints[x] || '按这个味道说话'}`).join('\n');
  return `【口吻】这轮说话${t.lead}${names}的味道——${t.extra}：
${hintLines}
· 情绪写在脸上：用词、标点、语气都能外露，别只放在心里
· 语气词别堆："呀/啊/吧/嘛/啦"整轮最多${t.particles}处，一句最多一个，别当标点用
${NOTE}`;
}

/** 兼容 bridge.js 的 revokeLine */
export function revokeLine() {
  return '（上一次那点口吻已经过去了，这次照你平时说话的样子来。）';
}

/**
 * 兼容 bridge.js 的 inferSignalEmotion：
 * bridge 传的是"多少分钟前"，包里用布尔 flag，这里做换算。
 */
export function inferSignalEmotion({ text = '', recentOwnerTexts = [], gapHours = 0, growthAgeMin = 9999, watchAgeMin = 9999, fired = {}, now = Date.now() } = {}) {
  // 冷却键：bridge 的 fired 用短名，包里用长名
  const firedLong = {};
  for (const [local, at] of Object.entries(fired || {})) {
    const longName = LOCAL_TO_SIGNAL[local];
    if (longName) firedLong[longName] = at;
  }
  const r = signalLayer.infer({
    text,
    recentTexts: recentOwnerTexts,
    gapHours,
    flags: { watchedRecently: watchAgeMin <= 120, wroteNoteRecently: growthAgeMin <= 120 },
    fired: firedLong,
    now,
  });
  if (!r) return null;
  return {
    emotion: r.emotion,
    reason: r.reason,
    signal: SIGNAL_TO_LOCAL[r.signal] || r.signal,
  };
}
