import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

import { apply } from '../index.js'
import { readState } from '../lib/store.js'

function runGit(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}

function initRepo(dir) {
  runGit(dir, 'init', '-q')
  runGit(dir, 'config', 'user.name', 'Mentor Test')
  runGit(dir, 'config', 'user.email', 'mentor@example.test')
  runGit(dir, 'config', 'commit.gpgsign', 'false')
}

function commitAll(dir, message) {
  runGit(dir, 'add', '-A')
  runGit(dir, 'commit', '-q', '-m', message)
}

const tools = new Map()
const routes = new Map()
const sections = []
const session = { id: 'git-session', header: { cwd: '' } }
const agent = { id: 'git-session', session }
const exec = { agent, signal: new AbortController().signal }

const host = {
  tools: {
    register(definition) {
      tools.set(definition.name, definition)
      return () => tools.delete(definition.name)
    },
  },
  systemPrompt: {
    section(section) {
      sections.push(section)
      return () => {}
    },
  },
  sessions: {
    get(id) {
      return id === session.id ? session : undefined
    },
  },
  workingDirectory: {
    get(target) {
      return target?.header?.cwd ?? session.header.cwd
    },
    async ensure() {
      return session.header.cwd
    },
  },
  commands: {
    register() {
      return () => {}
    },
  },
  inject(dependencies, callback) {
    assert.deepEqual(dependencies, ['webServer'])
    callback({
      webServer: {
        register(route) {
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        },
      },
      effect(callback) {
        callback()
        return () => {}
      },
    })
    return () => {}
  },
}

apply(host)

async function call(name, args = {}) {
  return await tools.get(name).execute(args, exec)
}

test('local git awareness: snapshot, pending commits, baseline advances only on pass', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-bench-git-'))
  session.header.cwd = dir
  try {
    fs.writeFileSync(path.join(dir, 'app.js'), 'export const version = 1\n')

    // Not a repository yet: every mentor feature still works.
    const before = await call('mentor_status')
    assert.match(before, /不是 Git 仓库/)

    initRepo(dir)
    commitAll(dir, 'initial commit')
    const firstHead = runGit(dir, 'rev-parse', 'HEAD')

    const st0 = await call('mentor_status')
    assert.match(st0, /Git：分支/)
    assert.match(st0, /尚未建立审查基线/)
    assert.match(st0, /工作区干净/)

    const opened = await call('mentor_review', { action: 'open', scope: '首次审查' })
    assert.match(opened, /Git 快照/)
    let state = readState(dir)
    assert.equal(state.git.lastReviewedSha, null)
    assert.equal(state.reviews[0].git.headSha, firstHead)
    assert.equal(state.reviews[0].git.baseSha, firstHead)
    assert.equal(state.reviews[0].git.commits.length, 0)
    assert.equal(state.reviews[0].git.files.length, 0)

    await call('mentor_review', { action: 'add_finding', title: '第一次问题', observation: '观察', severity: 'polish' })
    state = readState(dir)
    assert.equal(state.findings[0].commit, firstHead)

    const closed = await call('mentor_review', { action: 'close', reviewId: 'r1', verdict: 'pass' })
    assert.match(closed, /基线已前移/)
    state = readState(dir)
    assert.equal(state.git.lastReviewedSha, firstHead)

    // Two new commits and one uncommitted edit.
    fs.writeFileSync(path.join(dir, 'app.js'), 'export const version = 2\nexport const extra = true\n')
    commitAll(dir, 'second commit')
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello\n')
    fs.writeFileSync(path.join(dir, 'app.js'), 'export const version = 3\nexport const extra = true\n')
    commitAll(dir, 'third commit')
    const head2 = runGit(dir, 'rev-parse', 'HEAD')
    fs.appendFileSync(path.join(dir, 'app.js'), '// wip\n')

    const st1 = await call('mentor_status')
    assert.match(st1, /2 个新提交待审/)
    assert.match(st1, /second commit/)
    assert.match(st1, /third commit/)
    assert.match(st1, /工作区有 1 个文件有未提交改动/)

    const prompt = sections[0].text({ session })
    assert.match(prompt, /之后有 2 个提交待审/)
    assert.match(prompt, /工作区 1 个文件有未提交改动/)

    const stateResponse = await routes.get('/mentor-bench/state').resource(new Request('http://127.0.0.1/mentor-bench/state?sessionId=git-session'))
    const statePayload = await stateResponse.json()
    assert.equal(statePayload.ok, true)
    assert.equal(statePayload.git.isRepo, true)
    assert.equal(statePayload.git.pendingCount, 2)
    assert.equal(statePayload.git.dirtyCount, 1)

    const opened2 = await call('mentor_review', { action: 'open', scope: '这次改动', title: '第二次审查' })
    assert.match(opened2, /2 个提交/)
    assert.match(opened2, /工作区 1 个未提交改动/)
    state = readState(dir)
    const r2 = state.reviews[1]
    assert.equal(r2.git.baseSha, firstHead)
    assert.equal(r2.git.headSha, head2)
    assert.equal(r2.git.commits.length, 2)
    assert.equal(r2.git.commits[0].subject, 'third commit')
    assert.ok(r2.git.files.some((file) => file.path === 'app.js' && file.additions >= 1))
    assert.equal(r2.git.dirtyCount, 1)

    // The mentor's own .mentor/state.json (untracked or modified by this very
    // review) is not learner code and must not be counted as a dirty file.
    const stAfterOpen = await call('mentor_status')
    assert.match(stAfterOpen, /工作区有 1 个文件有未提交改动：app\.js/)
    assert.doesNotMatch(stAfterOpen, /\.mentor\/state\.json/)

    await call('mentor_review', {
      action: 'add_finding', title: '残留调试', observation: '还有 wip 注释', severity: 'blocking',
    })
    state = readState(dir)
    const r2Finding = state.findings.find((finding) => finding.title === '残留调试')
    assert.equal(r2Finding.commit, head2)
    await call('mentor_review', { action: 'resolve', findingId: r2Finding.id, resolution: 'fixed' })

    const closed2 = await call('mentor_review', { action: 'close', reviewId: 'r2', verdict: 'changes_requested', summary: '改后通过' })
    assert.match(closed2, /基线没有前移/)
    state = readState(dir)
    assert.equal(state.git.lastReviewedSha, firstHead)

    // The next open still uses the old baseline because the last review was not a pass.
    await call('mentor_review', { action: 'open', scope: '复核' })
    state = readState(dir)
    assert.equal(state.reviews[2].git.baseSha, firstHead)
    assert.equal(state.reviews[2].git.commits.length, 2)

    await call('mentor_review', { action: 'close', reviewId: state.reviews[2].id, verdict: 'pass' })
    state = readState(dir)
    assert.equal(state.git.lastReviewedSha, head2)
    const st3 = await call('mentor_status')
    assert.match(st3, /已包含 HEAD/)

    // Explicit baseRef narrows the range.
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello again\n')
    commitAll(dir, 'fourth commit')
    await call('mentor_review', { action: 'open', scope: '最近一个提交', baseRef: 'HEAD~1' })
    state = readState(dir)
    const r4 = state.reviews[3]
    assert.equal(r4.git.commits.length, 1)
    assert.equal(r4.git.commits[0].subject, 'fourth commit')
    assert.equal(r4.git.baseRef, 'HEAD~1')

    // Invalid refs fail loudly and leave no half-created review.
    await assert.rejects(call('mentor_review', { action: 'open', baseRef: 'no-such-ref-xyz' }), /找不到 Git 提交或引用/)
    assert.equal(readState(dir).reviews.length, 4)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
