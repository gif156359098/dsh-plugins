import type { McpServerEntry } from './model.js'

export type ServerStatus = 'online' | 'offline' | 'invalid' | 'unknown'

export interface StatusTracker {
  setEntries(entries: McpServerEntry[]): void
  getStatuses(): Record<string, ServerStatus>
  refresh(): void
}

export function createStatusTracker(opts: {
  on(event: string, listener: () => void): void
  listToolNames(): string[]
  validate(entry: McpServerEntry): boolean
}): StatusTracker {
  let entries: McpServerEntry[] = []
  const statuses: Record<string, ServerStatus> = {}
  const refresh = (): void => {
    for (const entry of entries) {
      if (entry.disabled) {
        delete statuses[entry.id]
        continue
      }
      if (!opts.validate(entry)) {
        statuses[entry.id] = 'invalid'
        continue
      }
      const prefix = `mcp__${entry.serverName}__`
      let found = false
      try {
        found = opts.listToolNames().some((name) => name.startsWith(prefix))
      } catch {
        statuses[entry.id] = 'unknown'
        continue
      }
      statuses[entry.id] = found ? 'online' : 'offline'
    }
  }
  opts.on('tools/change', () => refresh())
  return {
    setEntries(next) {
      entries = next
      refresh()
    },
    getStatuses: () => ({ ...statuses }),
    refresh,
  }
}
