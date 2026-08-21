export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface ExpandedStore {
  /** Expanded turn numbers of a session; empty set for unknown/undefined sessions. */
  load(sessionId: string | undefined): Set<number>
  /** Record a toggle outcome; undefined session id is a no-op. */
  remember(sessionId: string | undefined, turn: number, expanded: boolean): void
}

/** localStorage-backed expanded-turn memory, keyed per session. */
export function createExpandedStore(storage: StorageLike, prefix: string): ExpandedStore {
  const key = (sessionId: string): string => prefix + ':' + sessionId

  const read = (sessionId: string): Set<number> => {
    try {
      const raw = storage.getItem(key(sessionId))
      if (raw === null) return new Set()
      const parsed: unknown = JSON.parse(raw)
      if (!Array.isArray(parsed)) return new Set()
      return new Set(
        parsed.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0),
      )
    } catch {
      return new Set()
    }
  }

  return {
    load(sessionId) {
      return sessionId === undefined ? new Set() : read(sessionId)
    },
    remember(sessionId, turn, expanded) {
      if (sessionId === undefined) return
      const set = read(sessionId)
      if (expanded) set.add(turn)
      else set.delete(turn)
      try {
        storage.setItem(key(sessionId), JSON.stringify([...set].sort((a, b) => a - b)))
      } catch {
        // 写回失败（配额/隐私模式）静默忽略：读侧已有 catch，写侧对齐。
      }
    },
  }
}
