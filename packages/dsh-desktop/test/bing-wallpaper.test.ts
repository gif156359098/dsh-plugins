// 必应壁纸下载器纯逻辑单测：日期判断 / URL 拼接 / 原子写 / 失败保留旧缓存 /
// 开关关闭删缓存 / 并发 in-flight 去重。fetchImpl 注入，不触碰真实网络。
import { describe, it, expect, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ensureSplashWallpaper,
  resolveImageUrl,
  today,
  META_FILE,
  WALLPAPER_FILE,
} from '../src/bing-wallpaper'

function jsonResponse(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response
}

function binaryResponse(bytes: Uint8Array): Response {
  return {
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
  } as unknown as Response
}

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'dsh-desktop-splash-'))
}

describe('today / resolveImageUrl', () => {
  it('today 输出本地日期 YYYY-MM-DD', () => {
    expect(today()).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
  it('相对路径拼 cn.bing.com 全 URL', () => {
    expect(resolveImageUrl('/th?id=OHR.x_ZH-CN_1920x1080.jpg')).toBe(
      'https://cn.bing.com/th?id=OHR.x_ZH-CN_1920x1080.jpg',
    )
  })
  it('绝对 URL 原样保留', () => {
    expect(resolveImageUrl('https://s.cn.bing.net/th?id=abc')).toBe(
      'https://s.cn.bing.net/th?id=abc',
    )
  })
})

describe('ensureSplashWallpaper', () => {
  it('enabled=false 删除缓存文件', async () => {
    const dir = await tempDir()
    try {
      await writeFile(join(dir, WALLPAPER_FILE), 'x')
      await writeFile(join(dir, META_FILE), '{}')
      await ensureSplashWallpaper(dir, false)
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('meta.date 为今天时跳过下载', async () => {
    const dir = await tempDir()
    try {
      await writeFile(join(dir, META_FILE), JSON.stringify({ date: today(), url: 'x' }), 'utf8')
      await writeFile(join(dir, WALLPAPER_FILE), 'old', 'utf8')
      const fetchImpl = vi.fn()
      await ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch)
      expect(fetchImpl).not.toHaveBeenCalled()
      expect(await readFile(join(dir, WALLPAPER_FILE), 'utf8')).toBe('old')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('非今天下载成功：原子写壁纸 + meta（无 .tmp 残留）', async () => {
    const dir = await tempDir()
    try {
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input)
        if (u.includes('HPImageArchive')) {
          return jsonResponse({
            images: [{ url: '/th?id=OHR.test_1920x1080.jpg', copyright: '© Test' }],
          })
        }
        return binaryResponse(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]))
      })
      await ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch)
      expect(await readFile(join(dir, WALLPAPER_FILE))).toEqual(
        Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
      )
      const meta = JSON.parse(await readFile(join(dir, META_FILE), 'utf8')) as {
        date: string
        url: string
      }
      expect(meta.date).toBe(today())
      expect(meta.url).toBe('https://cn.bing.com/th?id=OHR.test_1920x1080.jpg')
      expect(await readdir(dir)).toEqual(expect.arrayContaining([WALLPAPER_FILE, META_FILE]))
      expect(await readdir(dir)).not.toContain(WALLPAPER_FILE + '.tmp')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('下载失败保留旧缓存并告警（不抛错）', async () => {
    const dir = await tempDir()
    try {
      await writeFile(join(dir, WALLPAPER_FILE), 'old', 'utf8')
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const fetchImpl = vi.fn(async () => {
          throw new Error('network down')
        })
        await ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch)
        expect(await readFile(join(dir, WALLPAPER_FILE), 'utf8')).toBe('old')
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('必应壁纸更新失败'))
      } finally {
        warn.mockRestore()
      }
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('并发调用只下载一次（in-flight 去重）', async () => {
    const dir = await tempDir()
    try {
      let release!: () => void
      const gate = new Promise<void>((r) => {
        release = r
      })
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('HPImageArchive')) {
          await gate
          return jsonResponse({ images: [{ url: '/th?id=OHR.x.jpg' }] })
        }
        return binaryResponse(new Uint8Array([0xff, 0xd8, 0xff, 0x9]))
      })
      const p1 = ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch)
      const p2 = ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch) // in-flight → 直接返回
      await new Promise((r) => setTimeout(r, 0))
      expect(fetchImpl).toHaveBeenCalledTimes(1) // API 请求只发一次
      release()
      await Promise.all([p1, p2])
      expect(fetchImpl).toHaveBeenCalledTimes(2) // 加上壁纸本体下载
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('下载中关闭开关：下载完成后不重建缓存（latch 竞态）', async () => {
    const dir = await tempDir()
    try {
      let release!: () => void
      const gate = new Promise<void>((r) => {
        release = r
      })
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('HPImageArchive')) {
          await gate
          return jsonResponse({ images: [{ url: '/th?id=OHR.x.jpg' }] })
        }
        return binaryResponse(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]))
      })
      const p1 = ensureSplashWallpaper(dir, true, fetchImpl as typeof fetch)
      // 下载在途时关闭开关（真实时序：apply 触发下载后用户关掉功能）
      await ensureSplashWallpaper(dir, false)
      release()
      await p1
      // latch 生效：缓存文件不得重建
      expect(await readdir(dir)).toEqual([])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
