// src/client/navStore.ts
import { navReset, type NavState } from './history.js'

/** 插件自有导航状态 store：keydown 接线写入，HistoryBadge 订阅渲染。 */
export class NavStore {
  private state: NavState = navReset()
  private readonly listeners = new Set<() => void>()

  get(): NavState {
    return this.state
  }

  set(s: NavState): void {
    this.state = s
    for (const fn of this.listeners) fn()
  }

  reset(): void {
    this.set(navReset())
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
}
