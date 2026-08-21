import { describe, expect, it } from 'vitest'
import { createOpenStore } from '../src/client/open-store'

describe('createOpenStore', () => {
  it('starts closed, toggles, notifies subscribers', () => {
    const store = createOpenStore()
    expect(store.getSnapshot()).toBe(false)
    let seen: boolean | null = null
    const off = store.subscribe(() => {
      seen = store.getSnapshot()
    })
    store.toggle()
    expect(seen).toBe(true)
    store.set(false)
    expect(seen).toBe(false)
    off()
    store.toggle()
    expect(seen).toBe(false)
  })
})
