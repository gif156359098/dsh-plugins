import { describe, expect, it } from 'vitest'
import { TAG_COLORS } from '../src/client/tag-constants.js'
import { tagColorLabel } from '../src/client/tag-color-label.js'

const t = (key: string) => key

describe('tagColorLabel', () => {
  it('每个色板都给出非十六进制的语义名称', () => {
    for (const color of TAG_COLORS) {
      const label = tagColorLabel(color, t)
      expect(label).not.toBe(color)
      expect(label.startsWith('tag.color.')).toBe(true)
    }
  })

  it('未知颜色回落到自定义颜色', () => {
    expect(tagColorLabel('#123456', t)).toBe('tag.color.custom')
  })
})
