/** Human-readable summaries shared by tools, the /mentor command, and the prompt. */

const trim = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

export function currentUnitOf(state) {
  return state.units.find((unit) => unit.status === 'in_progress') ?? null
}

export function nextUnitOf(state) {
  return state.units.find((unit) => unit.status === 'todo') ?? null
}

export function nextStepOf(state) {
  if (state.project === null) return '还没有项目规划：先和学员对齐目标与完成定义，再用 mentor_plan 记录。'
  if (state.units.length === 0) return '项目已规划，还没有单元：结合学员的时间预算拆出 2–5 个可独立验证的小单元。'
  const unclaimedBlocking = state.findings.filter((finding) => finding.status === 'open' && finding.severity === 'blocking' && !finding.learnerClaimedAt)
  if (unclaimedBlocking.length > 0) {
    return `还有 ${unclaimedBlocking.length} 条未关闭的阻塞标注（${unclaimedBlocking.map((f) => f.id).join('、')}），先处理它们。`
  }
  const claimed = state.findings.filter((finding) => finding.status === 'open' && finding.learnerClaimedAt)
  if (claimed.length > 0) {
    return `学员已标记「已改好」待复核（${claimed.map((f) => f.id).join('、')}）：检查当前代码并给出复核结论（mentor_review action="resolve" 或 "close"）。`
  }
  const active = currentUnitOf(state)
  if (active) return `推进当前单元 ${active.id}「${trim(active.title, 30)}」；学员说「开始审查」时开审查会。`
  const waiting = state.units.filter((unit) => unit.status === 'done' && unit.assessment?.verdict !== 'pass')
  if (waiting.length > 0) return `单元 ${waiting[0].id} 已标记完成但还没通过验收：运行 mentor_assess 对照验收条件检查。`
  const next = nextUnitOf(state)
  if (next) return `开始下一个单元 ${next.id}「${trim(next.title, 30)}」：先让学员自己定一个估时。`
  return '所有单元都已完成：做一次复盘（预估 vs 实际、重复错误），并和学员一起回到规划。'
}

export function patternCounts(state) {
  return [...state.patterns]
    .map((pattern) => ({
      id: pattern.id,
      name: pattern.name,
      count: Array.isArray(pattern.occurrences) ? pattern.occurrences.length : 0,
      selfCaught: Array.isArray(pattern.occurrences) ? pattern.occurrences.filter((o) => o?.selfCaught === true).length : 0,
      lastAt: Array.isArray(pattern.occurrences) && pattern.occurrences.length > 0
        ? pattern.occurrences[pattern.occurrences.length - 1].at
        : null,
    }))
    .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name)))
}

/** One short line for the system-prompt state block. */
export function gitPromptLine(git) {
  if (!git || git.isRepo !== true) return 'Git：当前工作区不是 Git 仓库（不启用 Git 感知）。'
  const parts = [`Git：${git.branch ? `分支 ${git.branch}` : '分离 HEAD'} · HEAD ${git.shortHead || '尚无提交'}`]
  if (git.lastReviewedSha) {
    if (git.baselineValid === false) parts.push(`上次审查基线 ${git.lastReviewedShort} 不在当前历史中`)
    else if (git.pendingCount > 0) parts.push(`上次已审到 ${git.lastReviewedShort}，之后有 ${git.pendingCount} 个提交待审`)
    else parts.push(`已审到 ${git.lastReviewedShort}`)
  } else parts.push('尚未建立审查基线')
  if (git.dirtyCount > 0) parts.push(`工作区 ${git.dirtyCount} 个文件有未提交改动`)
  return parts.join(' · ')
}

/** Multi-line Git block for mentor_status and /mentor. */
export function gitStatusLines(git) {
  if (!git || git.isRepo !== true) return ['Git：当前工作区不是 Git 仓库（不启用 Git 感知，带教其余功能可用）。']
  const lines = [`Git：${git.branch ? `分支 ${git.branch}` : '分离 HEAD'} · HEAD ${git.shortHead || '尚无提交'}`]
  if (git.lastReviewedSha) {
    if (git.baselineValid === false) {
      lines.push(`上次审查基线 ${git.lastReviewedShort} 不在当前历史中（可能被 rebase / amend 改写）；下次 open 时可以传 baseRef 重新指定。`)
    } else if (git.pendingCount > 0) {
      const listed = (git.commits || []).slice(0, 5).map((commit) => `${commit.short} ${trim(commit.subject, 60)}`).join('；')
      lines.push(`上次已审到 ${git.lastReviewedShort}；之后有 ${git.pendingCount} 个新提交待审${listed ? `：${listed}${git.commitsTruncated || git.pendingCount > 5 ? ' …' : ''}` : ''}`)
    } else {
      lines.push(`上次已审到 ${git.lastReviewedShort}，已包含 HEAD，没有新提交。`)
    }
  } else {
    lines.push('尚未建立审查基线；下一次 mentor_review open 默认以当前 HEAD 为基线（只覆盖未提交改动，除非传 baseRef 指定更早提交）。')
  }
  if (git.dirtyCount > 0) {
    const listed = (git.dirtyFiles || []).slice(0, 6).map((file) => typeof file === 'string' ? file : file.path).join('、')
    lines.push(`工作区有 ${git.dirtyCount} 个文件有未提交改动${listed ? `：${listed}${git.dirtyCount > 6 ? ' …' : ''}` : ''}。`)
  } else {
    lines.push('工作区干净（没有未提交改动）。')
  }
  return lines
}

export function statusText(state, git) {
  const lines = []
  if (state.project === null) {
    lines.push('带教状态：尚未规划项目。')
    lines.push(nextStepOf(state))
    lines.push('提示：对导师说「帮我规划这个项目」，或先用 mentor_plan 写入目标、非目标、约束与完成定义。')
    if (state.cards.length || state.patterns.length) {
      lines.push(`已有沉淀：知识卡 ${state.cards.length} 张，错误模式 ${state.patterns.length} 个。`)
    }
    if (git !== undefined) lines.push(...gitStatusLines(git))
    return lines.join('\n')
  }

  const project = state.project
  lines.push(`带教状态 · ${project.name || '未命名项目'}`)
  lines.push(`目标：${trim(project.goal, 300)}`)
  if (project.nonGoals.length) lines.push(`非目标：${project.nonGoals.map((item) => trim(item, 60)).join('；')}`)
  if (project.constraints.length) lines.push(`约束：${project.constraints.map((item) => trim(item, 60)).join('；')}`)
  if (project.definitionOfDone.length) {
    lines.push('完成定义：')
    project.definitionOfDone.forEach((item, index) => lines.push(`  ${index + 1}. ${trim(item, 200)}`))
  }

  if (git !== undefined) lines.push(...gitStatusLines(git))

  const done = state.units.filter((unit) => unit.status === 'done').length
  lines.push(`进度：${done}/${state.units.length} 个单元完成。`)

  if (state.units.length > 0) {
    lines.push('单元：')
    for (const unit of state.units) {
      const parts = [`[${unit.status}]`, `${unit.id} ${trim(unit.title, 80)}`]
      if (unit.estimateMin !== null && unit.estimateMin !== undefined) parts.push(`预估 ${unit.estimateMin} 分钟`)
      if (unit.actualMin !== null && unit.actualMin !== undefined) parts.push(`实际 ${unit.actualMin} 分钟`)
      if (unit.verification) parts.push(`验证：${trim(unit.verification, 100)}`)
      if (unit.assessment?.verdict) parts.push(`验收：${unit.assessment.verdict}`)
      lines.push(`  - ${parts.join('｜')}`)
      if (unit.evidence) lines.push(`      证据：${trim(unit.evidence, 200)}`)
    }
    const current = currentUnitOf(state)
    if (current) lines.push(`当前单元：${current.id}「${trim(current.title, 80)}」`)
  }

  const openReviews = state.reviews.filter((review) => !review.closedAt)
  if (openReviews.length) {
    lines.push(`未关闭的审查会：${openReviews.map((review) => `${review.id}${review.unitId ? `（${review.unitId}）` : ''}`).join('、')}`)
  }
  const openFindings = state.findings.filter((finding) => finding.status === 'open')
  if (openFindings.length) {
    lines.push('待处理标注：')
    for (const finding of openFindings) {
      const where = finding.path ? ` @ ${finding.path}${finding.line ? `:${finding.line}` : ''}` : ''
      const claimed = finding.learnerClaimedAt ? '（学员已提交修改，待复核）' : ''
      lines.push(`  - ${finding.id} [${finding.severity}] ${trim(finding.title, 80)}${where}${claimed}`)
    }
  }

  const patterns = patternCounts(state).filter((pattern) => pattern.count > 0)
  if (patterns.length) {
    lines.push(`重复错误：${patterns.map((pattern) => `${pattern.name} ×${pattern.count}`).join('；')}`)
  }
  if (state.cards.length) {
    lines.push(`知识卡（${state.cards.length} 张）：${state.cards.slice(0, 8).map((card) => `${card.id} ${trim(card.question, 30)}`).join('；')}${state.cards.length > 8 ? ' …' : ''}`)
  }
  lines.push(`下一步：${nextStepOf(state)}`)
  return lines.join('\n')
}

/** Compact state block appended to the system prompt; kept short on purpose. */
export function promptStateBlock(state, git) {
  if (state.project === null) {
    const base = '尚未开始：还没有项目规划。先和学员用几句话对齐目标、非目标、约束与完成定义，再用 mentor_plan 记录。'
    return git ? `${base}\n${gitPromptLine(git)}` : base
  }
  const project = state.project
  const parts = []
  parts.push(`项目：${project.name || '未命名项目'} — ${trim(project.goal, 160)}`)
  if (project.definitionOfDone.length) parts.push(`完成定义：${project.definitionOfDone.map((item) => trim(item, 80)).join('；')}`)
  const many = state.units.length
  const shown = state.units.slice(0, 8)
  parts.push(`单元（${state.units.filter((unit) => unit.status === 'done').length}/${many} 完成）：${shown.map((unit) => `${unit.id}[${unit.status}] ${trim(unit.title, 32)}`).join('；')}${many > shown.length ? '；…' : ''}`)
  const current = currentUnitOf(state)
  if (current) {
    parts.push(`当前单元：${current.id}「${trim(current.title, 50)}」；验证：${trim(current.verification, 100)}；预估 ${current.estimateMin ?? '未估'} 分钟`)
  }
  const claimed = state.findings.filter((finding) => finding.status === 'open' && finding.learnerClaimedAt)
  if (claimed.length) parts.push(`学员已标记「已改好」待你复核（仍为 open）：${claimed.slice(0, 5).map((finding) => `${finding.id} ${trim(finding.title, 40)}`).join('；')}`)
  const openBlocking = state.findings.filter((finding) => finding.status === 'open' && finding.severity === 'blocking' && !finding.learnerClaimedAt)
  if (openBlocking.length) parts.push(`未关闭的阻塞标注：${openBlocking.slice(0, 5).map((finding) => `${finding.id} ${trim(finding.title, 40)}`).join('；')}`)
  const patterns = patternCounts(state).filter((pattern) => pattern.count > 0).slice(0, 5)
  if (patterns.length) parts.push(`重复错误：${patterns.map((pattern) => `${pattern.name}×${pattern.count}`).join('；')}`)
  if (git) parts.push(gitPromptLine(git))
  parts.push(`下一步：${nextStepOf(state)}`)
  return parts.join('\n')
}
