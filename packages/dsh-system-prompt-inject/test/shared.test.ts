import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CONFIG,
  modelApplies,
  normalizeConfig,
  parseModelList,
  presetApplies,
} from '../src/shared.js'

describe('normalizeConfig', () => {
  it('缺失或非法字段回退默认值', () => {
    expect(normalizeConfig(undefined)).toEqual(DEFAULT_CONFIG)
    expect(
      normalizeConfig({
        enabled: 'yes',
        text: 1,
        position: 'middle',
        scopeMode: 'x',
        presets: 'a',
        models: {},
      }),
    ).toEqual(DEFAULT_CONFIG)
  })

  it('清洗预设与模型列表：去空白、去空项、去重', () => {
    const config = normalizeConfig({
      enabled: false,
      text: 'hi',
      position: 'prepend',
      scopeMode: 'only',
      presets: [' ptc ', 'ptc', '', 3, 'chat'],
      models: [' deepseek-chat ', 'deepseek-chat', '', 2],
    })
    expect(config).toEqual({
      enabled: false,
      text: 'hi',
      position: 'prepend',
      scopeMode: 'only',
      presets: ['ptc', 'chat'],
      models: ['deepseek-chat'],
    })
  })
})

describe('parseModelList', () => {
  it('按换行或逗号分隔并去重', () => {
    expect(parseModelList(' deepseek-chat , openai/gpt-5\n\n deepseek-chat ')).toEqual([
      'deepseek-chat',
      'openai/gpt-5',
    ])
    expect(parseModelList('  ')).toEqual([])
  })
})

describe('presetApplies', () => {
  it('all 始终生效', () => {
    expect(presetApplies('all', [], 'ptc')).toBe(true)
    expect(presetApplies('all', [], null)).toBe(true)
  })

  it('only 只在列出的预设生效；无预设记录不生效', () => {
    expect(presetApplies('only', ['ptc'], 'ptc')).toBe(true)
    expect(presetApplies('only', ['ptc'], 'chat')).toBe(false)
    expect(presetApplies('only', ['ptc'], null)).toBe(false)
  })

  it('except 在列出的预设不生效；无预设记录生效', () => {
    expect(presetApplies('except', ['ptc'], 'ptc')).toBe(false)
    expect(presetApplies('except', ['ptc'], 'chat')).toBe(true)
    expect(presetApplies('except', ['ptc'], null)).toBe(true)
  })
})

describe('modelApplies', () => {
  it('空列表 = 全部模型生效（包括拿不到模型选择时）', () => {
    expect(modelApplies([], undefined)).toBe(true)
    expect(modelApplies([], { provider: 'deepseek', model: 'x' })).toBe(true)
  })

  it('不含 / 的模式只匹配 model 名前缀', () => {
    expect(modelApplies(['deepseek-chat'], { provider: 'deepseek', model: 'deepseek-chat' })).toBe(
      true,
    )
    expect(modelApplies(['deepseek'], { provider: 'deepseek', model: 'deepseek-reasoner' })).toBe(
      true,
    )
    expect(
      modelApplies(['deepseek-chat'], { provider: 'deepseek', model: 'deepseek-reasoner' }),
    ).toBe(false)
  })

  it('含 / 的模式匹配 provider/model 复合名前缀', () => {
    expect(modelApplies(['openai/gpt-5'], { provider: 'openai', model: 'gpt-5-mini' })).toBe(true)
    expect(modelApplies(['openai/gpt-5'], { provider: 'deepseek', model: 'gpt-5' })).toBe(false)
    expect(modelApplies(['openai/'], { provider: 'openai', model: 'anything' })).toBe(true)
  })

  it('有过滤但模型选择缺失或 model 为空时不生效', () => {
    expect(modelApplies(['deepseek-chat'], undefined)).toBe(false)
    expect(modelApplies(['deepseek-chat'], { provider: 'deepseek' })).toBe(false)
    expect(modelApplies(['deepseek-chat'], { provider: 'deepseek', model: '' })).toBe(false)
  })
})
