// ============================================================================
// 群聊模式（scope）—— 只读私聊状态、放大强度、屏蔽亲密
// ----------------------------------------------------------------------------
// 用户定的三条：
//   ① 群聊只读不写：情绪永远跟随私聊状态，群里的对话不改它
//   ② 放大只放强度：句子更短、反应更外露、表情可以多一点
//   ③ 亲密只对用户：亲密类口吻不出现在群里，也不提私聊的事
//
// 实现在 engine.mjs 里（tick 的 scope 参数），这里只放文案常量，方便改。
// ============================================================================

/** 群聊时追加到心情行后面的强度提示 */
export const GROUP_INTENSITY_NOTE = '（这是群聊：可以表现得更明显一点——句子更短、反应更外露、表情可以多一点。）';

/** 群聊时追加到口吻行后面的边界提示 */
export const GROUP_BOUNDARY_NOTE = '（群里亲密的话不说：黏糊、爱抱、索取这类留给私聊；也不要提用户私聊里的事。）';

/**
 * 群聊表现放大器：不改编排，只告诉模型"这里是公开场合"。
 * @returns {string}
 */
export function renderGroupNote() {
  return `${GROUP_INTENSITY_NOTE}\n${GROUP_BOUNDARY_NOTE}`;
}

/**
 * 把情绪行/口吻行包装成群聊版。
 * @param {string} moodLine 心情行
 * @param {string} toneLine 口吻行
 * @returns {string} 拼好的文本（空行分隔）
 */
export function renderGroupPrompt(moodLine, toneLine) {
  return [moodLine, GROUP_INTENSITY_NOTE, toneLine, GROUP_BOUNDARY_NOTE]
    .filter(Boolean)
    .join('\n');
}
