import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { describe, expect, it } from 'vitest'
import {
  clampCount,
  collectText,
  generatePhrases,
  parsePhraseJson,
  queryForLocale,
  type GenerateDeps,
} from '../src/generate.js'

const sources = [
  {
    url: 'https://example.com/a',
    title: 'DeepSeek 热梗合集',
    snippet: '推理到一半饿了、大肥鱼、美丽的精神状态',
  },
  { url: 'https://example.com/b', title: 'V4 流行语', snippet: '烧 Token 摸鱼、活人感' },
]

const deps = (over: Partial<GenerateDeps> = {}): GenerateDeps => ({
  search: async () => ({ sources }),
  complete: async () =>
    JSON.stringify([
      '推理到一半饿了',
      '大肥鱼划水中',
      '烧 Token 摸鱼',
      '活人感过强',
      '  ',
      '推理到一半饿了',
      'x'.repeat(51),
    ]),
  ...over,
})

describe('queryForLocale', () => {
  it('中英文按当前年份检索 DeepSeek 梗的具体例句和出处', () => {
    expect(queryForLocale('en', 2030)).toContain('2030')
    expect(queryForLocale('zh', 2031)).toContain('2031')
    expect(queryForLocale('zh')).toContain('DeepSeek')
    expect(queryForLocale('en')).toContain('DeepSeek')
  })
})

describe('clampCount', () => {
  it('clamp 到 1–50', () => {
    expect(clampCount(0)).toBe(1)
    expect(clampCount(12)).toBe(12)
    expect(clampCount(999)).toBe(50)
    expect(clampCount(12.9)).toBe(12)
  })
})

describe('collectText', () => {
  it('只收集 text-delta 块', async () => {
    async function* stream(): AsyncGenerator<StreamChunk> {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: '摸' }
      yield { type: 'text-delta', index: 0, text: '鱼' }
      yield { type: 'reasoning-delta', index: 1, text: '思考' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
    expect(await collectText(stream())).toBe('摸鱼')
  })
})

describe('parsePhraseJson', () => {
  it('解析合法数组并过滤空/重复/超长', () => {
    const out = parsePhraseJson(JSON.stringify([' 摸鱼 ', '', '摸鱼', 'x'.repeat(51), '划水']))
    expect(out).toEqual(['摸鱼', '划水'])
  })
  it('容忍 ```json 围栏', () => {
    expect(parsePhraseJson('```json\n["摸鱼"]\n```')).toEqual(['摸鱼'])
  })
  it('非 JSON / 非数组 / 含非字符串元素 → null', () => {
    expect(parsePhraseJson('not json')).toBeNull()
    expect(parsePhraseJson('{"a":1}')).toBeNull()
    expect(parsePhraseJson('["摸鱼", 42]')).toBeNull()
  })
})

describe('generatePhrases', () => {
  it('URL 本身不是素材；无 URL 的片段可用但不可引用，不返回伪链接', async () => {
    const justUrls = await generatePhrases(
      deps({
        search: async () => ({
          sources: [
            { url: 'https://example.com' },
            { url: '', snippet: 'URL: https://example.com/a\nURL: https://example.com/b' },
            { url: 'https://example.com', title: 'https://example.com' },
          ],
        }),
      }),
      { locale: 'en' },
    )
    expect(justUrls).toMatchObject({ ok: false, error: { code: 'search-failed' } })
    const text = await generatePhrases(
      deps({
        search: async () => ({
          sources: [
            { url: '', snippet: 'Memes about DeepSeek' },
            { url: 'javascript:void(0)', title: 'unsafe' },
          ],
        }),
      }),
      { locale: 'en' },
    )
    expect(text).toMatchObject({ ok: true, value: { sources: [] } })
  })
  it('正常路径：检索→生成→12 条（clamp 12）、来源透传', async () => {
    const outcome = await generatePhrases(deps(), { locale: 'zh' })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.value.phrases).toEqual([
      '推理到一半饿了',
      '大肥鱼划水中',
      '烧 Token 摸鱼',
      '活人感过强',
    ])
    expect(outcome.value.sources).toEqual(sources.map((s) => ({ url: s.url, title: s.title })))
  })
  it('count 越界被 clamp（0 → 1，999 → 50）', async () => {
    const d = deps()
    const calls: string[] = []
    d.complete = async (_s, user) => {
      calls.push(user)
      return '["摸鱼"]'
    }
    const outcome = await generatePhrases(d, { locale: 'zh', count: 999 })
    expect(outcome.ok).toBe(true)
    expect(calls[0]).toContain('50 条')
  })
  it('locale 非法 → bad-request', async () => {
    const outcome = await generatePhrases(deps(), { locale: 'fr' } as never)
    expect(outcome).toEqual({
      ok: false,
      error: { code: 'bad-request', message: 'locale must be "zh" or "en"' },
    })
  })
  it('count 非整数 → bad-request', async () => {
    const outcome = await generatePhrases(deps(), { locale: 'zh', count: 3.5 })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('bad-request')
  })
  it('search 抛错 → search-failed', async () => {
    const outcome = await generatePhrases(
      deps({
        search: async () => {
          throw new Error('boom')
        },
      }),
      { locale: 'zh' },
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
    expect(outcome.error.message).toContain('boom')
  })
  it('检索结果为空 → search-failed', async () => {
    const outcome = await generatePhrases(deps({ search: async () => ({ sources: [] }) }), {
      locale: 'zh',
    })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('search-failed')
  })
  it('complete 抛错 → generation-failed', async () => {
    const outcome = await generatePhrases(
      deps({
        complete: async () => {
          throw new Error('nope')
        },
      }),
      { locale: 'zh' },
    )
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('generation-failed')
  })
  it('输出为空 → generation-failed', async () => {
    const outcome = await generatePhrases(deps({ complete: async () => '   ' }), { locale: 'zh' })
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.error.code).toBe('generation-failed')
  })
  it('输出无法解析 / 0 条合法 → parse-failed', async () => {
    const bad = await generatePhrases(deps({ complete: async () => 'garbage' }), { locale: 'zh' })
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.error.code).toBe('parse-failed')
    const empty = await generatePhrases(deps({ complete: async () => '["  ", ""]' }), {
      locale: 'zh',
    })
    expect(empty.ok).toBe(false)
    if (empty.ok) return
    expect(empty.error.code).toBe('parse-failed')
  })
  it('complete 收到系统提示与含检索资料的 user 提示', async () => {
    let seenSystem = ''
    let seenUser = ''
    const d = deps({
      complete: async (system, user) => {
        seenSystem = system
        seenUser = user
        return '["摸鱼"]'
      },
    })
    await generatePhrases(d, { locale: 'zh' })
    expect(seenSystem).toContain('JSON 字符串数组')
    expect(seenUser).toContain('example.com/a')
    expect(seenUser).toContain('推理到一半饿了')
  })
})
