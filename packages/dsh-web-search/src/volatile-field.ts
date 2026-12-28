/**
 * schemastery 的 `.volatile()` 兼容层（与仓库其它插件同源）。
 * 旧宿主 schemastery 没有 `.volatile()` 时原样返回，避免模块顶层抛错。
 */
export function markVolatile<T>(schema: T): T {
  const mark = (schema as { volatile?: unknown }).volatile
  return typeof mark === 'function' ? (mark as (this: T) => T).call(schema) : schema
}

function unwrap(value: unknown): unknown {
  const getter = (value as { get?: unknown } | undefined)?.get
  return typeof getter === 'function' ? (getter as () => unknown).call(value) : value
}

export function readNumberField(value: unknown, fallback: number): number {
  const raw = unwrap(value)
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

export function readBooleanField(value: unknown, fallback: boolean): boolean {
  const raw = unwrap(value)
  return typeof raw === 'boolean' ? raw : fallback
}

export function readStringField(value: unknown, fallback: string): string {
  const raw = unwrap(value)
  return typeof raw === 'string' ? raw : fallback
}

export function readArrayField<T>(value: unknown, fallback: T[]): T[] {
  const raw = unwrap(value)
  return Array.isArray(raw) ? (raw as T[]) : fallback
}
