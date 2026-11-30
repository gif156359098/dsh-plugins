/**
 * 同步完成广播（进程内）。
 *
 * 命令贡献在客户端执行（ctx.commandUi），Host 侧写入完成后不会有任何「会话已变」的
 * 事件传给底部 Icon —— 没有这条总线时，用户点完命令 Icon 会一直停在「有差异」状态，
 * 直到下次窗口重新获得焦点才刷新（2026-11-30 真机反馈「同步完成后还是一直显示」）。
 */
type Listener = () => void

const listeners = new Set<Listener>()

/** 广播一次「同步已完成，请重新拉取状态」。 */
export function notifySynced(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* 单个监听器异常不影响其他监听器 */
    }
  }
}

/**
 * 订阅同步完成事件。
 * @param listener - 重新拉取状态的函数。
 * @returns 取消订阅。
 */
export function subscribeSync(listener: Listener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
