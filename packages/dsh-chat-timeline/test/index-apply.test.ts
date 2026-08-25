// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { NS } from '../src/client/locales.js'
import { inject } from '../src/client/index.js'

describe('client apply contract', () => {
  it('inject 声明了所需服务', () => {
    expect(inject).toEqual(['sessions', 'conversation', 'locale', 'settingsScope', 'slots'])
  })

  it('NS 与 host 一致', () => {
    expect(NS).toBe('chat-timeline')
  })
})
