import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

export interface DesktopConfig {
  shortcut: { location: 'desktop' | 'start-menu' | 'both' }
  server: { autoStart: boolean; closeToTray: boolean }
  notifications: {
    enabled: boolean
    approval: boolean
    question: boolean
    taskDone: boolean
    taskFail: boolean
    /** true（默认）= 等运行中的子代理 / 后台任务 / 排队工作结束后再提醒「任务完成」。 */
    waitForSubagents: boolean
    channel: 'shell' | 'shell+browser'
  }
  ui: { promptedOnce: boolean }
  splash: { bingWallpaper: boolean }
}

export const DEFAULT_CONFIG: DesktopConfig = {
  shortcut: { location: 'desktop' },
  server: { autoStart: true, closeToTray: true }, // 关闭到托盘默认开启
  notifications: {
    enabled: true,
    approval: true,
    question: true,
    taskDone: true,
    taskFail: true,
    waitForSubagents: true,
    channel: 'shell',
  },
  ui: { promptedOnce: false },
  splash: { bingWallpaper: true }, // 必应壁纸封面背景默认开启（无缓存时纯色）
}

/** 深合并 + 类型过滤：磁盘 JSON 缺字段/类型错误时回落默认值，绝不抛错。 */
export function normalizeConfig(raw: unknown): DesktopConfig {
  const r = (raw ?? {}) as Record<string, unknown>
  const shortcut = (r.shortcut ?? {}) as Record<string, unknown>
  const server = (r.server ?? {}) as Record<string, unknown>
  const notif = (r.notifications ?? {}) as Record<string, unknown>
  const ui = (r.ui ?? {}) as Record<string, unknown>
  const splash = (r.splash ?? {}) as Record<string, unknown>
  const loc = shortcut.location
  return {
    shortcut: {
      location: loc === 'start-menu' || loc === 'both' ? loc : 'desktop',
    },
    server: {
      autoStart:
        typeof server.autoStart === 'boolean' ? server.autoStart : DEFAULT_CONFIG.server.autoStart,
      closeToTray:
        typeof server.closeToTray === 'boolean'
          ? server.closeToTray
          : DEFAULT_CONFIG.server.closeToTray,
    },
    notifications: {
      enabled:
        typeof notif.enabled === 'boolean' ? notif.enabled : DEFAULT_CONFIG.notifications.enabled,
      approval:
        typeof notif.approval === 'boolean'
          ? notif.approval
          : DEFAULT_CONFIG.notifications.approval,
      question:
        typeof notif.question === 'boolean'
          ? notif.question
          : DEFAULT_CONFIG.notifications.question,
      taskDone:
        typeof notif.taskDone === 'boolean'
          ? notif.taskDone
          : DEFAULT_CONFIG.notifications.taskDone,
      taskFail:
        typeof notif.taskFail === 'boolean'
          ? notif.taskFail
          : DEFAULT_CONFIG.notifications.taskFail,
      waitForSubagents:
        typeof notif.waitForSubagents === 'boolean'
          ? notif.waitForSubagents
          : DEFAULT_CONFIG.notifications.waitForSubagents,
      channel: notif.channel === 'shell+browser' ? 'shell+browser' : 'shell',
    },
    ui: { promptedOnce: typeof ui.promptedOnce === 'boolean' ? ui.promptedOnce : false },
    splash: {
      bingWallpaper:
        typeof splash.bingWallpaper === 'boolean'
          ? splash.bingWallpaper
          : DEFAULT_CONFIG.splash.bingWallpaper,
    },
  }
}

export class ConfigStore {
  constructor(private readonly path: string) {}

  async load(): Promise<DesktopConfig> {
    try {
      const text = await readFile(this.path, 'utf8')
      return normalizeConfig(JSON.parse(text))
    } catch {
      return structuredClone(DEFAULT_CONFIG)
    }
  }

  async save(config: DesktopConfig): Promise<boolean> {
    try {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(this.path, JSON.stringify(config, null, 2) + '\n', 'utf8')
      return true
    } catch {
      return false
    }
  }
}
