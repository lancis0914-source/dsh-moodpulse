# dsh-moodpulse

> 情绪要看得见，主动要不像闹钟。

一个 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）插件，两个器官：

1. **情绪 + 口吻**：每条用户消息算出「此刻的心情 + 这一轮的腔调」，两行文本拼进
   system prompt。16 种心情带回落，38 种口吻带互斥表、强绑定和强度档。
2. **主动唤醒**：模型自己给未来的自己挂钟，到点把一句「处境」投回会话——
   不看键鼠、不要求你先安静，到点就说，说与不说由模型自己定。

```
你发一句话
   ↓
引擎 tick：关键词 > 概率信号 > 回落 > 时间，算出心情；按心情抽口吻
   ↓
【心情】……【口吻】…… 两行进 system prompt
   ↓
模型带着这个说话
```

```
模型说完话，想起「过一会儿该问问」
   ↓
nudge 工具挂一个钟（60 分钟后 / 明早八点）
   ↓
插件每 60 秒看一眼，到点投一句回会话：
「这会儿 14:30，你之前想过：『问问忙完没』。说与不说你自己定。」
```

## 为什么写它

本机原先挂的 emotion-state（账本式情绪引擎）在实际使用里「没感觉在运行」，
实测出三个病因，本插件逐一对症：

| 病因（emotion-state 实测） | 本插件的做法 |
|---|---|
| 注入的是「安静」：mood 钉在一个数，注入文本让模型「话短、别主动开口」 | 情绪每条消息都会动（关键词命中就变），口吻层明着告诉模型「要让人看出来」 |
| 注入频率低：一次变化只注一次，置信度不够直接不注 | 有情绪就注，平静才闭嘴；每种情绪 30–180 分钟必回落，不会卡死 |
| 主动唤醒从不触发：要求键鼠 idle ≥ 5 分钟才开口，人在电脑前就永远不说 | 钟只看时间，不看键鼠。到点就投 |

代价也明说：**没有关系账本**。不记 trust、不记吵架、不记 timeline——
情绪有来由（你刚说了什么），没根（你们过去的账）。鱼不记仇，也不记好。

## 装

本插件是标准 DSH bundle，零 npm 依赖：

1. 把仓库放到本地任意目录（别放进 DSH 的 profile 目录）
2. profile 的 `package.json` 两处：
   - `dependencies` 加 `"dsh-moodpulse": "link:<本目录>"`
   - `dsh.profile.bundles` 加 `"dsh-moodpulse"`
3. **如果原来挂着 emotion-state 或其他会往对话里注入心情的插件，先停掉**
   （两套情绪系统会给模型两份矛盾指令，见 mood-tone 上游文档第四节）
4. 重启 DSH

## 配置

可选：`~/.dsh/moodpulse/config.json`

```json
{
  "owner": "羽",
  "injectMaxAgeMin": 360,
  "nudgeRecallMin": 10
}
```

| 键 | 默认 | 说明 |
|---|---|---|
| `owner` | 羽 | 他怎么称呼（注入与投递回执里用） |
| `injectMaxAgeMin` | 360 | 情绪多久不注（分钟） |
| `nudgeRecallMin` | 10 | 主动投递后几分钟内，注入带一句「那是我自己说的」 |

情绪与口吻的规则在 `vendor/mood-tone/data/*.json`，改数值不用改代码
（键名不能改，改完跑 `node test/selfcheck.mjs`）。

## 机制

- **每条用户消息**：`agent/inbox/inserted` 事件，按 `source.kind` 过滤宿主注入与
  自我开口，正文交给引擎 `tick()`，状态存 `~/.dsh/moodpulse/state.json`。
- **注入**：`systemPrompt.context`，order 890。平静且无口吻返回空串（不每轮念平静）。
- **定时**：60 秒一拍做两件事——引擎 `decay()`（没人说话情绪也回落）、
  到点的钟取一条投递。
- **投递**：`agent.followup`，以 user 消息身份回下一轮（DSH 硬限制），文本尾带
  可见暗号 `⌁`，注入里同时带一句身份标记，防止模型对着自己那句自问自答。
- **挂钟**：`nudge` 工具，`schedule / list / clear`。状态 `nudges.json`，
  O_EXCL 锁、陈锁清理、拿锁后重读、tmp+rename 原子写，一拍最多投一条。

## 安全边界

- 零依赖，不联网，不调模型
- 不读环境变量，不派生子进程
- 写只落 `~/.dsh/moodpulse/`，路径固定，不收外部路径
- 所有钩子 try/catch，失败即放行：插件出任何错，聊天照常，只是没有情绪注入和投递
- 定时器固定 60 秒一拍，单拍工作量有界，无无界循环
- 已知代价：投递失败的条目已取走不重试；停机期间过期的钟补投一次；单机

## 自检

```bash
node test/selfcheck.mjs
```

覆盖引擎判定、回落、注入文本形状、投递措辞、store 的锁与原子性、工具全链。
全部通过退出码 0。

## 致谢与许可

- mood-tone v0.1.0（MIT）：情绪+口吻引擎，`vendor/mood-tone/`
  原样 vendor，未改一字。upstream 口吻层的设计（互斥/强绑定/强度档/语气词限量）
  是本插件「看得见」的一半。
- self-nudge v0.1.0（MIT）：挂钟设计，`src/nudge-store.js` 按其设计重写。
- 会话投递与注入挂载机制参考了 dsh-emotion-state 与 dsh-hippocampus 的实现方式
  （未复制代码）。

详见 [NOTICE.md](NOTICE.md)。本插件 MIT。
