/**
 * schemastery 的 `.volatile()` 兼容层（与仓库其它插件同源）。
 *
 * `.volatile()` 是 DeepSeek fork 的 `@deepseek-ai/schemastery` ≥ 3.18.3 才有的方法；
 * 旧宿主没有它时原样返回 schema，避免模块顶层抛错导致整个插件 failed to import。
 * 代价仅是官方设置页显示「不可配置」占位。
 */

/**
 * 尽量给 schema 打上 volatile 标记；宿主 schemastery 太旧时原样返回。
 * @param schema - `z.*` 链式调用得到的 schema
 * @returns 同一个 schema（已标记时返回标记后的自身），静态类型不变
 */
export function markVolatile<T>(schema: T): T {
  const mark = (schema as { volatile?: unknown }).volatile
  return typeof mark === 'function' ? (mark as (this: T) => T).call(schema) : schema
}

/** 读取 volatile 字段的实时值：配置对象可能是带 `.get()` 的 volatile 包装。 */
function unwrap(value: unknown): unknown {
  const getter = (value as { get?: unknown } | undefined)?.get
  return typeof getter === 'function' ? (getter as () => unknown).call(value) : value
}

/** 读布尔字段，缺失或类型不符时回退默认值。 */
export function readBooleanField(value: unknown, fallback: boolean): boolean {
  const raw = unwrap(value)
  return typeof raw === 'boolean' ? raw : fallback
}

/** 读字符串字段，缺失或类型不符时回退默认值。 */
export function readStringField(value: unknown, fallback: string): string {
  const raw = unwrap(value)
  return typeof raw === 'string' ? raw : fallback
}

/** 读字符串数组字段，缺失或类型不符时回退默认值。 */
export function readArrayField<T>(value: unknown, fallback: T[]): T[] {
  const raw = unwrap(value)
  return Array.isArray(raw) ? (raw as T[]) : fallback
}
