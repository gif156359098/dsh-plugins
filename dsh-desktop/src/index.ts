import { fileURLToPath } from "node:url"
import { Context } from "@deepseek-ai/cordis"
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths"
import { ConfigStore, normalizeConfig, type DesktopConfig } from "./config-store"
import { routeConfig, routeShortcut, routeStatus, type DesktopRoutes } from "./routes"
import { createShortcut, removeShortcut, shortcutStatus } from "./shortcut"
import { buildCommand, buildLauncherSnapshot, writeLauncherSnapshot } from "./launcher-writer"

export const name = "dsh-desktop"

interface WebServerLike {
  /** 实际监听端口（OS 分配值；未就绪时 undefined）——Task 2 spike 结论，见 launcher-writer.ts 注释 */
  port?: unknown
  register(route: {
    kind: "exact"
    path: string
    handler: (req: never, res: never) => void
  }): () => void
}

export async function apply(ctx: Context): Promise<void> {
  const home = resolveDshHome()
  const dir = home + "/plugins/dsh-desktop"
  const store = new ConfigStore(dir + "/config.json")
  let config: DesktopConfig = normalizeConfig(await store.load())
  // 壳二进制定位基准：编译产物 lib/index.js 的绝对路径；resolveShellBinary 由此上溯
  // 到 @dsh-plugins 作用域找 sibling 平台包（dsh-desktop-shell-<platform>）。
  const pluginModulePath = fileURLToPath(import.meta.url)

  const routes: DesktopRoutes = {
    getConfig: () => config,
    setConfig: async (next) => {
      const ok = await store.save(next)
      if (ok) config = next
      return ok
    },
    shortcutStatus: () => shortcutStatus(config.shortcut.location),
    createShortcut: () => createShortcut(pluginModulePath, config.shortcut.location),
    removeShortcut: () => removeShortcut(config.shortcut.location),
  }
  const webServer = ctx.get("webServer") as WebServerLike | undefined
  if (webServer !== undefined && typeof webServer.register === "function") {
    webServer.register({ kind: "exact", path: "/api/dsh-desktop/config", handler: routeConfig(routes) })
    webServer.register({ kind: "exact", path: "/api/dsh-desktop/status", handler: routeStatus(routes) })
    webServer.register({ kind: "exact", path: "/api/dsh-desktop/shortcut", handler: routeShortcut(routes) })
  } else {
    console.warn("[dsh-desktop] webServer service missing — HTTP routes not registered")
  }

  // launcher.json 启动快照（设计 §6）：每次激活幂等重写；内容与当前进程一致则跳过。
  // command/env 构造依据 Task 2 spike 结论（见 launcher-writer.ts 注释）；解析失败时
  // 不写文件（壳错误态兜底："未找到启动配置"）。
  const wsPort = typeof webServer?.port === "number" && webServer.port > 0 ? webServer.port : 0
  const envPort = Number(process.env.DSH_WEB_PORT)
  let port = wsPort > 0 ? wsPort : envPort > 0 ? envPort : 0
  let url = ""
  if (port > 0) {
    url = `http://127.0.0.1:${port}`
  } else {
    const envUrl = process.env.DSH_WEB_URL
    if (envUrl !== undefined && envUrl.length > 0) {
      try {
        const parsed = new URL(envUrl)
        const p = Number(parsed.port)
        if ((parsed.protocol === "http:" || parsed.protocol === "https:") && p > 0) {
          port = p
          url = envUrl
        }
      } catch {
        // 非法 URL：放弃（不写文件，壳错误态兜底）
      }
    }
  }
  if (port > 0 && url.length > 0) {
    const command = buildCommand(process.argv, process.execPath)
    if (command.length > 0) {
      const snapshot = buildLauncherSnapshot({
        command,
        cwd: process.cwd(),
        env: { DSH_HOME: home },
        port,
        url,
        options: { autoStart: config.server.autoStart, stopOnWindowClose: config.server.stopOnWindowClose },
      })
      const result = await writeLauncherSnapshot(snapshot, dir + "/launcher.json")
      if (result === "error") console.warn("[dsh-desktop] launcher.json write failed")
    }
  }
}
