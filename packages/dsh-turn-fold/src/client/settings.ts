export interface FoldSettings {
  enabled: boolean
  autoFold: boolean
}

/** Resolve the plugin settings snapshot defensively: any malformed field falls
 *  back to its default (true) instead of throwing. */
export function parseFoldSettings(value: unknown): FoldSettings {
  const v = (value ?? {}) as { enabled?: unknown; autoFold?: unknown }
  return {
    enabled: v.enabled !== false,
    autoFold: v.autoFold !== false,
  }
}
