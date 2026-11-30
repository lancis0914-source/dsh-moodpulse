// ============================================================================
// index.mjs —— 包入口
// ----------------------------------------------------------------------------
// 常用：
//   import { createEngine } from 'mood-tone';
//   const engine = createEngine();
//   let state = engine.initialState();
//   const out = engine.tick(state, { text: '我喜欢你' });
//   // out.moodLine / out.toneLine 拼进你的 system prompt
//   state = out.state;
//
// 底层函数也导出，方便你自己组合（不用 engine 时的场景）。
// ============================================================================
export { createEngine } from './engine.mjs';
export { createTonePicker } from './tone.mjs';
export { createSignalLayer } from './signals.mjs';
export { stablePick, matchKeywords, inferByTime, decayMood, DEFAULT_KEYWORD_RULES } from './mood.mjs';
