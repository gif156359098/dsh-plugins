export interface PollLoop {
  start(): void
  stop(): void
}

/** 定时轮询循环：fn 抛错被吞掉（由调用方决定是否记录）；stop 幂等。 */
export function createPollLoop(fn: () => Promise<void>, intervalMs: number): PollLoop {
  let timer: ReturnType<typeof setInterval> | undefined
  let running = false

  async function tick(): Promise<void> {
    if (running) return // 防重入：上一轮未完成则跳过本轮
    running = true
    try {
      await fn()
    } catch {
      /* 轮询错误吞掉（由调用方决定是否记录） */
    } finally {
      running = false
    }
  }

  return {
    start(): void {
      if (timer !== undefined) return
      timer = setInterval(() => void tick(), intervalMs)
    },
    stop(): void {
      if (timer !== undefined) {
        clearInterval(timer)
        timer = undefined
      }
    },
  }
}
