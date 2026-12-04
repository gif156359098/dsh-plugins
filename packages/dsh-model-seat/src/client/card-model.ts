/**
 * 配置卡片的状态机（纯逻辑，结构替身，可脱离 cordis 单测）。
 *
 * 官方设置语义：**只有「保存」才写入**；离开页面即丢弃暂存编辑。所以这里把
 * 暂存值（staged）与已提交值（committed，来自设置快照）分开，dirty 只在两者不同时
 * 成立；保存被 host 拒绝时不丢暂存值，只把状态标成 error。
 *
 * 卡片有**两个字段共用同一个保存按钮**（与官方配置表单一致：一张表单一次提交）：
 * - `order`：三个控件的排列顺序（数组）；
 * - `defaultTeam`：新会话是否默认启用团队协作（布尔）。
 * 每个字段各自记录「用户层是否覆盖过」，各自有「恢复默认」入口。
 */
import {
  DEFAULT_ORDER,
  moveOrder,
  moveToOrder,
  normalizeOrder,
  sameOrder,
  type SeatOrder,
} from './order.js'

/** 卡片上「顺序」字段在设置 section 里的键名。 */
export const ORDER_FIELD = 'order'

/** 卡片上「新会话默认启用团队协作」字段在设置 section 里的键名。 */
export const TEAM_FIELD = 'defaultTeam'

/** 「新会话默认启用团队协作」的出厂默认值 = 官方行为（新会话默认关闭）。 */
export const DEFAULT_TEAM_ENABLED = false

/** 官方设置快照里本卡片用到的最小面。 */
export interface SeatSettingsSnapshotLike {
  status: string
  value?: unknown
  user?: unknown
  writable: boolean
}

/**
 * 官方 `ConfigForm` 的结构替身（只取本卡片用到的四个成员）。
 *
 * 真身 `ConfigForm<T>` 的 `set`/`unset` 签名与这里同宽，故控制器可以直接传进来；
 * 单测里用手写替身即可，不需要 cordis 与网络。
 */
export interface SeatSettingsScopeLike {
  getSnapshot(): SeatSettingsSnapshotLike
  subscribe(listener: () => void): () => void
  /** 写入单个字段；host 拒绝 resolve false，传输失败 reject。 */
  set(field: string, value: unknown): Promise<boolean>
  /** 清除单个字段（回到组合层默认）；语义同 {@link set}。 */
  unset(field: string): Promise<boolean>
}

/** 卡片状态。 */
export type SeatCardStatus = 'idle' | 'saving' | 'saved' | 'error'

/** 卡片渲染快照。 */
export interface SeatCardSnapshot {
  /** 设置命名空间是否已就绪（false 时卡片显示「不可配置」占位）。 */
  ready: boolean
  /** host 文档是否接受写入。 */
  writable: boolean
  /** 当前展示的排列（暂存优先）。 */
  order: SeatOrder
  /** 已提交的排列（设置快照里的值，已归一化）。 */
  committed: SeatOrder
  /** 用户层是否存在 order 字段（决定要不要显示「已覆盖 / 恢复默认」）。 */
  overridden: boolean
  /** 当前展示的「新会话默认启用团队协作」（暂存优先）。 */
  team: boolean
  /** 已提交的「新会话默认启用团队协作」。 */
  committedTeam: boolean
  /** 用户层是否存在 defaultTeam 字段。 */
  teamOverridden: boolean
  /** 排列有未保存改动。 */
  orderDirty: boolean
  /** 团队协作者有未保存改动。 */
  teamDirty: boolean
  /** 任一字段有未保存改动（保存按钮的 disabled 条件）。 */
  dirty: boolean
  status: SeatCardStatus
}

/** 卡片控制器。 */
export interface SeatCardModel {
  getSnapshot(): SeatCardSnapshot
  subscribe(listener: () => void): () => void
  /** 上移 / 下移第 index 项（只改暂存态）。 */
  move(index: number, delta: number): void
  /** 把第 from 项拖到第 to 位（只改暂存态；拖拽落位与键盘移动共用）。 */
  reorder(from: number, to: number): void
  /** 改「新会话默认启用团队协作」（只改暂存态）。 */
  setTeam(enabled: boolean): void
  /** 保存暂存值；成功回干净态，被拒绝或失败落到 error。 */
  save(): Promise<void>
  /** 清除顺序字段的用户覆盖，回到组合层默认（立即写入，不等保存）。 */
  resetToDefault(): Promise<void>
  /** 清除团队协作字段的用户覆盖（立即写入，不等保存）。 */
  resetTeam(): Promise<void>
  /** 丢弃暂存编辑，回到已提交值。 */
  discard(): void
}

/** 从设置快照读出已提交排列（未就绪 / 坏值 → 默认顺序）。 */
export function readCommittedOrder(scope: SeatSettingsScopeLike): SeatOrder {
  const snapshot = scope.getSnapshot()
  if (snapshot.status !== 'ready') return [...DEFAULT_ORDER]
  const value = (snapshot.value ?? {}) as { order?: unknown }
  return normalizeOrder(value.order)
}

/** 从设置快照读出已提交的团队协作默认值（未就绪 / 坏值 → 出厂默认）。 */
export function readCommittedTeam(scope: SeatSettingsScopeLike): boolean {
  const snapshot = scope.getSnapshot()
  if (snapshot.status !== 'ready') return DEFAULT_TEAM_ENABLED
  const value = (snapshot.value ?? {}) as { defaultTeam?: unknown }
  return typeof value.defaultTeam === 'boolean' ? value.defaultTeam : DEFAULT_TEAM_ENABLED
}

/**
 * 建一个卡片控制器。
 * @param scope - 官方 `ConfigForm`（或其结构替身）。
 * @returns 控制器；`subscribe` 同时转发设置快照的变化。
 */
export function createSeatCardModel(scope: SeatSettingsScopeLike): SeatCardModel {
  const listeners = new Set<() => void>()
  /** 暂存排列；null = 跟随已提交排列。 */
  let stagedOrder: SeatOrder | null = null
  /** 暂存的团队协作默认值；null = 跟随已提交值。 */
  let stagedTeam: boolean | null = null
  let status: SeatCardStatus = 'idle'
  let snapshot: SeatCardSnapshot

  const compute = (): SeatCardSnapshot => {
    const current = scope.getSnapshot()
    const committed = readCommittedOrder(scope)
    const team = readCommittedTeam(scope)
    const user = (current.user ?? {}) as Record<string, unknown>
    const orderDirty = stagedOrder !== null && !sameOrder(stagedOrder, committed)
    const teamDirty = stagedTeam !== null && stagedTeam !== team
    return {
      ready: current.status === 'ready',
      writable: current.writable,
      order: stagedOrder ?? committed,
      committed,
      overridden: Object.hasOwn(user, ORDER_FIELD),
      team: stagedTeam ?? team,
      committedTeam: team,
      teamOverridden: Object.hasOwn(user, TEAM_FIELD),
      orderDirty,
      teamDirty,
      dirty: orderDirty || teamDirty,
      status,
    }
  }

  const publish = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  snapshot = compute()

  /** 可写判定：保存中 / 未就绪 / host 只读时，所有写入口一致地关掉。 */
  const editable = (): boolean => status !== 'saving' && snapshot.ready && snapshot.writable

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener)
      const off = scope.subscribe(publish)
      return () => {
        listeners.delete(listener)
        off()
      }
    },
    move: (index, delta) => {
      if (!editable()) return
      stagedOrder = moveOrder(snapshot.order, index, delta)
      status = 'idle'
      publish()
    },
    reorder: (from, to) => {
      if (!editable()) return
      const next = moveToOrder(snapshot.order, from, to)
      if (sameOrder(next, snapshot.order)) return
      stagedOrder = next
      status = 'idle'
      publish()
    },
    setTeam: (enabled) => {
      if (!editable()) return
      if (enabled === snapshot.team) return
      stagedTeam = enabled
      status = 'idle'
      publish()
    },
    save: async () => {
      if (status === 'saving' || !snapshot.dirty) return
      // 跨 await 前先把要写的值取稳：保存期间输入仍可编辑，懒读会把两代数据混在一起。
      const writes: { field: string; value: unknown }[] = []
      if (snapshot.orderDirty) writes.push({ field: ORDER_FIELD, value: [...snapshot.order] })
      if (snapshot.teamDirty) writes.push({ field: TEAM_FIELD, value: snapshot.team })
      if (writes.length === 0) return
      status = 'saving'
      publish()
      try {
        // 只写真正改动过的字段：省一次写入，也避免把用户没碰过的字段写成显式覆盖。
        for (const write of writes) {
          const accepted = await scope.set(write.field, write.value)
          if (!accepted) throw new Error('dsh-model-seat: settings write refused')
        }
        stagedOrder = null
        stagedTeam = null
        status = 'saved'
      } catch {
        status = 'error'
      }
      publish()
    },
    resetToDefault: async () => {
      if (status === 'saving') return
      status = 'saving'
      publish()
      try {
        const accepted = await scope.unset(ORDER_FIELD)
        if (!accepted) throw new Error('dsh-model-seat: settings clear refused')
        stagedOrder = null
        status = 'saved'
      } catch {
        status = 'error'
      }
      publish()
    },
    resetTeam: async () => {
      if (status === 'saving') return
      status = 'saving'
      publish()
      try {
        const accepted = await scope.unset(TEAM_FIELD)
        if (!accepted) throw new Error('dsh-model-seat: settings clear refused')
        stagedTeam = null
        status = 'saved'
      } catch {
        status = 'error'
      }
      publish()
    },
    discard: () => {
      if (status === 'saving') return
      stagedOrder = null
      stagedTeam = null
      status = 'idle'
      publish()
    },
  }
}
