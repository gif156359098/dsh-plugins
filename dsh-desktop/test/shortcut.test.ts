// 纯逻辑可测面：resolveShellBinary 的路径构造（注入 pluginModulePath + 临时目录搭平台包结构）
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveShellBinary, shortcutStatus, removeShortcut } from "../src/shortcut"

describe("resolveShellBinary", () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "dsh-desktop-sh-")) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it("定位当前平台壳二进制", async () => {
    const platform = process.platform === "win32" ? "win32-x64" : process.platform === "darwin" ? "darwin-universal" : "linux-x64"
    const pkgDir = join(dir, "node_modules", "@dsh-plugins", `dsh-desktop-shell-${platform}`)
    const binDir = join(pkgDir, "bin")
    await mkdir(binDir, { recursive: true })
    const exe = process.platform === "win32" ? "dsh-desktop-shell.exe" : "dsh-desktop-shell"
    await writeFile(join(binDir, exe), "")
    const found = await resolveShellBinary(join(dir, "node_modules", "@dsh-plugins", "dsh-desktop", "lib", "index.js"))
    expect(found).toBe(join(binDir, exe))
  })

  it("壳未安装时返回 null", async () => {
    const found = await resolveShellBinary(join(dir, "lib", "index.js"))
    expect(found).toBeNull()
  })
})

describe("removeShortcut / shortcutStatus", () => {
  it("未创建时 status.created=false 且 remove 为 ok", async () => {
    const s = await shortcutStatus("desktop", "__dsh_test_nonexist__")
    expect(s.created).toBe(false)
    const r = await removeShortcut("desktop", "__dsh_test_nonexist__")
    expect(r.ok).toBe(true)
  })
})
