// 用法：node scripts/build.mjs [win32-x64 | darwin-universal | linux-x64]
// 调用 tauri build 并把产物复制到 dist/<platform>/bin/
// 环境变量 DSH_SHELL_SKIP_TAURI_BUILD=1 时跳过 tauri build，仅收集已有产物
// （测试/CI 辅助：先把可执行文件放到 src-tauri/target/<target>/release/ 下再跑收集段）。
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, existsSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const platform = process.argv[2] ?? process.platform + '-' + process.arch
const targets = {
  'win32-x64': 'x86_64-pc-windows-msvc',
  'darwin-universal': 'universal-apple-darwin',
  'linux-x64': 'x86_64-unknown-linux-gnu',
}
if (!targets[platform]) throw new Error(`unsupported platform: ${platform}`)

const skipBuild = process.env.DSH_SHELL_SKIP_TAURI_BUILD === '1'
if (skipBuild) {
  console.log('[build.mjs] DSH_SHELL_SKIP_TAURI_BUILD=1：跳过 tauri build，仅收集已有产物')
} else {
  execSync(`npx tauri build --target ${targets[platform]}`, { cwd: root, stdio: 'inherit' })
}

const src = join(root, 'src-tauri', 'target', targets[platform], 'release')
const dest = join(root, 'dist', platform, 'bin')
rmSync(join(root, 'dist', platform), { recursive: true, force: true })
mkdirSync(dest, { recursive: true })

// 原生构建时宿主平台 = 目标平台；交叉编译（如 Linux 上构建 win32）时按需调整
const exeName = process.platform === 'win32' ? 'dsh-desktop-shell.exe' : 'dsh-desktop-shell'
const bundleDir = join(root, 'src-tauri', 'target', targets[platform], 'release', 'bundle')
const exePath = join(dest, exeName)
if (existsSync(join(src, exeName))) cpSync(join(src, exeName), exePath)
// macOS .app bundle
const macApp = join(bundleDir, 'macos', 'dsh-desktop-shell.app')
const macAppDest = join(dest, 'dsh-desktop-shell.app')
if (existsSync(macApp)) cpSync(macApp, macAppDest, { recursive: true })

// 产物校验：收集完成后断言 bin/ 非空，避免发布空包/缺产物
if (!existsSync(exePath))
  throw new Error(`收集失败：${dest} 缺少可执行文件 ${exeName}（tauri build 未产出或路径不符）`)
if (process.platform === 'darwin' && !existsSync(macAppDest)) {
  throw new Error(`收集失败：${dest} 缺少 dsh-desktop-shell.app（macOS 构建必须含 .app bundle）`)
}
if (skipBuild) {
  console.log(
    `[build.mjs] 警告：skip 模式收集的产物可能陈旧（mtime ${statSync(exePath).mtime.toISOString()}）`,
  )
}
console.log(`built: ${dest}`)
