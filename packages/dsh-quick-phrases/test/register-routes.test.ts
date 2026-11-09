import { describe, expect, it } from 'vitest'
import {
  registerQuickPhrasesRoutes,
  type EffectScope,
  type QuickPhrasesRoutes,
  type RouteWebServer,
} from '../src/routes.js'
import { normalizeData } from '../src/data.js'

function fakeWebServer(): RouteWebServer & {
  paths: string[]
  disposed: string[]
} {
  const paths: string[] = []
  const disposed: string[] = []
  return {
    paths,
    disposed,
    register: (route) => {
      paths.push(route.path)
      return () => disposed.push(route.path)
    },
  }
}

const routes: QuickPhrasesRoutes = {
  current: () => normalizeData(undefined),
  limits: () => ({
    miningEnabled: true,
    maxPhraseLength: 20,
    minOccurrences: 5,
    miningLimit: 20,
  }),
  update: async () => normalizeData(undefined),
}

describe('registerQuickPhrasesRoutes', () => {
  it('mounts both routes and disposes them when the effect scope cleans up', () => {
    const web = fakeWebServer()
    const cleanups: Array<() => void> = []
    const scope: EffectScope = (callback) => {
      cleanups.push(callback())
    }
    registerQuickPhrasesRoutes(scope, web, routes)
    expect(web.paths).toEqual(['/quick-phrases/config', '/quick-phrases/mine'])
    expect(cleanups).toHaveLength(2)
    for (const cleanup of cleanups) cleanup()
    expect(web.disposed).toEqual(['/quick-phrases/config', '/quick-phrases/mine'])
  })
})
