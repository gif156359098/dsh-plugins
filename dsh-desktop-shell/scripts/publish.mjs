// 用法：node scripts/publish.mjs <platform> <version>
// 在 dist/<platform>/pkg 下生成最小 npm 平台包（package.json + bin/），
// 供插件 optionalDependencies 引用；发布命令由使用者按需执行 npm publish。
import { writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const [platform, version] = process.argv.slice(2)
if (!platform || !version) throw new Error('usage: node scripts/publish.mjs <platform> <version>')

// bin/ 必须已由 build.mjs 产出；files: ["bin"] 相对包根解析，不复制会发布空包
const binSrc = join(root, 'dist', platform, 'bin')
if (!existsSync(binSrc))
  throw new Error(`bin 目录缺失: ${binSrc}（先执行对应平台 pnpm run build:<platform>）`)

const pkgName = `@gif156359098/dsh-desktop-shell-${platform}`
const pkgDir = join(root, 'dist', platform, 'pkg')
mkdirSync(pkgDir, { recursive: true })
// 把 bin/ 复制进 pkg/（重复执行会覆盖旧产物）
cpSync(binSrc, join(pkgDir, 'bin'), { recursive: true })

const files = ['bin']
writeFileSync(
  join(pkgDir, 'package.json'),
  JSON.stringify(
    {
      name: pkgName,
      version,
      description: `dsh-desktop shell binary for ${platform}`,
      os: [
        platform.startsWith('win') ? 'win32' : platform.startsWith('darwin') ? 'darwin' : 'linux',
      ],
      // 简报映射：仅按后缀判定 x64/arm64（darwin-universal 实为 x64+arm64 双架构通用包，
      // npm cpu 字段可按需扩为 ["x64", "arm64"]，此处保持简报原样）
      cpu: [platform.endsWith('x64') ? 'x64' : 'arm64'],
      files,
    },
    null,
    2,
  ),
)
console.log(`prepared: ${pkgDir} (run npm publish from there)`)
