/**
 * dsh-input-history host 半：会话输入索引 + 官方认证查询 API + 设置项。
 *
 * 数据面（v2）：
 * - 订阅 `session/event` firehose 增量维护 per-session 输入索引（完整文本、
 *   窗口无关——不依赖客户端事件窗口/渲染可见性）；
 * - `connection.fetch.register` 注册 `/api/dsh-input-history`（官方认证
 *   自动生效；log-export 同款扩展点）；客户端打开会话时按需拉取有限容量
 *   （maxEntries，默认 256）最近条目；
 * - 设置：字段带 `volatile` 标记（经 markVolatile，宿主 schemastery 太旧时降级，见
 *   volatile-field.ts），由 Loader 从本模块导出的 `Config` 自动投影成官方设置表单
 *   （0.1.7 起无 installSection；namespace = profile 条目 id `dsh-input-history`，
 *   客户端用 `ctx.configForms.get()` 读）。
 *
 * 服务缺席/失败降级：connection 未装配（headless 等）时不注册路由，
 * 索引与事件监听照常维护（内存开销可忽略）；客户端在查询失败时降级到
 * chat 窗口节点派生（现状行为）。
 */

import { type Context, type Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { InputIndexStore } from './input-index.js'
import { createHistoryHandler } from './api.js'
import { markVolatile, readNumberField } from './volatile-field.js'

export const name = 'dsh-input-history'

/**
 * 设置 schema：历史容量上限（条）。
 * volatile 标记是 0.1.7 官方设置表单的收录条件（dsh-settings 的 volatileForm 只会收集
 * 带该标记的字段，否则整条描述符被丢弃、前端显示「不可配置」）；标记后字段在插件里是
 * `Volatile<T>`，读取要 `.get()`。namespace = profile 条目 id `dsh-input-history`。
 *
 * 标记走 markVolatile 而不是裸 `.volatile()`：宿主 schemastery < 3.18.3 没有该方法，
 * 裸调用会在**模块顶层**抛错，把整个插件炸成 "failed to import"（见 volatile-field.ts）。
 */
export const Config = z.object({
  maxEntries: markVolatile(z.natural().min(16).max(1024).default(256)),
})

/** schema 默认值：volatile 字段的静态类型含 undefined，读出口统一兜底到这里。 */
export const DEFAULT_MAX_ENTRIES = 256

/** 解析后的配置形状（schemastery 无 z.infer，结构镜像 Config）。 */
export interface InputHistoryConfig {
  maxEntries: Volatile<number | undefined>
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
 * 解析会话条目：索引**已用完整日志构建** → 直接返回（LRU touch）；
 * 未建或只由增量事件堆起来的空索引 → 从 live Session 的完整事件一次性
 * cold 构建；live 不在 store（host 尚未加载该会话）→ undefined
 * （调用方 404，client 退避重试）。
 *
 * 「只由增量事件堆起来」是 2026-09-23 修掉的静默失效：官方 Session 的存量
 * 事件不在 `session/event` 上重放（seed 不发布），恢复/加载的会话在插件
 * 订阅之后进入 store 时会先建出空索引，此后只追加增量 ⇒ 历史恒缺失。
 * 判定权在 InputIndexStore.resolve（见 input-index.ts 的 built 标记）。
 */
export function entriesOfWithColdBuild(
  store: InputIndexStore,
  sessions: SessionsLike | undefined,
  id: string,
): readonly { seq: number; time: number; turn: number; text: string }[] | undefined {
  return store.resolve(id, (sessionId) => {
    const session = sessions?.get(sessionId) as unknown as
      { snapshotEvents?: () => readonly SessionEvent[] } | undefined
    if (session === undefined || typeof session.snapshotEvents !== 'function') return undefined
    return session.snapshotEvents()
  })
}

export function apply(ctx: Context, config: InputHistoryConfig): void {
  const store = new InputIndexStore(16)
  // 服务器侧容量上限：0.1.7 起直接读 `Volatile` 拿实时值（旧版靠 installSection 的
  // setSource/onChange 把 resolved 值同步进 serverMax，该机制已随官方 settings 服务
  // 重写一并删除——现在设置一落盘，下一次读就是新值）。
  // readNumberField 同时兼容降级形态（schemas 非 volatile 时字段就是裸数字）。
  const serverMax = (): number => readNumberField(config?.maxEntries, DEFAULT_MAX_ENTRIES)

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

  // 查询路由（connection 可选式注册；headless 无 connection 时静默跳过）
  createRouteRegistrar((name) => ctx.get(name)).ensure(store, serverMax, () => {
    console.warn('[dsh-input-history] connection service missing — history route not registered')
  })
}
