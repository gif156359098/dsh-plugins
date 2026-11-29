/**
 * 三个可排序控件的身份与排列算法（纯函数，无 React / cordis 依赖，可直接单测）。
 *
 * 顺序存在 host 设置里（`Config.order`，字符串数组）。用户层可能是旧版本残留、
 * 手改坏的 JSON、或者未来新增控件后的旧排列，所以**读取一律经 `normalizeOrder`**：
 * 丢弃未知 id、去重、按默认顺序补齐缺失项，永远返回长度 3 的合法排列。
 */

/**
 * 本包的 settings namespace，= **profile 插件条目 id**。
 *
 * 0.1.7-alpha.1 起官方 settings 的 namespace 不再由插件自报，而是取 Loader 条目的 id
 * （官方 dsh-settings 源码：`ns: entry.options.id`），客户端 `ctx.configForms.get()`
 * 收的也是这个 id。它等于本包 `cordis.patch.yml` 的行 id，**不能从包名推导**。
 */
export const SETTINGS_NAMESPACE = 'dsh-model-seat'

/** 三个可排序控件（顺序即默认排列）。 */
export const SEAT_ITEMS = ['model', 'effort', 'team'] as const

/** 一个可排序控件的 id。 */
export type SeatItem = (typeof SEAT_ITEMS)[number]

/** 控件排列：三个 id 的一个排列（长度恒为 3）。 */
export type SeatOrder = readonly SeatItem[]

/** 出厂排列（= 原生渲染顺序：模型 → 推理等级 → 团队协作）。 */
export const DEFAULT_ORDER: SeatOrder = [...SEAT_ITEMS]

/** 判断是否为合法控件 id。 */
export function isSeatItem(value: unknown): value is SeatItem {
  return typeof value === 'string' && (SEAT_ITEMS as readonly string[]).includes(value)
}

/**
 * 把任意设置值清洗成合法排列。
 * @param raw - `Config.order` 的原始值（可能缺失 / 非数组 / 含垃圾）
 * @returns 长度 3 的排列；无法解析时返回 {@link DEFAULT_ORDER} 的副本
 */
export function normalizeOrder(raw: unknown): SeatOrder {
  if (!Array.isArray(raw)) return [...DEFAULT_ORDER]
  const order: SeatItem[] = []
  const seen = new Set<SeatItem>()
  for (const item of raw) {
    if (!isSeatItem(item) || seen.has(item)) continue
    seen.add(item)
    order.push(item)
  }
  for (const item of SEAT_ITEMS) if (!seen.has(item)) order.push(item)
  return order
}

/**
 * 交换某项与相邻项（`delta` = -1 上移 / +1 下移）。
 * @param order - 当前排列
 * @param index - 被移动项的下标
 * @param delta - 位移（正数向下/向右）
 * @returns 新排列；越界时原样返回（首行上移、末行下移都是 no-op）
 */
export function moveOrder(order: SeatOrder, index: number, delta: number): SeatOrder {
  const target = index + delta
  if (index < 0 || index >= order.length || target < 0 || target >= order.length) return order
  const next = [...order]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item)
  return next
}

/**
 * 把某项拖到指定下标（拖拽落位用；与「交换相邻项」不同，可以一次跨越多项）。
 * @param order - 当前排列
 * @param from - 被拖动项的下标
 * @param to - 落位下标（移动完成后该项所在的位置）
 * @returns 新排列；下标越界或原地不动时原样返回
 */
export function moveToOrder(order: SeatOrder, from: number, to: number): SeatOrder {
  if (from === to) return order
  if (from < 0 || from >= order.length || to < 0 || to >= order.length) return order
  const next = [...order]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** 排列的稳定字符串键（`data-seat-order` 与断言用）。 */
export function orderKey(order: SeatOrder): string {
  return order.join(',')
}

/** 两个排列是否逐项相同。 */
export function sameOrder(left: SeatOrder, right: SeatOrder): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index])
}
