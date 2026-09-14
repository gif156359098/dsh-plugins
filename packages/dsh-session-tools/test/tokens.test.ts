import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 设计 token 静态校验（回归钉子）。
 *
 * 背景：本插件曾是「跨插件复用不存在的 token」重灾区——CSS 里写的
 * \`--dsw-alias-label-error\` 在 DSH 官方主题调色板里**根本不存在**
 * （官方错误色是 \`--dsw-alias-state-error-primary\` / \`-secondary\`）。
 * 未定义的 var() 在计算值阶段按 initial 处理 → \`background\` 变成 transparent。
 *
 * 事故现场（2026-09，清空会话确认弹窗）：danger 按钮同时写
 * \`background: var(--dsw-alias-label-error)\`（不存在 → 透明）
 * 与 \`color: var(--dsw-alias-bg-layer-3)\`（= 卡片底色），
 * 且卡片本身的 background 也是 \`--dsw-alias-bg-layer-3\`。
 * 于是按钮 = 透明底 + 与卡片底色完全相同的文字，明暗主题下都**完全隐形**
 * （实测 Chrome 计算样式对比度 1.00:1）。与主题无关：卡片底和按钮字永远是同一个 token。
 */

const here = dirname(fileURLToPath(import.meta.url))
const clientDir = resolve(here, '../src/client')

/** 官方主题调色板来源（design-platform.css 内联在 theme 包的 client bundle 里）。 */
const THEME_BUNDLE_REL = join('@deepseek-ai', 'dsh-client-ui-theme', 'lib', 'client.js')

function findThemeBundle(): string | undefined {
  const candidates: string[] = []
  // 1) 从本包向上逐级找（workspace 根、仓库根）
  let dir = here
  for (let depth = 0; depth < 6; depth += 1) {
    candidates.push(join(dir, 'node_modules', THEME_BUNDLE_REL))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  // 2) DSH 运行环境（全局安装 / profile 内）
  const home = process.env.USERPROFILE ?? process.env.HOME
  if (home !== undefined && home !== '') {
    candidates.push(
      join(home, '.dsh', 'profiles', 'web', 'node_modules', THEME_BUNDLE_REL),
      join(
        home,
        'AppData',
        'Roaming',
        'npm',
        'node_modules',
        '@deepseek-ai',
        'dsh',
        'node_modules',
        THEME_BUNDLE_REL,
      ),
      join(
        home,
        '.npm-global',
        'lib',
        'node_modules',
        '@deepseek-ai',
        'dsh',
        'node_modules',
        THEME_BUNDLE_REL,
      ),
      join(
        home,
        '.local',
        'share',
        'pnpm',
        'global',
        '5',
        'node_modules',
        '@deepseek-ai',
        'dsh',
        'node_modules',
        THEME_BUNDLE_REL,
      ),
    )
  }
  for (const path of candidates) if (existsSync(path)) return path
  // 3) pnpm 虚拟存储：官方包不是本包的直接依赖时 node_modules 里没有软链，只有
  //    .pnpm/<编码目录>/node_modules/... 一份实体（dsh 全局安装即此形态——profile 的
  //    @deepseek-ai 下只有用户安装的包，官方 UI 包全在全局虚拟存储里）。
  return findInPnpmStores('@deepseek-ai/dsh-client-ui-theme', THEME_BUNDLE_REL)
}

/** 列目录（不可读时返回空数组）。 */
function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir).map((name) => join(dir, name))
  } catch {
    return []
  }
}

/** pnpm 虚拟存储根候选（本仓库向上 + pnpm 全局安装目录的各版本槽）。 */
function pnpmStoreRoots(): string[] {
  const roots: string[] = []
  let dir = here
  for (let depth = 0; depth < 6; depth += 1) {
    roots.push(join(dir, 'node_modules', '.pnpm'))
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  const home = process.env.USERPROFILE ?? process.env.HOME
  if (home !== undefined && home !== '') {
    for (const globalRoot of [
      join(home, 'AppData', 'Local', 'pnpm', 'global'), // Windows
      join(home, 'Library', 'pnpm', 'global'), // macOS
      join(home, '.local', 'share', 'pnpm', 'global'), // Linux
    ]) {
      if (!existsSync(globalRoot)) continue
      // pnpm 全局安装布局：global/<major>/<install-slot>/node_modules/.pnpm
      // （实测 …/pnpm/global/v11/1470-18d52f566f306258-0/node_modules/.pnpm）。
      for (const slot of listDirs(globalRoot)) {
        roots.push(join(slot, 'node_modules', '.pnpm'))
        for (const inner of listDirs(slot)) roots.push(join(inner, 'node_modules', '.pnpm'))
      }
    }
  }
  return roots
}

/**
 * 在 pnpm 虚拟存储里找包：目录名是「<scope>+<name>@<ver>」，过长时被截断成
 * 「<name 前缀>_<哈希>」（实测 @deepseek-ai+dsh-client-ui-_7829d76e…），
 * 按名精确拼路径不可行，只能枚举条目——按 scope 前缀过滤后条目数很少。
 */
function findInPnpmStores(pkgName: string, rel: string): string | undefined {
  const scope = pkgName.slice(0, pkgName.indexOf('/')) + '+'
  for (const store of pnpmStoreRoots()) {
    if (!existsSync(store)) continue
    let entries: string[]
    try {
      entries = readdirSync(store)
    } catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.startsWith(scope)) continue
      const candidate = join(store, entry, 'node_modules', rel)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

/** 官方 design-platform.css：body{...浅色...}body[data-ds-dark-theme]{...深色...} */
function paletteCss(bundlePath: string): string {
  const text = readFileSync(bundlePath, 'utf8')
  const marker = 'var design_platform_css_default = "'
  const start = text.indexOf(marker)
  expect(start, '未在 theme bundle 中找到 design_platform_css_default').toBeGreaterThan(-1)
  const from = start + marker.length
  let end = from
  while (end < text.length) {
    if (text[end] === '"' && text[end - 1] !== '\\') break
    end += 1
  }
  return JSON.parse(text.slice(from - 1, end + 1)) as string
}

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return cssFiles(full)
    return name.endsWith('.css') ? [full] : []
  })
}

/** 取出某条规则块（精确到 \`.xxx { ... }\`，含嵌套花括号）。 */
function ruleBody(css: string, selector: string): string | undefined {
  const at = css.indexOf(selector + ' {')
  if (at === -1) return undefined
  const open = css.indexOf('{', at)
  let depth = 0
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === '{') depth += 1
    else if (css[i] === '}') {
      depth -= 1
      if (depth === 0) return css.slice(open + 1, i)
    }
  }
  return undefined
}

const bundle = findThemeBundle()

describe.skipIf(bundle === undefined)('CSS 设计 token 校验（对照官方主题调色板）', () => {
  // skipIf 只跳过用例，套件体在**收集阶段**照样执行：官方包缺席（bundle undefined）时
  // 直接 readFileSync 会让整份测试文件 Failed 而不是 skip，故先兜底成空串。
  const theme = bundle === undefined ? '' : readFileSync(bundle, 'utf8')
  const palette = bundle === undefined ? '' : paletteCss(bundle)

  it('所有引用的 --dsw-* token 都在官方主题里有定义', () => {
    // 注意：调色板（design-platform.css）只给颜色 token；阴影/渐变类 token 定义在
    // theme 包的其他内联 CSS 段（gradient-shadow-text.css 等），故按整个 bundle 判定。
    const missing: string[] = []
    for (const file of cssFiles(clientDir)) {
      const css = readFileSync(file, 'utf8')
      for (const match of css.matchAll(/var\(\s*(--dsw-[a-z0-9-]+)/g)) {
        const token = match[1]
        if (!theme.includes(token + ':')) missing.push(token + '  (' + file + ')')
      }
    }
    expect(missing, '以下 token 官方未定义，var() 会退化为 initial 值').toEqual([])
  })

  it('确认弹窗的 danger 按钮底色不得与卡片底色同 token（否则文字隐形）', () => {
    const css = readFileSync(join(clientDir, 'confirm-dialog.module.css'), 'utf8')
    const card = ruleBody(css, '.card')
    const danger = ruleBody(css, '.danger')
    expect(card, '未找到 .card 规则').toBeDefined()
    expect(danger, '未找到 .danger 规则').toBeDefined()

    const cardBackground = /background:\s*var\((--dsw-[a-z0-9-]+)\)/.exec(card as string)?.[1]
    const dangerForeground = /color:\s*var\((--dsw-[a-z0-9-]+)\)/.exec(danger as string)?.[1]
    expect(cardBackground, '.card 应使用设计 token 作底色').toBeDefined()
    expect(dangerForeground, '.danger 应使用设计 token 作文字色').toBeDefined()
    expect(
      dangerForeground,
      '.danger 的文字色与卡片底色是同一个 token → 按钮文字与卡片同色，必然隐形',
    ).not.toBe(cardBackground)
  })

  it('确认弹窗的 danger 按钮使用官方错误色 token', () => {
    const css = readFileSync(join(clientDir, 'confirm-dialog.module.css'), 'utf8')
    const danger = ruleBody(css, '.danger') as string
    expect(danger).toMatch(/background:\s*var\(--dsw-alias-state-error-primary\)/)
    expect(palette).toContain('--dsw-alias-state-error-primary:')
  })
})
