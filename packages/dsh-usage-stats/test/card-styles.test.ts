// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { ensureCardStyles } from '../src/client/card-styles'

const TAG = 'style[data-plugin-css="dsh-usage-stats-card-css"]'

afterEach(() => {
  document.head.querySelector(TAG)?.remove()
})

function injectedCss(): string {
  ensureCardStyles()
  const tag = document.head.querySelector(TAG)
  expect(tag).toBeTruthy()
  return (tag as HTMLStyleElement).textContent ?? ''
}

describe('card-styles', () => {
  it('uses the official label-error token (fields.module.css verbatim), never the deprecated state-error token', () => {
    const text = injectedCss()
    expect(text).toContain('var(--dsw-alias-label-error)')
    expect(text).not.toContain('var(--dsw-alias-state-error-primary)')
  })
  it('keeps the card hover/open states on the official border-color tokens', () => {
    const text = injectedCss()
    expect(text).toContain('.ust-card:hover{border-color:var(--dsw-alias-label-dimmed)}')
    expect(text).toContain(
      '.ust-cardOpen{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-label-dimmed)}',
    )
  })
  it("keeps the off-peak pill in the chart's blue family", () => {
    const text = injectedCss()
    expect(text).toContain('65,118,230')
    expect(text).not.toContain('46,158,91')
  })
  it('injects the style tag exactly once', () => {
    ensureCardStyles()
    ensureCardStyles()
    expect(document.head.querySelectorAll(TAG).length).toBe(1)
  })
})
