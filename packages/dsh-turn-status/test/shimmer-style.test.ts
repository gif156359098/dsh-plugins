import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 扫光样式镜像校验（回归钉子，对照官方 primitives 的 TextShimmer.module.css）。
 *
 * 为什么需要它：本插件的闪动效果是**逐字镜像**官方那份 CSS 得来的（官方 0.1.7
 * 起不再把它挂在状态文案上，插件负责补回）。官方微调扫光参数（渐变色标、
 * spread 口径、时长/缓动、动画关键帧）时，我们既不会收到通知、typecheck 也
 * 看不见 —— 只能靠这条测试在改动落地时变红。
 *
 * 判定不依赖像素与运行时：解析两边的声明集合，逐条比对「官方声明 ⊆ 本插件」。
 */

const here = dirname(fileURLToPath(import.meta.url))
const OUR_CSS = join(here, '../src/client/shimmer.module.css')

/** 官方 TextShimmer.module.css 来源：本包 devDependency @deepseek-ai/dsh-client-ui-primitives。 */
function findOfficialShimmerCss(): string | undefined {
  const rel = join('@deepseek-ai', 'dsh-client-ui-primitives', 'lib', 'TextShimmer.module.css')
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

/** 声明集合：去注释后取 `prop: value;`（不含 `{`/`}`，故 at-rule 前奏不会被误收）。 */
function declarationsOf(css: string): string[] {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: string[] = []
  for (const match of stripped.matchAll(/([-a-zA-Z]+)\s*:\s*([^;{}]+);/g)) {
    out.push(match[1].toLowerCase() + ': ' + match[2].trim().replace(/\s+/g, ' '))
  }
  return out
}

describe('扫光样式镜像（对照官方 TextShimmer.module.css）', () => {
  const officialPath = findOfficialShimmerCss()

  it('能定位官方 CSS（缺 devDependency 或官方改了文件名时给出可行动的错误）', () => {
    expect(
      officialPath,
      '找不到 @deepseek-ai/dsh-client-ui-primitives/lib/TextShimmer.module.css',
    ).toBeTruthy()
  })

  it('官方每条声明都出现在本插件镜像里（官方 ⊆ 本插件）', () => {
    const official = declarationsOf(readFileSync(officialPath!, 'utf8'))
    expect(official.length, '官方文件解析出 0 条声明：文件结构已变，先修解析').toBeGreaterThan(5)
    const ours = new Set(declarationsOf(readFileSync(OUR_CSS, 'utf8')))
    const missing = official.filter((declaration) => !ours.has(declaration))
    expect(missing, '扫光样式与官方漂移，需逐字对齐官方 TextShimmer.module.css').toEqual([])
  })

  it('保留官方关键结构：keyframes 名与 prefers-reduced-motion 降级', () => {
    const ours = readFileSync(OUR_CSS, 'utf8')
    expect(ours).toContain('@keyframes dsh-text-shimmer')
    expect(ours).toContain('prefers-reduced-motion: reduce')
    // 动效属性必须挂在 [data-text-shimmer] 上：patcher 靠它开关
    expect(ours).toContain('.shimmer[data-text-shimmer]')
  })
})
