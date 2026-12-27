/**
 * schemastery 的 `.volatile()` 兼容层（与其它插件同源：各包独立构建与发布）。
 *
 * `.volatile()` 只有 `@deepseek-ai/schemastery` >= 3.18.3 才有；旧宿主上裸调用会在模块顶层抛错，
 * 把整个插件炸成 failed to import。拿不到 `.volatile()` 就原样返回，插件照常装载。
 */
export function markVolatile<T>(schema: T): T {
  const mark = (schema as { volatile?: unknown }).volatile
  return typeof mark === 'function' ? (mark as (this: T) => T).call(schema) : schema
}

/** 读 volatile 数值字段（兼容降级成裸值的形态）。 */
export function readNumberField(value: unknown, fallback: number): number {
  const getter = (value as { get?: unknown } | undefined)?.get
  const raw = typeof getter === 'function' ? (getter as () => unknown).call(value) : value
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

/** 读 volatile 布尔字段（兼容降级成裸值的形态）。 */
export function readBooleanField(value: unknown, fallback: boolean): boolean {
  const getter = (value as { get?: unknown } | undefined)?.get
  const raw = typeof getter === 'function' ? (getter as () => unknown).call(value) : value
  return typeof raw === 'boolean' ? raw : fallback
}

/** 读 volatile 字符串字段（兼容降级成裸值的形态）。 */
export function readStringField(value: unknown, fallback: string): string {
  const getter = (value as { get?: unknown } | undefined)?.get
  const raw = typeof getter === 'function' ? (getter as () => unknown).call(value) : value
  return typeof raw === 'string' ? raw : fallback
}
