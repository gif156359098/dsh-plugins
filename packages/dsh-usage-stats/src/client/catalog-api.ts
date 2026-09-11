export interface CatalogModel {
  id: string
  name?: string
}

export interface CatalogProvider {
  id: string
  name?: string
  models: CatalogModel[]
}

export interface Catalog {
  providers: CatalogProvider[]
}

const TTL_MS = 30_000

let cache: { at: number; value: Catalog } | null = null

/** 供应商/模型目录：任何失败都返回 null（UI 退化为只显示 provider id）。 */
export function catalogApi(): { get(): Promise<Catalog | null> } {
  return {
    get: async () => {
      const now = Date.now()
      if (cache !== null && now - cache.at < TTL_MS) return cache.value
      try {
        const res = await fetch('/usage-stats/catalog')
        if (!res.ok) return null
        const body: unknown = await res.json()
        if (typeof body !== 'object' || body === null) return null
        const envelope = body as { ok?: unknown; value?: unknown }
        if (envelope.ok !== true || typeof envelope.value !== 'object' || envelope.value === null) {
          return null
        }
        const value = envelope.value as Catalog
        if (!Array.isArray(value.providers)) return null
        cache = { at: now, value }
        return value
      } catch {
        return null
      }
    },
  }
}
