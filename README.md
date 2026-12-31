# 带教导师（Mentor Bench）

给 DeepSeek Harness 的编码会话加一层「项目制导师」。学员写代码，导师管节奏、给建议、做标注；教与学的记录落在项目自己的 `.mentor/state.json` 里。**v0.2.0：加入本地 Git 感知。**

## 它做什么

- **规划项目**：目标、非目标、约束、可检查的完成定义（`mentor_plan`）。
- **拆分单元**：每个单元必须带可验证的完成信号（测试 / 命令 / 可观察行为）；同一时间只允许一个单元在进行中（`mentor_unit`）。
- **估时**：学员先估分钟数，完成时记录实际用时。
- **直接答疑**：学员问，导师直接给结论、操作步骤或参考代码，不反问设关卡。值得复用的问答存成**知识卡**（`mentor_card`），可以按关键词检索。
- **代码审查会**：学员选时机说「开始审查」。导师先听自评，再读改动、逐条写**审查标注**（位置、观察、为什么重要、建议、怎么验证）。标注只存在记录里，**不改源码**（`mentor_review`）。
- **验收评估**：逐条 criteria + 证据 + 下一步。`pass` 必须有证据；还有未关闭的 `blocking` 标注时不能给 `pass`（`mentor_assess`）。
- **错误模式**：带 `pattern` 的标注会按模式累计出现次数；同一模式达到 3 次时提示重点纠偏。学员自己发现并改掉的记为正向信号（`mentor_pattern`）。
- **本地 Git 感知（0.2）**：读当前工作区的分支、HEAD、提交与未提交改动；审查会打开时记下 Git 快照，审查通过才把「已审基线」前移。见下节。
- **工作台**：输入框下方的「带教」条显示项目 / 当前单元 / 进度，有未审提交时追加「N 个提交待审」。点「工作台」展开五个页签：概览、单元、审查、知识卡、错题本。概览显示 Git 区块（分支、HEAD、待审提交、未提交改动）；审查页的每条标注带审查时的 commit 快照，最近的审查会显示提交区间与文件统计；单元页可以展开最近一次验收的逐条条件与证据。审查页可以点「我已改好，标记待复核」：标注显示「待导师复核」，但仍是未关闭状态，要由导师复核后才关闭。

## 本地 Git 感知（v0.2）

- 纯本地、只读：只运行 `git rev-parse / status / log / diff --numstat / rev-list / cat-file` 查询；不 stage、不 commit、不 checkout、不 push、不改写历史，也不联网取远程数据。
- 工作区不是 Git 仓库时完全没有影响：`Git` 区块显示「不是 Git 仓库」，其余功能照常。
- **已审基线**：`state.git.lastReviewedSha` 记录上一次审查通过（`close verdict=pass`）时的 HEAD。之后 `mentor_status` / 系统提示 / 工作台会显示「上次已审到 xxx，之后有 N 个新提交待审」并列出提交标题。
- **打开审查**（`mentor_review action=open`）自动把以下内容写进这场审查（不可变快照）：分支、HEAD、基线、基线到 HEAD 的提交列表（最多 20 条）、`git diff --numstat baseline..HEAD` 的文件统计（最多 40 个）、工作区未提交改动数量及文件（最多 20 个）。
  - 默认基线 = 上次通过审查的 commit；没有基线时默认 = 当前 HEAD（此时提交区间为空，首审覆盖未提交改动）。
  - 可以传 `baseRef`（如 `HEAD~2` 或一个 commit SHA）指定起始提交；无效的 ref 会被拒绝，不会创建半成品审查。第一次审查就想覆盖已经提交的历史（比如刚写完的 3 个 commit），就在打开审查时传 `baseRef`，例如 `HEAD~3`。
- **只有 `close verdict=pass` 才前移基线**；`changes_requested` 或 `rejected` 不前移，下次打开仍从旧基线算起。
- 每条新标注会记下 `commit`（打开审查时的 HEAD），界面显示「Git 快照：xxxxxxx」；原来的 `path / line / snippet` 含义不变，位置仍可能漂移。
- `mentor_status` 的 Git 行还包含：当前分支 / 分离 HEAD、HEAD 短 SHA、尚无提交的空仓库、上次基线不在当前历史中（rebase / amend）的提示、工作区未提交改动文件。工作区改动统计会忽略插件自己的 `.mentor/`，不会把状态文件算成学员代码的未提交改动。
- 已知边界：不自动做内容哈希或重新定位；不监听 push / commit，没有 hooks；不会自动发起审查，仍然由学员说「开始审查」或调用工具；首次审查不会自动覆盖历史提交，需要审旧提交请传 `baseRef`。

## 怎么开始

对导师说：

- 「帮我规划这个项目：我想做一个命令行待办工具……」
- 「把这个项目拆成我能一步步做的单元，每个都要有验证办法」
- 「这里为什么报错？」——直接回答
- 「开始审查」——进入代码审查会；打开时自动记下 Git 快照
- 「开始验收」——对照验收条件逐条评估

或者输入 `/mentor` 查看当前带教状态、Git 状态与下一步。

## 工具一览

| 工具 | 作用 |
| --- | --- |
| `mentor_status` | 读取项目规划、单元进度、本地 Git 状态、未关闭标注、重复错误、知识卡与下一步建议 |
| `mentor_plan` | 创建或更新项目规划 |
| `mentor_unit` | add / start / pause / update / complete / reopen 单元（WIP=1） |
| `mentor_review` | open（带 Git 快照，可选 `baseRef`）/ add_finding / resolve / close 一场审查会 |
| `mentor_assess` | 记录一次带逐条 criteria 与证据的单元验收 |
| `mentor_card` | add / search 知识卡 |
| `mentor_pattern` | record / list 可累计的错误模式 |

导师模式的三条约定写在系统提示里：不静默改学员源码；被问就直接答；追问与纠偏只放在代码审查会。提示里还有一条 Git 规则：只用本地只读 Git 信息，Git 的提交 / 推送由学员做。

## 数据放在哪

每个工作区一份 `<workspace>/.mentor/state.json`（v2 schema），UTF-8、带缩进的普通 JSON，可以直接阅读、纳入版本控制或手工改。删除它等于重置这个项目的带教记录。`git` 字段保存已审基线与时间；`reviews[i].git` 保存那一场审查的不可变 Git 快照。

注意：`.mentor/state.json` 位于仓库内，`git add -A` 会把它一并提交；不想提交的话请把 `.mentor/` 加进 `.gitignore`。

工作台通过同源、需要登录授权的两个接口读写它（`/mentor-bench/state` 与 `/mentor-bench/action`）。状态不会发往外部服务；模型在系统提示里看到的只是精简后的当前状态摘要（现在含一行 Git 摘要）。

## 已知边界

- **不改源码是对话契约，不是强制拦截**：插件不会阻断 `write` / `edit` / `apply_patch`；它只规定模型默认不得改学员源码，并把建议写进聊天与标注。
- 只有本地 Git 感知：没有 GitHub / GitLab / PR / 远程仓库 / CI 集成，没有 webhook；不会自动运行测试或 lint。
- 审查只记录 path / line / 摘录 + 快照 commit，不做内容哈希与自动重新定位；文件改动后如位置漂移需要手动更新。
- 没有会话内嵌的审查卡片或定时复习；知识卡检索是简单的包含匹配。
- 没有跨项目汇总的学员画像，也没有自动打分；验收记录保存在 assessment 里。
- 工作台界面文案为中文；插件清单的标题与描述提供中英文。
- 没有做多选题 / 知识卡复习调度、提示梯度、每日站会、发布交接等扩展流程。

## 开发

- 纯 ESM JavaScript，无构建步骤、无第三方依赖（Git 通过系统 `git` 命令调用）。
- 宿主：`index.js`、`lib/store.js`（状态与队列）、`lib/tools.js`（七个工具）、`lib/summary.js`（状态文本）、`lib/prompt.js`（导师契约与状态摘要）、`lib/git.js`（本地 Git 快照与待审提交）。
- 客户端：`client.js`，通过 `window.__ModuleLoader__` 注册到 `conversation.composer.dock` 槽位。
- 测试：`test/mentor.test.mjs`、`test/git.test.mjs`（Node 内置测试器；git 测试会在临时目录里创建一次性仓库，用完删除）。

```text
node --test test/mentor.test.mjs test/git.test.mjs
```
