// 宿主自检脚本：在普通进程下验证 Niubash 可执行文件与 --ec 通道。
// 真正受 DSH ctx.sandbox / Windows ACL 约束的执行仍需在 DSH Profile 中验证（脚本末尾会列出）。
import { spawnSync } from 'node:child_process'
import { delimiter } from 'node:path'
import { buildChildPath, detectNiu, readEnvValue, withPath } from '../lib/detect.js'

function argValue(name) {
  const index = process.argv.indexOf(name)
  if (index >= 0 && index + 1 < process.argv.length) return process.argv[index + 1]
  return undefined
}

const configured = argValue('--niu-path') ?? process.env.NIU_PATH ?? ''
let detected
try {
  detected = detectNiu({ niuPath: configured, env: process.env, platform: process.platform })
} catch (error) {
  console.error(String(error instanceof Error ? error.message : error))
  process.exit(1)
}

console.log(`[verify:niu] detected (${detected.source}): ${detected.path}`)
const childPath = buildChildPath({
  executable: detected.path,
  companionDirs: detected.companionDirs,
  extraEntries: (process.env.NIU_EXTRA_PATH ?? '').split(delimiter).filter(Boolean),
  basePath: readEnvValue(process.env, 'PATH') ?? '',
  platform: process.platform,
})
const env = withPath(process.env, childPath, process.platform)

function run(label, argv) {
  console.log(
    `\n[verify:niu] ${label}: ${detected.path} ${argv.map((a) => (a.length > 60 ? a.slice(0, 57) + '...' : a)).join(' ')}`,
  )
  const result = spawnSync(detected.path, argv, {
    encoding: 'utf8',
    timeout: 15_000,
    env,
    windowsHide: true,
  })
  if (result.error) {
    console.error(`[verify:niu] spawn failed: ${result.error.message}`)
    return false
  }
  console.log(`exit=${result.status} signal=${result.signal ?? 'none'}`)
  if (result.stdout) console.log(`stdout:\n${result.stdout}`)
  if (result.stderr) console.log(`stderr:\n${result.stderr}`)
  return result.status === 0
}

const versionOk = run('version', ['--version'])
const command = 'echo niu-ok && printf "a b\\n" | sed "s/ /-/"'
const encodedOk = run('encoded command (--ec)', [
  '--ec',
  Buffer.from(command, 'utf8').toString('base64'),
])

console.log('\n[verify:niu] pending host checks (not covered by this script):')
console.log('  - real DSH profile with shell-niu + tool-bash + dsh-permission-presets + dsh-fastsh')
console.log('  - Windows ACL read-only / workspace-write confinement and 0xC0000142 behavior')
console.log('  - ctx.jobs background execution and clean shutdown of fastsh + niubash processes')
process.exit(versionOk && encodedOk ? 0 : 1)
