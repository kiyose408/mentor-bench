window.__ModuleLoader__.load({
  id: '@local/mentor-bench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useState } = React

    const STATUS_LABEL = { todo: '待做', in_progress: '进行中', done: '已完成' }
    const VERDICT_LABEL = { pass: '通过', partial: '部分通过', fail: '未通过', changes_requested: '修改后通过', rejected: '不通过' }
    const SEVERITY_LABEL = { blocking: '阻塞', habit: '习惯', polish: '打磨' }
    const SEVERITY_TONE = { blocking: 'danger', habit: 'warn', polish: 'idle' }

    function describeError(failure) {
      const raw = failure && failure.message ? failure.message : String(failure)
      if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(raw)) return '无法连接本地服务，请稍后再试。'
      return raw
    }

    const CSS = `
.mbx-root { width: 100%; box-sizing: border-box; margin: 0 auto; font-family: inherit; color: var(--dsw-alias-label-primary); }
.mbx-bar { display: flex; align-items: center; gap: 8px; min-height: 36px; box-sizing: border-box; padding: 4px 6px 4px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.mbx-mark { display: inline-flex; flex: none; color: var(--dsw-alias-brand-primary); }
.mbx-title { flex: none; font-size: 13px; font-weight: 600; line-height: 20px; }
.mbx-sub { flex: 1; min-width: 0; overflow: hidden; font-size: 12.5px; line-height: 20px; color: var(--dsw-alias-label-secondary); text-overflow: ellipsis; white-space: nowrap; }
.mbx-btn { flex: none; padding: 3px 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.mbx-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.mbx-btn:focus-visible, .mbx-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.mbx-btn:disabled { opacity: .5; cursor: default; }
.mbx-panel { margin-top: 6px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); }
.mbx-tabs { display: flex; flex-wrap: wrap; gap: 2px; padding: 6px 8px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.mbx-tab { padding: 5px 9px 7px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.mbx-tab[aria-selected="true"] { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.mbx-body { max-height: 420px; overflow: auto; padding: 10px 12px 12px; font-size: 12.5px; line-height: 1.65; }
.mbx-muted { color: var(--dsw-alias-label-secondary); }
.mbx-kicker { color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.mbx-section-title { margin: 12px 0 2px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.mbx-card { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); }
.mbx-row { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px; }
.mbx-card-title { font-weight: 600; flex: 1; min-width: 120px; }
.mbx-id { flex: none; font-family: var(--dsw-font-mono, monospace); font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.mbx-pill { flex: none; display: inline-block; padding: 0 6px; border: 1px solid currentColor; border-radius: 999px; font-size: 11px; line-height: 17px; white-space: nowrap; }
.mbx-pill-success { color: var(--dsw-alias-state-success-primary); }
.mbx-pill-info { color: var(--dsw-alias-brand-primary); }
.mbx-pill-idle { color: var(--dsw-alias-label-secondary); }
.mbx-pill-warn { color: var(--dsw-alias-state-warn-primary); }
.mbx-pill-danger { color: var(--dsw-alias-state-error-primary); }
.mbx-list { margin: 4px 0 0; padding-left: 20px; }
.mbx-list li { margin: 2px 0; }
.mbx-code { margin: 4px 0 0; padding: 5px 7px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--dsw-font-mono, monospace); font-size: 12px; }
.mbx-pre { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.mbx-next { margin-top: 10px; padding: 7px 9px; border-left: 3px solid var(--dsw-alias-brand-primary); border-radius: 0 6px 6px 0; background: var(--dsw-alias-bg-layer-2); }
.mbx-empty { padding: 4px 0 2px; color: var(--dsw-alias-label-secondary); }
.mbx-error { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 6px 10px 0; padding: 6px 9px; border-radius: 7px; border: 1px solid var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); font-size: 12px; overflow-wrap: anywhere; }
.mbx-error > span { min-width: 0; }
.mbx-details { margin-top: 6px; }
.mbx-details summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.mbx-met { color: var(--dsw-alias-state-success-primary); font-weight: 600; }
.mbx-unmet { color: var(--dsw-alias-state-warn-primary); font-weight: 600; }
.mbx-claim-status:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.mbx-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
.mbx-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.mbx-footer { margin-top: 10px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.mbx-detail { margin: 3px 0 0; }
`

    function Pill(props) {
      return h('span', { className: `mbx-pill mbx-pill-${props.tone || 'idle'}` }, props.children)
    }

    function Mono(props) {
      return h('pre', { className: 'mbx-code' }, props.children)
    }

    function GitInfo(props) {
      const git = props.git
      if (!git) return null
      if (!git.isRepo) {
        return h('div', null,
          h('div', { className: 'mbx-section-title' }, 'Git'),
          h('div', { className: 'mbx-detail mbx-muted' }, '当前工作区不是 Git 仓库。带教照常可用，只是没有提交快照与已审基线。'),
        )
      }
      const bits = []
      bits.push(h('div', { key: 'head', className: 'mbx-detail' },
        `分支 ${git.branch || '分离 HEAD'} · HEAD ${git.shortHead || '尚无提交'}`))
      if (git.lastReviewedSha) {
        if (git.baselineValid === false) {
          bits.push(h('div', { key: 'base', className: 'mbx-detail' }, `上次审查基线 ${git.lastReviewedShort} 不在当前历史中（可能被 rebase / amend 改写）。`))
        } else if (git.pendingCount > 0) {
          bits.push(h('div', { key: 'base', className: 'mbx-detail' }, `上次已审到 ${git.lastReviewedShort}，之后有 ${git.pendingCount} 个新提交待审：`))
          bits.push(h('ul', { key: 'commits', className: 'mbx-list' },
            (git.commits || []).slice(0, 5).map((commit) => h('li', { key: commit.sha }, `${commit.short} ${commit.subject}`)),
          ))
          if (git.pendingCount > 5) bits.push(h('div', { key: 'more', className: 'mbx-detail mbx-muted' }, `…另有 ${git.pendingCount - 5} 个提交`))
        } else {
          bits.push(h('div', { key: 'base', className: 'mbx-detail' }, `上次已审到 ${git.lastReviewedShort}，没有新提交。`))
        }
      } else {
        bits.push(h('div', { key: 'base', className: 'mbx-detail' }, '尚未建立审查基线。首次审查默认以当前 HEAD 为起点；也可让导师传更早的 baseRef。'))
      }
      if (git.dirtyCount > 0) {
        const listed = (git.dirtyFiles || []).slice(0, 6).map((file) => (typeof file === 'string' ? file : file.path)).join('、')
        bits.push(h('div', { key: 'dirty', className: 'mbx-detail mbx-muted' }, `工作区 ${git.dirtyCount} 个文件有未提交改动：${listed}${git.dirtyCount > 6 ? ' …' : ''}`))
      } else {
        bits.push(h('div', { key: 'dirty', className: 'mbx-detail mbx-muted' }, '工作区干净（没有未提交改动）。'))
      }
      return h('div', null, h('div', { className: 'mbx-section-title' }, 'Git'), bits)
    }

    function Overview(props) {
      const state = props.state
      const project = state.project
      if (!project) {
        return h('div', null,
          h('div', { className: 'mbx-empty' }, '还没有项目规划。对导师说「帮我规划这个项目，我想做……」，导师会把目标、非目标、约束和完成定义记下来。'),
          h('div', { className: 'mbx-section-title' }, `已有沉淀：知识卡 ${state.cards.length} 张，错误模式 ${state.patterns.length} 个`),
          h(GitInfo, { git: props.git }),
        )
      }
      return h('div', null,
        h('div', { className: 'mbx-kicker' }, '目标'),
        h('div', null, project.goal || '（未填写）'),
        project.nonGoals && project.nonGoals.length > 0
          ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '非目标：'), project.nonGoals.join('；'))
          : null,
        project.constraints && project.constraints.length > 0
          ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '约束：'), project.constraints.join('；'))
          : null,
        project.definitionOfDone && project.definitionOfDone.length > 0
          ? h('div', { className: 'mbx-section-title' }, '完成定义')
          : null,
        project.definitionOfDone && project.definitionOfDone.length > 0
          ? h('ol', { className: 'mbx-list' }, project.definitionOfDone.map((item, index) => h('li', { key: index }, item)))
          : null,
        h(GitInfo, { git: props.git }),
        h('div', { className: 'mbx-section-title' }, '进度与经验'),
        h('div', null,
          `${state.units.filter((unit) => unit.status === 'done').length}/${state.units.length} 个单元完成 · `,
          `未关闭标注 ${state.findings.filter((finding) => finding.status === 'open').length} 条 · `,
          `知识卡 ${state.cards.length} 张 · 错误模式 ${state.patterns.length} 个`,
        ),
        h('div', { className: 'mbx-next' },
          h('div', { className: 'mbx-kicker' }, '下一步'),
          h('div', null, props.nextStep || '查看单元与会话记录，继续推进。'),
        ),
      )
    }

    function Units(props) {
      const state = props.state
      if (state.units.length === 0) {
        return h('div', { className: 'mbx-empty' }, '还没有单元。对导师说「把这个项目拆成我能一步步做的单元」，要求每个单元都有验证办法、先由你估时。')
      }
      return h('div', null, state.units.map((unit) => {
        const last = [...state.assessments].reverse().find((item) => item.unitId === unit.id)
        const tone = unit.status === 'done' ? 'success' : unit.status === 'in_progress' ? 'info' : 'idle'
        return h('div', { className: 'mbx-card', key: unit.id },
          h('div', { className: 'mbx-row' },
            h('span', { className: 'mbx-id' }, unit.id),
            h('span', { className: 'mbx-card-title' }, unit.title),
            h(Pill, { tone }, STATUS_LABEL[unit.status] || unit.status),
          ),
          unit.why ? h('div', { className: 'mbx-muted mbx-detail' }, unit.why) : null,
          h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '验证：'), unit.verification),
          h('div', { className: 'mbx-muted mbx-detail' },
            [
              unit.estimateMin == null ? '未估时' : `预估 ${unit.estimateMin} 分钟`,
              unit.actualMin == null ? null : `实际${unit.actualMinAuto ? '约 ' : ' '}${unit.actualMin} 分钟`,
            ].filter(Boolean).join(' · '),
          ),
          unit.evidence ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '完成证据：'), unit.evidence) : null,
          last
            ? h('details', { className: 'mbx-details' },
                h('summary', null,
                  `最近验收：${VERDICT_LABEL[last.verdict] || last.verdict} · ${last.criteria.filter((item) => item.met).length}/${last.criteria.length} 条满足 · 展开逐条看证据`,
                ),
                h('ul', { className: 'mbx-list' },
                  last.criteria.map((item, index) => h('li', { key: index },
                    h('span', { className: item.met ? 'mbx-met' : 'mbx-unmet' }, item.met ? '满足' : '未满足'),
                    ` ${item.text}`,
                    item.evidence ? ` — ${item.evidence}` : '',
                  )),
                ),
                h('div', { className: 'mbx-detail mbx-muted' },
                  h('span', { className: 'mbx-kicker' }, '验收证据：'), last.evidence || '（未填写）'),
                last.nextStep ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '下一步：'), last.nextStep) : null,
              )
            : null,
        )
      }))
    }

    function Reviews(props) {
      const state = props.state
      const findings = [...state.findings].sort((a, b) => {
        const rank = (item) => (item.status === 'open' ? 0 : 1)
        return rank(a) - rank(b) || String(b.createdAt).localeCompare(String(a.createdAt))
      })
      const reviews = [...state.reviews].reverse().slice(0, 3)
      if (findings.length === 0 && reviews.length === 0) {
        return h('div', { className: 'mbx-empty' },
          '还没有审查记录。想被审时，在对话里对导师说「开始审查」。导师会先听你的自评，再逐条记下标注；标注只保存在这里，不会改你的源码。')
      }
      const parts = []
      if (findings.length > 0) {
        parts.push(h('div', { className: 'mbx-empty', key: 'hint' }, '标注只记录在这里，不会改你的源码。位置是审查时的记录，文件改动后可能漂移。改完代码后点「我已改好，标记待复核」，再在对话里请导师确认关闭。'))
      }
      for (const finding of findings) {
        const pattern = finding.patternId ? state.patterns.find((item) => item.id === finding.patternId) : null
        const claimed = finding.status === 'open' && Boolean(finding.learnerClaimedAt)
        const statusLabel = finding.status === 'open' ? (claimed ? '待导师复核' : '待处理') : finding.status === 'fixed' ? '已修复' : '不采纳'
        const statusTone = claimed ? 'warn' : finding.status === 'fixed' ? 'success' : 'idle'
        parts.push(h('div', { className: 'mbx-card', key: finding.id },
          h('div', { className: 'mbx-row' },
            h('span', { className: 'mbx-id' }, finding.id),
            h(Pill, { tone: SEVERITY_TONE[finding.severity] || 'idle' }, SEVERITY_LABEL[finding.severity] || finding.severity),
            h('span', { className: 'mbx-card-title' }, finding.title),
            h(Pill, { tone: statusTone }, statusLabel),
          ),
          finding.path
            ? h('div', { className: 'mbx-detail' },
                h('span', { className: 'mbx-kicker' }, '审查时位置（可能漂移）：'),
                h('code', null, `${finding.path}${finding.line ? `:${finding.line}` : ''}`),
              )
            : null,
          finding.commit ? h('div', { className: 'mbx-detail mbx-muted' }, `Git 快照：${String(finding.commit).slice(0, 7)}`) : null,
          finding.snippet ? h(Mono, null, finding.snippet) : null,
          h('div', { className: 'mbx-detail' }, finding.observation),
          finding.why ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '为什么重要：'), finding.why) : null,
          finding.question ? h('div', { className: 'mbx-detail mbx-muted' }, h('span', { className: 'mbx-kicker' }, '审查会可以讨论：'), finding.question) : null,
          finding.suggestion ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '建议：'), finding.suggestion) : null,
          finding.verify ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '怎么验证：'), finding.verify) : null,
          pattern
            ? h('div', { className: 'mbx-detail mbx-muted' }, `错误模式：${pattern.name} ×${pattern.occurrences.length}`)
            : null,
          finding.resolutionNote ? h('div', { className: 'mbx-detail mbx-muted' }, `处理说明：${finding.resolutionNote}`) : null,
          finding.status === 'open'
            ? (finding.learnerClaimedAt
                ? h('div', {
                    className: 'mbx-detail mbx-muted mbx-claim-status',
                    id: `mentor-bench-claim-${finding.id}`,
                    tabIndex: -1,
                  }, '已标记待复核：请在对话里对导师说「复核一下我的修改」。导师确认后才会关闭这个标注。')
                : h('div', { className: 'mbx-actions' },
                    h('button', {
                      type: 'button',
                      className: 'mbx-btn',
                      disabled: props.busyId !== null,
                      onClick: () => props.onClaim(finding.id),
                    }, props.busyId === finding.id ? '标记中…' : '我已改好，标记待复核'),
                  ))
            : null,
        ))
      }
      if (reviews.length > 0) {
        parts.push(h('div', { className: 'mbx-section-title', key: 'reviews-title' }, '最近的审查会'))
        for (const review of reviews) {
          const rg = review.git
          const scopeBits = []
          if (rg && rg.headSha) {
            scopeBits.push(`范围 ${rg.baseShort}..${rg.shortHead} · ${(rg.commits || []).length} 个提交 · ${(rg.files || []).length} 个文件`)
            if (rg.dirtyCount) scopeBits.push(`工作区另有 ${rg.dirtyCount} 个未提交改动`)
          }
          parts.push(h('div', { className: 'mbx-card', key: `${review.id}-row` },
            h('div', { className: 'mbx-detail' },
              `${review.id}${review.unitId ? ` · ${review.unitId}` : ''} · ${review.closedAt ? (VERDICT_LABEL[review.verdict] || review.verdict) : '进行中'}`,
              review.summary ? ` · ${review.summary}` : '',
            ),
            scopeBits.length > 0 ? h('div', { className: 'mbx-detail mbx-muted' }, scopeBits.join(' · ')) : null,
            rg && rg.commits && rg.commits.length > 0
              ? h('ul', { className: 'mbx-list' }, rg.commits.slice(0, 5).map((commit) => h('li', { key: commit.sha }, `${commit.short} ${commit.subject}`)))
              : null,
            rg && rg.files && rg.files.length > 0
              ? h('div', { className: 'mbx-detail mbx-muted' }, `改动文件：${rg.files.slice(0, 4).map((file) => file.path).join('、')}${rg.files.length > 4 ? ' …' : ''}`)
              : null,
          ))
        }
      }
      return h('div', null, parts)
    }

    function Cards(props) {
      const cards = [...props.state.cards].reverse()
      if (cards.length === 0) {
        return h('div', { className: 'mbx-empty' },
          '还没有知识卡。你问过、导师答过的好问题会沉淀在这里：先用自己的话记下问题，再给出能直接用的答案。')
      }
      return h('div', null, cards.map((card) => h('div', { className: 'mbx-card', key: card.id },
        h('div', { className: 'mbx-row' },
          h('span', { className: 'mbx-id' }, card.id),
          h('span', { className: 'mbx-card-title' }, card.question),
        ),
        h('div', { className: 'mbx-pre' }, card.answer),
        card.example ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '最小例子'), h(Mono, null, card.example)) : null,
        card.why ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '为什么：'), card.why) : null,
        card.verify ? h('div', { className: 'mbx-detail' }, h('span', { className: 'mbx-kicker' }, '怎么验证：'), card.verify) : null,
        card.tags && card.tags.length > 0
          ? h('div', { className: 'mbx-detail mbx-muted' }, card.tags.map((tag) => `#${tag}`).join(' '))
          : null,
      )))
    }

    function Patterns(props) {
      const patterns = [...props.state.patterns]
        .map((pattern) => ({
          ...pattern,
          count: Array.isArray(pattern.occurrences) ? pattern.occurrences.length : 0,
          selfCaught: Array.isArray(pattern.occurrences) ? pattern.occurrences.filter((item) => item && item.selfCaught === true).length : 0,
          lastAt: Array.isArray(pattern.occurrences) && pattern.occurrences.length > 0 ? pattern.occurrences[pattern.occurrences.length - 1].at : null,
        }))
        .sort((a, b) => b.count - a.count)
      if (patterns.length === 0) {
        return h('div', { className: 'mbx-empty' },
          '错题本还是空的。审查会上发现的同类错误会按模式累计；同一个模式出现三次，就该做一次有针对性的小练习了。')
      }
      return h('div', null,
        h('div', { className: 'mbx-empty' }, '同一类错误跨审查累计，按次数排序。自己发现并改掉的记为正向信号。'),
        patterns.map((pattern) => h('div', { className: 'mbx-card', key: pattern.id },
          h('div', { className: 'mbx-row' },
            h('span', { className: 'mbx-card-title' }, pattern.name),
            h(Pill, { tone: pattern.count >= 3 ? 'warn' : 'idle' }, `×${pattern.count}`),
            pattern.selfCaught > 0 ? h(Pill, { tone: 'success' }, `自己发现 ${pattern.selfCaught}`) : null,
          ),
          pattern.lastAt ? h('div', { className: 'mbx-muted mbx-detail' }, `最近一次：${String(pattern.lastAt).slice(0, 10)}`) : null,
          pattern.count >= 3
            ? h('div', { className: 'mbx-detail' }, '已累计 3 次以上：下次审查重点看这类，并让导师安排一个小练习。')
            : null,
        )),
      )
    }

    function MentorDock(props) {
      const sessionId = props.sessionId
      const [state, setState] = useState(null)
      const [nextStep, setNextStep] = useState('')
      const [git, setGit] = useState(null)
      const [error, setError] = useState(null)
      const [open, setOpen] = useState(false)
      const [tab, setTab] = useState('overview')
      const [busyId, setBusyId] = useState(null)
      const [notice, setNotice] = useState('')
      const [focusClaim, setFocusClaim] = useState(null)

      const load = useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId.length === 0) return
        try {
          const response = await fetch(`/mentor-bench/state?sessionId=${encodeURIComponent(sessionId)}`, {
            headers: { accept: 'application/json' },
          })
          let payload = null
          try { payload = await response.json() } catch { /* non-JSON error page */ }
          if (!response.ok || !payload || payload.ok !== true) {
            throw new Error((payload && payload.error) || `状态读取失败（HTTP ${response.status}）`)
          }
          setState(payload.state)
          setNextStep(typeof payload.nextStep === 'string' ? payload.nextStep : '')
          setGit(payload.git || null)
          setError(null)
        } catch (failure) {
          setError(describeError(failure))
        }
      }, [sessionId])

      useEffect(() => {
        let stopped = false
        const safeLoad = () => { if (!stopped) load() }
        safeLoad()
        const timer = setInterval(safeLoad, open ? 3500 : 5000)
        window.addEventListener('focus', safeLoad)
        return () => {
          stopped = true
          clearInterval(timer)
          window.removeEventListener('focus', safeLoad)
        }
      }, [load, open])

      // After a claim the pressed button is replaced by its confirmation
      // line; move focus there so keyboard users keep their place.
      useEffect(() => {
        if (!focusClaim) return
        const node = document.getElementById(`mentor-bench-claim-${focusClaim}`)
        if (node) node.focus()
        setFocusClaim(null)
      }, [focusClaim, state])

      const claim = useCallback(async (findingId) => {
        setBusyId(findingId)
        try {
          const response = await fetch('/mentor-bench/action', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, kind: 'claim_fixed', findingId }),
          })
          let payload = null
          try { payload = await response.json() } catch { /* non-JSON error page */ }
          if (!response.ok || !payload || payload.ok !== true) {
            throw new Error((payload && payload.error) || `提交失败（HTTP ${response.status}）`)
          }
          setState(payload.state)
          setNextStep(typeof payload.nextStep === 'string' ? payload.nextStep : '')
          setGit(payload.git || null)
          setError(null)
          setNotice(`已标记 ${findingId} 待复核。请在对话里对导师说「复核一下我的修改」，导师确认后才会关闭。`)
          setFocusClaim(findingId)
        } catch (failure) {
          setError(describeError(failure))
        } finally {
          setBusyId(null)
        }
      }, [sessionId])

      const project = state && state.project
      const units = state ? state.units : []
      const active = units.find((unit) => unit.status === 'in_progress') || null
      const doneCount = units.filter((unit) => unit.status === 'done').length
      const openFindings = state ? state.findings.filter((finding) => finding.status === 'open').length : 0
      let subtitle = '加载中…'
      if (state) {
        if (!project) subtitle = '还没有项目规划'
        else if (active) subtitle = `${project.name || '未命名项目'} · 当前：${active.title}`
        else if (units.length > 0) subtitle = `${project.name || '未命名项目'} · 已完成 ${doneCount}/${units.length} 个单元`
        else subtitle = `${project.name || '未命名项目'} · 还没有单元`
      }
      if (error && !state) subtitle = '状态暂不可用'
      if (error && state) subtitle = `${subtitle} · 状态可能已过期`
      if (git && git.isRepo && git.pendingCount > 0) subtitle = `${subtitle} · ${git.pendingCount} 个提交待审`

      const tabItems = [
        ['overview', '概览'],
        ['units', `单元${units.length ? ` ${units.length}` : ''}`],
        ['reviews', `审查${openFindings ? ` ${openFindings}` : ''}`],
        ['cards', `知识卡${state && state.cards.length ? ` ${state.cards.length}` : ''}`],
        ['patterns', `错题本${state && state.patterns.length ? ` ${state.patterns.length}` : ''}`],
      ]

      let body = null
      if (state) {
        if (tab === 'overview') body = h(Overview, { state, nextStep, git })
        else if (tab === 'units') body = h(Units, { state })
        else if (tab === 'reviews') body = h(Reviews, { state, busyId, onClaim: claim })
        else if (tab === 'cards') body = h(Cards, { state })
        else body = h(Patterns, { state })
      }

      const onTabKeyDown = (event, key) => {
        const keys = tabItems.map(([itemKey]) => itemKey)
        const index = keys.indexOf(key)
        let next = null
        if (event.key === 'ArrowRight') next = keys[(index + 1) % keys.length]
        else if (event.key === 'ArrowLeft') next = keys[(index - 1 + keys.length) % keys.length]
        else if (event.key === 'Home') next = keys[0]
        else if (event.key === 'End') next = keys[keys.length - 1]
        if (next === null) return
        event.preventDefault()
        setTab(next)
        setTimeout(() => {
          const node = document.getElementById(`mentor-bench-tab-${next}`)
          if (node) node.focus()
        }, 0)
      }

      return h('div', { className: 'mbx-root', 'data-mentor-bench': 'dock' },
        h('style', null, CSS),
        h('div', { className: 'mbx-sr', role: 'status', 'aria-live': 'polite' }, notice),
        h('div', { className: 'mbx-bar' },
          h('span', { className: 'mbx-mark', 'aria-hidden': true },
            h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none' },
              h('rect', { x: 2.2, y: 2.8, width: 11.6, height: 10.8, rx: 2, stroke: 'currentColor', strokeWidth: 1.4 }),
              h('path', { d: 'M4.8 8.2l2.1 2.1 4.3-4.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' }),
            ),
          ),
          h('span', { className: 'mbx-title' }, '带教'),
          h('span', { className: 'mbx-sub', title: error || subtitle }, subtitle),
          h('button', {
            type: 'button',
            className: 'mbx-btn',
            'aria-expanded': open,
            'aria-controls': 'mentor-bench-panel',
            onClick: () => setOpen((value) => !value),
          }, open ? '收起' : '工作台'),
        ),
        open
          ? h('div', { className: 'mbx-panel', id: 'mentor-bench-panel' },
              h('div', { className: 'mbx-tabs', role: 'tablist', 'aria-label': '带教工作台' },
                tabItems.map(([key, label]) => h('button', {
                  key,
                  type: 'button',
                  role: 'tab',
                  id: `mentor-bench-tab-${key}`,
                  className: 'mbx-tab',
                  'aria-selected': tab === key,
                  'aria-controls': 'mentor-bench-tabpanel',
                  tabIndex: tab === key ? 0 : -1,
                  onClick: () => setTab(key),
                  onKeyDown: (event) => onTabKeyDown(event, key),
                }, label)),
              ),
              error
                ? h('div', { className: 'mbx-error', role: 'alert' },
                    h('span', null, `带教状态：${error}`),
                    h('button', { type: 'button', className: 'mbx-btn', onClick: () => { load() } }, '刷新'),
                  )
                : null,
              h('div', { className: 'mbx-body', role: 'tabpanel', id: 'mentor-bench-tabpanel', 'aria-labelledby': `mentor-bench-tab-${tab}` },
                !state && !error ? h('div', { className: 'mbx-empty' }, '正在读取带教状态…') : null,
                body,
                h('div', { className: 'mbx-footer' },
                  '在对话里直接说：帮我规划项目 · 拆分单元 · 开始审查 · 开始验收。导师修改的是记录，不会悄悄改你的代码。',
                ),
              ),
            )
          : null,
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'mentor-bench-dock',
          order: 30,
        }, MentorDock))
      },
    }
  },
})
