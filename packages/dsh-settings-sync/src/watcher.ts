import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'

export interface WatcherOptions {
  dirs: string[]
  debounceMs?: number
  onChange(): void
  onError(err: unknown): void
}

/** 目录级 fs.watch + debounce；冲突/暂停由上层决定（本层只上报变更）。 */
export function createWatcher(opts: WatcherOptions) {
  const debounceMs = opts.debounceMs ?? 5000
  let watchers: FSWatcher[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  function schedule(): void {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      opts.onChange()
    }, debounceMs)
  }

  return {
    start(): void {
      for (const dir of opts.dirs) {
        try {
          // recursive：plugins/*/config.json、usage/config.json 等孙级文件变更也能触发
          // （Node 20+ Windows 经 ReadDirectoryChangesW 支持；目录被删时 watcher 自行关闭并 emit error）
          const w = watch(dir, { persistent: false, recursive: true }, () => schedule())
          // 目录被删除/权限变化时 fs.watch 会 emit 'error'；无监听器将抛 uncaughtException 崩掉 host
          w.on('error', opts.onError)
          watchers.push(w)
        } catch (err) {
          opts.onError(err)
        }
      }
    },
    stop(): void {
      if (timer !== undefined) clearTimeout(timer)
      for (const w of watchers) w.close()
      watchers = []
    },
  }
}
