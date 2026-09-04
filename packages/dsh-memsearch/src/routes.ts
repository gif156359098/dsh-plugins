import { execFile, type ExecFileOptions } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { memsearchDirFor, readMemsearchConfigValue } from './search.js'
import { spawnMemsearchDetached } from './cli.js'

/** webServer 路由 handler 的 req/res 最小接口。 */
export interface ReqLike {
  method?: string
  url?: string
  on(event: string, cb: (chunk: string) => void): unknown
}
export interface ResLike {
  writeHead(status: number, headers: Record<string, string>): unknown
  end(payload: string): unknown
}

export interface WebServerLike {
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: ReqLike, res: ResLike) => void
  }): unknown
}

export interface RouteContext {
  agents?: {
    get?: (id: string) =>
      | {
          session?: { header?: { cwd?: string } }
          inbox?: { append?: (target: 'next-turn' | 'next-step', message: unknown) => void }
        }
      | undefined
  }
  logger: { warn?: (msg: string) => void }
  createUserMessage?: (text: string) => unknown
  /**
   * 环境探测：CLI 检测 + 默认项目目录 + 最近项目列表 + 全局记忆目录
   * （~/.memsearch/config.toml [[scopes]] 的可写路径；设置中心 root 作用域浏览全局记忆用）。
   */
  envProbe: () => {
    cliOk: boolean
    dir: string
    projects: string[]
    globalDirs: { name: string; dir: string }[]
  }
  /**
   * 枚举 DSH 设置中心已配置的 LLM provider + 模型（设置下拉用）。
   * llm 服务缺席（未装 provider 插件）时返回空数组，由调用方降级。
   */
  listModels?: () => Promise<{ id: string; name: string; models: { id: string; name: string }[] }[]>
  /**
   * 解析所选模型的能力元数据（reasoning 面：模型声明的档位 efforts + adapter
   * 默认档位）。返回 null = 无档位能力声明或查询失败（client 不渲染思考档位行）。
   */
  modelInfo?: (
    provider: string,
    model: string,
  ) => Promise<null | {
    efforts: readonly { id: string; name: string; description?: string }[]
    defaultEffort?: string
  }>
}

export interface SkillCandidate {
  name: string
  status: string
  description: string
  occurrences: number
  sources: string[]
  reason: string
  installedPaths: string[]
  updatedAt: string
}

const READ_FILE_MAX_BYTES = 256 * 1024
const MAX_BODY_BYTES = 64 * 1024
const TEXT_FILE_EXTS = new Set([
  'md',
  'markdown',
  'json',
  'txt',
  'toml',
  'yml',
  'yaml',
  'sh',
  'py',
  'js',
  'ts',
])

/** 读取 .memsearch/skill-candidates 下的候选（pending 优先，然后按名称）。 */
export function listSkillCandidates(memsearchDir: string): SkillCandidate[] {
  const candidatesDir = join(memsearchDir, 'skill-candidates')
  let entries
  try {
    entries = readdirSync(candidatesDir, { withFileTypes: true })
  } catch {
    return []
  }
  const out: SkillCandidate[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const metaPath = join(candidatesDir, entry.name, 'meta.json')
    let meta: Record<string, unknown>
    try {
      meta = JSON.parse(readFileSync(metaPath, 'utf-8')) as Record<string, unknown>
    } catch {
      continue
    }
    out.push({
      name: typeof meta.name === 'string' ? meta.name : entry.name,
      status: typeof meta.status === 'string' ? meta.status : 'candidate',
      description: typeof meta.description === 'string' ? meta.description : '',
      occurrences: typeof meta.occurrences === 'number' ? meta.occurrences : 0,
      sources: Array.isArray(meta.sources) ? (meta.sources as string[]) : [],
      reason: typeof meta.reason === 'string' ? meta.reason : '',
      installedPaths: Array.isArray(meta.installed_paths) ? (meta.installed_paths as string[]) : [],
      updatedAt:
        (typeof meta.updated_at === 'string' ? meta.updated_at : '') ||
        (typeof meta.created_at === 'string' ? meta.created_at : ''),
    })
  }
  out.sort((a, b) => {
    const pa = a.status === 'candidate' ? 0 : 1
    const pb = b.status === 'candidate' ? 0 : 1
    return pa - pb || a.name.localeCompare(b.name)
  })
  return out
}

/** `rel` 解析到 `root` 内（防穿越）；越界返回 null。 */
export function safeJoinWithin(root: string, rel: string): string | null {
  const abs = resolve(root, rel || '.')
  const rootResolved = resolve(root)
  const relPath = relative(rootResolved, abs)
  const inside =
    relPath === '' || (relPath !== '..' && !relPath.startsWith(`..${sep}`) && !isAbsolute(relPath))
  return inside ? abs : null
}

/** 解析项目根目录：显式 dir 参数 → 会话 cwd → 进程 cwd（设置页 root 作用域无会话时靠 dir 参数）。 */
export function resolveProjectDir(
  agents: RouteContext['agents'],
  sessionId: string,
  dirParam: string,
): string {
  if (dirParam) return dirParam
  const agent = agents?.get?.(sessionId)
  return agent?.session?.header?.cwd || process.cwd()
}

/** 解析蒸馏 skill 的安装目标：paths 配置首个（相对路径对项目目录解析），否则 ~/.agents/skills。 */
export function resolveSkillInstallTarget(
  memsearchCmd: string,
  projectDir: string,
  homeDir: string,
): string {
  const read = readMemsearchConfigValue(memsearchCmd, 'plugins.dsh.memory_to_skill.paths')
  if (read.ok && read.value) {
    try {
      const paths = JSON.parse(read.value) as unknown
      if (Array.isArray(paths) && paths.length > 0) {
        const first = String(paths[0])
        return first.startsWith('/') ? first : join(projectDir, first)
      }
    } catch {
      /* 落到 DSH 默认 */
    }
  }
  return join(homeDir, '.agents', 'skills')
}

/** 注册 skill-review 相关的 5 条 JSON 路由。 */
export function registerSkillReviewRoutes(
  ctx: RouteContext,
  webServer: WebServerLike,
  memsearchCmd: string,
): void {
  const readJsonBody = (req: ReqLike): Promise<Record<string, unknown>> =>
    new Promise((resolveBody) => {
      let body = ''
      // 请求流异常（客户端断开/提前中止）时按空 body 收尾，避免 Promise 永不落定。
      req.on('error', () => resolveBody({}))
      req.on('aborted', () => resolveBody({}))
      req.on('data', (chunk) => {
        if (body.length <= MAX_BODY_BYTES) {
          body += chunk
          // 超出 64KB 上限：按空 body 收尾（handler 因缺 name/action 自然返回 400），并停止继续累积。
          if (body.length > MAX_BODY_BYTES) resolveBody({})
        }
      })
      req.on('end', () => {
        try {
          resolveBody(JSON.parse(body || '{}') as Record<string, unknown>)
        } catch {
          resolveBody({})
        }
      })
    })
  const sendJson = (res: ResLike, status: number, payload: unknown): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(payload))
  }
  const memDirFor = (projectDir: string): string => memsearchDirFor(projectDir)

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/env',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const sessionId =
        new URL(req.url ?? '', 'http://localhost').searchParams.get('sessionId') ?? ''
      const probe = ctx.envProbe()
      sendJson(res, 200, {
        cliOk: probe.cliOk,
        dir: probe.dir || resolveProjectDir(ctx.agents, sessionId, ''),
        projects: probe.projects ?? [],
        globalDirs: probe.globalDirs ?? [],
      })
    },
  })

  // 设置中心「摘要后端」下拉的模型列表：枚举 DSH 已配置的 LLM provider + 模型。
  // llm 服务缺席时返回空数组，client 侧降级为仅显示固定选项。
  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/models',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      if (!ctx.listModels) return sendJson(res, 200, { providers: [] })
      ctx
        .listModels()
        .then((providers) => sendJson(res, 200, { providers }))
        .catch((error: Error) => {
          ctx.logger.warn?.(`[memsearch] listModels failed: ${error.message}`)
          sendJson(res, 200, { providers: [] })
        })
    },
  })

  // 设置中心「思考档位」下拉：懒加载所选模型声明的推理档位（reasoning efforts）。
  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/model-info',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '', 'http://localhost')
      const provider = url.searchParams.get('provider') ?? ''
      const model = url.searchParams.get('model') ?? ''
      if (!ctx.modelInfo || !provider || !model) return sendJson(res, 200, { reasoning: null })
      ctx
        .modelInfo(provider, model)
        .then((reasoning) => sendJson(res, 200, { reasoning }))
        .catch((error: Error) => {
          ctx.logger.warn?.('[memsearch] modelInfo failed: ' + error.message)
          sendJson(res, 200, { reasoning: null })
        })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/skill-candidates',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '', 'http://localhost')
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const dirParam = url.searchParams.get('dir') ?? ''
      sendJson(res, 200, {
        candidates: listSkillCandidates(
          memDirFor(resolveProjectDir(ctx.agents, sessionId, dirParam)),
        ),
      })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/skill-review',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      const body = await readJsonBody(req)
      const { sessionId, name, action, dir } = body
      const dirParam = typeof dir === 'string' ? dir : ''
      if (typeof name !== 'string' || (action !== 'review' && action !== 'install')) {
        return sendJson(res, 400, { error: 'name and action (review|install) are required' })
      }
      if (action === 'review') {
        // 非阻塞：把候选评审消息排队到 live agent 的 inbox（下一轮处理）。
        const agent = ctx.agents?.get?.(String(sessionId ?? ''))
        if (!agent) {
          return sendJson(res, 404, { error: `no live agent for session ${sessionId}` })
        }
        const text =
          `[memsearch] Skill candidate "${name}" is ready for review.\n\n` +
          `Read the candidate at .memsearch/skill-candidates/${name}/ (SKILL.md plus meta.json), ` +
          `verify it against the cited memory journals, decide whether it is worth installing, ` +
          `and report your recommendation to the user. Installation stays a manual step: ` +
          `memsearch skills install ${name} --path <dir>.`
        // createUserMessage 由宿主注入（dsh-llm）；此处通过 ctx 上可选的 messageFactory 提供。
        const message = ctx.createUserMessage
          ? ctx.createUserMessage(text)
          : Object.freeze({
              id: crypto.randomUUID(),
              role: 'user',
              content: [{ type: 'text', text }],
              source: {
                kind: 'plugin',
                plugin: 'memsearch',
                form: 'snapshot',
                sections: [{ name: 'memsearch', text }],
              },
            })
        agent.inbox?.append?.('next-turn', message)
        return sendJson(res, 200, { ok: true, action, name, injected: true })
      }
      // install：后台 `memsearch skills install`（detached + unref）。
      const projectDir = resolveProjectDir(ctx.agents, String(sessionId ?? ''), dirParam)
      const target = resolveSkillInstallTarget(
        memsearchCmd,
        projectDir,
        process.env.HOME || process.env.USERPROFILE || '',
      )
      spawnMemsearchDetached(
        memsearchCmd,
        ['skills', 'install', name, '--path', target],
        {
          cwd: projectDir,
          timeoutMs: 60000,
          env: { ...process.env, MEMSEARCH_NO_WATCH: '1' },
        },
        (error) => {
          if (error) ctx.logger.warn?.(`[memsearch] skill install failed: ${error.message}`)
        },
      )
      return sendJson(res, 200, { ok: true, action, name, started: true, target })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/open-memsearch',
    handler: async (req, res) => {
      if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' })
      const body = await readJsonBody(req)
      const { sessionId, scope, dir } = body
      const dirParam = typeof dir === 'string' ? dir : ''
      const memDir = memDirFor(resolveProjectDir(ctx.agents, String(sessionId ?? ''), dirParam))
      const target = scope === 'candidates' ? join(memDir, 'skill-candidates') : memDir
      if (!existsSync(target)) {
        return sendJson(res, 404, {
          ok: false,
          error: `no such directory: ${target}`,
          path: target,
        })
      }
      // 平台差异：Windows 用 explorer，其余用 xdg-open。
      const opener = process.platform === 'win32' ? 'explorer.exe' : 'xdg-open'
      const child = execFile(
        opener,
        [target],
        {
          detached: true,
          stdio: 'ignore',
          timeout: 10000,
          // detached 不在 ExecFileOptions 类型中，与 install 路由同样显式断言
        } as ExecFileOptions,
        (error) => {
          if (error) ctx.logger.warn?.(`[memsearch] open dir failed: ${error.message}`)
        },
      )
      child.unref()
      return sendJson(res, 200, { ok: true, path: target })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/list-memsearch',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '', 'http://localhost')
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const relPath = url.searchParams.get('path') ?? ''
      // dir 为显式浏览根（绝对目录，如全局 scope 路径）；留空时按会话 cwd 定位项目 .memsearch。
      const dirParam = url.searchParams.get('dir') ?? ''
      const root = dirParam || memDirFor(resolveProjectDir(ctx.agents, sessionId, ''))
      const abs = safeJoinWithin(root, relPath)
      if (abs === null) return sendJson(res, 400, { error: 'path outside browse root' })
      let realAbs: string | null | undefined
      try {
        const rootReal = realpathSync(root)
        const absReal = realpathSync(abs)
        const relReal = relative(rootReal, absReal)
        realAbs =
          relReal === '' ||
          (relReal !== '..' && !relReal.startsWith(`..${sep}`) && !isAbsolute(relReal))
            ? absReal
            : null
      } catch {
        realAbs = undefined
      }
      if (realAbs === null) return sendJson(res, 400, { error: 'path outside browse root' })
      if (realAbs === undefined)
        return sendJson(res, 404, { error: `no such directory: ${abs}`, path: abs })
      let entries
      try {
        entries = readdirSync(realAbs, { withFileTypes: true })
      } catch {
        return sendJson(res, 404, { error: `no such directory: ${abs}`, path: abs })
      }
      const dirs: string[] = []
      const files: string[] = []
      for (const e of entries) {
        if (e.name.startsWith('.')) continue
        if (e.isDirectory()) dirs.push(e.name)
        else if (e.isFile()) files.push(e.name)
      }
      dirs.sort()
      files.sort()
      sendJson(res, 200, { path: abs, rel: relPath, dirs, files })
    },
  })

  webServer.register({
    kind: 'exact',
    path: '/memsearch-dsh/read-file',
    handler: (req, res) => {
      if (req.method !== 'GET') return sendJson(res, 405, { error: 'method not allowed' })
      const url = new URL(req.url ?? '', 'http://localhost')
      const sessionId = url.searchParams.get('sessionId') ?? ''
      const relPath = url.searchParams.get('path') ?? ''
      // dir 为显式浏览根（绝对目录）；留空时按会话 cwd 定位项目 .memsearch。
      const dirParam = url.searchParams.get('dir') ?? ''
      const root = dirParam || memDirFor(resolveProjectDir(ctx.agents, sessionId, ''))
      const abs = safeJoinWithin(root, relPath)
      if (abs === null) return sendJson(res, 400, { error: 'path outside browse root' })
      let realAbs: string | null | undefined
      try {
        const rootReal = realpathSync(root)
        const absReal = realpathSync(abs)
        const relReal = relative(rootReal, absReal)
        realAbs =
          relReal === '' ||
          (relReal !== '..' && !relReal.startsWith(`..${sep}`) && !isAbsolute(relReal))
            ? absReal
            : null
      } catch {
        realAbs = undefined
      }
      if (realAbs === null) return sendJson(res, 400, { error: 'path outside browse root' })
      if (realAbs === undefined)
        return sendJson(res, 404, { error: `no such file: ${abs}`, path: abs })
      let stat
      try {
        stat = statSync(realAbs)
      } catch {
        return sendJson(res, 404, { error: `no such file: ${abs}`, path: abs })
      }
      if (!stat.isFile()) return sendJson(res, 400, { error: 'not a file' })
      if (stat.size > READ_FILE_MAX_BYTES) {
        return sendJson(res, 413, {
          error: `file too large (${stat.size} bytes, max ${READ_FILE_MAX_BYTES})`,
        })
      }
      const ext = extname(realAbs).slice(1).toLowerCase()
      if (!TEXT_FILE_EXTS.has(ext)) {
        return sendJson(res, 415, { error: `unsupported file type: .${ext}` })
      }
      let content: string
      try {
        content = readFileSync(realAbs, 'utf-8')
      } catch {
        return sendJson(res, 500, { error: 'read failed' })
      }
      sendJson(res, 200, { path: abs, rel: relPath, name: basename(abs), ext, content })
    },
  })
}
