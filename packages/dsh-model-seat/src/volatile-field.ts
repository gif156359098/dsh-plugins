/**
 * schemastery 的 `.volatile()` 兼容层（与 dsh-input-history / dsh-turn-status 的同名模块同源）。
 *
 * `.volatile()` 是 DeepSeek fork 的 `@deepseek-ai/schemastery` **≥ 3.18.3** 才有的方法；
 * profile 顶层落哪个版本由 pnpm hoisting 决定，不由本插件决定。裸调用会在**模块顶层**抛
 * `TypeError: … .volatile is not a function`，整个插件 failed to import（2026-09-23 现场）。
 *
 * 降级策略：拿不到 `.volatile()` 就原样返回 schema，插件照常装载；代价仅是官方设置页
 * 显示「不可配置」占位 —— 绝不能让一个设置标记把整个插件炸掉。
 */

/**
 * 尽量给 schema 打上 volatile 标记；宿主 schemastery 太旧时原样返回（降级为普通字段）。
 * @param schema - `z.*` 链式调用得到的 schema
 * @returns 同一个 schema（已标记时返回标记后的自身），静态类型不变
 */
export function markVolatile<T>(schema: T): T {
  // 故意用 unknown 中转：旧宿主的同名成员还可能是布尔元数据而不是方法，
  // 直接断言成 `() => T` 会被 TS 判为不可比。
  const mark = (schema as { volatile?: unknown }).volatile
  return typeof mark === 'function' ? (mark as (this: T) => T).call(schema) : schema
}

/**
 * 读 volatile 布尔字段（兼容降级成裸值的形态）。
 *
 * 带 volatile 标记时字段是 `Volatile<T>`（要 `.get()`）；宿主 schemastery 太旧时
 * 降级成裸值（见 {@link markVolatile}）。两种形态都要读得懂。
 * @param value - schema 解析出的字段值
 * @param fallback - 既不是 Volatile 也不是布尔时的兜底
 * @returns 布尔值，或兜底值
 */
export function readBooleanField(value: unknown, fallback: boolean): boolean {
  const getter = (value as { get?: unknown } | undefined)?.get
  const raw = typeof getter === 'function' ? (getter as () => unknown).call(value) : value
  return typeof raw === 'boolean' ? raw : fallback
}
