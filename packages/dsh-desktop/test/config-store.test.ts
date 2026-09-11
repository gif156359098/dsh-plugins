import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ConfigStore, DEFAULT_CONFIG, normalizeConfig } from '../src/config-store'

describe('normalizeConfig', () => {
  it('缺字段回落默认值', () => {
    expect(normalizeConfig({})).toEqual(DEFAULT_CONFIG)
  })
  it('非法 location 回落 desktop', () => {
    expect(normalizeConfig({ shortcut: { location: 'weird' } }).shortcut.location).toBe('desktop')
  })
  it('非法 channel 回落 shell', () => {
    expect(normalizeConfig({ notifications: { channel: 'browser' } }).notifications.channel).toBe(
      'shell',
    )
  })
  it('waitForSubagents 缺失/非法回落 true，false 保留', () => {
    expect(normalizeConfig({}).notifications.waitForSubagents).toBe(true)
    expect(normalizeConfig({ notifications: {} }).notifications.waitForSubagents).toBe(true)
    expect(
      normalizeConfig({ notifications: { waitForSubagents: 'no' } }).notifications.waitForSubagents,
    ).toBe(true)
    expect(
      normalizeConfig({ notifications: { waitForSubagents: false } }).notifications
        .waitForSubagents,
    ).toBe(false)
  })
  it('非布尔 server.autoStart 回落 true', () => {
    expect(normalizeConfig({ server: { autoStart: 'yes' } }).server.autoStart).toBe(true)
  })
  it('closeToTray 缺失/非法回落默认 true', () => {
    expect(normalizeConfig({}).server.closeToTray).toBe(true)
    expect(normalizeConfig({ server: {} }).server.closeToTray).toBe(true)
    expect(normalizeConfig({ server: { closeToTray: 'yes' } }).server.closeToTray).toBe(true)
  })
  it('合法值保留', () => {
    const c = normalizeConfig({
      shortcut: { location: 'both' },
      server: { autoStart: false, closeToTray: false },
      notifications: { enabled: false, taskDone: true, channel: 'shell+browser' },
      ui: { promptedOnce: true },
      splash: { bingWallpaper: true },
    })
    expect(c.shortcut.location).toBe('both')
    expect(c.server.autoStart).toBe(false)
    expect(c.server.closeToTray).toBe(false)
    expect(c.notifications.enabled).toBe(false)
    expect(c.notifications.channel).toBe('shell+browser')
    expect(c.ui.promptedOnce).toBe(true)
    expect(c.splash.bingWallpaper).toBe(true)
  })
  it('splash.bingWallpaper 缺失/非法回落默认 true', () => {
    expect(normalizeConfig({}).splash.bingWallpaper).toBe(true)
    expect(normalizeConfig({ splash: {} }).splash.bingWallpaper).toBe(true)
    expect(normalizeConfig({ splash: { bingWallpaper: 'yes' } }).splash.bingWallpaper).toBe(true)
  })
  it('splash.bingWallpaper false 保留', () => {
    expect(normalizeConfig({ splash: { bingWallpaper: false } }).splash.bingWallpaper).toBe(false)
  })
})

describe('ConfigStore', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'dsh-desktop-cfg-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('文件缺失时 load 返回默认值', async () => {
    const store = new ConfigStore(join(dir, 'missing.json'))
    expect(await store.load()).toEqual(DEFAULT_CONFIG)
  })
  it('save 后 load 往返一致', async () => {
    const p = join(dir, 'config.json')
    const store = new ConfigStore(p)
    const cfg = { ...structuredClone(DEFAULT_CONFIG), ui: { promptedOnce: true } }
    expect(await store.save(cfg)).toBe(true)
    expect(await store.load()).toEqual(cfg)
    expect(await readFile(p, 'utf8')).toContain('"promptedOnce": true')
  })
})
