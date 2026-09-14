import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ICON_PATHS } from './official-icons.js'

/**
 * 菜单图标几何与来源校验（回归钉子）。
 *
 * 事故现场一（2026-09，「清空会话」图标显示不全）：TRASH_SVG 的 path 在 976 字符处
 * 被截断——官方 IconTrashOutline16 的 path 共 1695 字符，被截掉的正是桶盖整段
 * （"M8.53597 0.434431..." 起的把手 + 外沿），渲染出来只有桶身；「显示不全」即此。
 *
 * 事故现场二：「AI 重命名」借用 IconRefreshOutline16 的 path（刷新箭头）——语义不符，
 * 且该官方图标带 transform="translate(0.8 0.8) scale(0.9)" 归一化，我们漏了 transform，
 * 在 16×16 视口里会溢出（path 坐标最大 15.68 × 0.9 + 0.8 = 14.9，未变换则顶到 15.68）。
 *
 * 本测试的判定不依赖像素：解析 path 指令算出**视口坐标系**下的几何包围盒，
 * 要求完整落在 viewBox 内（图标被裁 = 包围盒越界或几何缺失）。
 */

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(resolve(here, '../src/client/menu-injector.ts'), 'utf8')

/** 从源码里取出注入用的 SVG 常量（测试的就是真实常量，不做复制）。 */
function svgConst(name: string): string {
  const match = new RegExp('const ' + name + " =\\s*\\n?\\s*'([^']+)'").exec(source)
  expect(match, '未在 menu-injector.ts 中找到 ' + name).not.toBeNull()
  return (match as RegExpExecArray)[1]
}

/** 指令 → 坐标对个数（每对 2 个数字）；M/L 允许成组重复，其余按固定元数循环。 */
const ARITY: Record<string, number> = { M: 1, L: 1, H: 1, V: 1, C: 3, S: 2, Q: 2, T: 1, A: 7 }

interface Point {
  x: number
  y: number
}

/** 解析 path 的 d，返回视口坐标系（16×16，含元素 transform）下所有锚点与曲线控制点。 */
function viewportPoints(d: string, transform: string): Point[] {
  let cx = 0
  let cy = 0
  let startX = 0
  let startY = 0
  const raw: Point[] = []
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []
  let i = 0
  let cmd = ''
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) {
      cmd = tokens[i]
      i += 1
    }
    if (cmd === 'Z' || cmd === 'z') {
      cx = startX
      cy = startY
      raw.push({ x: cx, y: cy })
      cmd = ''
      continue
    }
    const upper = cmd.toUpperCase()
    const n = (ARITY[upper] ?? 1) * 2
    const args: number[] = []
    for (let k = 0; k < n && i < tokens.length; k += 1) {
      args.push(Number(tokens[i]))
      i += 1
    }
    if (args.length < n) break
    const rel = cmd === cmd.toLowerCase()
    const px = rel ? cx : 0
    const py = rel ? cy : 0
    switch (upper) {
      case 'M':
        cx = px + args[0]
        cy = py + args[1]
        startX = cx
        startY = cy
        raw.push({ x: cx, y: cy })
        cmd = rel ? 'l' : 'L' // 重复的 M 参数组按 L 处理
        break
      case 'L':
        cx = px + args[0]
        cy = py + args[1]
        raw.push({ x: cx, y: cy })
        break
      case 'H':
        cx = px + args[0]
        raw.push({ x: cx, y: cy })
        break
      case 'V':
        cy = py + args[0]
        raw.push({ x: cx, y: cy })
        break
      case 'C':
        raw.push({ x: px + args[0], y: py + args[1] })
        raw.push({ x: px + args[2], y: py + args[3] })
        cx = px + args[4]
        cy = py + args[5]
        raw.push({ x: cx, y: cy })
        break
      case 'S':
      case 'Q':
        raw.push({ x: px + args[0], y: py + args[1] })
        cx = px + args[2]
        cy = py + args[3]
        raw.push({ x: cx, y: cy })
        break
      case 'T':
        cx = px + args[0]
        cy = py + args[1]
        raw.push({ x: cx, y: cy })
        break
      default:
        throw new Error('未支持的 path 指令: ' + cmd)
    }
  }
  // 应用元素 transform（本仓库图标只会用 translate/scale）
  const translate = /translate\(\s*([-\d.]+)[\s,]+([-\d.]+)\s*\)/.exec(transform)
  const scale = /scale\(\s*([-\d.]+)\s*\)/.exec(transform)
  const tx = translate === null ? 0 : Number(translate[1])
  const ty = translate === null ? 0 : Number(translate[2])
  const s = scale === null ? 1 : Number(scale[1])
  return raw.map((p) => ({ x: p.x * s + tx, y: p.y * s + ty }))
}

interface SvgGeometry {
  viewBox: [number, number, number, number]
  paths: { d: string; transform: string; points: Point[] }[]
  bbox: { minX: number; minY: number; maxX: number; maxY: number }
}

function geometryOf(svg: string): SvgGeometry {
  const vb = /viewBox="([^"]+)"/.exec(svg)
  expect(vb, 'svg 缺少 viewBox').not.toBeNull()
  const nums = (vb as RegExpExecArray)[1]
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const viewBox: [number, number, number, number] = [nums[0], nums[1], nums[2], nums[3]]
  const paths = [...svg.matchAll(/<path([^>]*)\/>/g)].map((m) => {
    const attrs = m[1]
    const d = / d="([^"]+)"/.exec(attrs)?.[1] ?? ''
    const transform = /transform="([^"]+)"/.exec(attrs)?.[1] ?? ''
    return { d, transform, points: viewportPoints(d, transform) }
  })
  const all = paths.flatMap((p) => p.points)
  return {
    viewBox,
    paths,
    bbox: {
      minX: Math.min(...all.map((p) => p.x)),
      minY: Math.min(...all.map((p) => p.y)),
      maxX: Math.max(...all.map((p) => p.x)),
      maxY: Math.max(...all.map((p) => p.y)),
    },
  }
}

describe('菜单项图标（几何 + 来源）', () => {
  it('「清空会话」的垃圾桶图标完整落在 16×16 视口内（不被裁切）', () => {
    const geometry = geometryOf(svgConst('TRASH_SVG'))
    expect(geometry.paths).toHaveLength(1)
    expect(geometry.paths.flatMap((p) => p.points).length).toBeGreaterThan(20)
    expect(geometry.bbox.minX).toBeGreaterThanOrEqual(0)
    expect(geometry.bbox.minY).toBeGreaterThanOrEqual(0)
    expect(geometry.bbox.maxX).toBeLessThanOrEqual(16)
    expect(geometry.bbox.maxY).toBeLessThanOrEqual(16)
    // 桶盖（把手外沿）必须存在于几何中：原截断版本完全没有 y < 4 的锚点
    expect(geometry.bbox.minY).toBeLessThan(1)
  })

  it('「清空会话」图标与官方 IconTrashOutline16 逐字一致（防再次被截断）', () => {
    const geometry = geometryOf(svgConst('TRASH_SVG'))
    expect(geometry.paths[0].d).toBe(ICON_PATHS.trash)
  })

  it('「AI 重命名」图标不再是刷新箭头，而是官方 IconListPenOutline16', () => {
    const geometry = geometryOf(svgConst('LIST_PEN_SVG'))
    expect(geometry.paths.map((p) => p.d)).toEqual([...ICON_PATHS.listPen])
    // 刷新箭头（IconRefreshOutline16 的 path）不得再出现
    expect(source).not.toContain('M7.92136 0.349152')
  })

  it('「AI 重命名」图标完整落在 16×16 视口内', () => {
    const geometry = geometryOf(svgConst('LIST_PEN_SVG'))
    expect(geometry.bbox.minX).toBeGreaterThanOrEqual(0)
    expect(geometry.bbox.minY).toBeGreaterThanOrEqual(0)
    expect(geometry.bbox.maxX).toBeLessThanOrEqual(16)
    expect(geometry.bbox.maxY).toBeLessThanOrEqual(16)
  })

  it('用于定位官方「重命名」项的图标 path 就是官方 IconEditOutline16', () => {
    const match = /const OFFICIAL_RENAME_ICON_PATH =\s*\n?\s*'([^']+)'/.exec(source)
    expect(match, '未找到 OFFICIAL_RENAME_ICON_PATH').not.toBeNull()
    expect((match as RegExpExecArray)[1]).toBe(ICON_PATHS.edit)
  })
})
