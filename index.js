/**
 * Mentor Bench — host half.
 *
 * Registers the mentor contract in the system prompt, seven narrow state
 * tools, the /mentor command, and two same-origin JSON routes that power the
 * composer workbench. It never edits learner source files.
 */
import { readState, mutateState } from './lib/store.js'
import { buildMentorPrompt, cwdOfSession, MENTOR_SECTION_NAME, MENTOR_SECTION_ORDER } from './lib/prompt.js'
import { claimFindingFixedInState, registerMentorTools } from './lib/tools.js'
import { nextStepOf, statusText } from './lib/summary.js'
import { gitSummary } from './lib/git.js'

export const name = 'mentor-bench'
export const inject = ['tools', 'systemPrompt', 'sessions', 'workingDirectory', 'commands']

const STATE_PATH = '/mentor-bench/state'
const ACTION_PATH = '/mentor-bench/action'

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function cwdForRequest(ctx, sessionId) {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return { error: '缺少 sessionId。' }
  const session = ctx.sessions.get(sessionId)
  if (!session) return { error: '这个会话已不在运行，带教状态不可用。' }
  const cwd = cwdOfSession(ctx, session)
  if (!cwd) return { error: '这个会话没有工作目录，带教状态不可用。' }
  return { cwd }
}

export function apply(ctx) {
  ctx.systemPrompt.section({
    name: MENTOR_SECTION_NAME,
    order: MENTOR_SECTION_ORDER,
    interpolate: false,
    text: (context) => buildMentorPrompt(ctx, context.session),
  })

  registerMentorTools(ctx)

  ctx.commands.register({
    name: 'mentor',
    description: '带教导师：查看当前项目状态、当前单元与下一步。',
    handler: async ({ agent, signal }) => {
      try {
        const cwd = await ctx.workingDirectory.ensure(agent, signal)
        const state = readState(cwd)
        return {
          kind: 'success',
          text: `${statusText(state, gitSummary(cwd, state))}\n\n工作台：输入框下方的「带教」条 → 「工作台」。\n对导师说「帮我规划这个项目」「开始审查」「开始验收」即可进入对应环节。`,
        }
      } catch (error) {
        return { kind: 'error', text: `带教状态读取失败：${error instanceof Error ? error.message : String(error)}` }
      }
    },
  })

  // The workbench is part of the web GUI only. In a headless profile the
  // tools and prompt still work; the route registration is simply skipped.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: STATE_PATH,
      auth: 'required',
      resource: async (request) => {
        if (request.method !== 'GET') return json(405, { ok: false, error: 'method not allowed' })
        try {
          const url = new URL(request.url)
          const resolved = cwdForRequest(ctx, url.searchParams.get('sessionId') ?? '')
          if (resolved.error) return json(404, { ok: false, error: resolved.error })
          const state = readState(resolved.cwd)
          return json(200, { ok: true, state, nextStep: nextStepOf(state), git: gitSummary(resolved.cwd, state) })
        } catch (error) {
          return json(500, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'mentor-bench: state route')

    // Resource routes only answer GET/HEAD; a browser POST needs a
    // Node-style handler, which owns the response lifecycle itself.
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: ACTION_PATH,
      auth: 'required',
      handler: async (req, res) => {
        const send = (status, payload, extra = {}) => {
          res.writeHead(status, {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
            ...extra,
          })
          res.end(JSON.stringify(payload))
        }
        if (req.method !== 'POST') {
          send(405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
          return
        }
        try {
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += buffer.length
            if (size > 65536) {
              send(413, { ok: false, error: 'request body too large' })
              return
            }
            chunks.push(buffer)
          }
          let body
          try {
            body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
          } catch {
            send(400, { ok: false, error: 'request body must be JSON' })
            return
          }
          const resolved = cwdForRequest(ctx, body?.sessionId)
          if (resolved.error) return send(404, { ok: false, error: resolved.error })
          if (body.kind !== 'claim_fixed') return send(400, { ok: false, error: `unknown action: ${String(body.kind)}` })
          const findingId = typeof body.findingId === 'string' ? body.findingId : ''
          let text = ''
          await mutateState(resolved.cwd, (state) => {
            const finding = claimFindingFixedInState(state, findingId, typeof body.note === 'string' ? body.note : '')
            text = `标注 ${finding.id} 已提交复核（状态仍为待处理）。请导师复核后再关闭。`
          })
          const state = readState(resolved.cwd)
          send(200, { ok: true, state, nextStep: nextStepOf(state), git: gitSummary(resolved.cwd, state), text })
        } catch (error) {
          send(400, { ok: false, error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'mentor-bench: action route')
  })
}
