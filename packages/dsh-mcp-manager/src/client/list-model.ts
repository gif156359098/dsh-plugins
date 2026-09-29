import type { McpApi } from './api.js'
import type { McpServerEntry } from '../model.js'
import type { ServerStatus } from '../status-tracker.js'

export type EditingState = { kind: 'new' } | { kind: 'edit'; entry: McpServerEntry } | null

export interface ListSnapshot {
  status: 'loading' | 'ready' | 'error'
  entries: McpServerEntry[]
  statuses: Record<string, ServerStatus>
  fileOk: boolean
  fileError?: string
  editing: EditingState
  busy: boolean
  testResult?: { id: string; ok: boolean; tools?: string[]; error?: string }
  errorMessage?: string
}

export interface ListModel {
  subscribe(fn: () => void): () => void
  getSnapshot(): ListSnapshot
  refresh(): Promise<void>
  beginAdd(): void
  beginEdit(entry: McpServerEntry): void
  cancelEdit(): void
  save(entry: McpServerEntry): Promise<boolean>
  remove(id: string): Promise<boolean>
  test(entry: McpServerEntry): Promise<void>
}

export function createListModel(
  api: McpApi,
  refreshMs = 5000,
): ListModel & { startPolling(): void; stopPolling(): void } {
  let snapshot: ListSnapshot = {
    status: 'loading',
    entries: [],
    statuses: {},
    fileOk: true,
    editing: null,
    busy: false,
  }
  const listeners = new Set<() => void>()
  const emit = (): void => {
    for (const fn of [...listeners]) fn()
  }
  let timer: ReturnType<typeof setInterval> | undefined

  const applyList = (value: {
    entries: McpServerEntry[]
    statuses: Record<string, ServerStatus>
    fileOk: boolean
    fileError?: string
  }): void => {
    snapshot = {
      ...snapshot,
      status: 'ready',
      entries: value.entries,
      statuses: value.statuses,
      fileOk: value.fileOk,
      fileError: value.fileError,
      errorMessage: undefined,
    }
    emit()
  }

  const refresh = async (): Promise<void> => {
    const r = await api.list()
    if (r.ok) applyList(r.value)
    else {
      snapshot = { ...snapshot, status: 'error', errorMessage: r.error.message }
      emit()
    }
  }

  return {
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    getSnapshot: () => snapshot,
    refresh,
    beginAdd() {
      snapshot = { ...snapshot, editing: { kind: 'new' }, errorMessage: undefined }
      emit()
    },
    beginEdit(entry) {
      snapshot = { ...snapshot, editing: { kind: 'edit', entry }, errorMessage: undefined }
      emit()
    },
    cancelEdit() {
      // 弹窗内错误（保存失败等）随弹窗关闭一并清除，避免列表底部残留过时提示
      snapshot = { ...snapshot, editing: null, errorMessage: undefined }
      emit()
    },
    async save(entry) {
      const r = await api.save(entry)
      if (!r.ok) {
        snapshot = { ...snapshot, errorMessage: r.error.message }
        emit()
        return false
      }
      await refresh()
      snapshot = { ...snapshot, editing: null }
      emit()
      return true
    },
    async remove(id) {
      snapshot = { ...snapshot, busy: true }
      emit()
      try {
        const r = await api.remove(id)
        if (!r.ok) {
          snapshot = { ...snapshot, errorMessage: r.error.message }
          emit()
          return false
        }
        await refresh()
        return true
      } finally {
        snapshot = { ...snapshot, busy: false }
        emit()
      }
    },
    async test(entry) {
      // 先清掉上一次结果：重测时界面回到「进行中」，不会把旧结果当成新结果展示
      snapshot = { ...snapshot, busy: true, testResult: undefined }
      emit()
      try {
        const r = await api.test(entry)
        const result = r.ok
          ? { id: entry.id, ok: r.value.ok, tools: r.value.tools, error: r.value.error }
          : { id: entry.id, ok: false, error: r.error.message }
        snapshot = { ...snapshot, busy: false, testResult: result }
      } catch (err) {
        snapshot = {
          ...snapshot,
          busy: false,
          testResult: {
            id: entry.id,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
        }
      } finally {
        emit()
      }
    },
    startPolling() {
      if (timer !== undefined) return
      timer = setInterval(() => {
        void refresh()
      }, refreshMs)
    },
    stopPolling() {
      if (timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    },
  }
}
