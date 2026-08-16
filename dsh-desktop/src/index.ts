import { Context } from "@deepseek-ai/cordis"
import { resolveDshHome } from "@deepseek-ai/dsh-home-paths"
import { ConfigStore, normalizeConfig, type DesktopConfig } from "./config-store"
import { routeConfig, type DesktopRoutes } from "./routes"

export const name = "dsh-desktop"

interface WebServerLike {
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

  const routes: DesktopRoutes = {
    getConfig: () => config,
    setConfig: async (next) => {
      const ok = await store.save(next)
      if (ok) config = next
      return ok
    },
  }
  const webServer = ctx.get("webServer") as WebServerLike | undefined
  if (webServer !== undefined && typeof webServer.register === "function") {
    webServer.register({ kind: "exact", path: "/api/dsh-desktop/config", handler: routeConfig(routes) })
  } else {
    console.warn("[dsh-desktop] webServer service missing — HTTP routes not registered")
  }
}
