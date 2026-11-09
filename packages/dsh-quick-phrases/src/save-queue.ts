/**
 * 串行任务队列：保证同一时刻最多一个写盘任务在跑，避免并发 rename 竞争。
 *
 * 用途见 host index 的 persist()：所有落盘（路由 PUT、会话事件去抖 flush）
 * 都排进同一条链，前一个失败也继续执行后一个。
 */
export type SerialQueue = <T>(task: () => Promise<T>) => Promise<T>

export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }
}
