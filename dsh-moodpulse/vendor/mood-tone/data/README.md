# data/ 说明

三个 JSON，引擎启动时读取。**改数值可以，改键名会炸。**

## emotions.json

| 字段 | 含义 | 注意 |
|---|---|---|
| `labels` | 情绪英文代码 → 中文名 | 中文名必须和 `tones.json` 的 `pools` 键一致 |
| `tendency` | 每种情绪一句"倾向" | 写倾向不写台词，否则模型会照念 |
| `decay` | 到期回落 `code: [目标, 毫秒]` | 没列进来的不会自动回落 |
| `classes` | 大类 `warm/cold/hot/mid` | 决定口吻"跨类重抽"还是"同类换一个" |
| `disableable` | 允许接入方关掉的情绪 | 目前只有 `hungry`（饿）|

## tones.json

| 字段 | 含义 |
|---|---|
| `all` | 全部口吻名（**必须包含 pools 里出现的所有名字**）|
| `hints` | 每个口吻一句"做法描述"（不写台词）|
| `pools` | 键=中文情绪名，值=该情绪能抽的口吻 |
| `conflicts` | 不能同时出现的组合（抽到会跳过）|
| `bindings` | 情绪强绑定，如吃醋必须有占有欲 |

**加一个口吻要同时改三处**：`all`、`hints`、至少一个 `pools`。

## signals.json

| 字段 | 含义 |
|---|---|
| `cooldownMs` | 同一信号冷却时间 |
| `rules[].when` | 触发条件：`minGapHours` / `pattern` / `shortStreak`+`maxLen` / `flag` |
| `rules[].chance` | 触发概率 |
| `rules[].outcomes` | 命中后按权重抽情绪；`content` 表示"不变" |
| `rules[].random` | true = 等概率随机一个情绪（不看 outcomes）|

`flag` 是接入方自己传的布尔值（例如 `watchedRecently`、`wroteNoteRecently`）——引擎不猜，只信你传的。

## 改完怎么验证

```bash
node doctor.mjs
node test/probability.mjs
```

第二个会抽样跑概率，能发现"某个池子空了""概率写错了"这类问题。

## intensity.json

口吻强度。`default` 是默认档（1~5），`byEmotion` 按情绪覆盖（键是中文情绪名）。

| 档 | 效果 |
|---|---|
| 1 | 轻轻带一点，几乎察觉不到 |
| 2 | 带一点，能听出来 |
| 3 | 带着，明显但不夸张 |
| 4 | 明显带着，一眼看出来 |
| 5 | 放开带着，味道重、偶尔过也不收 |

## keywords.json

情绪判定关键词。每条：`emotion`（英文代码）、`pattern`（命中就判这个情绪）、`skipIf`（命中则跳过，用来排除"不累/不困"这类否定说法）、`reason`（写进日志的原因）。

顺序就是优先级，越靠前越先判。
