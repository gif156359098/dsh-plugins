// test/routes.test.ts —— 用 node:http 起临时 server 挂载 handler，真实请求验证
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { createServer, type Server } from "node:http"
import { routeConfig, type DesktopRoutes } from "../src/routes"
import { DEFAULT_CONFIG, normalizeConfig, type DesktopConfig } from "../src/config-store"

describe("routeConfig", () => {
  let server: Server
  let base: string
  let current: DesktopConfig
  beforeAll(async () => {
    current = structuredClone(DEFAULT_CONFIG)
    const routes: DesktopRoutes = {
      getConfig: () => current,
      setConfig: async (next) => { current = next; return true },
      // Task 3 新增成员：本文件只测 config 路由，快捷方式成员用空桩满足接口
      shortcutStatus: async () => ({ created: false, paths: [] }),
      createShortcut: async () => ({ ok: true }),
      removeShortcut: async () => ({ ok: true }),
    }
    server = createServer((req, res) => {
      routeConfig(routes)(req, res).catch(() => {
        res.writeHead(500); res.end()
      })
    })
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
    const addr = server.address() as { port: number }
    base = `http://127.0.0.1:${addr.port}`
  })
  afterAll(async () => { await new Promise<void>((r) => server.close(() => r())) })

  it("GET 返回当前配置", async () => {
    const res = await fetch(base + "/")
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.value.ui.promptedOnce).toBe(false)
  })
  it("PUT 更新并回显 normalized 配置", async () => {
    const res = await fetch(base + "/", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ server: { autoStart: false } }),
    })
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.value.server.autoStart).toBe(false)
    expect(current.server.autoStart).toBe(false)
  })
  it("非法 JSON 返回 bad-request", async () => {
    const res = await fetch(base + "/", { method: "PUT", body: "{not json" })
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.error.code).toBe("bad-request")
  })
  it("非 GET/PUT 返回 405", async () => {
    const res = await fetch(base + "/", { method: "DELETE" })
    expect(res.status).toBe(405)
  })
})
