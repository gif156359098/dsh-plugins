import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 菜单项样式镜像校验（回归钉子，对照官方 Menu.module.css）。
 *
 * 事故现场（2026-09，用户截图报障「hover 的时候背景色没有统一」）：
 * 同一个工作区三点菜单里，官方「删除工作区」悬浮是**红调底**
 * （--dsw-alias-interactive-bg-hover-danger），本插件「清空会话」却用了普通行的
 * **中性白底**（--dsw-alias-interactive-bg-hover）。深色主题下两个 token 分别是
 * #f25a5a26 与 #ffffff14，叠在同色菜单面（#353638）上实测为 #513B3D 与 #454648
 * ——像素采样确认，肉眼可见的「没统一」即此。
 * 官方 Menu.module.css 的 `.danger:hover:not(:disabled)` 用的是危险色 token；
 * 本插件文件头写着「官方样式镜像」，但 hover 分支当年是按普通行写的。
 *
 * 判定不依赖像素：解析 CSS 规则，逐条比对「官方声明 ⊆ 本插件声明」。
 */

const here = dirname(fileURLToPath(import.meta.url))
const OUR_CSS = join(here, '../src/client/menu-item.module.css')

/** 官方 Menu.module.css 来源：本包 devDependency @deepseek-ai/dsh-client-ui-primitives。 */
function findOfficialMenuCss(): string | undefined {
  const rel = join('@deepseek-ai', 'dsh-client-ui-primitives', 'lib', 'Menu.module.css')
  const candidates: string[] = []
  // 1) 从本包向上逐级找（本包 node_modules / workspace 根）
  let dir = here
  for (let depth = 0; depth < 6; depth += 1) {
    candidates.push(join(dir, 'node_modules', rel))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // 2) DSH 运行环境（profile 内）
  const home = process.env.USERPROFILE ?? process.env.HOME
  if (home !== undefined && home !== '') {
    candidates.push(join(home, '.dsh', 'profiles', 'web', 'node_modules', rel))
  }
  for (const path of candidates) if (existsSync(path)) return path
  return undefined
}

/** CSS 规则表：选择器 → 声明列表（去注释、压空白；逗号选择器拆条）。 */
function rulesOf(css: string): Map<string, string[]> {
  const table = new Map<string, string[]>()
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const match of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const declarations = match[2]
      .split(';')
      .map((d) => d.replace(/\s+/g, ' ').trim())
      .filter((d) => d !== '')
    for (const selector of match[1].split(',')) {
      table.set(selector.replace(/\s+/g, ' ').trim(), declarations)
    }
  }
  return table
}

const ours = rulesOf(readFileSync(OUR_CSS, 'utf8'))

/** 本插件规则 → 官方规则（本插件按语义命名，icon/label 对应官方的 itemIcon/itemLabel）。 */
const MIRRORED: readonly (readonly [string, string])[] = [
  ['.item', '.item'],
  ['.item:hover:not(:disabled)', '.item:hover:not(:disabled)'],
  ['.item:disabled', '.item:disabled'],
  ['.icon', '.itemIcon'],
  ['.label', '.itemLabel'],
  ['.danger', '.danger'],
  ['.danger .icon', '.danger .itemIcon'],
  ['.danger:hover:not(:disabled)', '.danger:hover:not(:disabled)'],
]

describe('菜单项悬浮底色', () => {
  it('普通行用中性悬浮底，destructive 行用危险色悬浮底（两者不得同 token）', () => {
    expect(ours.get('.item:hover:not(:disabled)')).toContain(
      'background: var(--dsw-alias-interactive-bg-hover)',
    )
    expect(ours.get('.danger:hover:not(:disabled)')).toContain(
      'background: var(--dsw-alias-interactive-bg-hover-danger)',
    )
  })
})

const officialPath = findOfficialMenuCss()

describe.skipIf(officialPath === undefined)('菜单项样式镜像（对照官方 Menu.module.css）', () => {
  const official = rulesOf(readFileSync(officialPath as string, 'utf8'))

  it('官方每条声明都出现在本插件对应规则里（官方 ⊆ 本插件）', () => {
    const missing: string[] = []
    for (const [ourSelector, officialSelector] of MIRRORED) {
      const source = official.get(officialSelector)
      expect(
        source,
        '官方 Menu.module.css 缺少规则 ' + officialSelector + '（官方改版了？）',
      ).toBeDefined()
      const target = ours.get(ourSelector)
      expect(target, '本插件 menu-item.module.css 缺少规则 ' + ourSelector).toBeDefined()
      for (const declaration of source as string[]) {
        if (!(target as string[]).includes(declaration)) {
          missing.push(
            ourSelector + ' 缺少「' + declaration + '」（官方 ' + officialSelector + '）',
          )
        }
      }
    }
    expect(missing, '菜单项样式与官方漂移，需逐字对齐官方 Menu.module.css').toEqual([])
  })
})
