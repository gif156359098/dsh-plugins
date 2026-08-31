// cleanupDesktopData 纯函数单测：数据文件删除语义 + 快捷方式移除注入（避免触碰真实桌面）
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cleanupDesktopData } from '../src/index'
import type { ShortcutLocation } from '../src/shortcut'

describe('cleanupDesktopData', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-cleanup-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function seed() {
    await writeFile(join(dir, 'config.json'), '{}', 'utf8')
    await writeFile(join(dir, 'launcher.json'), '{}', 'utf8')
    await mkdir(join(dir, 'logs'), { recursive: true })
    await writeFile(join(dir, 'logs', 'shell.log'), 'x', 'utf8')
    await writeFile(join(dir, 'splash-wallpaper.jpg'), 'x', 'utf8')
    await writeFile(join(dir, 'splash-meta.json'), '{}', 'utf8')
    await writeFile(join(dir, 'window-state.json'), '{}', 'utf8')
    await writeFile(join(dir, 'service.json'), '{}', 'utf8')
    await writeFile(join(dir, 'tray-hint.json'), '{}', 'utf8')
    await writeFile(join(dir, 'brand-icon.ico'), 'x', 'utf8')
    await writeFile(join(dir, 'unrelated.txt'), 'keep me', 'utf8')
  }

  it('删除 config.json/launcher.json/logs，保留其它文件', async () => {
    await seed()
    await cleanupDesktopData(dir, 'desktop', async () => ({ ok: true }))
    expect(await readdir(dir)).toEqual(['unrelated.txt'])
  })

  it('按配置 location 调用快捷方式移除器', async () => {
    const calls: ShortcutLocation[] = []
    await cleanupDesktopData(dir, 'both', async (location) => {
      calls.push(location)
      return { ok: true }
    })
    expect(calls).toEqual(['both'])
  })

  it('快捷方式移除失败仅告警，不抛错，数据文件仍删除', async () => {
    await seed()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await cleanupDesktopData(dir, 'desktop', async () => ({ ok: false, error: 'boom' }))
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('shortcut removal failed: boom'))
      expect(await readdir(dir)).toEqual(['unrelated.txt'])
    } finally {
      warn.mockRestore()
    }
  })

  it('注入的移除器抛错仅告警，不抛错，数据文件仍删除（review Finding）', async () => {
    await seed()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await cleanupDesktopData(dir, 'desktop', async () => {
        throw new Error('injected boom')
      })
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('shortcut removal threw: Error: injected boom'),
      )
      expect(await readdir(dir)).toEqual(['unrelated.txt'])
    } finally {
      warn.mockRestore()
    }
  })

  it('文件缺失时静默成功（force 语义）', async () => {
    await cleanupDesktopData(dir, 'desktop', async () => ({ ok: true }))
    expect(await readdir(dir)).toEqual([])
  })
})
