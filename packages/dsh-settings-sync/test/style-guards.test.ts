// @vitest-environment node
// 样式守卫：防止回退到 0.1.6-alpha.2 之前的旧基准（1px 边框 / 旧 token / 硬编码色），
// 并保证 CSS Modules 的类名与源码引用一一对应——引用不存在的类名时 CSS Modules 会给出
// undefined，className 变成字面量 "undefined"，typecheck 与运行时都不报错，只能靠这里拦。
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(process.cwd(), 'src')

/** 0.1.6-alpha.2 起禁止使用的旧 token（见 AGENTS.md「禁止」一节） */
const LEGACY_TOKENS = [
  '--dsw-alias-border-l1',
  '--dsw-alias-bg-card',
  '--dsw-alias-accent-solid',
  '--dsw-alias-badge-bg',
  '--dsw-font-',
]

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name)
    return e.isDirectory() ? walk(p) : [p]
  })
}

const files = walk(SRC)
const cssFiles = files.filter((f) => f.endsWith('.module.css'))
const codeFiles = files.filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'))

/**
 * 提取 CSS 中出现的全部类名（含 `.a .b` 这类复合选择器）：CSS Modules 会为
 * 每一个类名生成映射，因此判断"类名是否存在"必须与它一致。
 * 只匹配「点 + 字母开头」，不会误吃 `0.5px`/`0.16s` 这类数值。
 */
function classNames(css: string): Set<string> {
  const out = new Set<string>()
  // 注释里会提到「fields.module.css」「官方 .wrap」这类字样，先剥注释再取类名
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of code.matchAll(/\.([A-Za-z][A-Za-z0-9_-]*)/g)) out.add(m[1])
  return out
}

describe('样式守卫', () => {
  it('覆盖到全部 CSS Modules', () => {
    expect(cssFiles.length).toBeGreaterThan(0)
  })
  it('边框一律 0.5px（官方 alpha.2 基准）；1px 仅允许虚线/点线装饰', () => {
    for (const f of cssFiles) {
      const bad = readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => [line, i + 1] as const)
        // 0.5px 是官方 hairline 基准；虚线/点线只用于装饰性标记（如状态点环），不在此列
        .filter(([line]) => /^\s*border(-[a-z]+)?:\s*1px\s+(?!dashed|dotted)/.test(line))
      expect(bad.map(([l, n]) => `${f}:${n} ${l.trim()}`)).toEqual([])
    }
  })
  it('不引用旧 design token', () => {
    for (const f of cssFiles) {
      const src = readFileSync(f, 'utf8')
      for (const token of LEGACY_TOKENS) expect(src, `${f} 引用了 ${token}`).not.toContain(token)
    }
  })
  it('不硬编码颜色（一律官方 token）', () => {
    for (const f of cssFiles) {
      const bad = readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => [line, i + 1] as const)
        .filter(([line]) => /#[0-9a-fA-F]{3,8}\b/.test(line) || /\b(rgba?|hsla?)\(/.test(line))
      expect(bad.map(([l, n]) => `${f}:${n} ${l.trim()}`)).toEqual([])
    }
  })
  it('styles.X 引用的类名必须存在于对应 CSS Module', () => {
    for (const f of cssFiles) {
      const base = f.slice(f.lastIndexOf('\\') + 1)
      const defined = classNames(readFileSync(f, 'utf8'))
      for (const code of codeFiles) {
        const src = readFileSync(code, 'utf8')
        if (!src.includes(base)) continue
        for (const m of src.matchAll(/styles\.([A-Za-z][A-Za-z0-9_]*)/g)) {
          expect(defined.has(m[1]), `${code} 引用了 ${base} 中不存在的 .${m[1]}`).toBe(true)
        }
      }
    }
  })
  it('CSS Module 里不留未被引用的类（死样式）', () => {
    for (const f of cssFiles) {
      const base = f.slice(f.lastIndexOf('\\') + 1)
      const defined = classNames(readFileSync(f, 'utf8'))
      const used = new Set<string>()
      for (const code of codeFiles) {
        const src = readFileSync(code, 'utf8')
        if (!src.includes(base)) continue
        for (const m of src.matchAll(/styles\.([A-Za-z][A-Za-z0-9_]*)/g)) used.add(m[1])
      }
      const dead = [...defined].filter((n) => !used.has(n))
      expect(dead, `${f} 存在未被引用的类`).toEqual([])
    }
  })
})
