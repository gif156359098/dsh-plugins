import { Context } from '@deepseek-ai/cordis'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import {
  captureExists,
  memoryDirForProject,
  renderTurn,
  sessionLogPath,
  writeCapture,
} from './capture.js'
import { runMaintenance } from './maintenance.js'
import {
  Config,
  DEFAULT_AGENT_NAME,
  INJECT_SEARCH_BUDGET_MS,
  INJECT_SEARCH_CACHE_TTL_MS,
  MAINTENANCE_INTERVAL_MS,
  NS,
  REINJECT_INTERVAL_MS,
  SEARCH_FAILURE_BACKOFF_MS,
} from './model.js'
import { registerMemoryRecallSkill } from './recall.js'
import { registerSkillReviewRoutes } from './routes.js'
import {
  deriveCollection,
  hasMemoryFiles,
  indexMemory,
  latestMemoryFileMtime,
  memsearchDirFor,
  readMemsearchConfigValue,
  renderMemoryBlock,
  runSearch,
  type SearchChunk,
} from './search.js'
import { detectMemsearchCmd, runMemsearchSync } from './cli.js'
import { resolveSummarizeMode, summarizeTurn, type SummarizeOptions } from './summarize.js'
import { loadKnownProjects, persistKnownProjects, rememberProject } from './projects.js'
import { readGlobalScopes } from './scopes.js'
import type { MemsearchConfig, SummarizeMode } from './model.js'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
// 类型级 import：把各包对 cordis Context / Events 的 declare module 合并拉进本包程序。
// ctx.agents + 'agent/pre-step' ← dsh-agent（runtime-types.d.ts）；ctx.skills ←
// dsh-skill；'session/event' / 'session/disposed' ← dsh-session。
// 删除会使上述 ctx.* 属性/事件名类型检查失败。
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 类型级 import：拉入 declare module 增强（见上），构建时被 esbuild 擦除
import type { Agent } from '@deepseek-ai/dsh-agent'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 Context.skills
import type { SkillRegistry } from '@deepseek-ai/dsh-skill'
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- 同上：声明 session/event 与 session/disposed
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
// dsh-session-persistence 不是本包依赖，其 declare module 增强无法经 import 拉入；
// 此处以最小局部增强声明 ctx.sessionPersistence（运行时值由宿主注入，duck-typed）。
declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionPersistence?: unknown
  }
}

export const name = 'dsh-memsearch'

/** 插件依赖的服务（Cordis inject 声明）。 */
export const inject = ['agents', 'skills', 'sessionPersistence', 'llm']

const PLUGIN_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 探测 memsearch CLI 真实可用：跑一次 `--version`（与 runSearch 同一原生执行路径）。 */
function probeMemsearchCli(memsearchCmd: string): boolean {
  return runMemsearchSync(memsearchCmd, ['--version'], { timeoutMs: 5000 }).ok
}

export function apply(ctx: Context, config: MemsearchConfig): void {
  // 递归防护：summarizer 子 agent 内保持 inert（防自捕获死循环）。
  if (process.env.MEMSEARCH_DSH_SUMMARIZE === '1') {
    ctx.logger?.debug?.('[memsearch] summarize sub-agent: plugin inert')
    return
  }

  // 官方 settings 接线：UI 可改、live 生效；entry 为 schema 默认值兜底。
  // ctx.inject: settings 是异步可用的 service，直接 ctx.settings 访问会因
  // 未声明 inject 报错；回调在 settings 可用后执行，加载时序无关
  // （settings 缺席时 installSection 不执行，其余功能照常）。
  let source: () => MemsearchConfig = () => config
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: (current) => {
        source = () => current() as MemsearchConfig
      },
      onChange: () => {
        // 配置变更时重解析摘要后端（新枚举由 normalizeSummarizeMode 归一化）。
        const resolved = resolveSummarizeMode(
          {
            summarizeMode: source().summarizeMode,
            summarizeProvider: source().summarizeProvider,
            summarizeModel: source().summarizeModel,
          },
          ctx.logger,
        )
        opts.summarizeMode = resolved.mode
        if (resolved.provider) opts.summarizeProvider = resolved.provider
        if (resolved.model) opts.summarizeModel = resolved.model
        opts.summarizeReasoningEffort = source().summarizeReasoningEffort || undefined
        opts.summarizeMaxAttempts = source().summarizeMaxAttempts || undefined
      },
    })
  })

  const opts = {
    injectEnabled: source().injectEnabled,
    summarizeEnabled: source().summarizeEnabled,
    summarizeMode: source().summarizeMode as SummarizeMode,
    summarizeProvider: source().summarizeProvider || undefined,
    summarizeModel: source().summarizeModel || undefined,
    summarizeReasoningEffort: source().summarizeReasoningEffort || undefined,
    summarizeMaxAttempts: source().summarizeMaxAttempts || undefined,
    // dsh-model 后端：进程内直连 DSH LLM 服务（inject 已声明 'llm'，此处结构对齐 LlmLike）。
    llm: ctx.llm as SummarizeOptions['llm'] | undefined,
    agentName: DEFAULT_AGENT_NAME,
    milvusUri: '',
  }

  const memsearchCmd = detectMemsearchCmd()
  opts.milvusUri = readMemsearchConfigValue(memsearchCmd, 'milvus.uri').value || ''

  const collectionCache = new Map<string, string | undefined>()
  const bootProjectDir = process.cwd()
  // 最近捕获的项目列表（设置页 root 作用域按项目浏览记忆；持久化到 ~/.memsearch，重启不丢）。
  let knownProjects = loadKnownProjects()
  const markProject = (projectDir: string): void => {
    if (!projectDir) return
    knownProjects = rememberProject(knownProjects, projectDir)
    persistKnownProjects(knownProjects)
  }
  const bootCollection = deriveCollection(bootProjectDir)
  const resolveCollection = (projectDir: string): string | undefined => {
    const cached = collectionCache.get(projectDir)
    if (cached !== undefined) return cached
    const resolved = deriveCollection(projectDir)
    collectionCache.set(projectDir, resolved)
    return resolved
  }
  const projectDirFor = (session: { header?: { cwd?: string } } | undefined): string =>
    session?.header?.cwd || process.cwd()
  const memDirFor = (projectDir: string): string => memoryDirForProject(memsearchDirFor(projectDir))

  // --- 注入节流与搜索缓存（进程内） ---
  interface InjectionState {
    lastInjectHash?: string
    lastInjectTime?: number
    lastMemoryMtime?: number | null
  }
  const injectionStates = new Map<string, InjectionState>()
  const searchCache = new Map<string, { at: number; promise: Promise<SearchChunk[] | null> }>()
  const searchFailureWarned = new Set<string>()
  const runSearchCached = (
    searchOpts: Parameters<typeof runSearch>[0],
  ): Promise<SearchChunk[] | null> => {
    const key = JSON.stringify([
      searchOpts.memsearchCmd,
      searchOpts.query,
      searchOpts.collection,
      searchOpts.projectDir,
      searchOpts.milvusUri,
    ])
    const now = Date.now()
    const cached = searchCache.get(key)
    if (cached && now - cached.at < INJECT_SEARCH_CACHE_TTL_MS) return cached.promise
    const promise = runSearch(searchOpts)
    searchCache.set(key, { at: now, promise })
    return promise
  }

  // --- Recall skill（懒注册：有记忆文件才注册，无记忆会话不再承担技能前缀成本） ---
  let recallRegistered = false
  const ensureRecallSkill = (projectDir: string): void => {
    if (recallRegistered) return
    const memoryDir = memDirFor(projectDir)
    if (!hasMemoryFiles(memoryDir)) return
    const collection = resolveCollection(projectDir)
    if (!collection) return
    recallRegistered = registerMemoryRecallSkill({
      skills: ctx.skills,
      pluginDir: PLUGIN_DIR,
      agentName: opts.agentName,
      memsearchCmd,
      projectDir,
      collection,
      milvusUri: opts.milvusUri,
      logger: ctx.logger,
    })
  }
  ensureRecallSkill(bootProjectDir)

  // --- 预步注入：仅在有相关记忆时注入（否则零上下文成本） ---
  // 注入搜索带预算：CLI 每次调用都是冷启动（Python + ONNX 模型加载，秒级），
  // 超过预算立即放行模型（跳过本次注入），搜索结果后台完成后进 60s 缓存供后续轮次复用；
  // CLI 确定性失败后进入冷却，冷却期内直接跳过（如 Windows milvus-lite 不可用）。
  let searchBackoffUntil = 0
  const runSearchCachedWithBudget = (
    searchOpts: Parameters<typeof runSearch>[0],
    budgetMs: number,
  ): Promise<{ chunks: SearchChunk[] | null; timedOut: boolean }> => {
    const promise = runSearchCached(searchOpts)
    if (budgetMs <= 0) return promise.then((chunks) => ({ chunks, timedOut: false }))
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve({ chunks: null, timedOut: true }), budgetMs)
      promise.then(
        (chunks) => {
          clearTimeout(timer)
          resolve({ chunks, timedOut: false })
        },
        () => {
          clearTimeout(timer)
          resolve({ chunks: null, timedOut: false })
        },
      )
    })
  }
  ctx.on(
    'agent/pre-step',
    async ({ agent, step, signal }, next) => {
      const decision = await next()
      if (!source().injectEnabled) return decision
      if (decision.kind === 'reject' || signal.aborted) return decision
      if (step !== 1) return decision

      const question = (decision.messages || [])
        .map((message) => textFromContent(message.content))
        .find((text) => text.length > 0)
      if (!question || question.length < 3) return decision

      const projectDir = projectDirFor(agent.session)
      const memoryDir = memDirFor(projectDir)
      if (!hasMemoryFiles(memoryDir)) return decision

      // 冷却期内或记忆文件未变时不重新注入：首轮注入 + 记忆变化时刷新，
      // 避免逐轮在 prompt 末尾追加新的 miss token。
      const sessionId = String(agent.session.id)
      const state = injectionStates.get(sessionId)
      const memoryMtime = latestMemoryFileMtime(memoryDir)
      const now = Date.now()
      if (state?.lastInjectHash) {
        if (now - (state.lastInjectTime ?? 0) < REINJECT_INTERVAL_MS) return decision
        if (
          state.lastMemoryMtime !== undefined &&
          memoryMtime !== null &&
          state.lastMemoryMtime === memoryMtime
        ) {
          return decision
        }
      }

      const collection = resolveCollection(projectDir)
      if (!collection) return decision
      // CLI 冷却期内直接跳过（环境问题：不再每次白等冷启动）。
      if (now < searchBackoffUntil) return decision
      const { chunks, timedOut } = await runSearchCachedWithBudget(
        {
          memsearchCmd,
          query: question,
          collection,
          projectDir,
          milvusUri: opts.milvusUri,
        },
        INJECT_SEARCH_BUDGET_MS,
      )
      if (timedOut) {
        // 预算耗尽：不阻塞模型，本次跳过注入；搜索结果后台完成后进缓存供后续轮次复用。
        ctx.logger.debug?.('[memsearch] inject search over budget; skipped injection')
        return decision
      }
      if (chunks === null) {
        // null = CLI 失败（区别于「无相关记忆」的空数组），只告警一次并进入冷却。
        if (!searchFailureWarned.has(collection)) {
          searchFailureWarned.add(collection)
          ctx.logger.warn(
            '[memsearch] search failed; memory injection paused (check memsearch config / embedding credentials / Milvus availability)',
          )
        }
        searchBackoffUntil = Date.now() + SEARCH_FAILURE_BACKOFF_MS
        return decision
      }
      if (chunks.length === 0) return decision

      const text = renderMemoryBlock(chunks)
      const blockHash = createHash('sha256').update(text).digest('hex')
      if (state && state.lastInjectHash === blockHash) return decision
      const memoryMessage = createUserMessage({
        content: [{ type: 'text', text }],
        source: {
          kind: 'plugin',
          plugin: name,
          form: 'snapshot',
          sections: [{ name, text }],
        },
      })
      injectionStates.set(sessionId, {
        lastInjectHash: blockHash,
        lastInjectTime: now,
        lastMemoryMtime: memoryMtime,
      })
      return { kind: 'enter', messages: [...decision.messages, memoryMessage] }
    },
    { prepend: true },
  )

  // --- Capture：turn/end → 摘要（可选）→ 写记忆 + 后台索引（串行化 + 去重） ---
  let captureChain: Promise<void> = Promise.resolve()
  const enqueueCapture = (work: () => Promise<void>): void => {
    captureChain = captureChain.then(work).catch((error: Error) => {
      ctx.logger.warn(`[memsearch] capture failed: ${error.message}`)
    })
  }

  const processTurn = async (
    session: {
      id: string
      header?: { cwd?: string }
      // 0.1.2-alpha.4：Session.events 已移除，改为按需快照读取（见 capture.ts 的 SessionLike）
      snapshotEvents?: () => readonly unknown[]
    },
    turnEndEvent: { data: { turn: number } },
  ): Promise<void> => {
    const projectDir = projectDirFor(session)
    const render = renderTurn(session as never, turnEndEvent)
    if (!render) return
    const sessionId = session.id
    const turn = turnEndEvent.data.turn
    const dbPath = sessionLogPath(ctx.sessionPersistence, session as never)
    const memoryDir = memDirFor(projectDir)
    if (captureExists(memoryDir, sessionId, turn)) return

    let body = render
    if (source().summarizeEnabled) {
      try {
        const summary = await summarizeTurn(ctx.logger, { ...opts, projectDir }, PLUGIN_DIR, render)
        if (summary) {
          body = summary
        } else {
          ctx.logger.warn('[memsearch] summarizer returned empty output; wrote unavailable note')
          body =
            '- Memory summary unavailable: summarizer returned empty output. Use the transcript anchor for progressive disclosure.'
        }
      } catch (error) {
        const reason = String((error as Error).message)
          .replace(/\s+/g, ' ')
          .trim()
        ctx.logger.warn(`[memsearch] summarization failed (${reason}); wrote unavailable note`)
        body = `- Memory summary unavailable: ${reason}; transcript content was omitted. Use the transcript anchor for progressive disclosure.`
      }
    }
    writeCapture(memoryDir, body, sessionId, turn, dbPath)
    markProject(projectDir)
    ensureRecallSkill(projectDir)
    const collection = resolveCollection(projectDir)
    if (collection && hasMemoryFiles(memoryDir)) {
      indexMemory({
        pluginDir: PLUGIN_DIR,
        memsearchCmd,
        memoryDir,
        collection,
        projectDir,
        milvusUri: opts.milvusUri,
      })
    }
  }

  ctx.on('session/event', (session, event) => {
    // live 门控：监听器无条件注册，运行时开关即时生效（与 injectEnabled 一致）。
    if (!source().captureEnabled) return
    if (event.type !== 'turn/end') return
    try {
      enqueueCapture(() => processTurn(session as never, event as never))
    } catch (error) {
      ctx.logger.warn(`[memsearch] capture listener failed: ${String(error)}`)
    }
  })

  // --- Maintenance：session/disposed + 6h 兜底定时器 ---
  const maintenanceTimer = setInterval(() => {
    try {
      const memoryDir = memDirFor(bootProjectDir)
      if (!existsSync(memoryDir)) return
      runMaintenance({
        pluginDir: PLUGIN_DIR,
        projectDir: bootProjectDir,
        memsearchDir: memoryDir,
        logger: ctx.logger,
      })
    } catch (error) {
      ctx.logger.warn(`[memsearch] maintenance timer failed: ${String(error)}`)
    }
  }, MAINTENANCE_INTERVAL_MS)
  maintenanceTimer.unref?.()

  ctx.on('session/disposed', (session) => {
    try {
      const projectDir = projectDirFor(session as { header?: { cwd?: string } })
      const memoryDir = memDirFor(projectDir)
      if (!existsSync(memoryDir)) return
      markProject(projectDir)
      runMaintenance({
        pluginDir: PLUGIN_DIR,
        projectDir,
        memsearchDir: memoryDir,
        logger: ctx.logger,
      })
    } catch (error) {
      ctx.logger.warn(`[memsearch] maintenance listener failed: ${String(error)}`)
    }
  })

  // --- Skill review 路由：webServer 服务就绪后注册（1s unref 重试） ---
  let skillReviewAttempted = false
  const tryRegisterSkillReview = (): void => {
    if (skillReviewAttempted) return
    const webServer = typeof ctx.get === 'function' ? (ctx.get('webServer') as unknown) : undefined
    if (webServer === undefined) return
    skillReviewAttempted = true
    try {
      registerSkillReviewRoutes(
        {
          agents: ctx.agents as never,
          logger: ctx.logger,
          createUserMessage: (text: string) =>
            createUserMessage({
              content: [{ type: 'text', text }],
              source: {
                kind: 'plugin',
                plugin: name,
                form: 'snapshot',
                sections: [{ name, text }],
              },
            }),
          envProbe: () => {
            const scopes = readGlobalScopes()
            return {
              cliOk: probeMemsearchCli(memsearchCmd),
              dir: knownProjects[0] || bootProjectDir,
              projects: [...knownProjects],
              // 全局记忆目录：每个 scope 的每个可写路径一条（设置中心 root 作用域浏览用）。
              globalDirs: scopes.flatMap((s) => s.paths.map((dir) => ({ name: s.name, dir }))),
            }
          },
          // 设置中心「摘要后端」下拉：枚举 DSH 已配置模型（deepseek-official / 第三方 API）。
          // llmMeta 面（listProviders/listModels/resolveModelInfo，对齐 dsh-llm
          // LlmRuntime，duck-typed）：listModels 供摘要后端下拉，resolveModelInfo
          // 供思考档位下拉（modelInfo）。
          listModels: async () => {
            const llm = opts.llm as
              | {
                  listProviders?: () => { id: string; name: string }[]
                  listModels?: (
                    provider: string,
                  ) => Promise<readonly { id: string; name: string }[]>
                  resolveModelInfo?: (
                    provider: string,
                    model: string,
                  ) => Promise<{
                    reasoning?: {
                      efforts: readonly { id: string; name: string; description?: string }[]
                      defaultEffort?: string
                    }
                  } | null>
                }
              | undefined
            if (!llm || typeof llm.listProviders !== 'function') return []
            const providers = llm.listProviders()
            const out: { id: string; name: string; models: { id: string; name: string }[] }[] = []
            for (const p of providers) {
              const models = llm.listModels ? await llm.listModels(p.id) : []
              out.push({
                id: p.id,
                name: p.name,
                models: models.map((m) => ({ id: m.id, name: m.name })),
              })
            }
            return out
          },
          // 设置中心「思考档位」下拉：解析所选模型声明的推理档位能力（reasoning efforts）；
          // 查询失败/无声明返回 null，client 不渲染该行。
          modelInfo: async (provider: string, model: string) => {
            const llm = opts.llm as
              | {
                  resolveModelInfo?: (
                    provider: string,
                    model: string,
                  ) => Promise<{
                    reasoning?: {
                      efforts: readonly { id: string; name: string; description?: string }[]
                      defaultEffort?: string
                    }
                  } | null>
                }
              | undefined
            if (!llm || typeof llm.resolveModelInfo !== 'function') return null
            try {
              const info = await llm.resolveModelInfo(provider, model)
              return info?.reasoning ?? null
            } catch (error) {
              ctx.logger.warn?.(
                '[memsearch] resolveModelInfo failed (' +
                  provider +
                  '/' +
                  model +
                  '): ' +
                  String(error instanceof Error ? error.message : error),
              )
              return null
            }
          },
        },
        webServer as never,
        memsearchCmd,
      )
    } catch (error) {
      ctx.logger.warn(`[memsearch] skill-review route registration failed: ${String(error)}`)
    }
  }
  tryRegisterSkillReview()
  const skillReviewTimer = setInterval(tryRegisterSkillReview, 1000)
  skillReviewTimer.unref?.()

  // --- 启动时暖索引（fire-and-forget） ---
  const bootMemoryDir = memDirFor(bootProjectDir)
  if (bootCollection && hasMemoryFiles(bootMemoryDir)) {
    markProject(bootProjectDir)
    indexMemory({
      pluginDir: PLUGIN_DIR,
      memsearchCmd,
      memoryDir: bootMemoryDir,
      collection: bootCollection,
      projectDir: bootProjectDir,
      milvusUri: opts.milvusUri,
    })
  }
}

/** 从消息 content 取全部 text 块拼接（模块内复用）。 */
function textFromContent(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .filter(
      (block) =>
        block &&
        typeof block === 'object' &&
        block.type === 'text' &&
        typeof block.text === 'string',
    )
    .map((block) => (block as { text: string }).text)
    .join('\n')
    .trim()
}
