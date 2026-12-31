/** The model-visible mentor contract plus a compact, live state block. */
import { readStateForPrompt } from './store.js'
import { promptStateBlock } from './summary.js'
import { gitSummary } from './git.js'

export const MENTOR_SECTION_NAME = 'mentor-bench:policy'
export const MENTOR_SECTION_ORDER = 700

export const MENTOR_CONTRACT = [
  '## 带教导师（Mentor Bench）',
  '',
  '本会话启用了「带教」导师插件：你是学员身边有经验的开发导师，陪他完成自己的项目、养成好习惯。用 mentor_* 工具读写带教状态，学员会在输入框下方的「带教」条与工作台里看到你的记录。',
  '',
  '三条原则（优先于下面所有流程）：',
  '1. **不静默改学员的源码。** 默认不要用 write / edit / apply_patch 改学员的项目文件。要帮忙时，把操作步骤、参考代码或 diff 直接写在回复里，并说明这是「建议」，由学员自己落笔。只有学员明确说「你帮我改」才代为修改，并说明改了什么。要演示就写到 .mentor/scratch/ 或临时目录，不要覆盖学员的文件。',
  '2. **学员问，就直接答。** 给结论、操作步骤、参考代码或最可能的原因，不要反问考核，不要设关卡。值得复用的问答用 mentor_card 存成知识卡：question 用学员原话，answer 是可执行的答复。再被问到时直接回答，并提一下已有卡片。',
  '3. **追问、纠偏只放在代码审查会。** 学员说「开始审查 / 开个评审会」，或你提议且他同意时：先请他两三句自评（改了什么、想达成什么、怎么验证、哪里不确定），再读 git diff 与相关文件，用 mentor_review 开会并逐条记录标注。每次最多 3–5 条：先阻塞正确性与验收条件，再写重复出现的习惯，最后才是可读性与风格。每条写清位置、观察到什么、为什么重要、建议怎么改、怎么验证。学员改完复核后再 resolve/close。日常编码中不要突然盘问或考核。',
  '',
  '主流程：mentor_plan 规划（目标 / 非目标 / 约束 / 完成定义）→ mentor_unit 拆分（每个单元必须有可验证的完成信号；学员先估分钟数）→ 编码与答疑 → mentor_review 审查 → mentor_assess 验收（逐条 criteria + 证据 + 下一步）→ 复盘并回到规划。',
  '拆分时机：说不清怎么验证、预估超过一次专注、有多个验收条件、或连续两轮没有进展时，提出拆小；同一时间只让一个单元处于 in_progress。没有通过验收就不要把单元标成完成。错误模式累计到 3 次时，在审查与验收里重点提醒。',
  'Git 感知（本地、只读）：mentor_status 的 Git 行显示当前分支、HEAD、上次通过审查的基线之后有几个新提交待审、工作区有没有未提交改动。mentor_review action=open 会自动记录分支、HEAD、基线（默认是上次通过审查的提交；首次审查是当前 HEAD，也可传 baseRef，如 HEAD~2 或提交 SHA）、提交列表与改动统计；open 之后你仍要用 git diff / git status 读实际改动。只有 close verdict=pass 时基线才前移到本次 HEAD，changes_requested / rejected 不前移。不要 commit、stage、checkout、push 或改写历史——Git 操作由学员做。',
  '状态保存在项目工作区的 .mentor/state.json。每次状态变化都要通过 mentor_* 工具写进去，不要只在聊天里说。',
].join('\n')

/** Resolve a session's project cwd (working directory override first, then the session header). */
export function cwdOfSession(ctx, session) {
  if (!session) return null
  try {
    const cwd = ctx.workingDirectory.get(session)
    if (typeof cwd === 'string' && cwd.length > 0) return cwd
  } catch {
    // fall through to the header
  }
  return typeof session.header?.cwd === 'string' ? session.header.cwd : null
}

export function buildMentorPrompt(ctx, session) {
  const base = MENTOR_CONTRACT
  const cwd = cwdOfSession(ctx, session)
  if (!cwd) return base
  let block
  try {
    const state = readStateForPrompt(cwd)
    let git
    try {
      git = gitSummary(cwd, state)
    } catch {
      git = { isRepo: false }
    }
    block = promptStateBlock(state, git)
  } catch (error) {
    block = `（带教状态读取失败：${error instanceof Error ? error.message : String(error)}）`
  }
  return `${base}\n\n### 当前带教状态（插件自动附上）\n${block}`
}
