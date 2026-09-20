/**
 * dsh-input-history host 半：会话输入索引 + 官方认证查询 API + 设置项。
 *
 * 数据面（v2）：
 * - 订阅 `session/event` firehose 增量维护 per-session 输入索引（完整文本、
 *   窗口无关——不依赖客户端事件窗口/渲染可见性）；
 * - `connection.fetch.register` 注册 `/api/dsh-input-history`（官方认证
 *   自动生效；log-export 同款扩展点）；客户端打开会话时按需拉取有限容量
 *   （maxEntries，默认 256）最近条目；
 * - 设置：`ctx.inject(['settings'])` 异步注册 installSection（官方模式，
 *   service 缺席时跳过、不破坏其余功能）。
 *
 * 服务缺席/失败降级：connection 未装配（headless 等）时不注册路由，
 * 索引与事件监听照常维护（内存开销可忽略）；客户端在查询失败时降级到
 * chat 窗口节点派生（现状行为）。
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
// 类型级 import：拉入 dsh-settings 对 cordis Context 的 declare module
// （ctx.settings.installSection 的类型）。删除会使 host 类型检查失败。
import type {} from '@deepseek-ai/dsh-settings'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { InputIndexStore } from './input-index.js'
import { createHistoryHandler } from './api.js'

export const name = 'dsh-input-history'

/** Settings namespace（host 注册 + client 绑定同一标识）。 */
export const NS = 'input-history'

/** 设置 schema：历史容量上限（条）。 */
export const Config = z.object({
  maxEntries: z.natural().min(16).max(1024).default(256),
})

/** 解析后的配置形状（schemastery 3.18.1 无 z.infer，结构镜像 Config）。 */
export interface InputHistoryConfig {
  maxEntries: number
}

/**
 * connection.fetch 的最小运行时形状（duck-type，避免 import 官方根类型）。
 *
 * **`requestBody` 是必填项**（官方 `ConnectionFetchRoute.requestBody`：'buffered' |
 * 'streaming'，见 dsh-client-connection/lib/types/rpc.d.ts）。漏填不会报错，但
 * 会让路由彻底不可用——失败链（2026-09-20 实测）：
 *   1. `registerFetchRoute` 原样存下 `requestBody: undefined`；
 *   2. `createSharedFetchHandler.requestBodyMode()` 在「路径 + 方法命中」时
 *      **返回该字段本身**（不是回退到 'buffered'）→ `undefined`；
 *   3. bridge 的 `bodyMode === 'buffered'` 判定失败 → 走 streaming 分支
 *      `new Request(url, { method: 'GET', body: Readable.toWeb(req), duplex: 'half' })`；
 *   4. WHATWG Request 构造器抛 TypeError（"Request with GET/HEAD method cannot
 *      have body"）→ 被 dsh-host-webserver 的兜底 catch 成 `res.writeHead(400)`
 *      ——一个**无 body、无 content-type** 的裸 400。
 * 现场特征：`/api/file`（官方同款路由，带 'buffered'）返回的是带 body 的业务
 * 400，未注册路径返回 404 "not found"，而本路由恒为裸 400。
 */
interface ConnectionFetchLike {
  fetch: {
    register(route: {
      path: string
      methods: readonly ('GET' | 'HEAD' | 'POST')[]
      /** 必填：GET 只读路由用 'buffered'（`api/file` 同款）。 */
      requestBody: 'buffered' | 'streaming'
      fetch(request: Request): Promise<Response>
    }): () => Promise<void>
  }
}

/** loader（cordis-plugin-loader）最小形状：异步等待整树装配完成。 */
interface LoaderLike {
  await(): Promise<unknown>
}

/** 会话存储（dsh-session SessionStore）最小形状：live 会话列表。 */
interface SessionsLike {
  get(id: string): unknown
}

/** 注册查询路由：connection 可能晚于本插件装配，经 loader 等待重试。 */
function createRouteRegistrar(get: (name: string) => unknown) {
  let registered = false

  const register = (store: InputIndexStore, maxEntries: () => number): boolean => {
    if (registered) return true
    const connection = get('connection') as ConnectionFetchLike | undefined
    if (connection === undefined || typeof connection.fetch?.register !== 'function') return false
    connection.fetch.register({
      path: '/api/dsh-input-history',
      methods: ['GET'],
      // 见 ConnectionFetchLike 注释：漏掉 requestBody 会让本路由恒返回裸 400
      requestBody: 'buffered',
      fetch: createHistoryHandler({
        maxEntries,
        entriesOf: (id) =>
          entriesOfWithColdBuild(store, get('sessions') as SessionsLike | undefined, id),
      }),
    })
    registered = true
    return true
  }

  const ensure = (
    store: InputIndexStore,
    maxEntries: () => number,
    onMissing: () => void,
  ): void => {
    if (register(store, maxEntries)) return
    const loader = get('loader') as LoaderLike | undefined
    if (loader !== undefined && typeof loader.await === 'function') {
      loader.await().then(
        () => {
          if (!register(store, maxEntries)) onMissing()
        },
        () => {
          if (!register(store, maxEntries)) onMissing()
        },
      )
    } else {
      onMissing()
    }
  }

  return { ensure }
}

/**
 * 解析会话条目：索引已建 → 直接返回（LRU touch）；未建（插件晚于会话
 * 启动/冷会话尚未驱动过事件）→ 从 live Session 一次性 cold 构建；
 * live 不在 store（极冷竞态）→ undefined（调用方 404，client 降级）。
 */
function entriesOfWithColdBuild(
  store: InputIndexStore,
  sessions: SessionsLike | undefined,
  id: string,
): readonly { seq: number; time: number; turn: number; text: string }[] | undefined {
  const existing = store.entriesOf(id)
  if (existing !== undefined) return existing
  const session = sessions?.get(id) as unknown as
    { snapshotEvents?: () => readonly SessionEvent[] } | undefined
  if (session === undefined) return undefined
  if (session === undefined || typeof session.snapshotEvents !== 'function') return undefined
  store.replace(id, session.snapshotEvents())
  return store.entriesOf(id)
}

export function apply(ctx: Context, config: InputHistoryConfig): void {
  const store = new InputIndexStore(16)
  // 服务器侧容量上限：随设置 resolved 值变化（settings 未就绪/缺席 → composition 默认）
  let serverMax: number = config.maxEntries
  let currentSource: (() => InputHistoryConfig) | undefined

  // 会话生命周期 + 事件驱动（global：插件装配于全局 fiber，需收全部会话）。
  // 事件 key 的官方类型在 dsh-session 包根的 declare module（SessionStore/
  // Events）——host 半与 client 半共享同一 tsc 程序，import 包根会把 host
  // 侧 Context.sessions 声明连入、覆盖 client 的 ISessions（与宿主投影层的
  // ProjectionDefinitionLike 同一问题），此处经 duck 通道注册（运行时一致）。
  const eventBus = ctx as unknown as {
    on(
      name: string,
      listener: (session: unknown, event?: unknown) => unknown,
      options?: unknown,
    ): () => boolean
  }
  eventBus.on(
    'session/created',
    (session) => {
      store.ensure((session as { id: string }).id)
    },
    { global: true },
  )
  eventBus.on(
    'session/event',
    (session, event) => {
      store.apply((session as { id: string }).id, event as SessionEvent)
    },
    { global: true },
  )
  eventBus.on(
    'session/disposed',
    (session) => {
      store.drop((session as { id: string }).id)
    },
    { global: true },
  )

  // 设置（官方异步注入模式；service 缺席跳过——不影响其余功能）
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: (current) => {
        currentSource = current
      },
      onChange: () => {
        if (currentSource !== undefined) serverMax = currentSource().maxEntries
      },
    })
  })

  // 查询路由（connection 可选式注册；headless 无 connection 时静默跳过）
  createRouteRegistrar((name) => ctx.get(name)).ensure(
    store,
    () => serverMax,
    () => {
      console.warn('[dsh-input-history] connection service missing — history route not registered')
    },
  )
}
