import { describe, expect, it } from 'vitest'
import { agentPrompt, generateViaAgent, lastAssistantText } from '../src/agent-fallback.js'

describe('agentPrompt', () => {
  it('中文提示词要求先用可用工具检索、只输出 JSON 数组', () => {
    const prompt = agentPrompt('zh', 12)
    expect(prompt).toContain('联网检索工具')
    expect(prompt).toContain('JSON 字符串数组')
    expect(prompt).toContain('12 条')
  })
  it('英文提示词同构', () => {
    const prompt = agentPrompt('en', 8)
    expect(prompt).toContain('web-search capability')
    expect(prompt).toContain('JSON array')
    expect(prompt).toContain('8 ')
  })
})

describe('lastAssistantText', () => {
  const assistant = (content: unknown[]) => ({
    type: 'assistant/message',
    data: { message: { content } },
  })
  it('取最后一条非空 assistant 文本（跳过空内容与工具步骤）', () => {
    const events = [
      assistant([{ type: 'text', text: '第一版' }]),
      { type: 'tool/call', data: { name: 'find_tools' } },
      assistant([]),
      assistant([{ type: 'text', text: '["摸鱼"]' }]),
    ]
    expect(lastAssistantText(events)).toBe('["摸鱼"]')
  })
  it('没有 assistant/message → 空串', () => {
    expect(lastAssistantText([{ type: 'user/message', data: {} }])).toBe('')
    expect(lastAssistantText([])).toBe('')
  })
  it('拼接同一条消息里的多个 text block，忽略非文本块', () => {
    const events = [
      assistant([
        { type: 'text', text: '["甲",' },
        { type: 'reasoning', text: '内部思考' },
        { type: 'text', text: '"乙"]' },
      ]),
    ]
    expect(lastAssistantText(events)).toBe('["甲","乙"]')
  })
})

describe('generateViaAgent', () => {
  it('跑一次后台 agent，把 JSON 数组解析成短语，sources 为空', async () => {
    let seenPrompt = ''
    const outcome = await generateViaAgent(
      {
        run: async (prompt) => {
          seenPrompt = prompt
          return '["摸鱼中","大肥鱼在推理"]'
        },
      },
      { locale: 'zh', count: 12 },
    )
    expect(seenPrompt).toContain('联网检索工具')
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.phrases).toEqual(['摸鱼中', '大肥鱼在推理'])
    expect(outcome.value.sources).toEqual([])
  })
  it('agent 输出非法 JSON → agent-failed', async () => {
    const outcome = await generateViaAgent(
      { run: async () => '我搜到了一些东西，但忘了格式' },
      { locale: 'zh' },
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('agent-failed')
  })
  it('agent 空输出 / 抛错 → agent-failed（带原因）', async () => {
    const empty = await generateViaAgent({ run: async () => '   ' }, { locale: 'zh' })
    expect(empty.ok).toBe(false)
    if (empty.ok) return
    expect(empty.error.code).toBe('agent-failed')

    const boom = await generateViaAgent(
      {
        run: async () => {
          throw new Error('agents service exploded')
        },
      },
      { locale: 'zh' },
    )
    expect(boom.ok).toBe(false)
    if (boom.ok) return
    expect(boom.error.code).toBe('agent-failed')
    expect(boom.error.message).toContain('agents service exploded')
  })
  it('非法请求（locale）→ bad-request，不启动 agent', async () => {
    let ran = false
    const outcome = await generateViaAgent(
      {
        run: async () => {
          ran = true
          return '[]'
        },
      },
      { locale: 'fr' as never },
    )
    expect(outcome.ok).toBe(false)
    expect(ran).toBe(false)
  })
})
