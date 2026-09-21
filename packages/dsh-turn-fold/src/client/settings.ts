/** 客户端消费的配置快照（与 host Config 的字段一一对应）。 */
export interface FoldSettings {
  enabled: boolean
  autoLoadOlder: boolean
  loadTriggerScreens: number
  recycle: boolean
  recycleDelaySeconds: number
  /** 折叠锚定守卫：布局变化（折叠/展开）时把"视口顶部那一行"钉住，避免往回阅读时漂到别的轮次。 */
  anchorGuard: boolean
}

/** 与 host schema 默认值保持一致。 */
export const DEFAULT_SETTINGS: FoldSettings = {
  enabled: true,
  autoLoadOlder: true,
  loadTriggerScreens: 2,
  recycle: true,
  recycleDelaySeconds: 90,
  anchorGuard: true,
}

const clampInt = (value: unknown, min: number, max: number, fallback: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const n = Math.trunc(value)
  if (n < min) return fallback
  return Math.min(max, n)
}

/**
 * 防御式解析设置：任何畸形字段回退默认值而不是抛错
 * （settings 可能处于 loading/unavailable，value 为 undefined）。
 */
export function parseFoldSettings(value: unknown): FoldSettings {
  const v = (value ?? {}) as Partial<Record<keyof FoldSettings, unknown>>
  return {
    enabled: v.enabled !== false,
    autoLoadOlder: v.autoLoadOlder !== false,
    loadTriggerScreens: clampInt(v.loadTriggerScreens, 1, 20, DEFAULT_SETTINGS.loadTriggerScreens),
    recycle: v.recycle !== false,
    recycleDelaySeconds: clampInt(
      v.recycleDelaySeconds,
      10,
      3600,
      DEFAULT_SETTINGS.recycleDelaySeconds,
    ),
    anchorGuard: v.anchorGuard !== false,
  }
}
