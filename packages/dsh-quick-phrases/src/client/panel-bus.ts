/**
 * 面板开合状态总线：工具行按钮与 overlay 面板分属两个 slot，
 * 但共享同一个按会话划分的开合状态与锚点矩形。
 *
 * 快捷键没有绑定目标元素，只能按"最近获得焦点的会话"切换（见 index.ts 的 focusin 跟踪）。
 */
export interface PanelState {
  open: boolean
  anchor: DOMRect | null
}

const CLOSED: PanelState = { open: false, anchor: null }

export class PhrasePanelBus {
  private readonly states = new Map<string, PanelState>()
  private readonly listeners = new Set<() => void>()
  /** 最近获得焦点的会话（快捷键目标）。 */
  active: string | undefined

  get(sessionId: string): PanelState {
    return this.states.get(sessionId) ?? CLOSED
  }

  setActive(sessionId: string): void {
    this.active = sessionId
  }

  firstSession(): string | undefined {
    const first = this.states.keys().next()
    return first.done ? undefined : first.value
  }

  set(sessionId: string, open: boolean, anchor?: DOMRect | null): void {
    const prev = this.get(sessionId)
    const next: PanelState = { open, anchor: anchor !== undefined ? anchor : prev.anchor }
    this.states.set(sessionId, next)
    this.emit()
  }

  toggle(sessionId: string, anchor?: DOMRect | null): void {
    this.set(sessionId, !this.get(sessionId).open, anchor)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) listener()
  }
}
