import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { normalizeEntry, type McpServerEntry } from './model.js'
import { createPatchStore } from './patch-store.js'
import type { McpRoutes, TestValue } from './routes.js'
import { createStatusTracker, type StatusTracker } from './status-tracker.js'
import { createSdkConnection, createTestRunner } from './test-runner.js'

export const PATCH_FILENAME = 'cordis.patch.yml'

export interface McpWiring {
  store: ReturnType<typeof createPatchStore>
  tracker: StatusTracker
  test(entry: unknown): Promise<TestValue>
}

/** 遍历 ctx.tools 注册表的防御函数；API 缺失抛错由 status-tracker 降级。 */
function listToolNames(tools: unknown): string[] {
  const t = tools as {
    view?(scope?: unknown): { visible?: Map<string, unknown> }
    getSchemas?(scope?: unknown): unknown[]
  }
  if (typeof t?.view === 'function') {
    const visible = t.view()?.visible
    if (visible instanceof Map) return [...visible.keys()]
  }
  throw new Error('tools registry not enumerable')
}

/**
 * 装配依赖：`get` 是 cordis `ctx.get` 解析器（惰性解析 host 服务），
 * `on` 是 cordis `ctx.on` 订阅器（status-tracker 的 tools/change 事件入口）。
 */
export function createMcpWiring(
  get: (name: string) => unknown,
  on: (event: string, listener: () => void) => void,
): McpWiring {
  const filePath = join(resolveDshHome(), PATCH_FILENAME)
  const store = createPatchStore(filePath)
  const validate = (entry: McpServerEntry): boolean => !('error' in normalizeEntry(entry))
  const tracker = createStatusTracker({
    on,
    listToolNames: () => listToolNames(get('tools')),
    validate,
  })
  const runTest = createTestRunner(createSdkConnection)
  return {
    store,
    tracker,
    test: async (raw) => {
      const normalized = normalizeEntry(raw)
      if ('error' in normalized) return { ok: false, error: normalized.error }
      return runTest(normalized.value)
    },
  }
}

export function createMcpRoutes(get: (name: string) => unknown): McpRoutes {
  // 惰性：每次请求经 get 解析（服务可能后注册）；缺失抛错由上层归一化，不崩溃
  const resolve = (): McpWiring => {
    const wiring = get('mcpManagerWiring') as McpWiring | undefined
    if (wiring === undefined) throw new Error('service unavailable')
    return wiring
  }
  const unwrap = (err: unknown): { ok: false; error: string } => ({
    ok: false,
    error: err instanceof Error ? err.message : String(err),
  })
  return {
    list: async () => {
      const w = resolve()
      const snap = w.store.read()
      w.tracker.setEntries([...snap.managed, ...snap.external])
      return {
        managed: snap.managed,
        external: snap.external,
        statuses: w.tracker.getStatuses(),
        fileOk: snap.fileOk,
        fileError: snap.fileError,
      }
    },
    saveEntry: async (raw) => {
      let w: McpWiring
      try {
        w = resolve()
      } catch (err) {
        return unwrap(err)
      }
      const normalized = normalizeEntry(raw)
      if ('error' in normalized) return { ok: false, error: normalized.error }
      const snap = w.store.read()
      // 更新场景（UI 编辑后 PUT，id 不变）排除自身，避免与 managed 中的自己冲突
      const conflictWith = [...snap.managed, ...snap.external].filter(
        (e) => e.id !== normalized.value.id,
      )
      const result = w.store.saveEntry(normalized.value, conflictWith)
      if (!result.ok) return { ok: false, error: result.error }
      w.tracker.setEntries([...result.snapshot.managed, ...result.snapshot.external])
      return { ok: true }
    },
    deleteEntry: async (id) => {
      let w: McpWiring
      try {
        w = resolve()
      } catch (err) {
        return unwrap(err)
      }
      const result = w.store.deleteEntry(id)
      if (!result.ok) return { ok: false, error: result.error }
      w.tracker.setEntries([...result.snapshot.managed, ...result.snapshot.external])
      return { ok: true }
    },
    adopt: async (id) => {
      let w: McpWiring
      try {
        w = resolve()
      } catch (err) {
        return unwrap(err)
      }
      const result = w.store.adoptEntry(id)
      if (!result.ok) return { ok: false, error: result.error }
      w.tracker.setEntries([...result.snapshot.managed, ...result.snapshot.external])
      return { ok: true }
    },
    test: async (raw) => {
      let w: McpWiring
      try {
        w = resolve()
      } catch (err) {
        return unwrap(err)
      }
      return w.test(raw)
    },
  }
}
