/**
 * schemastery 的 `.volatile()` 兼容层。
 *
 * `.volatile()` 是 DeepSeek fork 的 `@deepseek-ai/schemastery` **≥ 3.18.3** 才有的方法：
 * 3.18.1 / 3.18.2 完全没有它（2026-09-23 用 `npm pack` 逐版本核对：`lib/index.mjs` 里
 * `volatile` 命中数为 0）。而 profile 顶层 `node_modules/@deepseek-ai/schemastery` 落哪个
 * 版本由 pnpm hoisting 决定，**不由本插件决定**。
 *
 * 事故（2026-09-23，升级 0.1.7-alpha.2 后）：该处落到 3.18.2，于是 dsh-input-history 与
 * dsh-turn-status 在 **模块顶层** 抛
 * `TypeError: z.natural(...).min(...).max(...).default(...).volatile is not a function`，两个插件同时 failed to import；
 * 启动日志只有一行 "failed to import"，真正的错误埋在崩溃日志的 `startup.messages` 里
 * （dsh-app-boot 的审计只记这个标签）。
 *
 * 所以这里做降级：拿不到 `.volatile()` 就原样返回 schema，插件照常装载；代价仅是官方设置页
 * 显示「不可配置」占位（dsh-settings 只收集带 volatile 标记的字段）——**绝不能让一个设置
 * 标记把整个插件炸掉**。
 *
 * 与 dsh-turn-status 的同名模块同源：两个包各自独立构建与发布，不为这几行代码抽公共运行时包
 * （那会给插件引入跨包运行时依赖）。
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
 * 读 volatile 字段的数值：带标记时字段是 `Volatile<T>`（要 `.get()`），降级成普通字段时
 * 是裸值（见 {@link markVolatile}）。
 * @param value - schema 解析出的字段值
 * @param fallback - 既不是 Volatile 也不是有限数字时的兜底
 * @returns 有限数值，或兜底值
 */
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
