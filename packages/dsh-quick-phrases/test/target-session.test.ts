import { describe, expect, it } from 'vitest'
import { currentSessionId, pickTargetSession } from '../src/client/target-session.js'

describe('currentSessionId', () => {
  it('returns the session held by mainView', () => {
    const state = {
      byId: {
        a: { id: 'a', retainedBy: { sidebar: 1 } },
        b: { id: 'b', retainedBy: { mainView: 1 } },
      },
    }
    expect(currentSessionId(state as never)).toBe('b')
  })

  it('returns undefined for a blank new session or a missing snapshot', () => {
    expect(currentSessionId(undefined)).toBeUndefined()
    expect(currentSessionId({ byId: {} } as never)).toBeUndefined()
    expect(currentSessionId({ byId: { a: { id: 'a', retainedBy: {} } } } as never)).toBeUndefined()
  })
})

describe('pickTargetSession', () => {
  it('prefers the main-view session over a stale focus record', () => {
    expect(pickTargetSession({ current: 'b', active: 'a', first: 'a' })).toBe('b')
  })

  it('falls back to the focused session, then to any known session', () => {
    expect(pickTargetSession({ active: 'a', first: 'c' })).toBe('a')
    expect(pickTargetSession({ first: 'c' })).toBe('c')
    expect(pickTargetSession({})).toBeUndefined()
  })
})
