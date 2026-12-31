import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'

import { apply } from '../index.js'
import { readState, stateFileOf } from '../lib/store.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const packageRoot = path.resolve(here, '..')

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mentor-bench-test-'))
const tools = new Map()
const routes = new Map()
const sections = []
const commands = new Map()

const session = { id: 'session-1', header: { cwd } }
const agent = { id: 'session-1', session }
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
      return target?.header?.cwd ?? cwd
    },
    async ensure() {
      return cwd
    },
  },
  commands: {
    register(definition) {
      commands.set(definition.name, definition)
      return () => commands.delete(definition.name)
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
  const definition = tools.get(name)
  assert.ok(definition, `tool ${name} is registered`)
  return await definition.execute(args, exec)
}

test('registers seven mentor tools, a prompt section, a command and two routes', () => {
  assert.deepEqual([...tools.keys()].sort(), [
    'mentor_assess', 'mentor_card', 'mentor_pattern', 'mentor_plan', 'mentor_review', 'mentor_status', 'mentor_unit',
  ])
  assert.equal(sections.length, 1)
  assert.equal(sections[0].name, 'mentor-bench:policy')
  assert.ok(commands.has('mentor'))
  assert.ok(routes.has('/mentor-bench/state'))
  assert.ok(routes.has('/mentor-bench/action'))
  for (const name of tools.keys()) {
    const definition = tools.get(name)
    assert.equal(definition.parameters.type, 'object')
    assert.equal(definition.parameters.additionalProperties, false)
    assert.equal(typeof definition.execute, 'function')
    assert.equal(typeof definition.output.render, 'function')
  }
})

test('prompt section carries the contract and the concise live state', () => {
  const text = sections[0].text({ session })
  assert.match(text, /不静默改学员的源码/)
  assert.match(text, /学员问，就直接答/)
  assert.match(text, /追问、纠偏只放在代码审查会/)
  assert.match(text, /尚未开始/)
})

test('mentor_status starts empty', async () => {
  const text = await call('mentor_status')
  assert.match(text, /尚未规划项目/)
  assert.match(text, /mentor_plan/)
})

test('planning requires a goal and at least one checkable definition of done', async () => {
  await assert.rejects(call('mentor_plan', { goal: '做一个待办工具' }), /完成定义/)
  const text = await call('mentor_plan', {
    name: '待办 CLI',
    goal: '用 Node 写一个本地待办命令行工具',
    nonGoals: ['不做图形界面'],
    constraints: ['只用 Node 标准库'],
    definitionOfDone: ['npm test 通过', '能增添、完成、列出待办'],
  })
  assert.match(text, /已保存项目规划/)
  const state = readState(cwd)
  assert.equal(state.project.name, '待办 CLI')
  assert.equal(state.project.definitionOfDone.length, 2)
  const prompt = sections[0].text({ session })
  assert.match(prompt, /待办 CLI/)
  assert.match(prompt, /npm test 通过/)
})

test('units need a verification signal, enforce WIP=1, and require evidence to complete', async () => {
  await assert.rejects(call('mentor_unit', { action: 'add', title: '添加待办' }), /verification/)
  await call('mentor_unit', { action: 'add', title: '列出待办', verification: '运行 node cli.js list 能列出两条示例', estimateMin: 20 })
  await call('mentor_unit', { action: 'add', title: '添加待办', verification: 'node --test add.test.js 通过', estimateMin: 30, why: '先打通最小主流程' })
  let state = readState(cwd)
  assert.equal(state.units.length, 2)
  assert.equal(state.units[0].id, 'u1')

  await call('mentor_unit', { action: 'start', unitId: 'u1' })
  await assert.rejects(call('mentor_unit', { action: 'start', unitId: 'u2' }), /WIP 限制/)
  await assert.rejects(call('mentor_unit', { action: 'complete', unitId: 'u1' }), /evidence/)

  const done = await call('mentor_unit', { action: 'complete', unitId: 'u1', evidence: 'node cli.js list 输出了两条示例', actualMin: 25 })
  assert.match(done, /已标记完成/)
  state = readState(cwd)
  assert.equal(state.units[0].status, 'done')
  assert.equal(state.units[0].actualMin, 25)
  assert.equal(state.units[0].evidence, 'node cli.js list 输出了两条示例')
  const afterComplete = await call('mentor_status')
  assert.match(afterComplete, /还没通过验收/)

  await call('mentor_unit', { action: 'start', unitId: 'u2' })
  state = readState(cwd)
  assert.equal(state.units[1].status, 'in_progress')
  await call('mentor_unit', { action: 'pause', unitId: 'u2' })
  assert.equal(readState(cwd).units[1].status, 'todo')
})

test('assessment is criterion-by-criterion, demands evidence for pass, and drives unit state', async () => {
  // u1 was completed with evidence already, so pass may rely on that evidence.
  await assert.rejects(call('mentor_assess', { unitId: 'u1', verdict: 'pass', criteria: [] }), /criteria/)
  const passed = await call('mentor_assess', {
    unitId: 'u1',
    verdict: 'pass',
    criteria: [
      { text: 'node cli.js list 输出示例', met: true, evidence: '实际运行输出两条' },
      { text: '覆盖空列表', met: false },
    ],
    evidence: 'node cli.js list 输出了两条示例',
    nextStep: '开始添加待办命令',
  })
  assert.match(passed, /验收结果：pass/)
  let state = readState(cwd)
  assert.equal(state.units[0].assessment.verdict, 'pass')
  assert.equal(state.assessments.length, 1)

  await call('mentor_unit', { action: 'start', unitId: 'u2' })
  await call('mentor_assess', {
    unitId: 'u2', verdict: 'partial',
    criteria: [{ text: '能添加一条待办', met: false }],
    nextStep: '先让 add.test.js 通过',
  })
  state = readState(cwd)
  assert.equal(state.units[1].status, 'in_progress')
  await assert.rejects(call('mentor_assess', {
    unitId: 'u2', verdict: 'pass', criteria: [{ text: '能添加一条待办', met: true }], evidence: '',
  }), /evidence/)
  const pass2 = await call('mentor_assess', {
    unitId: 'u2', verdict: 'pass',
    criteria: [{ text: '能添加一条待办', met: true }],
    evidence: 'node --test add.test.js 通过（3 个断言）',
  })
  assert.match(pass2, /通过验收/)
  state = readState(cwd)
  assert.equal(state.units[1].status, 'done')
  assert.equal(state.units[1].assessment.verdict, 'pass')
})

test('review meeting: annotations, duplicate guard, blocking gate, pattern accumulation', async () => {
  const opened = await call('mentor_review', { action: 'open', unitId: 'u1', scope: '当前 diff', note: '实现了 list 命令' })
  assert.match(opened, /已开启审查会 r1/)
  const f1 = await call('mentor_review', {
    action: 'add_finding', title: '空列表时没有输出提示', severity: 'blocking',
    path: 'src/list.js', line: 12, snippet: 'todos.forEach(...)',
    observation: '列表为空时什么都不打印', why: '用户不知道是没有待办还是命令失败',
    question: '空数组走到这里会发生什么？', suggestion: '先判断长度并输出「暂无待办」',
    verify: '运行 node cli.js list（空文件）应看到提示', pattern: '边界条件',
  })
  assert.match(f1, /已记录标注 f1 \[blocking\]/)
  assert.match(f1, /累计出现 1 次/)

  const duplicate = await call('mentor_review', {
    action: 'add_finding', title: '空列表时没有输出提示', severity: 'blocking',
    path: 'src/list.js', line: 12, observation: '重复',
  })
  assert.match(duplicate, /没有重复添加/)

  await call('mentor_review', {
    action: 'add_finding', title: '变量名 v 不表意', severity: 'polish', path: 'src/list.js',
    observation: '变量名太短', suggestion: '改成 todoItem', pattern: '命名',
  })
  let state = readState(cwd)
  assert.equal(state.findings.length, 2)
  assert.equal(state.patterns.length, 2)
  assert.equal(state.patterns.find((item) => item.name === '边界条件').occurrences.length, 1)

  await assert.rejects(call('mentor_review', { action: 'close', reviewId: 'r1', verdict: 'pass' }), /阻塞标注/)
  await call('mentor_review', { action: 'resolve', findingId: 'f1', resolution: 'fixed', note: '已加空列表分支' })
  const closed = await call('mentor_review', { action: 'close', reviewId: 'r1', verdict: 'pass', summary: '空列表问题已修复' })
  assert.match(closed, /已结束：通过/)
  state = readState(cwd)
  assert.equal(state.reviews[0].verdict, 'pass')
  assert.equal(state.findings[0].status, 'fixed')
  assert.equal(state.findings[1].status, 'open')
  await assert.rejects(call('mentor_review', { action: 'add_finding', title: 'x', observation: 'y', reviewId: 'r1' }), /已关闭/)
})

test('knowledge cards: add, duplicate guard, search by tag or text', async () => {
  const added = await call('mentor_card', {
    action: 'add', question: '为什么 npm test 找不到测试文件？',
    answer: 'Node 内置测试运行器默认匹配 *.test.js 等模式；先确认文件名与路径，再运行 node --test。',
    example: 'node --test test/add.test.js',
    why: '默认的匹配模式不认识你起的文件名',
    verify: '直接带路径运行应能列出 / 运行测试',
    tags: ['测试', 'node'],
  })
  assert.match(added, /已沉淀知识卡 c1/)
  await assert.rejects(call('mentor_card', { action: 'add', question: '为什么 npm  test 找不到测试文件？', answer: '另一个回答' }), /已有相同问题/)
  const found = await call('mentor_card', { action: 'search', query: '测试' })
  assert.match(found, /c1｜问题：为什么 npm test 找不到测试文件？/)
  assert.match(found, /node --test test\/add.test.js/)
  const none = await call('mentor_card', { action: 'search', query: '不存在的关键词' })
  assert.match(none, /没有匹配/)
})

test('error patterns: manual record with self-caught signal and list order', async () => {
  const first = await call('mentor_pattern', { action: 'record', name: '边界条件', context: '空数组', selfCaught: true })
  assert.match(first, /第 2 次/)
  assert.match(first, /自己发现/)
  await call('mentor_pattern', { action: 'record', name: '边界条件', context: '单元素数组' })
  const third = await call('mentor_pattern', { action: 'record', name: '边界条件', context: 'null 输入' })
  assert.match(third, /第 4 次/)
  const list = await call('mentor_pattern', { action: 'list' })
  assert.match(list, /边界条件 ×4/)
  assert.match(list, /其中自己发现 1 次/)
  const state = readState(cwd)
  assert.equal(state.patterns.find((item) => item.name === '边界条件').occurrences.length, 4)
  const status = await call('mentor_status')
  assert.match(status, /边界条件 ×4/)
})

test('HTTP routes: read state, claim a fix, reject bad input', async () => {
  const opened = await call('mentor_review', { action: 'open', unitId: 'u2', scope: 'add.test.js' })
  assert.match(opened, /r2/)
  await call('mentor_review', {
    action: 'add_finding', title: '没有断言返回值', severity: 'habit',
    path: 'add.test.js', line: 4, observation: '只调用了函数没检查结果', pattern: '缺少断言',
  })
  let state = readState(cwd)
  const target = state.findings.find((item) => item.title === '没有断言返回值')
  assert.ok(target)

  const stateRoute = routes.get('/mentor-bench/state')
  const response = await stateRoute.resource(new Request(`http://127.0.0.1/mentor-bench/state?sessionId=${session.id}`))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(payload.state.findings.length, 3)
  assert.equal(typeof payload.nextStep, 'string')
  assert.equal(payload.git.isRepo, false)
  assert.equal(response.headers.get('cache-control'), 'no-store')

  const missing = await stateRoute.resource(new Request('http://127.0.0.1/mentor-bench/state?sessionId=nope'))
  assert.equal(missing.status, 404)

  const actionRoute = routes.get('/mentor-bench/action')
  // Resource routes only answer GET/HEAD; the POST action is a Node-style
  // handler. Drive it with a minimal request stream and response recorder.
  const callAction = async (method, body) => {
    const text = body === undefined ? '' : JSON.stringify(body)
    const req = Readable.from(text ? [Buffer.from(text)] : [])
    req.method = method
    req.headers = { 'content-type': 'application/json' }
    const res = {
      statusCode: 0,
      headers: {},
      body: '',
      writeHead(status, headers) { this.statusCode = status; this.headers = headers; return this },
      end(data) { this.body = data ?? '' },
    }
    await actionRoute.handler(req, res)
    return { status: res.statusCode, headers: res.headers, payload: res.body ? JSON.parse(res.body) : null }
  }

  const claimResponse = await callAction('POST', { sessionId: session.id, kind: 'claim_fixed', findingId: target.id })
  assert.equal(claimResponse.status, 200)
  const claimed = claimResponse.payload
  assert.equal(claimed.ok, true)
  assert.equal(claimed.state.findings.find((item) => item.id === target.id).status, 'open')
  assert.ok(claimed.state.findings.find((item) => item.id === target.id).learnerClaimedAt)
  assert.equal(typeof claimed.nextStep, 'string')
  assert.match(claimed.nextStep, /学员已标记「已改好」待复核/)
  const afterClaimStatus = await call('mentor_status')
  assert.match(afterClaimStatus, /待复核/)

  const wrong = await callAction('POST', { sessionId: session.id, kind: 'nope' })
  assert.equal(wrong.status, 400)
  const unknownFinding = await callAction('POST', { sessionId: session.id, kind: 'claim_fixed', findingId: 'f999' })
  assert.equal(unknownFinding.status, 400)
  const wrongMethod = await callAction('GET')
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')
})

test('/mentor command reports status and hints at the workbench', async () => {
  const definition = commands.get('mentor')
  const result = await definition.handler({ agent, signal: new AbortController().signal })
  assert.equal(result.kind, 'success')
  assert.match(result.text, /带教状态/)
  assert.match(result.text, /工作台/)
})

test('state file is plain JSON under .mentor/state.json and contains no source changes', () => {
  const file = stateFileOf(cwd)
  assert.equal(file, path.join(cwd, '.mentor', 'state.json'))
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(raw.version, 2)
  assert.equal(raw.git.lastReviewedSha, null)
  assert.ok(Array.isArray(raw.units))
  // Only the plugin's state directory was created in the temporary workspace.
  assert.deepEqual(fs.readdirSync(cwd), ['.mentor'])
})

test('plugin manifest and display resources are present', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'))
  assert.equal(manifest.name, '@local/mentor-bench')
  assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
  for (const relative of ['index.js', 'client.js', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'icon.svg', 'README.md']) {
    assert.ok(fs.existsSync(path.join(packageRoot, relative)), `${relative} exists`)
  }
  const zh = JSON.parse(fs.readFileSync(path.join(packageRoot, 'locale/zh.json'), 'utf8'))
  const en = JSON.parse(fs.readFileSync(path.join(packageRoot, 'locale/en.json'), 'utf8'))
  assert.ok(zh.meta.title && zh.meta.description)
  assert.ok(en.meta.title && en.meta.description)
})

test.after(() => {
  fs.rmSync(cwd, { recursive: true, force: true })
})
