/**
 * Durable mentor state, one JSON document per project workspace.
 *
 * The file is deliberately plain JSON under `.mentor/state.json` so a learner
 * can read it, keep it under version control, or edit it by hand. All writes
 * go through a per-directory promise queue and an atomic rename, so two tool
 * calls in one process cannot lose each other's changes.
 */
import fs from 'node:fs'
import path from 'node:path'

export const STATE_VERSION = 2
export const STATE_DIR = '.mentor'
export const STATE_FILE = 'state.json'

const ARRAY_KEYS = ['units', 'reviews', 'findings', 'cards', 'patterns', 'assessments']

export function nowIso() {
  return new Date().toISOString()
}

export function emptyState() {
  return {
    version: STATE_VERSION,
    project: null,
    units: [],
    reviews: [],
    findings: [],
    cards: [],
    patterns: [],
    assessments: [],
    // Git review baseline: advanced only when a review closes with verdict=pass.
    git: { lastReviewedSha: null, lastReviewedAt: null },
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
}

export function normalizeState(raw) {
  const base = emptyState()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return base
  const state = { ...base, ...raw, version: STATE_VERSION }
  for (const key of ARRAY_KEYS) {
    if (!Array.isArray(state[key])) state[key] = []
    state[key] = state[key].filter((item) => item !== null && typeof item === 'object')
  }
  if (state.git === null || typeof state.git !== 'object' || Array.isArray(state.git)) {
    state.git = { lastReviewedSha: null, lastReviewedAt: null }
  }
  if (typeof state.git.lastReviewedSha !== 'string' || state.git.lastReviewedSha.length === 0) state.git.lastReviewedSha = null
  if (typeof state.git.lastReviewedAt !== 'string' || state.git.lastReviewedAt.length === 0) state.git.lastReviewedAt = null
  if (state.project !== null && (typeof state.project !== 'object' || Array.isArray(state.project))) {
    state.project = null
  }
  if (state.project !== null) {
    for (const [key, fallback] of [['nonGoals', []], ['constraints', []], ['definitionOfDone', []]]) {
      if (!Array.isArray(state.project[key])) state.project[key] = fallback
    }
    if (typeof state.project.name !== 'string') state.project.name = ''
    if (typeof state.project.goal !== 'string') state.project.goal = ''
  }
  return state
}

export function stateFileOf(cwd) {
  return path.join(cwd, STATE_DIR, STATE_FILE)
}

/** Read the project state. A missing file is an empty state; corrupt JSON is an error. */
export function readState(cwd) {
  const file = stateFileOf(cwd)
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyState()
    throw error
  }
  try {
    return normalizeState(JSON.parse(text))
  } catch {
    throw new Error(`带教状态文件不是合法的 JSON：${file}。请修复或备份后删除它，再重新开始。`)
  }
}

export function writeState(cwd, state) {
  const file = stateFileOf(cwd)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  fs.renameSync(tmp, file)
}

const queues = new Map()

/**
 * Run `mutate(state)` against the latest durable state, then persist it.
 * Mutations for one workspace are serialized; a thrown mutation persists nothing.
 */
export function mutateState(cwd, mutate) {
  const previous = queues.get(cwd) ?? Promise.resolve()
  const run = previous.catch(() => {}).then(async () => {
    const state = readState(cwd)
    const result = await mutate(state)
    state.updatedAt = nowIso()
    writeState(cwd, state)
    return result
  })
  queues.set(cwd, run.then(() => undefined, () => undefined))
  return run
}

/** Cache one state summary per file mtime, used by the synchronous prompt builder. */
export function readStateForPrompt(cwd) {
  try {
    const stat = fs.statSync(stateFileOf(cwd))
    const hit = promptCache.get(cwd)
    if (hit && hit.mtimeMs === stat.mtimeMs && hit.size === stat.size) return hit.state
    const state = readState(cwd)
    promptCache.set(cwd, { mtimeMs: stat.mtimeMs, size: stat.size, state })
    return state
  } catch {
    return emptyState()
  }
}

const promptCache = new Map()

export function nextId(list, prefix) {
  let max = 0
  const pattern = new RegExp(`^${prefix}(\\d+)$`)
  for (const item of list) {
    const match = pattern.exec(typeof item?.id === 'string' ? item.id : '')
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${prefix}${max + 1}`
}

export function byId(list, id) {
  return list.find((item) => item.id === id)
}
