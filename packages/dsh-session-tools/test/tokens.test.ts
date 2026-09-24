import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * 设计 token 静态校验（回归钉子）。
 *
 * 背景：本插件曾是「跨插件复用不存在的 token」重灾区——CSS 里写的
 * `--dsw-alias-label-error` 在 DSH 官方主题调色板里**根本不存在**
 * （官方错误色是 `--dsw-alias-state-error-primary` / `-secondary`）。
 * 未定义的 var() 在计算值阶段按 initial 处理 → `background` 变成 transparent。
 *
 * 事故现场（2026-09，清空会话确认弹窗）：danger 按钮同时写
 * `background: var(--dsw-alias-label-error)`（不存在 → 透明）
 * 与 `color: var(--dsw-alias-bg-layer-3)`（= 卡片底色），
 * 且卡片本身的 background 也是 `--dsw-alias-bg-layer-3`。
 * 于是按钮 = 透明底 + 与卡片底色完全相同的文字，明暗主题下都**完全隐形**
 * （实测 Chrome 计算样式对比度 1.00:1）。与主题无关：卡片底和按钮字永远是同一个 token。
 *
 * 2026-09 本插件迁移到官方 `sidebar.workspaces.session.menu.item` slot 后，两个自绘
 * 样式文件（confirm-dialog.module.css、menu-item.module.css）连同手写内联 SVG 一起删除
 * ——菜单行/图标改由官方 primitives 承担，那类自绘风险随之消失。本文件保留为**剩余
 * 自绘 CSS（toast 等）**的守卫：一旦再写出官方未定义的 token，照样红。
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

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return cssFiles(full)
    return name.endsWith('.css') ? [full] : []
  })
}

const bundle = findThemeBundle()

describe.skipIf(bundle === undefined)('CSS 设计 token 校验（对照官方主题调色板）', () => {
  // skipIf 只跳过用例，套件体在**收集阶段**照样执行：官方包缺席（bundle undefined）时
  // 直接 readFileSync 会让整份测试文件 Failed 而不是 skip，故先兜底成空串。
  const theme = bundle === undefined ? '' : readFileSync(bundle, 'utf8')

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
})
