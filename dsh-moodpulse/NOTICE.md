# NOTICE

本仓库包含第三方代码与设计，均按 MIT 许可发布：

## mood-tone（vendor/mood-tone/）

- 来源：mood-tone v0.1.0（Emotion + tone scheduler for LLM chat agents）
- 许可：MIT（见 vendor/mood-tone/LICENSE）
- 使用方式：`src/` 与 `data/` 原样 vendor，未做修改。引擎由 `src/index.js` import。
- 上游声明：引擎为纯函数库，零依赖，不联网，不调模型。

## self-nudge（设计来源）

- 来源：self-nudge v0.1.0（自己给未来挂一个钟）
- 许可：MIT（Copyright (c) 2026 self-nudge contributors）
- 使用方式：`src/nudge-store.js` 按其设计**重写**（未复制代码）：O_EXCL 锁、陈锁清理、
  拿锁后重读、tmp+rename 原子写、一拍最多投一条、先写回再投递。
- 投递措辞（「这会儿 hhmm，你之前想过：…」）沿用其 README 提出的「给处境不给台词」原则。

## 机制出处

- 会话投递（followup + ⌁ 暗号）、inbox 监听过滤、systemPrompt 注入挂载：
  参考本机在跑的 dsh-emotion-state 0.10.1 的实现方式（未复制其代码）。
- 工具注册形状：参考 dsh-hippocampus 的 tools.register 用法（未复制其代码）。
