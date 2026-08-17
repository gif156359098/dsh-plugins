// 纯逻辑可测面：resolveShellBinary 的路径构造（注入 pluginModulePath + 临时目录搭平台包结构）
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { linuxShortcutPaths, win32ShortcutPaths, resolveShellBinary, shortcutStatus, removeShortcut } from "../src/shortcut"

describe("resolveShellBinary", () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "dsh-desktop-sh-")) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  const platform = process.platform === "win32" ? "win32-x64" : process.platform === "darwin" ? "darwin-universal" : "linux-x64"
  const exe = process.platform === "win32" ? "dsh-desktop-shell.exe" : "dsh-desktop-shell"
  const pkgRel = join("@gif156359098", `dsh-desktop-shell-${platform}`, "bin", exe)

  it("布局 1（正式发布安装）：@gif156359098 作用域 sibling 平台包", async () => {
    const binDir = join(dir, "node_modules", "@gif156359098", `dsh-desktop-shell-${platform}`, "bin")
    await mkdir(binDir, { recursive: true })
    await writeFile(join(binDir, exe), "")
    const found = await resolveShellBinary(join(dir, "node_modules", "@gif156359098", "dsh-desktop", "lib", "index.js"))
    expect(found).toBe(join(binDir, exe))
  })

  it("布局 2（本地 link 开发安装）：插件包自身 node_modules", async () => {
    const binDir = join(dir, "node_modules", "@gif156359098", "dsh-desktop", "node_modules", "@gif156359098", `dsh-desktop-shell-${platform}`, "bin")
    await mkdir(binDir, { recursive: true })
    await writeFile(join(binDir, exe), "")
    const found = await resolveShellBinary(join(dir, "node_modules", "@gif156359098", "dsh-desktop", "lib", "index.js"))
    expect(found).toBe(join(binDir, exe))
  })

  it("两种布局都缺时返回 null", async () => {
    const found = await resolveShellBinary(join(dir, "lib", "index.js"))
    expect(found).toBeNull()
  })
})

// Linux 路径收集纯函数：与 createShortcut 的落盘位置一致（review Finding 1：
// remove/status 曾只探测 ~/Desktop，忽略 start-menu 的 XDG 目录）
describe("linuxShortcutPaths", () => {
  it("desktop → 仅 ~/Desktop/<name>.desktop", () => {
    expect(linuxShortcutPaths("desktop", "X")).toEqual([join(homedir(), "Desktop", "X.desktop")])
  })
  it("start-menu → 仅 ~/.local/share/applications/<name>.desktop（XDG）", () => {
    expect(linuxShortcutPaths("start-menu", "X")).toEqual([
      join(homedir(), ".local", "share", "applications", "X.desktop"),
    ])
  })
  it("both → 两个路径", () => {
    expect(linuxShortcutPaths("both", "X")).toEqual([
      join(homedir(), "Desktop", "X.desktop"),
      join(homedir(), ".local", "share", "applications", "X.desktop"),
    ])
  })
})

// Windows 路径收集纯函数：与 createShortcut 的落盘位置一致（review Finding：
// remove 曾无条件删除桌面+开始菜单两个 .lnk，status/remove 曾用 APPDATA ?? ""
// 产生相对路径——开始菜单经 startMenuDir()，APPDATA 未设回落 homedir/AppData/Roaming）
describe("win32ShortcutPaths", () => {
  it("desktop → 仅桌面 <name>.lnk（默认 ~/Desktop）", () => {
    expect(win32ShortcutPaths("desktop", "X")).toEqual([join(homedir(), "Desktop", "X.lnk")])
  })
  it("start-menu → 仅开始菜单 Programs\\<name>.lnk", () => {
    const menu = join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs")
    expect(win32ShortcutPaths("start-menu", "X")).toEqual([join(menu, "X.lnk")])
  })
  it("both → 两个路径", () => {
    const menu = join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs")
    expect(win32ShortcutPaths("both", "X")).toEqual([join(homedir(), "Desktop", "X.lnk"), join(menu, "X.lnk")])
  })
  it("APPDATA 未设时开始菜单回落 homedir()/AppData/Roaming", () => {
    const prev = process.env.APPDATA
    try {
      delete process.env.APPDATA
      expect(win32ShortcutPaths("start-menu", "X")).toEqual([
        join(homedir(), "AppData", "Roaming", "Microsoft", "Windows", "Start Menu", "Programs", "X.lnk"),
      ])
    } finally {
      if (prev === undefined) delete process.env.APPDATA
      else process.env.APPDATA = prev
    }
  })
  it("desktop 参数可覆盖桌面路径（OneDrive 重定向解析结果）", () => {
    expect(win32ShortcutPaths("desktop", "X", join(homedir(), "OneDrive", "Desktop"))).toEqual([
      join(homedir(), "OneDrive", "Desktop", "X.lnk"),
    ])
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
