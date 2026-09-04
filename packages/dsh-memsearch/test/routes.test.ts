import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  listSkillCandidates,
  registerSkillReviewRoutes,
  resolveProjectDir,
  safeJoinWithin,
  type RouteContext,
  type WebServerLike,
} from '../src/routes.js'

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-memsearch-routes-'))
  tmpDirs.push(dir)
  return dir
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

describe('safeJoinWithin', () => {
  it('正常相对路径解析在 root 内', () => {
    const root = 'C:/proj/.memsearch'
    // 期望值用 join 计算以兼容 Windows 分隔符（POSIX 上仍为 'C:/proj/.memsearch/memory/2026-08-01.md'）
    expect(safeJoinWithin(root, 'memory/2026-08-01.md')).toBe(join(root, 'memory/2026-08-01.md'))
  })
  it('穿越路径被拒绝', () => {
    const root = 'C:/proj/.memsearch'
    expect(safeJoinWithin(root, '../secret.txt')).toBeNull()
    expect(safeJoinWithin(root, 'a/../../secret.txt')).toBeNull()
  })
})

describe('resolveProjectDir', () => {
  const agentWithCwd = (cwd: string): unknown => ({
    get: () => ({ session: { header: { cwd } } }),
  })
  it('显式 dir 参数优先于会话 cwd', () => {
    expect(resolveProjectDir(agentWithCwd('C:/session') as never, 's1', 'C:/explicit')).toBe(
      'C:/explicit',
    )
  })
  it('无 dir 参数时回退会话 cwd', () => {
    expect(resolveProjectDir(agentWithCwd('C:/session') as never, 's1', '')).toBe('C:/session')
  })
  it('会话不可用时回退进程 cwd', () => {
    expect(resolveProjectDir(undefined, 's1', '')).toBe(process.cwd())
  })
})

describe('listSkillCandidates', () => {
  it('candidate 优先于 installed，同状态按名称排序；坏 meta 跳过', () => {
    const root = makeTmp()
    const dir = join(root, 'skill-candidates')
    mkdirSync(join(dir, 'zeta'), { recursive: true })
    writeFileSync(
      join(dir, 'zeta', 'meta.json'),
      JSON.stringify({ name: 'zeta', status: 'candidate', occurrences: 1 }),
    )
    mkdirSync(join(dir, 'alpha'), { recursive: true })
    writeFileSync(
      join(dir, 'alpha', 'meta.json'),
      JSON.stringify({ name: 'alpha', status: 'installed', installed_paths: ['/x'] }),
    )
    mkdirSync(join(dir, 'broken'), { recursive: true })
    writeFileSync(join(dir, 'broken', 'meta.json'), 'not json')
    const list = listSkillCandidates(root)
    expect(list.map((c) => c.name)).toEqual(['zeta', 'alpha'])
    expect(list[1].installedPaths).toEqual(['/x'])
  })
})

describe('models 路由', () => {
  interface CapturedRoute {
    path: string
    handler: (req: unknown, res: unknown) => void
  }

  /** 注册 skill-review 路由并捕获全部 handler；返回 models 路由 + 一个可复用的 res 收集器。 */
  function captureModelsRoute(ctx: RouteContext): {
    handler: (req: unknown, res: unknown) => void
    call: (req?: unknown) => Promise<unknown>
  } {
    const routes: CapturedRoute[] = []
    const webServer: WebServerLike = {
      register(route) {
        // WebServerLike 的 handler 是 (ReqLike, ResLike) => void；这里窄化为 unknown 便于直接调用
        routes.push({
          path: route.path,
          handler: route.handler as (req: unknown, res: unknown) => void,
        })
      },
    }
    registerSkillReviewRoutes(ctx, webServer, 'memsearch')
    const handler = routes.find((r) => r.path === '/memsearch-dsh/models')!.handler
    // 返回一次调用即收集一次响应的 res mock
    const call = (
      req: unknown = { method: 'GET', url: '/memsearch-dsh/models' },
    ): Promise<unknown> =>
      new Promise((resolve) => {
        const res = {
          writeHead(): unknown {
            return undefined
          },
          end(payload: string): unknown {
            resolve(JSON.parse(payload) as unknown)
            return undefined
          },
        }
        handler(req, res)
      })
    return { handler, call }
  }

  const baseCtx = (): RouteContext => ({
    envProbe: () => ({ cliOk: true, dir: '', projects: [], globalDirs: [] }),
    logger: {},
  })

  it('llm 服务缺席（无 listModels）时返回空 providers', async () => {
    const { call } = captureModelsRoute(baseCtx())
    expect(await call()).toEqual({ providers: [] })
  })

  it('枚举 provider + 模型（异步完成后写入响应）', async () => {
    const ctx = baseCtx()
    ctx.listModels = async () => [
      {
        id: 'deepseek-official',
        name: 'DeepSeek',
        models: [
          { id: 'deepseek-v4-flash', name: 'deepseek-v4-flash' },
          { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro' },
        ],
      },
    ]
    const { call } = captureModelsRoute(ctx)
    expect(await call()).toEqual({
      providers: [
        {
          id: 'deepseek-official',
          name: 'DeepSeek',
          models: [
            { id: 'deepseek-v4-flash', name: 'deepseek-v4-flash' },
            { id: 'deepseek-v4-pro', name: 'deepseek-v4-pro' },
          ],
        },
      ],
    })
  })

  it('listModels 抛错时降级为空列表', async () => {
    const ctx = baseCtx()
    ctx.listModels = async () => {
      throw new Error('llm unavailable')
    }
    const { call } = captureModelsRoute(ctx)
    expect(await call()).toEqual({ providers: [] })
  })

  it('非 GET 返回 405', async () => {
    const { call } = captureModelsRoute(baseCtx())
    const body = (await call({ method: 'POST', url: '/memsearch-dsh/models' })) as {
      error?: string
    }
    expect(body.error).toBe('method not allowed')
  })
})

describe('model-info 路由', () => {
  interface CapturedRoute {
    path: string
    handler: (req: unknown, res: unknown) => void
  }

  function captureModelInfoRoute(ctx: RouteContext): {
    call: (req?: unknown) => Promise<unknown>
  } {
    const routes: CapturedRoute[] = []
    const webServer: WebServerLike = {
      register(route) {
        routes.push({
          path: route.path,
          handler: route.handler as (req: unknown, res: unknown) => void,
        })
      },
    }
    registerSkillReviewRoutes(ctx, webServer, 'memsearch')
    const handler = routes.find((r) => r.path === '/memsearch-dsh/model-info')!.handler
    const call = (
      req: unknown = {
        method: 'GET',
        url: '/memsearch-dsh/model-info?provider=deepseek-official&model=deepseek-v4-pro',
      },
    ): Promise<unknown> =>
      new Promise((resolve) => {
        const res = {
          writeHead(): unknown {
            return undefined
          },
          end(payload: string): unknown {
            resolve(JSON.parse(payload) as unknown)
            return undefined
          },
        }
        handler(req, res)
      })
    return { call }
  }

  const baseCtx = (): RouteContext => ({
    envProbe: () => ({ cliOk: true, dir: '', projects: [], globalDirs: [] }),
    logger: {},
  })

  it('无 modelInfo 回调或缺参时返回 reasoning null', async () => {
    const { call } = captureModelInfoRoute(baseCtx())
    expect(await call()).toEqual({ reasoning: null })
    expect(await call({ method: 'GET', url: '/memsearch-dsh/model-info?provider=x' })).toEqual({
      reasoning: null,
    })
  })

  it('解析模型声明的推理档位（efforts + 默认档位）', async () => {
    const ctx = baseCtx()
    ctx.modelInfo = async () => ({
      efforts: [
        { id: 'low', name: 'Low' },
        { id: 'high', name: 'High' },
      ],
      defaultEffort: 'high',
    })
    const { call } = captureModelInfoRoute(ctx)
    expect(await call()).toEqual({
      reasoning: {
        efforts: [
          { id: 'low', name: 'Low' },
          { id: 'high', name: 'High' },
        ],
        defaultEffort: 'high',
      },
    })
  })

  it('resolveModelInfo 抛错时降级为 reasoning null', async () => {
    const ctx = baseCtx()
    ctx.modelInfo = async () => {
      throw new Error('adapter unavailable')
    }
    const { call } = captureModelInfoRoute(ctx)
    expect(await call()).toEqual({ reasoning: null })
  })

  it('非 GET 返回 405', async () => {
    const { call } = captureModelInfoRoute(baseCtx())
    const body = (await call({ method: 'POST', url: '/memsearch-dsh/model-info' })) as {
      error?: string
    }
    expect(body.error).toBe('method not allowed')
  })
})
