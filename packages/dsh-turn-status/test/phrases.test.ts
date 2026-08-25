import { describe, expect, it } from 'vitest'
import { resolvePhrases, pickPhrase, parsePhrases } from '../src/client/phrases.js'

describe('resolvePhrases', () => {
  it('用户列表优先（trim 并丢弃空行）', () => {
    const result = resolvePhrases(['  深度睡眠中  ', '', ' 摸鱼中 '], 'zh-CN')
    expect(result).toEqual(['深度睡眠中', '摸鱼中'])
  })

  it('空配置回退 zh 内置列表（zh-CN）', () => {
    const result = resolvePhrases([], 'zh-CN')
    expect(result).toHaveLength(24)
    expect(result[0]).toBe('深度睡眠中')
  })

  it('空配置回退 en 内置列表（en-US / 其他语言）', () => {
    expect(resolvePhrases([], 'en-US')[0]).toBe('Deep sleeping…')
    expect(resolvePhrases([], 'fr-FR')[0]).toBe('Deep sleeping…')
  })

  it('zh 判定大小写不敏感（ZH-CN）', () => {
    expect(resolvePhrases([], 'ZH-CN')[0]).toBe('深度睡眠中')
  })

  it('全部为空白字符串的配置按空处理', () => {
    expect(resolvePhrases(['  ', '\n'], 'zh-CN')).toHaveLength(24)
  })
})

describe('pickPhrase', () => {
  it('空列表返回空串与 -1', () => {
    expect(pickPhrase([], 0)).toEqual({ phrase: '', index: -1 })
  })

  it('越界 lastIndex 无害（随机索引不可能与之相等）', () => {
    const list = ['a', 'b', 'c']
    for (let i = 0; i < 50; i++) {
      const pick = pickPhrase(list, 99)
      expect(pick.index).toBeGreaterThanOrEqual(0)
      expect(pick.index).toBeLessThan(3)
      expect(pick.phrase).toBe(list[pick.index])
    }
  })

  it('单条列表恒返回该条', () => {
    expect(pickPhrase(['摸鱼中'], -1)).toEqual({ phrase: '摸鱼中', index: 0 })
    expect(pickPhrase(['摸鱼中'], 0)).toEqual({ phrase: '摸鱼中', index: 0 })
  })

  it('多条目列表 200 次连续抽取不重复相邻（随机且不连续重复）', () => {
    const list = ['a', 'b', 'c']
    let last = -1
    for (let i = 0; i < 200; i++) {
      const pick = pickPhrase(list, last)
      expect(pick.index).not.toBe(last)
      expect(pick.phrase).toBe(list[pick.index])
      last = pick.index
    }
  })
})

describe('parsePhrases', () => {
  it('按行拆分、trim、丢弃空行', () => {
    expect(parsePhrases(' 深度睡眠中 \n\n摸鱼中\r\n 划水中 ')).toEqual([
      '深度睡眠中',
      '摸鱼中',
      '划水中',
    ])
  })

  it('裸 \r 不作为分隔符（brief 规定行为）', () => {
    expect(parsePhrases('a\rb')).toEqual(['a\rb'])
  })

  it('全空文本返回空数组', () => {
    expect(parsePhrases('  \n\n ')).toEqual([])
  })
})
