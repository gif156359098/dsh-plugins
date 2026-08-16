import { spawn } from "node:child_process"
import { access, mkdir, rm, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { homedir } from "node:os"

export type ShortcutLocation = "desktop" | "start-menu" | "both"

export interface ShortcutResult { ok: boolean; error?: string }

/** 定位壳二进制：插件 node_modules 的 sibling 平台包 bin/ 目录。
 *  windows → dsh-desktop-shell-win32-x64/bin/dsh-desktop-shell.exe
 *  darwin  → dsh-desktop-shell-darwin-universal/bin/dsh-desktop-shell
 *  linux   → dsh-desktop-shell-linux-x64/bin/dsh-desktop-shell */
export async function resolveShellBinary(pluginModulePath: string): Promise<string | null> {
  const platform =
    process.platform === "win32" ? "win32-x64"
    : process.platform === "darwin" ? "darwin-universal"
    : "linux-x64"
  // 平台包（插件 optionalDependencies，pnpm 平铺）与插件包同 @dsh-plugins 作用域平级：
  // 从插件入口 lib/index.js 上溯三层（lib → 插件包 → @dsh-plugins）即到 sibling 平台包。
  const bin = join(pluginModulePath, "..", "..", "..", `dsh-desktop-shell-${platform}`, "bin")
  const name = process.platform === "win32" ? "dsh-desktop-shell.exe" : "dsh-desktop-shell"
  const candidate = join(bin, name)
  try {
    await access(candidate)
    return candidate
  } catch {
    return null
  }
}

function desktopDir(): string {
  // Windows 桌面可能是 OneDrive 重定向——统一用 PowerShell 查询（win32 分支内调用）
  return join(homedir(), "Desktop")
}

/** Linux 快捷方式路径收集（与 createShortcut 的落盘位置一致——review Finding 1：
 *  remove/status 曾只处理 ~/Desktop，忽略 start-menu 的 XDG 目录）：
 *  desktop → ~/Desktop/<name>.desktop；start-menu/both → ~/.local/share/applications/<name>.desktop */
export function linuxShortcutPaths(location: ShortcutLocation, name: string): string[] {
  const paths: string[] = []
  if (location === "desktop" || location === "both") paths.push(join(desktopDir(), `${name}.desktop`))
  if (location === "start-menu" || location === "both") paths.push(join(homedir(), ".local", "share", "applications", `${name}.desktop`))
  return paths
}

async function run(cmd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { shell: process.platform === "win32", windowsHide: true })
    let stdout = ""
    let stderr = ""
    child.stdout.on("data", (d: Buffer) => { stdout += d.toString() })
    child.stderr.on("data", (d: Buffer) => { stderr += d.toString() })
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }))
    child.on("error", (e) => resolve({ code: -1, stdout, stderr: String(e) }))
  })
}

async function createOnWindows(target: string, name: string, destDir: string, startMenu: boolean): Promise<ShortcutResult> {
  const dir = startMenu
    ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Microsoft", "Windows", "Start Menu", "Programs")
    : destDir
  // OneDrive 重定向兼容：桌面真实路径经 PowerShell 查询；此处 destDir 已由 getWindowsDesktop 解析
  const ps = `$d=[Environment]::GetFolderPath('Desktop');$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${dir.replace(/'/g, "''")}\\${name}.lnk');$s.TargetPath='${target.replace(/'/g, "''")}';$s.WorkingDirectory='${dirname(target).replace(/'/g, "''")}';$s.Save();`
  const r = await run("powershell", ["-NoProfile", "-Command", ps])
  return r.code === 0 ? { ok: true } : { ok: false, error: `powershell failed (${r.code}): ${r.stderr}` }
}

async function createOnLinux(target: string, name: string, destDir: string): Promise<ShortcutResult> {
  const content = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${name}`,
    `Exec="${target}"`,
    "Terminal=false",
    "Categories=Development;",
    "",
  ].join("\n")
  try {
    await mkdir(destDir, { recursive: true })
    await writeFile(join(destDir, `${name}.desktop`), content, "utf8")
    // 桌面环境按可执行位识别 .desktop
    await run("chmod", ["+x", join(destDir, `${name}.desktop`)])
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

async function createOnMac(target: string, name: string, destDir: string): Promise<ShortcutResult> {
  // 最小 .app bundle：Contents/MacOS 可执行脚本 + Info.plist
  const appDir = join(destDir, `${name}.app`)
  const macosDir = join(appDir, "Contents", "MacOS")
  try {
    await mkdir(macosDir, { recursive: true })
    await writeFile(join(macosDir, name), `#!/bin/bash\nexec "${target}" "$@"\n`, { mode: 0o755 })
    await writeFile(
      join(appDir, "Contents", "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>${name}</string><key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`,
    )
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export async function createShortcut(
  pluginModulePath: string,
  location: ShortcutLocation,
  name = "DeepSeek Harness",
): Promise<ShortcutResult> {
  const target = await resolveShellBinary(pluginModulePath)
  if (!target) return { ok: false, error: "壳二进制未找到（请先安装 @dsh-plugins/dsh-desktop-shell-<platform>）" }
  const destDir = process.platform === "win32" ? await getWindowsDesktop() : desktopDir()
  const menu = location === "start-menu" || location === "both"
  const desk = location === "desktop" || location === "both"
  try {
    if (process.platform === "win32") {
      if (desk) {
        const r = await createOnWindows(target, name, destDir, false)
        if (!r.ok) return r
      }
      if (menu) {
        const r = await createOnWindows(target, name, destDir, true)
        if (!r.ok) return r
      }
      return { ok: true }
    }
    if (process.platform === "linux") {
      // start-menu → ~/.local/share/applications（XDG 标准）；desktop → ~/Desktop
      const menuDir = join(homedir(), ".local", "share", "applications")
      if (menu) {
        const r = await createOnLinux(target, name, menuDir)
        if (!r.ok) return r
      }
      if (desk) {
        const r = await createOnLinux(target, name, destDir)
        if (!r.ok) return r
      }
      return { ok: true }
    }
    if (process.platform === "darwin") {
      return createOnMac(target, name, join(homedir(), "Applications"))
    }
    return { ok: false, error: `不支持的平台: ${process.platform}` }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

async function getWindowsDesktop(): Promise<string> {
  const r = await run("powershell", ["-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')"])
  if (r.code === 0) {
    // 桌面路径走 stdout 首行（trim）；空则回退 ~/Desktop（Step 2 修正：run 捕获 stdout）
    const line = r.stdout.split(/\r?\n/)[0]?.trim() ?? ""
    return line || desktopDir()
  }
  return desktopDir()
}

export async function removeShortcut(
  location: ShortcutLocation,
  name = "DeepSeek Harness",
): Promise<ShortcutResult> {
  try {
    if (process.platform === "win32") {
      const destDir = await getWindowsDesktop()
      const menu = join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs")
      const paths = [join(destDir, `${name}.lnk`), join(menu, `${name}.lnk`)]
      for (const p of paths) await rm(p, { force: true })
      return { ok: true }
    }
    if (process.platform === "linux") {
      for (const p of linuxShortcutPaths(location, name)) await rm(p, { force: true })
      return { ok: true }
    }
    if (process.platform === "darwin") {
      await rm(join(homedir(), "Applications", `${name}.app`), { recursive: true, force: true })
      return { ok: true }
    }
    return { ok: false, error: `不支持的平台: ${process.platform}` }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export async function shortcutStatus(
  location: ShortcutLocation,
  name = "DeepSeek Harness",
): Promise<{ created: boolean; paths: string[] }> {
  const paths: string[] = []
  try {
    if (process.platform === "win32") {
      const destDir = await getWindowsDesktop()
      const menu = join(process.env.APPDATA ?? "", "Microsoft", "Windows", "Start Menu", "Programs")
      if (location === "desktop" || location === "both") paths.push(join(destDir, `${name}.lnk`))
      if (location === "start-menu" || location === "both") paths.push(join(menu, `${name}.lnk`))
    } else if (process.platform === "linux") {
      paths.push(...linuxShortcutPaths(location, name))
    } else if (process.platform === "darwin") {
      paths.push(join(homedir(), "Applications", `${name}.app`))
    }
    const results = await Promise.all(paths.map((p) => access(p).then(() => true, () => false)))
    return { created: results.some(Boolean), paths }
  } catch {
    return { created: false, paths }
  }
}
