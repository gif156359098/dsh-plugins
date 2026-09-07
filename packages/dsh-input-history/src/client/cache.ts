/**
 * 客户端会话输入缓存（v2 数据面）：打开会话时经 /api/dsh-input-history
 * 拉取最近 maxEntries 条完整文本，随后经 chat 快照同步增量追加——
 * 不依赖投影帧推送、不依赖事件窗口完整性（新消息必在窗口尾部）。
 */

import { deriveHistoryTexts } from './history.js'

/** 一条输入历史记录（host API 响应形状）。 */
export interface HistoryRecord {
  /** user/message 事件 seq（会话日志同一坐标系）。 */
  seq: number
  time: number
  turn: number
  text: string
}

/** /api/dsh-input-history 响应。 */
export interface HistoryPage {
  entries: readonly HistoryRecord[]
  total: number
  hasMore: boolean
}

/** 缓存可观察形状（供调试/徽标扩展）。 */
export interface HistoryCacheSnapshot {
  sessionId: string | undefined
  total: number
  hasMore: boolean
  loading: boolean
  error: boolean
}

/**
 * 会话输入缓存：单当前会话持有（会话切换即 reset）。
 * - `ensureLoaded`：in-flight 合并 + generation 守卫（切换后旧结果丢弃）；
 * - `applyTail`：chat 快照增量（seq 单调；连续重复去重与 host 同规则）；
 * - `texts`：派生列表按 entries 引用缓存（按键 O(1)）。
 */
export class InputHistoryCache {
  private sessionId: string | undefined = undefined
  private generation = 0
  private entries: HistoryRecord[] = []
  private total = 0
  private hasMore = false
  private error = false
  private loading = false
  private inflight: Promise<void> | undefined = undefined
  private derivedRef: readonly HistoryRecord[] | undefined = undefined
  private derived: readonly string[] = []
  private lastSeq = -1
  private lastText: string | null = null

  /** 会话切换/首次解析：清空为指定会话的初始状态。 */
  reset(sessionId: string | undefined): void {
    this.generation += 1
    this.sessionId = sessionId
    this.entries = []
    this.total = 0
    this.hasMore = false
    this.error = false
    this.loading = false
    this.inflight = undefined
    this.derivedRef = undefined
    this.derived = []
    this.lastSeq = -1
    this.lastText = null
  }

  /** 首次拉取（已加载/加载中则合并）。 */
  ensureLoaded(loader: (sessionId: string) => Promise<HistoryPage>): Promise<void> {
    const id = this.sessionId
    if (id === undefined) return Promise.resolve()
    if (this.entries.length > 0) return Promise.resolve()
    if (this.inflight !== undefined) return this.inflight
    const gen = this.generation
    this.loading = true
    this.inflight = (async () => {
      try {
        const page = await loader(id)
        if (gen !== this.generation || this.sessionId !== id) return
        this.entries = [...page.entries]
        this.total = page.total
        this.hasMore = page.hasMore
        this.error = false
        this.lastSeq = this.entries.at(-1)?.seq ?? -1
        this.lastText = this.entries.at(-1)?.text ?? null
        this.derivedRef = undefined
      } catch {
        if (gen === this.generation) this.error = true
      } finally {
        if (gen === this.generation) {
          this.loading = false
          this.inflight = undefined
        }
      }
    })()
    return this.inflight
  }

  /**
   * chat 快照增量：追加 seq 单调递增的条目（旧→新输入）；连续重复去重
   * （与 host 收录规则一致——同文本紧随其后发送被折叠为一条）。
   */
  applyTail(records: readonly HistoryRecord[]): void {
    if (this.sessionId === undefined) return
    for (const rec of records) {
      if (rec.seq <= this.lastSeq) continue
      if (rec.text.trim() === '') continue
      if (rec.text === this.lastText) continue
      this.entries.push(rec)
      this.lastSeq = rec.seq
      this.lastText = rec.text
      this.total += 1
      this.derivedRef = undefined
    }
  }

  /** 派生后的历史文本列表（旧→新；trim 空跳过 + 连续重复去重）。 */
  texts(): readonly string[] {
    if (this.derivedRef !== this.entries) {
      this.derived = deriveHistoryTexts(this.entries)
      this.derivedRef = this.entries
    }
    return this.derived
  }

  /** 当前缓存的原始条目（旧→新；供检查/调试，勿修改）。 */
  records(): readonly HistoryRecord[] {
    return this.entries
  }

  snapshot(): HistoryCacheSnapshot {
    return {
      sessionId: this.sessionId,
      total: this.total,
      hasMore: this.hasMore,
      loading: this.loading,
      error: this.error,
    }
  }
}
