/**
 * Local Git awareness for Mentor Bench.
 *
 * Read-only: this module only runs `git` plumbing/porcelain queries through
 * execFileSync. It never commits, stages, checks out, or pushes anything.
 * Every call degrades to `{ isRepo: false }` (or null) when git is missing or
 * the workspace is not a repository, so all mentor features keep working.
 */
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { STATE_DIR } from './store.js'

const GIT_TIMEOUT_MS = 3000
const MAX_COMMITS = 20
const MAX_FILES = 40
const MAX_DIRTY = 20

function runGit(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    }).trim()
  } catch {
    return null
  }
}

function parseCommitLine(line) {
  const [sha, short, at, ...rest] = line.split('\t')
  return { sha, short, at, subject: rest.join('\t') }
}

function commitsBetween(cwd, baseSha, headSha) {
  const text = runGit(cwd, ['log', '--format=%H%x09%h%x09%cI%x09%s', '-n', String(MAX_COMMITS + 1), `${baseSha}..${headSha}`])
  if (text === null || text === '') return { commits: [], truncated: false }
  const rows = text.split('\n').filter(Boolean)
  return {
    commits: rows.slice(0, MAX_COMMITS).map(parseCommitLine),
    truncated: rows.length > MAX_COMMITS,
  }
}

function diffNumstat(cwd, baseSha, headSha) {
  const text = runGit(cwd, ['diff', '--numstat', `${baseSha}..${headSha}`])
  if (text === null || text === '') return { files: [], truncated: false, additions: 0, deletions: 0 }
  const rows = text.split('\n').filter(Boolean)
  const files = []
  let additions = 0
  let deletions = 0
  for (const row of rows) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(row)
    if (!match) continue
    const added = match[1] === '-' ? null : Number(match[1])
    const removed = match[2] === '-' ? null : Number(match[2])
    if (added !== null) additions += added
    if (removed !== null) deletions += removed
    files.push({ path: match[3], additions: added, deletions: removed })
  }
  return {
    files: files.slice(0, MAX_FILES),
    truncated: files.length > MAX_FILES,
    additions,
    deletions,
  }
}

/** Current repository snapshot, safe to call for every prompt step. */
export function gitSnapshot(cwd) {
  const inside = runGit(cwd, ['rev-parse', '--is-inside-work-tree'])
  if (inside !== 'true') return { isRepo: false }

  const root = runGit(cwd, ['rev-parse', '--show-toplevel'])
  const headSha = runGit(cwd, ['rev-parse', '--verify', 'HEAD'])
  const branchRaw = runGit(cwd, ['rev-parse', '--abbrev-ref', 'HEAD'])
  const branch = branchRaw && branchRaw !== 'HEAD' ? branchRaw : null

  const status = runGit(cwd, ['status', '--porcelain=v1', '-b']) ?? ''
  const stateDir = path.resolve(cwd, STATE_DIR)
  const dirtyFiles = status.split('\n')
    .filter((line) => line.length > 0 && !line.startsWith('## '))
    .map((line) => {
      let file = line.slice(3)
      const arrow = file.lastIndexOf(' -> ')
      if (arrow >= 0) file = file.slice(arrow + 4)
      // The mentor's own state file is not learner code: keep it out of the
      // "uncommitted changes" count so a fresh state file never looks dirty.
      const absolute = path.resolve(root || cwd, file)
      const ownState = absolute === stateDir || absolute.startsWith(stateDir + path.sep)
      return ownState ? null : { path: file, status: line.slice(0, 2) }
    })
    .filter(Boolean)

  let lastCommit = null
  const lastText = runGit(cwd, ['log', '-1', '--format=%H%x09%h%x09%cI%x09%s'])
  if (lastText) lastCommit = parseCommitLine(lastText)

  return {
    isRepo: true,
    root: root || cwd,
    branch,
    headSha: headSha || null,
    shortHead: headSha ? headSha.slice(0, 7) : null,
    lastCommit,
    dirtyCount: dirtyFiles.length,
    dirtyFiles: dirtyFiles.slice(0, MAX_DIRTY),
    dirtyTruncated: dirtyFiles.length > MAX_DIRTY,
  }
}

/**
 * Snapshot + the stored review baseline. `pendingCount` is the number of
 * commits between the last pass-closed review and HEAD (null when there is
 * no baseline yet or the baseline is no longer in the repository history).
 */
export function gitSummary(cwd, state) {
  let snap
  try {
    snap = gitSnapshot(cwd)
  } catch {
    return { isRepo: false }
  }
  if (!snap.isRepo) return { isRepo: false }

  const baseline = typeof state?.git?.lastReviewedSha === 'string' ? state.git.lastReviewedSha : null
  const summary = {
    ...snap,
    lastReviewedSha: baseline,
    lastReviewedShort: baseline ? baseline.slice(0, 7) : null,
    lastReviewedAt: typeof state?.git?.lastReviewedAt === 'string' ? state.git.lastReviewedAt : null,
    baselineValid: true,
    pendingCount: null,
    commits: [],
    commitsTruncated: false,
  }
  if (baseline === null || !snap.headSha) return summary

  if (runGit(cwd, ['cat-file', '-e', `${baseline}^{commit}`]) === null) {
    summary.baselineValid = false
    return summary
  }
  const countText = runGit(cwd, ['rev-list', '--count', `${baseline}..${snap.headSha}`])
  if (countText === null) {
    summary.baselineValid = false
    return summary
  }
  summary.pendingCount = Number.parseInt(countText, 10) || 0
  if (summary.pendingCount > 0) {
    const between = commitsBetween(cwd, baseline, snap.headSha)
    summary.commits = between.commits
    summary.commitsTruncated = between.truncated
  }
  return summary
}

/**
 * Immutable Git context stored on a review when it opens. `baseRef` may be
 * any commit-ish; otherwise the last pass-closed baseline is used, and with
 * no baseline the current HEAD becomes the starting point.
 */
export function buildReviewGit(cwd, state, baseRef) {
  const snap = gitSnapshot(cwd)
  if (!snap.isRepo) return null
  if (!snap.headSha) {
    return {
      branch: snap.branch, headSha: null, shortHead: null,
      baseRef: null, baseSha: null, baseShort: null,
      commits: [], commitsTruncated: false,
      files: [], filesTruncated: false, additions: 0, deletions: 0,
      dirtyCount: snap.dirtyCount, dirtyFiles: snap.dirtyFiles,
      dirtyTruncated: snap.dirtyTruncated,
      capturedAt: new Date().toISOString(),
    }
  }

  let baseSha = null
  let label = null
  if (typeof baseRef === 'string' && baseRef.trim()) {
    const wanted = baseRef.trim()
    const resolved = runGit(cwd, ['rev-parse', '--verify', `${wanted}^{commit}`])
    if (!resolved) {
      throw new Error(`找不到 Git 提交或引用「${wanted}」。请给一个存在的提交 SHA 或 ref（如 HEAD~2），或省略 baseRef。`)
    }
    baseSha = resolved
    label = wanted
  } else if (typeof state?.git?.lastReviewedSha === 'string') {
    const resolved = runGit(cwd, ['rev-parse', '--verify', `${state.git.lastReviewedSha}^{commit}`])
    if (resolved) {
      baseSha = resolved
      label = resolved.slice(0, 7)
    }
  }
  if (!baseSha) {
    baseSha = snap.headSha
    label = snap.shortHead
  }

  const between = baseSha === snap.headSha ? { commits: [], truncated: false } : commitsBetween(cwd, baseSha, snap.headSha)
  const diff = baseSha === snap.headSha
    ? { files: [], truncated: false, additions: 0, deletions: 0 }
    : diffNumstat(cwd, baseSha, snap.headSha)

  return {
    branch: snap.branch,
    headSha: snap.headSha,
    shortHead: snap.shortHead,
    baseRef: label,
    baseSha,
    baseShort: baseSha.slice(0, 7),
    commits: between.commits,
    commitsTruncated: between.truncated,
    files: diff.files,
    filesTruncated: diff.truncated,
    additions: diff.additions,
    deletions: diff.deletions,
    dirtyCount: snap.dirtyCount,
    dirtyFiles: snap.dirtyFiles,
    dirtyTruncated: snap.dirtyTruncated,
    capturedAt: new Date().toISOString(),
  }
}
