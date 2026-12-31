/**
 * Mentor Host tools: the only supported way for the model to mutate the
 * learner's mentor state. Nothing here writes to learner source files.
 */
import { mutateState, readState, nextId, nowIso, byId } from './store.js'
import { statusText, patternCounts } from './summary.js'
import { buildReviewGit, gitSummary } from './git.js'

const SEVERITIES = ['blocking', 'habit', 'polish']
const VERDICTS = ['pass', 'partial', 'fail']
const REVIEW_VERDICTS = ['pass', 'changes_requested', 'rejected']

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function need(value, message) {
  const text = clean(value)
  if (!text) throw new Error(message)
  return text
}

function positiveInt(value, field) {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${field} 必须是正数（分钟）。`)
  return Math.round(number)
}

function stringArray(value, field) {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw new Error(`${field} 必须是字符串数组。`)
  return value.map((item) => clean(item)).filter(Boolean)
}

function findUnitOrThrow(state, unitId) {
  const unit = byId(state.units, clean(unitId))
  if (!unit) throw new Error(`找不到单元 ${unitId}。用 mentor_status 查看现有单元 id。`)
  return unit
}

function findFindingOrThrow(state, findingId) {
  const finding = byId(state.findings, clean(findingId))
  if (!finding) throw new Error(`找不到标注 ${findingId}。用 mentor_status 查看未关闭的标注。`)
  return finding
}

function elapsedMinutes(startedAt) {
  const start = Date.parse(startedAt ?? '')
  if (!Number.isFinite(start)) return null
  return Math.max(1, Math.round((Date.now() - start) / 60000))
}

/** A learner's claim from the workbench: the finding stays open until the mentor re-checks it. */
export function claimFindingFixedInState(state, findingId, note = '') {
  const finding = findFindingOrThrow(state, findingId)
  if (finding.status !== 'open') throw new Error(`标注 ${finding.id} 已关闭（${finding.status}），不需要再提交复核。`)
  finding.learnerClaimedAt = nowIso()
  finding.learnerNote = clean(note)
  return finding
}

/** Shared by the mentor_review tool and the workbench HTTP action. */
export function resolveFindingInState(state, findingId, resolution = 'fixed', note = '') {
  const finding = findFindingOrThrow(state, findingId)
  const next = resolution === 'dismissed' ? 'dismissed' : 'fixed'
  if (finding.status !== 'open' && finding.status !== next) {
    throw new Error(`标注 ${finding.id} 当前是 ${finding.status}，不能再改为 ${next}。`)
  }
  finding.status = next
  finding.resolvedAt = nowIso()
  finding.resolutionNote = clean(note)
  return finding
}

const textSchema = { type: 'string' }

function textOutput() {
  return {
    schema: textSchema,
    render(_args, value) {
      return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
    },
  }
}

function mentorTool(ctx, name, description, parameters, run) {
  return {
    name,
    description,
    parameters,
    output: textOutput(),
    async execute(args, exec) {
      if (!exec || !exec.agent) throw new Error('带教工具只能在有用户会话的 agent 中调用。')
      const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
      const value = await run(args && typeof args === 'object' ? args : {}, cwd, exec)
      return typeof value === 'string' ? value : JSON.stringify(value)
    },
  }
}

export function registerMentorTools(ctx) {
  const definitions = buildDefinitions(ctx)
  const disposers = definitions.map((definition) => ctx.tools.register(definition))
  return () => {
    for (const dispose of disposers) dispose()
  }
}

function buildDefinitions(ctx) {
  const definitions = []

  definitions.push(mentorTool(ctx,
    'mentor_status',
    '读取当前项目的带教状态：项目规划、单元与进度、本地 Git 状态（分支、HEAD、上次审查基线后的待审提交、未提交改动）、未关闭的审查标注、重复错误、知识卡，以及建议的下一步。开始带教或不确定下一步时先调用它。',
    { type: 'object', properties: {}, additionalProperties: false },
    async (_args, cwd) => {
      const state = readState(cwd)
      return statusText(state, gitSummary(cwd, state))
    },
  ))

  definitions.push(mentorTool(ctx,
    'mentor_plan',
    '创建或更新项目规划：目标 goal、非目标 nonGoals、约束 constraints、完成定义 definitionOfDone 和项目名 name。首次规划必须给出 goal 与至少一条 definitionOfDone。只更新传入的字段。',
    {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: '项目名称，简短。' },
        goal: { type: 'string', description: '一句话说清项目要达成的结果。' },
        nonGoals: { type: 'array', items: { type: 'string' }, description: '明确不做的事（范围边界）。' },
        constraints: { type: 'array', items: { type: 'string' }, description: '技术栈、时间、运行环境等约束。' },
        definitionOfDone: { type: 'array', items: { type: 'string' }, description: '可检查的完成定义：别人如何确认项目真的完成了。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const first = state.project === null
      const project = first
        ? { name: '', goal: '', nonGoals: [], constraints: [], definitionOfDone: [], createdAt: nowIso(), updatedAt: nowIso() }
        : state.project
      if (args.name !== undefined) project.name = clean(args.name)
      if (args.goal !== undefined) project.goal = clean(args.goal)
      for (const key of ['nonGoals', 'constraints', 'definitionOfDone']) {
        const list = stringArray(args[key], key)
        if (list !== undefined) project[key] = list
      }
      if (!project.goal) throw new Error('mentor_plan 需要 goal：用一句话说清项目要达成的结果。')
      if (project.definitionOfDone.length === 0) {
        throw new Error('mentor_plan 首次规划需要至少一条可检查的完成定义 definitionOfDone。先和学员对齐「做到什么算完成」。')
      }
      if (project.definitionOfDone.length > 20) throw new Error('definitionOfDone 最多 20 条，请合并成可检查的条目。')
      project.updatedAt = nowIso()
      state.project = project
      return `已保存项目规划「${project.name || '未命名项目'}」：\n- 目标：${project.goal}\n- 完成定义：${project.definitionOfDone.map((item, index) => `${index + 1}) ${item}`).join('；')}\n- 非目标：${project.nonGoals.length ? project.nonGoals.join('；') : '（未填写）'}\n接下来用 mentor_unit 把项目拆成可独立验证的小单元（每个单元要有一条可验证的完成信号）。`
    }),
  ))

  definitions.push(mentorTool(ctx,
    'mentor_unit',
    '维护项目单元（同一时间只允许一个进行中）。action=add 添加单元（必须给 title 与可验证的 verification，可给 estimateMin 预估分钟）；start 开始单元；pause 暂停回 todo；update 修改 title/why/verification/estimateMin；complete 标记完成（必须给 evidence：跑了什么验证、结果如何）；reopen 重新打开。开始前先让学员自己估时。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['add', 'start', 'pause', 'update', 'complete', 'reopen'], description: '要执行的动作。' },
        unitId: { type: 'string', description: '单元 id，如 u1。除 add 外都需要。' },
        title: { type: 'string', description: 'add/update：一句话描述这个单元交付的可验证行为。' },
        why: { type: 'string', description: 'add/update：为什么这个单元重要（可选）。' },
        verification: { type: 'string', description: 'add/update：如何验证完成。例：运行 npm test 且 add.test.js 通过。' },
        estimateMin: { type: 'number', description: 'add/update：学员给出的预估分钟数。' },
        evidence: { type: 'string', description: 'complete：完成证据，例如测试输出、运行观察或改动摘要。' },
        actualMin: { type: 'number', description: 'complete：实际用时（分钟）。不填则按开始/完成时间自动估算。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const action = clean(args.action)
      if (action === 'add') {
        const title = need(args.title, 'mentor_unit action=add 需要 title。')
        const verification = need(args.verification, '每个单元都必须有可验证的完成信号：请提供 verification（要运行的测试、命令或可观察的行为）。')
        const estimateMin = args.estimateMin === undefined ? null : positiveInt(args.estimateMin, 'estimateMin')
        const unit = {
          id: nextId(state.units, 'u'),
          title,
          why: clean(args.why),
          verification,
          estimateMin,
          status: 'todo',
          evidence: '',
          actualMin: null,
          actualMinAuto: false,
          createdAt: nowIso(),
          startedAt: null,
          completedAt: null,
          assessment: null,
        }
        state.units.push(unit)
        return `已添加单元 ${unit.id}「${unit.title}」${estimateMin ? `（预估 ${estimateMin} 分钟）` : ''}。验证信号：${unit.verification}\n接着可以让学员确认估时，然后用 mentor_unit action=start 开始；同一时间只进行一个单元。`
      }

      const unit = findUnitOrThrow(state, args.unitId ?? '')
      if (action === 'start') {
        if (unit.status === 'done') throw new Error(`单元 ${unit.id} 已完成，若要返工先 action=reopen。`)
        const active = state.units.find((item) => item.status === 'in_progress' && item.id !== unit.id)
        if (active) throw new Error(`WIP 限制：${active.id}「${active.title}」正在进行中。先 complete 或 pause 它，再开始 ${unit.id}。`)
        unit.status = 'in_progress'
        if (!unit.startedAt) unit.startedAt = nowIso()
        return `单元 ${unit.id}「${unit.title}」已开始。验证信号：${unit.verification}${unit.estimateMin ? `；预估 ${unit.estimateMin} 分钟` : ''}。`
      }
      if (action === 'pause') {
        if (unit.status !== 'in_progress') throw new Error(`只有 in_progress 的单元可以暂停（${unit.id} 当前是 ${unit.status}）。`)
        unit.status = 'todo'
        return `单元 ${unit.id} 已暂停，回到 todo。`
      }
      if (action === 'update') {
        if (args.title !== undefined) unit.title = need(args.title, 'title 不能为空。')
        if (args.why !== undefined) unit.why = clean(args.why)
        if (args.verification !== undefined) unit.verification = need(args.verification, 'verification 不能为空。')
        if (args.estimateMin !== undefined) unit.estimateMin = positiveInt(args.estimateMin, 'estimateMin')
        return `已更新单元 ${unit.id}「${unit.title}」。`
      }
      if (action === 'complete') {
        if (unit.status !== 'in_progress') throw new Error(`只有 in_progress 的单元可以标记完成（${unit.id} 当前是 ${unit.status}）。`)
        const evidence = need(args.evidence, 'complete 需要 evidence：说明跑了什么验证、结果如何。没有证据的「做完了」不算完成。')
        unit.status = 'done'
        unit.evidence = evidence
        unit.completedAt = nowIso()
        if (args.actualMin !== undefined) {
          unit.actualMin = positiveInt(args.actualMin, 'actualMin')
          unit.actualMinAuto = false
        } else {
          const elapsed = elapsedMinutes(unit.startedAt)
          unit.actualMin = elapsed
          unit.actualMinAuto = elapsed !== null
        }
        return `单元 ${unit.id} 已标记完成${unit.actualMin ? `，实际${unit.actualMinAuto ? '约' : ''} ${unit.actualMin} 分钟` : ''}。\n证据：${evidence}\n注意：完成 ≠ 验收通过。接下来用 mentor_assess 对照验证信号与验收条件做评估。`
      }
      if (action === 'reopen') {
        const active = state.units.find((item) => item.status === 'in_progress' && item.id !== unit.id)
        if (active) throw new Error(`WIP 限制：先处理正在进行的 ${active.id}，再重新打开 ${unit.id}。`)
        if (unit.status !== 'done') throw new Error(`只有已完成的单元可以 reopen（${unit.id} 当前是 ${unit.status}）。`)
        unit.status = 'in_progress'
        unit.completedAt = null
        unit.assessment = null
        return `单元 ${unit.id} 已重新打开，回到 in_progress。`
      }
      throw new Error(`未知的 action：${action}。可用：add, start, pause, update, complete, reopen。`)
    }),
  ))

  definitions.push(mentorTool(ctx,
    'mentor_review',
    '代码审查会记录（不修改源码）。action=open 开启一场审查（可带 unitId、scope、note 学员自评、baseRef Git 起始提交）；打开时会自动记录本地 Git 快照：分支、HEAD、基线、提交列表与改动统计（首次默认从当前 HEAD 起；省略 baseRef 则用上次通过审查的基线）。action=add_finding 添加一条审查标注（title、observation 必填；可给 severity=blocking|habit|polish、path、line、snippet、why、question、suggestion、verify、pattern 错误模式名；标注会记下审查时的 commit）；action=resolve 标记某条标注 fixed 或 dismissed；action=close 给出结论 pass|changes_requested|rejected（有未关闭的 blocking 标注时禁止 pass；只有 pass 会把 Git 已审基线前移到本次 HEAD）。每次审查最多写 3–5 条标注。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['open', 'add_finding', 'resolve', 'close'], description: '要执行的动作。' },
        reviewId: { type: 'string', description: '审查会 id，如 r1。add_finding 省略时使用最新的未关闭审查。' },
        unitId: { type: 'string', description: 'open：这场审查针对的单元（可选）。' },
        scope: { type: 'string', description: 'open：审查范围，如文件列表或「本次改动/当前 diff」。' },
        baseRef: { type: 'string', description: 'open：可选。Git 审查的起始提交（ref 或 SHA，如 HEAD~2）。省略时用上次通过审查的基线；还没有基线时默认用当前 HEAD（此时提交区间为空，主要覆盖未提交改动）。' },
        title: { type: 'string', description: 'open：审查会标题；add_finding：一句话概括发现的问题。' },
        note: { type: 'string', description: 'open：学员自评摘要；resolve：处理说明。' },
        severity: { type: 'string', enum: SEVERITIES, description: 'add_finding：blocking 阻塞正确性/验收；habit 重复出现的坏习惯；polish 可读性或风格（不建议卡验收）。' },
        path: { type: 'string', description: 'add_finding：文件相对路径（可选，但建议填写）。' },
        line: { type: 'number', description: 'add_finding：起始行号（可选）。' },
        snippet: { type: 'string', description: 'add_finding：关键代码摘录（可选）。' },
        observation: { type: 'string', description: 'add_finding：你观察到了什么。' },
        why: { type: 'string', description: 'add_finding：为什么这是问题、会造成什么影响。' },
        question: { type: 'string', description: 'add_finding：在审查会上可以问学员的一个问题（可选）。' },
        suggestion: { type: 'string', description: 'add_finding：建议怎么改（可选；写在记录里，不要写进源码）。' },
        verify: { type: 'string', description: 'add_finding：学员怎么验证改好了。' },
        pattern: { type: 'string', description: 'add_finding：这条标注属于哪种可重复的错误模式，如「边界条件」。同名模式会累计出现次数。' },
        findingId: { type: 'string', description: 'resolve：要处理的标注 id，如 f1。' },
        resolution: { type: 'string', enum: ['fixed', 'dismissed'], description: 'resolve：fixed 表示复核后确认已修好；dismissed 表示有理由不采纳。' },
        verdict: { type: 'string', enum: REVIEW_VERDICTS, description: 'close：审查结论。pass 通过；changes_requested 修改后通过；rejected 不通过。' },
        summary: { type: 'string', description: 'close：审查会总结（可选）。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const action = clean(args.action)
      if (action === 'open') {
        const unitId = clean(args.unitId) || null
        if (unitId) findUnitOrThrow(state, unitId)
        const git = buildReviewGit(cwd, state, typeof args.baseRef === 'string' ? args.baseRef : undefined)
        const review = {
          id: nextId(state.reviews, 'r'),
          unitId,
          title: clean(args.title),
          scope: clean(args.scope),
          note: clean(args.note),
          requestedAt: nowIso(),
          closedAt: null,
          verdict: null,
          summary: '',
          git,
        }
        state.reviews.push(review)
        let gitNote = '\nGit：当前工作区不是 Git 仓库，跳过快照。'
        let diffHint = '读相关文件'
        if (git && git.headSha) {
          gitNote = `\nGit 快照：${git.branch ? `分支 ${git.branch}` : '分离 HEAD'} · ${git.baseShort}..${git.shortHead}（${git.commits.length} 个提交${git.commitsTruncated ? '+' : ''}，${git.files.length} 个文件${git.filesTruncated ? '+' : ''}）${git.dirtyCount ? ` · 工作区 ${git.dirtyCount} 个未提交改动` : ''}。`
          if (git.commits.length > 0) {
            diffHint = `先用 git diff ${git.baseShort}..${git.shortHead} 读提交改动，并用 git status / git diff 看未提交改动与相关文件`
          } else {
            diffHint = '提交区间为空（基线就是当前 HEAD）；先用 git status 与 git diff 读未提交改动和相关文件'
          }
        } else if (git) {
          gitNote = '\nGit：仓库尚无提交，只记录了工作区状态。'
        }
        return `已开启审查会 ${review.id}${unitId ? `（单元 ${unitId}）` : ''}。范围：${review.scope || '（未填写）'}。${gitNote}\n先请学员自评：改了什么、想达成什么、怎么验证过、哪里不确定。然后${diffHint}，再用 action=add_finding 逐条记录标注（最多 3–5 条，先 blocking 再习惯再风格）。只记录，不改学员源码。`
      }
      if (action === 'add_finding') {
        let review = args.reviewId ? byId(state.reviews, clean(args.reviewId)) : [...state.reviews].reverse().find((item) => !item.closedAt)
        if (!review) throw new Error('找不到审查会。先调用 mentor_review action="open"。')
        if (review.closedAt) throw new Error(`审查会 ${review.id} 已关闭，不能再添加标注；需要的话先开启新的一场。`)
        const title = need(args.title, 'add_finding 需要 title（一句话概括问题）。')
        const observation = need(args.observation, 'add_finding 需要 observation（你观察到了什么）。')
        const severity = clean(args.severity) || 'habit'
        if (!SEVERITIES.includes(severity)) throw new Error(`severity 只能是 ${SEVERITIES.join(' / ')}。`)
        const path = clean(args.path) || null
        let line = null
        if (args.line !== undefined && args.line !== null) {
          line = Number(args.line)
          if (!Number.isInteger(line) || line < 1) throw new Error('line 必须是大于 0 的整数（可省略）。')
        }
        const duplicate = state.findings.find((item) => item.reviewId === review.id && item.title === title
          && (item.path || null) === path && (item.line ?? null) === line)
        if (duplicate) return `同样的标注 ${duplicate.id} 已存在于审查 ${review.id}，没有重复添加。`
        const id = nextId(state.findings, 'f')
        const finding = {
          id, reviewId: review.id, unitId: review.unitId || null, title, severity, path, line,
          snippet: clean(args.snippet), observation,
          why: clean(args.why), question: clean(args.question),
          suggestion: clean(args.suggestion), verify: clean(args.verify),
          status: 'open', createdAt: nowIso(), resolvedAt: null, resolutionNote: '', patternId: null,
          learnerClaimedAt: null, learnerNote: '',
          commit: review.git?.headSha ?? null,
        }
        const patternName = clean(args.pattern).replace(/\s+/g, ' ')
        let pattern = null
        if (patternName) {
          pattern = state.patterns.find((item) => item.name.toLowerCase() === patternName.toLowerCase())
          if (!pattern) {
            pattern = { id: nextId(state.patterns, 'p'), name: patternName, description: '', occurrences: [], createdAt: nowIso() }
            state.patterns.push(pattern)
          }
          pattern.occurrences.push({ at: nowIso(), reviewId: review.id, findingId: id, context: title })
          finding.patternId = pattern.id
        }
        state.findings.push(finding)
        const where = path ? ` @ ${path}${line ? `:${line}` : ''}` : ''
        return `已记录标注 ${finding.id} [${severity}]「${title}」${where}。${pattern ? `\n已关联错误模式 ${pattern.id}「${pattern.name}」，累计出现 ${pattern.occurrences.length} 次。` : ''}\n这只是记录，不要把这个建议直接写进学员的源码；请让学员自己修改。`
      }
      if (action === 'resolve') {
        const finding = resolveFindingInState(state, args.findingId ?? '', args.resolution ?? 'fixed', args.note ?? '')
        return `标注 ${finding.id} 已标记为 ${finding.status}${finding.resolutionNote ? `（${finding.resolutionNote}）` : ''}。`
      }
      if (action === 'close') {
        const review = byId(state.reviews, clean(args.reviewId))
        if (!review) throw new Error(`找不到审查会 ${args.reviewId}。`)
        if (review.closedAt) return `审查会 ${review.id} 已结束（${review.verdict}）。`
        const verdict = clean(args.verdict)
        if (!REVIEW_VERDICTS.includes(verdict)) throw new Error(`close 需要 verdict：${REVIEW_VERDICTS.join(' / ')}。`)
        const blockers = state.findings.filter((item) => item.reviewId === review.id && item.severity === 'blocking' && item.status === 'open')
        if (verdict === 'pass' && blockers.length > 0) {
          throw new Error(`还有未关闭的阻塞标注：${blockers.map((item) => item.id).join('、')}。学员修复并复核后再给出 pass。`)
        }
        review.verdict = verdict
        review.summary = clean(args.summary)
        review.closedAt = nowIso()
        const openLeft = state.findings.filter((item) => item.reviewId === review.id && item.status === 'open').length
        const label = { pass: '通过', changes_requested: '修改后通过', rejected: '不通过' }[verdict]
        let baselineNote = ''
        if (verdict === 'pass' && review.git && typeof review.git.headSha === 'string' && review.git.headSha.length > 0) {
          const previous = state.git?.lastReviewedSha ?? null
          state.git = { ...(state.git || {}), lastReviewedSha: review.git.headSha, lastReviewedAt: review.closedAt }
          baselineNote = previous === review.git.headSha
            ? `\nGit 审查基线保持在 ${review.git.shortHead || review.git.headSha.slice(0, 7)}。`
            : `\nGit 审查基线已前移到 ${review.git.shortHead || review.git.headSha.slice(0, 7)}。`
        } else if (review.git && review.git.headSha) {
          baselineNote = '\n结论不是 pass，Git 审查基线没有前移。'
        }
        return `审查会 ${review.id} 已结束：${label}（${verdict}）。${review.summary ? `总结：${review.summary}。` : ''}${openLeft > 0 ? `仍有 ${openLeft} 条未关闭的非阻塞标注。` : '所有标注都已处理。'}\n接下来可以做单元验收（mentor_assess）或复盘。${baselineNote}`
      }
      throw new Error(`未知的 action：${action}。可用：open, add_finding, resolve, close。`)
    }),
  ))

  definitions.push(mentorTool(ctx,
    'mentor_assess',
    '记录一次单元验收评估：unitId、verdict（pass|partial|fail）、逐条 criteria（text 验收条件 + met 是否满足，可附 evidence）、总体 evidence 与 nextStep。pass 必须有非空证据，并且会令单元成为 done；partial/fail 会让单元回到 in_progress。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['unitId', 'verdict', 'criteria'],
      properties: {
        unitId: { type: 'string', description: '要验收的单元 id，如 u2。' },
        verdict: { type: 'string', enum: VERDICTS, description: 'pass 通过；partial 部分通过；fail 未通过。' },
        criteria: {
          type: 'array',
          description: '至少一条验收条件及其判定；应与单元的 verification 对应。',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['text', 'met'],
            properties: {
              text: { type: 'string', description: '一条具体、可检查的条件。' },
              met: { type: 'boolean', description: '是否满足。' },
              evidence: { type: 'string', description: '这条条件的证据（可选）。' },
            },
          },
        },
        evidence: { type: 'string', description: '总体证据：运行了什么、输出/观察是什么。pass 时必填。' },
        nextStep: { type: 'string', description: '给学员的一个明确下一步（可选）。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const unit = findUnitOrThrow(state, args.unitId ?? '')
      if (unit.status === 'todo') throw new Error(`单元 ${unit.id} 还是 todo。先开始或完成它，再来验收。`)
      const verdict = clean(args.verdict)
      if (!VERDICTS.includes(verdict)) throw new Error('verdict 只能是 pass / partial / fail。')
      if (!Array.isArray(args.criteria) || args.criteria.length === 0) {
        throw new Error('mentor_assess 需要至少一条 criteria：每条有 text 与 met（true/false），最好附上 evidence。')
      }
      const criteria = args.criteria.map((item, index) => {
        if (!item || typeof item !== 'object') throw new Error(`criteria[${index}] 必须是 { text, met } 对象。`)
        const text = need(item.text, `criteria[${index}].text 不能为空。`)
        if (typeof item.met !== 'boolean') throw new Error(`criteria[${index}].met 必须是 true 或 false。`)
        return { text, met: item.met, evidence: clean(item.evidence) }
      })
      const evidence = clean(args.evidence) || clean(unit.evidence)
      if (verdict === 'pass' && !evidence) throw new Error('判定 pass 需要 evidence：运行了什么验证、结果如何。请先拿到证据再做结论。')
      const assessment = {
        id: nextId(state.assessments, 'a'),
        unitId: unit.id,
        verdict,
        criteria,
        evidence,
        nextStep: clean(args.nextStep),
        at: nowIso(),
      }
      state.assessments.push(assessment)
      unit.assessment = { assessmentId: assessment.id, verdict, at: assessment.at }
      if (verdict === 'pass') {
        unit.status = 'done'
        unit.completedAt = unit.completedAt || assessment.at
        if (!unit.evidence) unit.evidence = evidence
        if (unit.actualMin == null) {
          const elapsed = elapsedMinutes(unit.startedAt)
          if (elapsed !== null) {
            unit.actualMin = elapsed
            unit.actualMinAuto = true
          }
        }
      } else {
        unit.status = 'in_progress'
        unit.completedAt = null
        if (!unit.evidence) unit.evidence = evidence
      }
      const unmet = criteria.filter((item) => !item.met)
      return `单元 ${unit.id}「${unit.title}」验收结果：${verdict}。\n${criteria.map((item) => `- [${item.met ? 'x' : ' '}] ${item.text}${item.evidence ? ` — ${item.evidence}` : ''}`).join('\n')}\n${unmet.length ? `未满足 ${unmet.length} 条；单元回到 in_progress，下一步：${assessment.nextStep || unmet[0].text}` : `全部满足。${assessment.nextStep ? `下一步：${assessment.nextStep}` : ''}`}${verdict === 'pass' ? '\n单元已通过验收。做一次简短复盘后可回到规划，开始下一个单元。' : ''}`
    }),
  ))

  definitions.push(mentorTool(ctx,
    'mentor_card',
    '知识卡：把学员的真实问答沉淀下来。action=add 新建（question 用学员原话，answer 是可直接使用的结论/操作步骤/参考代码；可给 example、why、verify、tags、source）；action=search 按关键词检索（学员重复提问或想复习时用）。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['add', 'search'], description: 'add 新建知识卡；search 检索。' },
        question: { type: 'string', description: 'add：学员的原问题。' },
        answer: { type: 'string', description: 'add：一句话结论 + 可执行的操作步骤或参考代码。' },
        example: { type: 'string', description: 'add：最小示例（可选）。' },
        why: { type: 'string', description: 'add：背后的原因（可选）。' },
        verify: { type: 'string', description: 'add：怎么验证/怎么用（可选）。' },
        tags: { type: 'array', items: { type: 'string' }, description: 'add：标签（可选）。' },
        source: { type: 'string', description: 'add：来源说明，如「2026-12-25 的会话」（可选）。' },
        query: { type: 'string', description: 'search：关键词（省略则列出最近的卡片）。' },
        limit: { type: 'number', description: 'search：最多返回多少张，默认 5，最多 20。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const action = clean(args.action)
      if (action === 'add') {
        const question = need(args.question, 'mentor_card add 需要 question（学员的原问题）。')
        const answer = need(args.answer, 'mentor_card add 需要 answer（结论 + 可执行答复）。')
        const normalized = question.replace(/\s+/g, ' ').toLowerCase()
        const existing = state.cards.find((card) => String(card.question).replace(/\s+/g, ' ').toLowerCase() === normalized)
        if (existing) throw new Error(`已有相同问题的知识卡 ${existing.id}「${existing.question}」。用 mentor_card action="search" 查看或补充，不要重复建卡。`)
        const card = {
          id: nextId(state.cards, 'c'),
          question,
          answer,
          example: clean(args.example),
          why: clean(args.why),
          verify: clean(args.verify),
          tags: (stringArray(args.tags, 'tags') || []).slice(0, 12),
          source: clean(args.source),
          createdAt: nowIso(),
        }
        state.cards.push(card)
        return `已沉淀知识卡 ${card.id}「${card.question}」。${card.tags.length ? `标签：${card.tags.join('、')}。` : ''}`
      }
      if (action === 'search') {
        const query = clean(args.query).toLowerCase()
        let limit = args.limit === undefined ? 5 : Math.floor(Number(args.limit))
        if (!Number.isFinite(limit) || limit < 1) limit = 5
        limit = Math.min(limit, 20)
        const items = state.cards.filter((card) => {
          if (!query) return true
          return [card.question, card.answer, card.example, card.why, card.verify, ...(card.tags || [])]
            .join(' ').toLowerCase().includes(query)
        }).slice(-limit).reverse()
        if (items.length === 0) return query ? `没有匹配「${query}」的知识卡。` : '还没有知识卡。学员提问后可以用 mentor_card action="add" 把值得复用的问答存下来。'
        return items.map((card) => {
          const parts = [`${card.id}｜问题：${card.question}`, `答：${card.answer}`]
          if (card.example) parts.push(`例：${card.example}`)
          if (card.why) parts.push(`为什么：${card.why}`)
          if (card.verify) parts.push(`验证：${card.verify}`)
          if (card.tags?.length) parts.push(`标签：${card.tags.join('、')}`)
          return parts.join('\n')
        }).join('\n\n')
      }
      throw new Error('mentor_card 的 action 只能是 add 或 search。')
    }),
  ))

  definitions.push(mentorTool(ctx,
    'mentor_pattern',
    '错误模式（会累计的同类错误）。action=record 记录一次出现：name 是错误模式名（如「边界条件」「空值判断」），可给 context 与 selfCaught（学员自己发现并纠正时为 true）；action=list 查看按次数排序的统计。审查标注带 pattern 时会自动累计，不需要重复 record。',
    {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: { type: 'string', enum: ['record', 'list'], description: 'record 记录一次；list 查看统计。' },
        name: { type: 'string', description: 'record：错误模式名。' },
        context: { type: 'string', description: 'record：这次出现的情境（可选）。' },
        selfCaught: { type: 'boolean', description: 'record：是否由学员自己发现并纠正（可选，默认 false）。' },
      },
    },
    async (args, cwd) => mutateState(cwd, (state) => {
      const action = clean(args.action)
      if (action === 'record') {
        const name = need(args.name, 'mentor_pattern record 需要 name（错误模式名）。').replace(/\s+/g, ' ')
        let pattern = state.patterns.find((item) => item.name.toLowerCase() === name.toLowerCase())
        if (!pattern) {
          pattern = { id: nextId(state.patterns, 'p'), name, description: '', occurrences: [], createdAt: nowIso() }
          state.patterns.push(pattern)
        }
        pattern.occurrences.push({ at: nowIso(), context: clean(args.context), selfCaught: args.selfCaught === true })
        const total = pattern.occurrences.length
        const hint = total >= 3 ? '\n这个模式已累计 3 次以上：下次审查与验收里重点提醒，并考虑安排一个小练习。' : ''
        return `已记录错误模式 ${pattern.id}「${pattern.name}」第 ${total} 次${args.selfCaught === true ? '（学员自己发现并纠正，记为正向信号）' : ''}。${hint}`
      }
      if (action === 'list') {
        const rows = patternCounts(state)
        if (rows.length === 0) return '还没有错误模式记录。'
        return rows.map((row) => `${row.id}｜${row.name} ×${row.count}${row.selfCaught ? `（其中自己发现 ${row.selfCaught} 次）` : ''}${row.lastAt ? `｜最近：${row.lastAt}` : ''}`).join('\n')
      }
      throw new Error('mentor_pattern 的 action 只能是 record 或 list。')
    }),
  ))

  return definitions
}
