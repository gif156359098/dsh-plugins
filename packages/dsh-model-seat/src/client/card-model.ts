/**
 * 配置卡片的状态机（纯逻辑，结构替身，可脱离 cordis 单测）。
 *
 * 官方设置语义：**只有「保存」才写入**；离开页面即丢弃暂存编辑。所以这里把
 * 暂存排列（staged）与已提交排列（committed，来自设置快照）分开，
 * dirty 只在两者不同时成立；保存被 host 拒绝时不丢暂存值，只把状态标成 error。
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
  /** 暂存排列与已提交排列不同。 */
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
  /** 保存暂存排列；成功回干净态，被拒绝或失败落到 error。 */
  save(): Promise<void>
  /** 清除用户覆盖，回到组合层默认（立即写入，不等保存）。 */
  resetToDefault(): Promise<void>
  /** 丢弃暂存编辑，回到已提交排列。 */
  discard(): void
}

/** 从设置快照读出已提交排列（未就绪 / 坏值 → 默认顺序）。 */
export function readCommittedOrder(scope: SeatSettingsScopeLike): SeatOrder {
  const snapshot = scope.getSnapshot()
  if (snapshot.status !== 'ready') return [...DEFAULT_ORDER]
  const value = (snapshot.value ?? {}) as { order?: unknown }
  return normalizeOrder(value.order)
}

/**
 * 建一个卡片控制器。
 * @param scope - 官方 `ConfigForm`（或其结构替身）。
 * @returns 控制器；`subscribe` 同时转发设置快照的变化。
 */
export function createSeatCardModel(scope: SeatSettingsScopeLike): SeatCardModel {
  const listeners = new Set<() => void>()
  /** 暂存排列；null = 跟随已提交排列。 */
  let staged: SeatOrder | null = null
  let status: SeatCardStatus = 'idle'
  let snapshot: SeatCardSnapshot

  const compute = (): SeatCardSnapshot => {
    const current = scope.getSnapshot()
    const committed = readCommittedOrder(scope)
    const user = (current.user ?? {}) as Record<string, unknown>
    return {
      ready: current.status === 'ready',
      writable: current.writable,
      order: staged ?? committed,
      committed,
      overridden: Object.hasOwn(user, ORDER_FIELD),
      dirty: staged !== null && !sameOrder(staged, committed),
      status,
    }
  }

  const publish = (): void => {
    snapshot = compute()
    for (const listener of listeners) listener()
  }

  snapshot = compute()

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
      if (status === 'saving') return
      if (!snapshot.ready || !snapshot.writable) return
      staged = moveOrder(snapshot.order, index, delta)
      status = 'idle'
      publish()
    },
    reorder: (from, to) => {
      if (status === 'saving') return
      if (!snapshot.ready || !snapshot.writable) return
      const next = moveToOrder(snapshot.order, from, to)
      if (sameOrder(next, snapshot.order)) return
      staged = next
      status = 'idle'
      publish()
    },
    save: async () => {
      if (status === 'saving' || !snapshot.dirty) return
      // 跨 await 前先把要写的值取稳：保存期间输入仍可编辑，懒读会把两代数据混在一起。
      const target = [...snapshot.order]
      status = 'saving'
      publish()
      try {
        const accepted = await scope.set(ORDER_FIELD, target)
        if (!accepted) throw new Error('dsh-model-seat: settings write refused')
        staged = null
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
        staged = null
        status = 'saved'
      } catch {
        status = 'error'
      }
      publish()
    },
    discard: () => {
      if (status === 'saving') return
      staged = null
      status = 'idle'
      publish()
    },
  }
}
