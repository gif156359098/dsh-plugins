// src/client/source.ts
import type {
  InputTriggerCandidate,
  InputTriggerSource,
} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { normalizeFastReject, shouldFastReject, type FastRejectConfig } from './fast-reject.js'
import { createFileIndex, type FileIndex, type FileIndexEntry } from './file-index.js'

export interface FileSourceDeps {
  sessions: ISessions
  fetchImpl?: typeof fetch
  /** 每次 candidates 击键同步读取（getSnapshot 无订阅成本）。 */
  getConfig: () => FastRejectConfig
}

/** 定期刷新间隔（spec §3.2；内部常量，不暴露为配置）。 */
const PERIODIC_MS = 60_000
/** veto 命中后的后台防抖刷新间隔。 */
const VETO_DEBOUNCE_MS = 300

type ListLike = {
  getSnapshot(): { byId: Record<string, { cwd?: string } | undefined> }
  subscribe?(fn: () => void): () => void
}

/** 从设置 scope 快照读取 fastReject 配置（缺字段回落预设）。 */
export function configFromScope(scope: { getSnapshot(): { value?: unknown } }): FastRejectConfig {
  const value = scope.getSnapshot().value as { fastReject?: unknown } | undefined
  return normalizeFastReject(value?.fastReject)
}

/** 测试专用：清理定期刷新定时器。 */
let periodicTimer: ReturnType<typeof setInterval> | undefined
export function stopPeriodicForTests(): void {
  if (periodicTimer !== undefined) {
    clearInterval(periodicTimer)
    periodicTimer = undefined
  }
}

export function createFileSource(deps: FileSourceDeps): InputTriggerSource {
  const fetchImpl = deps.fetchImpl ?? fetch
  // 每会话一个索引（cwd 变化时换新索引实例）。
  const indexes = new Map<string, { index: FileIndex; cwd: string }>()
  const lastCwd = new Map<string, string | undefined>()
  const inFlight = new Map<string, AbortController>()
  const vetoTimers = new Map<string, ReturnType<typeof setTimeout>>()

  function indexFor(sessionId: string, cwd: string): FileIndex {
    const entry = indexes.get(sessionId)
    if (entry === undefined || entry.cwd !== cwd) {
      const fresh = { index: createFileIndex(), cwd }
      indexes.set(sessionId, fresh)
      return fresh.index
    }
    return entry.index
  }

  /** fire-and-forget 全量索引刷新；失败保留旧索引；同一会话的新请求取代旧请求。 */
  function refresh(sessionId: string, cwd: string): void {
    const prev = inFlight.get(sessionId)
    if (prev !== undefined) prev.abort()
    const controller = new AbortController()
    inFlight.set(sessionId, controller)
    void (async () => {
      try {
        const res = await fetchImpl(`/dsh-at-file/search?cwd=${encodeURIComponent(cwd)}&index=1`, {
          signal: controller.signal,
        })
        if (!res.ok) return
        const body = (await res.json()) as { entries?: FileIndexEntry[] }
        const entry = indexes.get(sessionId)
        if (entry !== undefined && entry.cwd === cwd) entry.index.replace(body.entries ?? [])
      } catch {
        // 保留旧索引，不阻塞任何路径
      } finally {
        if (inFlight.get(sessionId) === controller) inFlight.delete(sessionId)
      }
    })()
  }

  /** veto 命中后的防抖后台刷新（新文件可尽快进入索引）。 */
  function scheduleVetoRefresh(sessionId: string, cwd: string): void {
    const prev = vetoTimers.get(sessionId)
    if (prev !== undefined) clearTimeout(prev)
    vetoTimers.set(
      sessionId,
      setTimeout(() => {
        vetoTimers.delete(sessionId)
        refresh(sessionId, cwd)
      }, VETO_DEBOUNCE_MS),
    )
  }

  function startPeriodic(): void {
    if (periodicTimer !== undefined) return
    periodicTimer = setInterval(() => {
      for (const [sessionId, entry] of indexes) refresh(sessionId, entry.cwd)
    }, PERIODIC_MS)
  }

  const list = deps.sessions.list as ListLike
  list.subscribe?.(() => {
    const snap = list.getSnapshot()
    for (const [sessionId, entry] of Object.entries(snap.byId)) {
      const cwd = entry?.cwd
      if (lastCwd.get(sessionId) !== cwd) {
        lastCwd.set(sessionId, cwd)
        if (cwd !== undefined) refresh(sessionId, cwd)
      }
    }
  })

  return {
    trigger: '@',
    name: 'file',
    order: -1,
    /** 会话预热钩子（官方 warm）：唯一同步入口的索引首建时机（非触发路径）。 */
    warm(session) {
      const cwd = deps.sessions.list.getSnapshot().byId[session.sessionId]?.cwd
      if (cwd === undefined) return
      lastCwd.set(session.sessionId, cwd)
      indexFor(session.sessionId, cwd)
      refresh(session.sessionId, cwd)
      startPeriodic()
    },
    async candidates(session, { query, signal, drilled }) {
      // 0.1.2-alpha.2 契约：官方 ui-reference 同 trigger 提供目录下钻（drill），
      // 本源无下钻能力，drilled 时返回空让位官方 reference 源。
      if (drilled) return []
      const cwd = deps.sessions.list.getSnapshot().byId[session.sessionId]?.cwd
      if (cwd === undefined) return []
      const config = deps.getConfig()
      // R0 变体：空 query 且 require-input → 刚敲下 @ 不展示候选（零帧关闭，无刷新）
      if (query === '' && config.emptyQuery === 'require-input') return []
      // 第 0 层：路径特征规则（同步，无 await —— 零帧不变量）
      if (shouldFastReject(query, config)) {
        scheduleVetoRefresh(session.sessionId, cwd)
        return []
      }
      // 第 1 层：索引判定（内存 includes，亚毫秒；未就绪则跳过）
      const index = indexFor(session.sessionId, cwd)
      if (
        config.indexFastMiss.enabled &&
        index.status === 'ready' &&
        query !== '' &&
        !index.hasMatch(query)
      ) {
        scheduleVetoRefresh(session.sessionId, cwd)
        return []
      }
      // 第 1.5 层：段级判定（R3）——含分隔符的 query 首段必须是工作区存在的路径前缀；
      // `@scope/pkg`、`@user/repo` 的 scope/user 不在工作区 → 零帧关闭。
      // query 以 / 开头（如 `@/components`）时首段为空 → 恒拒绝（rel 无前导 /）。
      const seg = query.split(/[/\\]/)[0]
      if (
        config.segmentFastMiss.enabled &&
        index.status === 'ready' &&
        seg !== query &&
        !index.hasPathPrefix(seg)
      ) {
        scheduleVetoRefresh(session.sessionId, cwd)
        return []
      }
      // 第 2 层：原有递归搜索（行为不变）
      try {
        const res = await fetchImpl(
          `/dsh-at-file/search?cwd=${encodeURIComponent(cwd)}&q=${encodeURIComponent(query)}`,
          { signal },
        )
        if (!res.ok) return []
        const body = (await res.json()) as {
          items?: { rel: string; name: string; kind?: 'file' | 'dir' }[]
        }
        const items = body.items ?? []
        if (items.length === 0) index.prune(query)
        else index.merge(items)
        return items.map((item): InputTriggerCandidate => {
          const isDir = item.kind === 'dir'
          return {
            name: isDir ? item.rel + '/' : item.rel,
            // 目录 folder / 文件 file（0.1.2-alpha.2 起官方图标词汇表为
            // 'file' | 'folder' | 'session'，替代旧的 emoji 前缀）
            icon: isDir ? 'folder' : 'file',
          }
        })
      } catch {
        return []
      }
    },
    onPick({ candidate, action }) {
      const isDir = candidate.name.endsWith('/')
      const ref = candidate.name
      // rc.8 渲染升级：目录跟随官方 text+continue（插入纯文本继续补全下一级，
      // 不再生成目录引用）；文件 label 用完整相对路径（非胶囊渲染完整显示）。
      // 0.1.2-alpha.2：action 区分 pick/drill——本源无 drill，两者同走 text+continue。
      void action
      if (isDir) {
        return { text: '@' + ref, continue: true }
      }
      return {
        insert: {
          source: 'file',
          ref,
          label: ref,
          appearance: 'file',
          clipboardText: '@' + ref,
        },
      }
    },
    codec: {
      clipboardText: (ref) => `@${ref}`,
      // 模型侧对齐官方 FILE_REFERENCE_PROMPT 约定：@path 前缀显式文件引用
      serialize: (ref) => Promise.resolve('@' + ref),
    },
  }
}
