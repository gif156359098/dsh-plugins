/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest'
import {
  POLICY_KEY,
  filterByProviders,
  normalizeRoutes,
  readSessionRoutes,
  sameRoutes,
  syncSession,
  type CurrentSelection,
} from '../src/inject-engine.js'

const OLD = [
  { provider: 'deepseek-official', model: 'deepseek-v4-pro' },
  { provider: 'uino', model: 'gpt-5.6-terra' },
]
const NEW = [
  { provider: 'magpie', model: 'workbuddy/glm-5.3' },
  { provider: 'magpie', model: 'uino/deepseek-flash' },
]

function fakeProjections(initial: unknown): { projections: any; cell: any; session: any } {
  const session = {}
  const cell = { state: initial, observedSeq: 10, views: [undefined, undefined] }
  const reg = {
    def: { key: POLICY_KEY, stateVersion: 1 },
    cells: new WeakMap<object, unknown>(),
    refs: 1,
  }
  reg.cells.set(session, cell)
  const projections = {
    stateOf: () => cell.state,
    registrations: new Map([[POLICY_KEY, reg]]),
  }
  return { projections, cell, session }
}

const enabled = (routes: { provider: string; model: string }[]): CurrentSelection => ({
  enabled: true,
  allowedModels: routes,
})

describe('normalizeRoutes / sameRoutes', () => {
  it('accepts valid, rejects malformed/duplicate', () => {
    expect(normalizeRoutes(NEW)).toEqual(NEW)
    expect(normalizeRoutes([{ provider: '', model: 'x' }])).toBeUndefined()
    expect(
      normalizeRoutes([
        { provider: 'a', model: 'b' },
        { provider: 'a', model: 'b' },
      ]),
    ).toBeUndefined()
  })
  it('compares strictly by provider/model', () => {
    expect(sameRoutes(OLD, OLD)).toBe(true)
    expect(
      sameRoutes([{ provider: 'a', model: 'b', extra: 1 }], [{ provider: 'a', model: 'b' }]),
    ).toBe(true)
    expect(sameRoutes(OLD, NEW)).toBe(false)
  })
})

describe('filterByProviders', () => {
  it('keeps routes whose provider exists', () => {
    const providers = new Map([['magpie', new Set(['x'])]])
    expect(
      filterByProviders(
        [
          { provider: 'magpie', model: 'x' },
          { provider: 'gone', model: 'y' },
        ],
        providers,
      ),
    ).toEqual([{ provider: 'magpie', model: 'x' }])
  })
  it('returns undefined when everything filtered out', () => {
    const providers = new Map([['magpie', new Set(['x'])]])
    expect(filterByProviders([{ provider: 'gone', model: 'y' }], providers)).toBeUndefined()
  })
  it('passes through when providers unknown', () => {
    expect(filterByProviders(NEW, undefined)).toEqual(NEW)
  })
})

describe('syncSession guards', () => {
  it('disabled -> skipped', async () => {
    const { projections, session } = fakeProjections(OLD)
    const r = await syncSession(
      { projections, selection: { current: () => ({ enabled: false, allowedModels: NEW }) } },
      session,
    )
    expect(r).toMatchObject({ status: 'skipped', reason: 'disabled' })
  })

  it('null state (new session) -> skipped, no write (B1)', async () => {
    const { projections, session } = fakeProjections(null)
    const write = vi.fn(async () => undefined)
    const r = await syncSession(
      { projections, projectionCache: { write }, selection: { current: () => enabled(NEW) } },
      session,
    )
    expect(r).toMatchObject({ status: 'skipped', reason: 'no-policy-event' })
    expect(write).not.toHaveBeenCalled()
  })

  it('updates cell.state and writes projcache', async () => {
    const { projections, cell, session } = fakeProjections(OLD)
    const write = vi.fn(async () => undefined)
    const r = await syncSession(
      { projections, projectionCache: { write }, selection: { current: () => enabled(NEW) } },
      session,
    )
    expect(r).toMatchObject({ status: 'updated' })
    expect(cell.state).toEqual(NEW)
    expect(write).toHaveBeenCalledOnce()
  })

  it('already current -> skipped', async () => {
    const { projections, session } = fakeProjections(NEW)
    const write = vi.fn(async () => undefined)
    const r = await syncSession(
      { projections, projectionCache: { write }, selection: { current: () => enabled(NEW) } },
      session,
    )
    expect(r).toMatchObject({ status: 'skipped', reason: 'already-current' })
    expect(write).not.toHaveBeenCalled()
  })

  it('current() throws -> failed, never throws', async () => {
    const { projections, session } = fakeProjections(OLD)
    const r = await syncSession(
      {
        projections,
        selection: {
          current: () => {
            throw new Error('boom')
          },
        },
      },
      session,
    )
    expect(r).toMatchObject({ status: 'failed' })
  })

  it('stateOf throws -> failed', async () => {
    const session = {}
    const projections = {
      stateOf: () => {
        throw new Error('x')
      },
      registrations: new Map(),
    }
    const r = await syncSession(
      { projections, selection: { current: () => enabled(NEW) } },
      session,
    )
    expect(r).toMatchObject({ status: 'failed', reason: 'stateOf-threw' })
  })

  it('missing selection service -> skipped', async () => {
    const { projections, session } = fakeProjections(OLD)
    const r = await syncSession({ projections, selection: undefined }, session)
    expect(r).toMatchObject({ status: 'skipped', reason: 'no-selection-service' })
  })
})

describe('readSessionRoutes', () => {
  it('returns null when no policy', () => {
    const { projections, session } = fakeProjections(null)
    expect(readSessionRoutes(projections, session)).toBeNull()
  })
  it('returns routes', () => {
    const { projections, session } = fakeProjections(OLD)
    expect(readSessionRoutes(projections, session)).toEqual(OLD)
  })
})
