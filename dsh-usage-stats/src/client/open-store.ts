export interface OpenStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): boolean
  toggle(): void
  set(open: boolean): void
}

export function createOpenStore(): OpenStore {
  let open = false
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const l of [...listeners]) l()
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => open,
    toggle: () => {
      open = !open
      emit()
    },
    set: (v) => {
      if (open === v) return
      open = v
      emit()
    },
  }
}
