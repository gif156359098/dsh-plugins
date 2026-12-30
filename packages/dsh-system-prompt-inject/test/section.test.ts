import type { AssembleContext, SystemPrompt } from '@deepseek-ai/dsh-system-prompt'
import { describe, expect, it } from 'vitest'
import { SECTION_NAME, createSectionText, sectionOrder } from '../src/section.js'
import { DEFAULT_CONFIG, type InjectConfig } from '../src/shared.js'

const fakePrompt = {
  getSectionOrder: (name: string) => {
    if (name === 'HARNESS_IDENTITY') return -1000
    if (name === 'DEPLOYMENT_PERSONA_SUFFIX') return 10200
    throw new Error(`unexpected name: ${name}`)
  },
} as unknown as SystemPrompt

const config = (patch: Partial<InjectConfig>): InjectConfig => ({ ...DEFAULT_CONFIG, ...patch })

describe('sectionOrder', () => {
  it('append 排在官方 persona 后缀之后，prepend 排在 harness 身份之前', () => {
    expect(sectionOrder(fakePrompt, 'append')).toBe(10201)
    expect(sectionOrder(fakePrompt, 'prepend')).toBe(-1001)
  })

  it('section 名独立于官方 deployment:persona-*', () => {
    expect(SECTION_NAME).toBe('plugin:system-prompt-inject')
  })
})

describe('createSectionText', () => {
  it('关闭或空白文本返回空字符串，文本去除首尾空白', () => {
    let current = config({ text: '  Be brief.  ' })
    const text = createSectionText(
      () => current,
      () => 'ptc',
    )
    expect(text({} as AssembleContext)).toBe('Be brief.')
    current = config({ text: 'Be brief.', enabled: false })
    expect(text({} as AssembleContext)).toBe('')
    current = config({ text: '   ' })
    expect(text({} as AssembleContext)).toBe('')
  })

  it('预设范围与模型范围都满足才注入', () => {
    const current = config({
      text: 'Rule',
      scopeMode: 'only',
      presets: ['ptc'],
      models: ['deepseek-chat'],
    })
    const text = createSectionText(
      () => current,
      () => 'ptc',
    )
    const ctx = (selection: { provider: string; model: string } | undefined): AssembleContext =>
      ({ modelSelection: selection }) as unknown as AssembleContext
    expect(text(ctx({ provider: 'deepseek', model: 'deepseek-chat' }))).toBe('Rule')
    expect(text(ctx({ provider: 'deepseek', model: 'deepseek-reasoner' }))).toBe('')
    expect(text(ctx(undefined))).toBe('')
  })
})
