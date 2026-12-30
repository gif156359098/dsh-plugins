import { describe, expect, it } from 'vitest'
import { detectCompletePreset, listPresets, type PresetRegistryLike } from '../src/presets.js'

// 贴近 0.4.1 官方 chat 预设：含 !!js 标量、persona 行 complete: true 与分组嵌套。
// readDocument 返回的是插件行列表（stringifyEntryYaml(plugins)），顶层没有 insert 包装。
const CHAT_YAML = [
  '- id: persona',
  '  name: "@deepseek-ai/dsh-persona"',
  '  config:',
  '    prefix: hello',
  '    complete: true',
  '- id: tool-bash',
  '  name: "@deepseek-ai/dsh-tool-bash"',
  '  disabled: !!js process.platform',
].join('\n')

const PTC_YAML = [
  '- id: persona',
  '  name: "@deepseek-ai/dsh-persona"',
  '  config:',
  '    prefix: You are a coding agent.',
  '- id: compaction',
  '  name: cordis:group',
  '  config:',
  '    - id: persona',
  '      name: "@deepseek-ai/dsh-persona"',
  '      config:',
  '        complete: false',
].join('\n')

const GROUPED_COMPLETE_YAML = [
  '- id: group',
  '  name: cordis:group',
  '  config:',
  '    - id: persona',
  '      name: "@deepseek-ai/dsh-persona"',
  '      config:',
  '        complete: true',
].join('\n')

const INSERT_WRAPPED_YAML = [
  '- insert:',
  '    - id: persona',
  '      name: "@deepseek-ai/dsh-persona"',
  '      config:',
  '        complete: true',
].join('\n')
describe('detectCompletePreset', () => {
  it('识别 persona 行 config.complete: true（含 !!js 标量）', () => {
    expect(detectCompletePreset(CHAT_YAML)).toBe(true)
  })

  it('无 complete 或 complete: false 的预设不算', () => {
    expect(detectCompletePreset(PTC_YAML)).toBe(false)
  })

  it('分组嵌套里的 persona 行也能识别', () => {
    expect(detectCompletePreset(GROUPED_COMPLETE_YAML)).toBe(true)
  })

  it('兼容带 insert 包装的文档', () => {
    expect(detectCompletePreset(INSERT_WRAPPED_YAML)).toBe(true)
  })

  it('YAML 解析失败时按普通预设处理', () => {
    expect(detectCompletePreset(':: not yaml ::')).toBe(false)
  })
})

describe('listPresets', () => {
  function fakeRegistry(overrides: Partial<PresetRegistryLike> = {}): PresetRegistryLike {
    return {
      defaultId: 'ptc',
      presetForSession: () => 'ptc',
      list: async () => [
        { id: 'ptc' },
        { id: 'chat' },
        { id: 'custom', name: 'My preset', description: 'desc', broken: true },
      ],
      readDocument: async (id: string) => ({
        content: id === 'chat' ? CHAT_YAML : PTC_YAML,
      }),
      ...overrides,
    }
  }

  it('返回全部预设并标注 complete / broken / isDefault', async () => {
    const presets = await listPresets(fakeRegistry())
    expect(presets).toEqual([
      {
        id: 'ptc',
        name: undefined,
        description: undefined,
        complete: false,
        broken: undefined,
        isDefault: true,
      },
      {
        id: 'chat',
        name: undefined,
        description: undefined,
        complete: true,
        broken: undefined,
        isDefault: false,
      },
      {
        id: 'custom',
        name: 'My preset',
        description: 'desc',
        complete: false,
        broken: true,
        isDefault: false,
      },
    ])
  })

  it('单个预设读取失败时按普通预设返回，不影响其它预设', async () => {
    const presets = await listPresets(
      fakeRegistry({
        list: async () => [{ id: 'chat' }, { id: 'ptc' }],
        readDocument: async (id: string) => {
          if (id === 'chat') throw new Error('boom')
          return { content: PTC_YAML }
        },
      }),
    )
    expect(presets.map((p) => [p.id, p.complete])).toEqual([
      ['chat', false],
      ['ptc', false],
    ])
  })
})
