import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-settings'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { ConfigStore, normalizeConfig, type DesktopConfig } from './config-store'
import {
  routeConfig,
  routeService,
  routeShortcut,
  routeStatus,
  routeVersion,
  type DesktopRoutes,
} from './routes'
import { resolveDshVersion } from './version'
import {
  createShortcut,
  removeShortcut,
  shortcutStatus,
  type ShortcutLocation,
  type ShortcutResult,
} from './shortcut'
import { buildLauncherSnapshotFrom, writeLauncherSnapshot } from './launcher-writer'
import { ensureSplashWallpaper } from './bing-wallpaper'
import { serviceStatus } from './service-status'

export const name = 'dsh-desktop'

// rc.7 契约：settings.plugin.item 卡片按「宿主 serve 的 settings namespace」派发
// （keyed slot，key = namespace）。本插件配置自管（config.json + HTTP 路由，不走
// settings 系统），此处仅注册 namespace 让 Plugins 页能派发卡片；schema 为空对象，
// 无读写，setSource/onChange 空转。
export const NS = 'desktop'

/** Presence schema（见上）：desktop 配置不经 settings 系统读写。 */
export const Config = z.object({})

// FiberState.ACTIVE 的 const enum 值（fiber.d.ts：ACTIVE = 2）。const enum 编译期
// 内联、cordis 无运行时导出（lib/index.js 不导出 FiberState），esbuild 无法 import，
// 故用字面量常量代替并注明来源。
const ROOT_FIBER_ACTIVE = 2

/**
 * 卸载清理（设计 §8）：移除快捷方式（按配置 location）+ 删除插件数据目录
 * plugins/dsh-desktop/ 下的 config.json / launcher.json / logs。
 *
 * 尽力而为：任何一步失败仅 console.warn，不抛错（卸载/停用流程不受影响）。
 * `remove` 可注入以便测试（默认走真实 removeShortcut，win32 下会触碰用户桌面）。
 */
export async function cleanupDesktopData(
  dir: string,
  location: ShortcutLocation,
  remove: (location: ShortcutLocation) => Promise<ShortcutResult> = removeShortcut,
): Promise<void> {
  // review Finding：注入的 remove 可能在 resolve/执行时抛错（默认实现内部已捕获，
  // 但注入者不受约束）——任何一步失败仅 warn，不抛错（卸载/停用流程不受影响）
  try {
    const shortcut = await remove(location)
    if (!shortcut.ok) {
      console.warn(
        `[dsh-desktop] cleanup: shortcut removal failed: ${shortcut.error ?? 'unknown error'}`,
      )
    }
  } catch (e) {
    console.warn(`[dsh-desktop] cleanup: shortcut removal threw: ${String(e)}`)
  }
  for (const name of [
    'config.json',
    'launcher.json',
    'logs',
    'splash-wallpaper.jpg',
    'splash-meta.json',
    'window-state.json',
    'service.json',
    'tray-hint.json',
    'brand-icon.ico',
  ]) {
    try {
      await rm(join(dir, name), { recursive: true, force: true })
    } catch (e) {
      console.warn(`[dsh-desktop] cleanup: failed to remove ${name}: ${String(e)}`)
    }
  }
}

interface WebServerLike {
  /** 实际监听端口（OS 分配值；未就绪时 undefined）——Task 2 spike 结论，见 launcher-writer.ts 注释 */
  port?: unknown
  register(route: {
    kind: 'exact'
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

export async function apply(ctx: Context): Promise<() => Promise<void>> {
  // 版本 memo（模块 apply 作用域）：同一进程内 DSH 版本不变，解析一次即可。
  let versionPromise: Promise<string | null> | undefined
  const home = resolveDshHome()
  const dir = home + '/plugins/dsh-desktop'
  const store = new ConfigStore(dir + '/config.json')
  let config: DesktopConfig = normalizeConfig(await store.load())
  // ctx.inject: settings 是异步可用的 service（提供者需先加载文档），直接
  // ctx.settings 访问会因未声明 inject 报错；回调在 settings 可用后执行，
  // 加载时序无关（settings 缺席时仅无设置卡片，其余功能照常）。
  ctx.inject(['settings'], (settingsCtx) => {
    settingsCtx.settings.installSection(ctx, NS, Config, config, {
      setSource: () => {},
      onChange: () => {},
    })
  })
  // 壳二进制定位基准：编译产物 lib/index.js 的绝对路径；resolveShellBinary 由此上溯
  // 到 @gif156359098 作用域找 sibling 平台包（dsh-desktop-shell-<platform>）。
  const pluginModulePath = fileURLToPath(import.meta.url)

  // 封面壁纸（2026-08-27）：启动即后台检查/下载（fire-and-forget，不阻塞插件）；
  // 每日定时复查（closeToTray 常驻跨天自动换新；unref 不悬挂进程）。
  const SPLASH_REFRESH_INTERVAL = 24 * 60 * 60 * 1000
  void ensureSplashWallpaper(dir, config.splash.bingWallpaper)
  const splashTimer = setInterval(() => {
    void ensureSplashWallpaper(dir, config.splash.bingWallpaper)
  }, SPLASH_REFRESH_INTERVAL)
  splashTimer.unref()

  const routes: DesktopRoutes = {
    getConfig: () => config,
    setConfig: async (next) => {
      const ok = await store.save(next)
      if (ok) {
        const prev = config
        config = next
        // 封面壁纸开关变更即时生效（开启→下载；关闭→删缓存→下次启动纯色）
        if (prev.splash.bingWallpaper !== next.splash.bingWallpaper) {
          void ensureSplashWallpaper(dir, next.splash.bingWallpaper)
        }
        // launcher.json 随配置变更重写（review Finding）：用户改 autoStart/
        // closeToTray 后壳（每次启动读 launcher.json）即可看到新值，
        // 无需等待 dsh 重启。幂等跳过保留；写入失败仅 console.warn。
        await refreshLauncherSnapshot(next)
      }
      return ok
    },
    shortcutStatus: () => shortcutStatus(config.shortcut.location),
    createShortcut: () => createShortcut(pluginModulePath, config.shortcut.location),
    removeShortcut: () => removeShortcut(config.shortcut.location),
    // 服务状态：壳落盘的 service.json（动态端口回写）+ 端口探活；缺失/未启动 → running=false。
    serviceStatus: () => serviceStatus(dir + '/service.json'),
    // DSH 安装版本（侧边栏版本徽标数据源）：argv 定位 dsh 主包 → package.json.version；
    // 解析不可达时回退 import.meta.resolve；进程生命周期内缓存（memo 一次解析）。
    version: () =>
      (versionPromise ??= resolveDshVersion({
        argv: process.argv,
        resolve: (specifier) => {
          try {
            const url = import.meta.resolve(specifier)
            return typeof url === 'string' ? fileURLToPath(url) : null
          } catch {
            return null
          }
        },
      })),
  }
  const webServer = ctx.get('webServer') as WebServerLike | undefined
  if (webServer !== undefined && typeof webServer.register === 'function') {
    webServer.register({
      kind: 'exact',
      path: '/api/dsh-desktop/config',
      handler: routeConfig(routes),
    })
    webServer.register({
      kind: 'exact',
      path: '/api/dsh-desktop/status',
      handler: routeStatus(routes),
    })
    webServer.register({
      kind: 'exact',
      path: '/api/dsh-desktop/service',
      handler: routeService(routes),
    })
    webServer.register({
      kind: 'exact',
      path: '/api/dsh-desktop/shortcut',
      handler: routeShortcut(routes),
    })
    webServer.register({
      kind: 'exact',
      path: '/api/dsh-desktop/version',
      handler: routeVersion(routes),
    })
  } else {
    console.warn('[dsh-desktop] webServer service missing — HTTP routes not registered')
  }

  // launcher.json 启动快照（设计 §6）：每次激活幂等重写；内容与当前进程一致则跳过。
  // command/env 构造与 port 解析/钳制（u16：0 < p <= 65535，越界视为无端口）统一在
  // launcher-writer.ts 的 buildLauncherSnapshotFrom 内（Task 2 spike 结论见该文件
  // 注释）；解析失败时不写文件（壳错误态兜底："未找到启动配置"）。
  // launcher.json 的 server.url 需要带 launch token（dsh 0.1.2 起 dsh web 强制
  // 浏览器 token 认证：无 token 且无有效 cookie 的访问返回 401，壳的"复用已有
  // 服务"分支直接导航该地址）。connection service（官方 dsh-client-connection
  // 的 HostConnectionService，暴露 authenticatedUrl）异步可用——见下方
  // ctx.inject 延迟接线；旧版 dsh 无该 service 时保持 undefined（无 token URL，
  // 旧版无认证，兼容）。
  let authenticateUrl: ((url: string) => string) | undefined
  async function refreshLauncherSnapshot(cfg: DesktopConfig): Promise<void> {
    const wsPort = typeof webServer?.port === 'number' && webServer.port > 0 ? webServer.port : 0
    const snapshot = buildLauncherSnapshotFrom({
      options: { autoStart: cfg.server.autoStart, closeToTray: cfg.server.closeToTray },
      webPort: wsPort,
      envPort: process.env.DSH_WEB_PORT,
      envUrl: process.env.DSH_WEB_URL,
      argv: process.argv,
      execPath: process.execPath,
      cwd: process.cwd(),
      home,
      authenticateUrl,
    })
    if (snapshot) {
      const result = await writeLauncherSnapshot(snapshot, dir + '/launcher.json')
      if (result === 'error') console.warn('[dsh-desktop] launcher.json write failed')
    }
  }
  await refreshLauncherSnapshot(config)

  // connection service 异步可用：延迟到可用后重写快照（url 带 token，内容
  // 变化 → 幂等检查放行写入）。
  ctx.inject(['connection'], (connectionCtx) => {
    const connection = (
      connectionCtx as unknown as { connection: { authenticatedUrl(baseUrl: string): string } }
    ).connection
    authenticateUrl = (url) => connection.authenticatedUrl(url)
    void refreshLauncherSnapshot(config)
  })

  // ── 卸载/停用清理（设计 §8）──────────────────────────────────────────────
  // Cordis 4.0.1 生命周期探索结论（以 node_modules/@deepseek-ai/cordis 类型与
  // 实现为准；dsh-usage-stats 等既有插件均未用 dispose 钩子）：
  //  • apply() 的返回值会被收集为 fiber disposer（fiber.ts _execute：函数或
  //    Promise<函数> 均注册），在 fiber 卸载时逆序执行并 await。
  //  • 宿主没有 "dispose" 事件可订阅（Events 接口无此事件，宿主也无处 emit）。
  //  • `dsh plugin remove` 是独立进程里的纯 pnpm 操作（dsh CLI plugin-*.js：
  //    spawnSync pnpm remove），插件根本不会被加载——任何插件代码（含 pnpm 的
  //    pre/postuninstall 脚本，已实测 pnpm 11 不执行）都不可能在该路径运行。
  //    因此"卸载零残留"无法全自动：README「卸载」一节给出手动清理命令兜底。
  //  • 本钩子覆盖"宿主运行中本插件被停用"的场景（如手工从 cordis.patch.yml
  //    移除条目触发 HMR 卸载）。进程退出（SIGINT/SIGTERM → root fiber 卸载，
  //    profile-boot 的 createProcessShutdown 会 await root fiber.dispose()）
  //    时跳过清理：root fiber 状态在子 disposer 体运行前已同步置为非 ACTIVE
  //    （fiber.ts _updateState 同步写 state），若不加守卫，每次优雅退出都会
  //    删掉用户配置、launcher.json 与桌面快捷方式。
  //  • 已知边界：同宿主内的插件重启与停用无法区分，重启路径也会执行清理。
  //    本插件无配置驱动重启（设置经 HTTP 路由自管，loader 条目无 config），
  //    仅手工编辑 patch 条目才会触发重启，接受该边界。
  const dispose = async () => {
    clearInterval(splashTimer)
    if (ctx.root.fiber.state !== ROOT_FIBER_ACTIVE) return
    await cleanupDesktopData(dir, config.shortcut.location)
  }
  return dispose
}
