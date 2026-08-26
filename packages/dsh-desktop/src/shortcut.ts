import { spawn } from 'node:child_process'
import { access, lstat, mkdir, readlink, rm, rmdir, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'

export type ShortcutLocation = 'desktop' | 'start-menu' | 'both'

export interface ShortcutResult {
  ok: boolean
  error?: string
}

// 旧显示名（2026-08-26）：客户端显示名由 "DeepSeek Harness" 简化为官方简称 "DSH"
// 后，旧名 .lnk/.desktop/.app 会残留在桌面/开始菜单（磁贴与"所有应用"显示旧名且
// 长名换行挤占图标空间）。创建/移除时 best-effort 清理旧名产物，失败不阻断主流程。
const LEGACY_SHORTCUT_NAME = 'DeepSeek Harness'

/** 清理旧显示名 "DeepSeek Harness" 的快捷方式产物（按 location 收集路径，与
 *  removeShortcut 同一套路径语义；best-effort：任何失败静默忽略，不影响调用方）。 */
export async function removeLegacyShortcuts(location: ShortcutLocation): Promise<void> {
  try {
    if (process.platform === 'win32') {
      const desktop = await getWindowsDesktop()
      for (const p of win32ShortcutPaths(location, LEGACY_SHORTCUT_NAME, desktop)) {
        await rm(p, { force: true })
      }
    } else if (process.platform === 'linux') {
      for (const p of linuxShortcutPaths(location, LEGACY_SHORTCUT_NAME)) {
        await rm(p, { force: true })
      }
    } else if (process.platform === 'darwin') {
      await rm(join(homedir(), 'Applications', `${LEGACY_SHORTCUT_NAME}.app`), {
        recursive: true,
        force: true,
      })
    }
  } catch {
    // best-effort：清理失败不阻断创建/移除主流程
  }
}

/** 定位壳二进制：插件依赖的 npm 平台包（@gif156359098/dsh-desktop-shell-<platform>）bin/ 目录。
 *  windows → dsh-desktop-shell-win32-x64/bin/dsh-desktop-shell.exe
 *  darwin  → dsh-desktop-shell-darwin-universal/bin/dsh-desktop-shell
 *  linux   → dsh-desktop-shell-linux-x64/bin/dsh-desktop-shell
 *
 * 平台包是插件的 optionalDependencies（方案既定：pnpm 装插件时自动装好壳，
 * 见 dsh-desktop-shell 计划 Task 7 + README"壳二进制随依赖一并移除"）。按安装
 * 布局双路径探测（任一命中即用）：
 *  1) 正式发布安装（pnpm 虚拟存储）：插件入口 lib/index.js 上溯三层到
 *     @gif156359098 作用域，sibling 平台包在同一 node_modules 平级
 *     （.pnpm/dsh-desktop@x/node_modules/@gif156359098/dsh-desktop-shell-<platform>）；
 *  2) 本地 link 开发安装（dsh plugin add <路径> 即 pnpm link，import.meta.url
 *     realpath 指向源码目录）：平台包装进插件包自身 node_modules
 *     （<插件目录>/node_modules/@gif156359098/dsh-desktop-shell-<platform>）。 */
export async function resolveShellBinary(pluginModulePath: string): Promise<string | null> {
  const platform =
    process.platform === 'win32'
      ? 'win32-x64'
      : process.platform === 'darwin'
        ? 'darwin-universal'
        : 'linux-x64'
  const name = process.platform === 'win32' ? 'dsh-desktop-shell.exe' : 'dsh-desktop-shell'
  // 布局 1：lib → 插件包 → @gif156359098（发布安装的 pnpm 虚拟存储）
  const siblings = join(
    pluginModulePath,
    '..',
    '..',
    '..',
    `dsh-desktop-shell-${platform}`,
    'bin',
    name,
  )
  // 布局 2：插件包自身 node_modules（本地 link 开发安装）
  const own = join(
    pluginModulePath,
    '..',
    '..',
    'node_modules',
    '@gif156359098',
    `dsh-desktop-shell-${platform}`,
    'bin',
    name,
  )
  for (const candidate of [siblings, own]) {
    try {
      await access(candidate)
      return candidate
    } catch {
      // 继续探测下一个布局
    }
  }
  return null
}

function desktopDir(): string {
  // Windows 桌面可能是 OneDrive 重定向——统一用 PowerShell 查询（win32 分支内调用）
  return join(homedir(), 'Desktop')
}

/** Linux 快捷方式路径收集（与 createShortcut 的落盘位置一致——review Finding 1：
 *  remove/status 曾只处理 ~/Desktop，忽略 start-menu 的 XDG 目录）：
 *  desktop → ~/Desktop/<name>.desktop；start-menu/both → ~/.local/share/applications/<name>.desktop */
export function linuxShortcutPaths(location: ShortcutLocation, name: string): string[] {
  const paths: string[] = []
  if (location === 'desktop' || location === 'both')
    paths.push(join(desktopDir(), `${name}.desktop`))
  if (location === 'start-menu' || location === 'both')
    paths.push(join(homedir(), '.local', 'share', 'applications', `${name}.desktop`))
  return paths
}

/** Windows 开始菜单目录：%APPDATA%\Microsoft\Windows\Start Menu\Programs；
 *  APPDATA 未设时回落 homedir()/AppData/Roaming（review Finding：曾用
 *  `process.env.APPDATA ?? ""` 产生相对路径）。创建（createOnWindows）与
 *  remove/status 统一经此解析，保证三处落盘位置一致。 */
function startMenuDir(): string {
  return join(
    process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
  )
}

/** Windows 快捷方式路径收集（镜像 linuxShortcutPaths——review Finding：
 *  removeShortcut 曾无条件删除桌面与开始菜单两个 .lnk（忽略 location））：
 *  desktop → 桌面 <name>.lnk；start-menu/both → startMenuDir()/<name>.lnk。
 *  desktop 参数默认回落 ~/Desktop，调用方（create/remove/status）统一传入
 *  getWindowsDesktop() 的 OneDrive 解析结果——参数化仅为纯路径断言可测。 */
export function win32ShortcutPaths(
  location: ShortcutLocation,
  name: string,
  desktop: string = desktopDir(),
): string[] {
  const paths: string[] = []
  if (location === 'desktop' || location === 'both') paths.push(join(desktop, `${name}.lnk`))
  if (location === 'start-menu' || location === 'both')
    paths.push(join(startMenuDir(), `${name}.lnk`))
  return paths
}

// ---- Windows 开始菜单磁贴修复（2026-08-21）----
// 现象：exe 位于 node_modules 深层路径（.dsh/profiles/web/node_modules/@scope/...）时，
// 从快捷方式"固定到开始屏幕"的磁贴点击无反应（固定无法持久化、explorer 激活静默失败），
// 而桌面 .lnk 双击、干净路径磁贴、"所有应用"入口均正常——实测根因是路径特征
// （node_modules 段）导致 explorer 磁贴解析失败，与 AUMID 属性无关（带 AUMID 仍失败）。
// 修复：.lnk 的 TargetPath 经 %LOCALAPPDATA%\Programs\dsh-desktop-shell junction
// （目录链接，mklink /J 无需管理员权限）映射到干净路径；junction 指向平台包目录，
// 平台包更新后自动跟随，无需同步副本。

/** 目标路径是否可能触发 explorer 磁贴解析失败：含 node_modules 段即视为需要清理。
 *  （纯函数，可单测） */
export function shortcutTargetNeedsCleanPath(target: string): boolean {
  return target.split(/[\\/]/).includes('node_modules')
}

/** junction 所在目录：%LOCALAPPDATA%\Programs\dsh-desktop-shell（纯函数，可单测）。 */
export function cleanJunctionPath(localAppData: string): string {
  return join(localAppData, 'Programs', 'dsh-desktop-shell')
}

/** 把平台包目录映射到干净路径：确保 %LOCALAPPDATA%\Programs\dsh-desktop-shell 是指向
 *  平台包根目录的 junction（不存在则创建；指向别处则重建），返回应写入 .lnk 的
 *  TargetPath；任何失败返回 null（调用方回退原始路径，可用性优先）。 */
export async function ensureCleanJunction(targetExe: string): Promise<string | null> {
  const pkgDir = dirname(dirname(targetExe))
  const junction = cleanJunctionPath(
    process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'),
  )
  try {
    const st = await lstat(junction)
    if (st.isSymbolicLink()) {
      // junction 在 Node 中 readlink 返回 reparse 目标（可能带 \??\ 前缀），规范化后比较
      const linkTarget = (await readlink(junction)).replace(/^\\\\\?\?\\/, '')
      if (linkTarget !== pkgDir) {
        await rmdir(junction) // junction：rmdir 仅删链接，不触碰目标内容
        await createJunction(junction, pkgDir)
      }
    } else {
      // 已存在但非链接（被其他程序占用）→ 放弃清理，回退原始路径
      return null
    }
  } catch {
    // junction 不存在（或读取失败）：尝试创建
    try {
      await createJunction(junction, pkgDir)
    } catch {
      return null
    }
  }
  return join(junction, 'bin', basename(targetExe))
}

/** 创建 junction（mklink /J 无需管理员权限；父目录不存在时先创建）。 */
async function createJunction(junction: string, pkgDir: string): Promise<void> {
  await mkdir(dirname(junction), { recursive: true })
  const r = await run('cmd', ['/c', 'mklink', '/J', `"${junction}"`, `"${pkgDir}"`])
  if (r.code !== 0) {
    throw new Error(`mklink /J failed (${r.code}): ${r.stderr}`)
  }
}

async function run(
  cmd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { shell: process.platform === 'win32', windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString()
    })
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString()
    })
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }))
    child.on('error', (e) => resolve({ code: -1, stdout, stderr: String(e) }))
  })
}

async function createOnWindows(
  target: string,
  name: string,
  destDir: string,
  startMenu: boolean,
): Promise<ShortcutResult> {
  const dir = startMenu ? startMenuDir() : destDir
  // 磁贴修复（2026-08-21）：node_modules 深层路径经 junction 映射到干净路径，
  // 否则"固定到开始屏幕"的磁贴点击无反应（explorer 激活静默失败，实测根因）
  let lnkTarget = target
  if (shortcutTargetNeedsCleanPath(target)) {
    const viaJunction = await ensureCleanJunction(target)
    if (viaJunction) lnkTarget = viaJunction
  }
  // OneDrive 重定向兼容：桌面真实路径经 PowerShell 查询；此处 destDir 已由 getWindowsDesktop 解析
  const ps = `$d=[Environment]::GetFolderPath('Desktop');$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${dir.replace(/'/g, "''")}\\${name}.lnk');$s.TargetPath='${lnkTarget.replace(/'/g, "''")}';$s.WorkingDirectory='${dirname(lnkTarget).replace(/'/g, "''")}';$s.Save();`
  const r = await run('powershell', ['-NoProfile', '-Command', ps])
  return r.code === 0
    ? { ok: true }
    : { ok: false, error: `powershell failed (${r.code}): ${r.stderr}` }
}

async function createOnLinux(
  target: string,
  name: string,
  destDir: string,
): Promise<ShortcutResult> {
  const content = [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${name}`,
    `Exec="${target}"`,
    'Terminal=false',
    'Categories=Development;',
    '',
  ].join('\n')
  try {
    await mkdir(destDir, { recursive: true })
    await writeFile(join(destDir, `${name}.desktop`), content, 'utf8')
    // 桌面环境按可执行位识别 .desktop
    await run('chmod', ['+x', join(destDir, `${name}.desktop`)])
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

async function createOnMac(target: string, name: string, destDir: string): Promise<ShortcutResult> {
  // 最小 .app bundle：Contents/MacOS 可执行脚本 + Info.plist
  const appDir = join(destDir, `${name}.app`)
  const macosDir = join(appDir, 'Contents', 'MacOS')
  try {
    await mkdir(macosDir, { recursive: true })
    await writeFile(join(macosDir, name), `#!/bin/bash\nexec "${target}" "$@"\n`, { mode: 0o755 })
    await writeFile(
      join(appDir, 'Contents', 'Info.plist'),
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
  name = 'DSH',
): Promise<ShortcutResult> {
  const target = await resolveShellBinary(pluginModulePath)
  if (!target) {
    return {
      ok: false,
      error:
        '壳二进制未找到：@gif156359098/dsh-desktop-shell-<platform>（插件 optionalDependencies）未安装。请确认安装时未跳过可选依赖，或先发布/链接对应平台包后重试',
    }
  }
  // 旧显示名清理（2026-08-26）：创建新名快捷方式前移除 "DeepSeek Harness" 残留
  await removeLegacyShortcuts(location)
  const destDir = process.platform === 'win32' ? await getWindowsDesktop() : desktopDir()
  const menu = location === 'start-menu' || location === 'both'
  const desk = location === 'desktop' || location === 'both'
  try {
    if (process.platform === 'win32') {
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
    if (process.platform === 'linux') {
      // start-menu → ~/.local/share/applications（XDG 标准）；desktop → ~/Desktop
      const menuDir = join(homedir(), '.local', 'share', 'applications')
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
    if (process.platform === 'darwin') {
      return createOnMac(target, name, join(homedir(), 'Applications'))
    }
    return { ok: false, error: `不支持的平台: ${process.platform}` }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

async function getWindowsDesktop(): Promise<string> {
  const r = await run('powershell', [
    '-NoProfile',
    '-Command',
    "[Environment]::GetFolderPath('Desktop')",
  ])
  if (r.code === 0) {
    // 桌面路径走 stdout 首行（trim）；空则回退 ~/Desktop（Step 2 修正：run 捕获 stdout）
    const line = r.stdout.split(/\r?\n/)[0]?.trim() ?? ''
    return line || desktopDir()
  }
  return desktopDir()
}

export async function removeShortcut(
  location: ShortcutLocation,
  name = 'DSH',
): Promise<ShortcutResult> {
  try {
    // 旧显示名清理（2026-08-26）：移除时一并清掉 "DeepSeek Harness" 残留
    await removeLegacyShortcuts(location)
    if (process.platform === 'win32') {
      // 按 location 收集路径（review Finding：曾无条件删除桌面与开始菜单两个 .lnk）
      const desktop = await getWindowsDesktop()
      for (const p of win32ShortcutPaths(location, name, desktop)) await rm(p, { force: true })
      return { ok: true }
    }
    if (process.platform === 'linux') {
      for (const p of linuxShortcutPaths(location, name)) await rm(p, { force: true })
      return { ok: true }
    }
    if (process.platform === 'darwin') {
      await rm(join(homedir(), 'Applications', `${name}.app`), { recursive: true, force: true })
      return { ok: true }
    }
    return { ok: false, error: `不支持的平台: ${process.platform}` }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

export async function shortcutStatus(
  location: ShortcutLocation,
  name = 'DSH',
): Promise<{ created: boolean; paths: string[] }> {
  const paths: string[] = []
  try {
    if (process.platform === 'win32') {
      const desktop = await getWindowsDesktop()
      paths.push(...win32ShortcutPaths(location, name, desktop))
    } else if (process.platform === 'linux') {
      paths.push(...linuxShortcutPaths(location, name))
    } else if (process.platform === 'darwin') {
      paths.push(join(homedir(), 'Applications', `${name}.app`))
    }
    const results = await Promise.all(
      paths.map((p) =>
        access(p).then(
          () => true,
          () => false,
        ),
      ),
    )
    return { created: results.some(Boolean), paths }
  } catch {
    return { created: false, paths }
  }
}
