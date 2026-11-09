import { describe, expect, it } from 'vitest'
import { PhrasePanelBus } from '../src/client/panel-bus.js'

describe('PhrasePanelBus', () => {
  it('tracks open state per session and notifies subscribers', () => {
    const bus = new PhrasePanelBus()
    let calls = 0
    const off = bus.subscribe(() => {
      calls += 1
    })
    expect(bus.get('a')).toEqual({ open: false, anchor: null })
    bus.toggle('a')
    expect(bus.get('a').open).toBe(true)
    bus.toggle('a')
    expect(bus.get('a').open).toBe(false)
    off()
    bus.toggle('b')
    expect(calls).toBe(2)
  })

  it('remembers the most recently focused session', () => {
    const bus = new PhrasePanelBus()
    bus.setActive('b')
    bus.setActive('a')
    expect(bus.active).toBe('a')
    expect(bus.firstSession()).toBeUndefined()
    bus.set('a', true)
    expect(bus.firstSession()).toBe('a')
  })
})
