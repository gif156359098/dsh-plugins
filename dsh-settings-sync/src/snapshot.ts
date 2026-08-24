import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises'
import { join, dirname, normalize, sep } from 'node:path'
import { ENC_FILENAME, LOCAL_SOURCE_PREFIXES, META_FILENAME, PLUGIN_DIR } from './model.js'
import type { FileMap, ProfileBundle } from './model.js'

const PROFILE_DIR = join('profiles', 'web')
const SETTINGS_FILE = 'settings.yaml'
const PATCH_FILE = 'cordis.patch.yml'
const PROFILE_PKG = join(PROFILE_DIR, 'package.json')
const PROFILE_WS = join(PROFILE_DIR, 'pnpm-workspace.yaml')
const PROFILE_PATCH = join(PROFILE_DIR, 'cordis.patch.yml')
const PLUGINS_CONFIG_KEY = 'dsh-plugins-config.json'

/** 收集固定 4 个快照文件（缺失 → null）；plugin config 动态枚举为 JSON。 */
export async function collectLocalFiles(dshHome: string): Promise<FileMap> {
  const files: FileMap = {
    'dsh-settings.yaml': await readMaybe(join(dshHome, SETTINGS_FILE)),
    'dsh-cordis-patch.yml': await readMaybe(join(dshHome, PATCH_FILE)),
    'dsh-profile.json': await collectProfile(dshHome),
    [PLUGINS_CONFIG_KEY]: await collectPluginsConfig(dshHome),
  }
  return files
}

async function readMaybe(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** profiles/web 三文件原文；目录缺失 → null；package.json 存在但解析失败 → 抛错。 */
async function collectProfile(dshHome: string): Promise<string | null> {
  const pkg = await readMaybe(join(dshHome, PROFILE_PKG))
  if (pkg === null) return null
  JSON.parse(pkg) // 损坏即抛错（同步暂停，由状态错误提示）
  const ws = (await readMaybe(join(dshHome, PROFILE_WS))) ?? ''
  const patch = (await readMaybe(join(dshHome, PROFILE_PATCH))) ?? ''
  return extractProfile(stripLocalDeps(pkg), ws, patch)
}

/** spec 是否为本地源（file:/link:/workspace:）。 */
function isLocalSource(spec: string): boolean {
  return LOCAL_SOURCE_PREFIXES.some((p) => spec.startsWith(p))
}

/**
 * 从 profile package.json 原文剥离本地源依赖（file:/link:/workspace:）：
 * 移除 dependencies 中对应条目，并从 dsh.profile.bundles 联动移除包名。
 * 无本地源时原样返回原文（hash 稳定，不触发多余同步）；devDependencies 不参与 bundle，不动。
 */
export function stripLocalDeps(packageJsonRaw: string): string {
  const pkg = JSON.parse(packageJsonRaw) as {
    dependencies?: Record<string, string>
    dsh?: { profile?: { bundles?: string[] } }
  }
  const deps = pkg.dependencies
  if (deps === undefined) return packageJsonRaw
  const entries = Object.entries(deps)
  const kept = entries.filter(([, spec]) => !isLocalSource(spec))
  if (kept.length === entries.length) return packageJsonRaw
  const strippedNames = new Set(entries.filter(([, spec]) => isLocalSource(spec)).map(([n]) => n))
  pkg.dependencies = Object.fromEntries(kept)
  if (pkg.dsh?.profile?.bundles !== undefined) {
    pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => !strippedNames.has(b))
  }
  return JSON.stringify(pkg, null, 2)
}

/** 枚举 plugins 各子目录 config.json + usage/config.json → 相对路径映射 JSON。 */
async function collectPluginsConfig(dshHome: string): Promise<string> {
  const out: Record<string, string> = {}
  const pluginsDir = join(dshHome, 'plugins')
  try {
    const entries = await readdir(pluginsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      // 排除插件自身：config.json 含 clientId/autoSync/passphrase，
      // 上传后会在另一台机器覆盖该机配置（口令仅本机保存）
      if (entry.name === PLUGIN_DIR) continue
      const cfg = join(pluginsDir, entry.name, 'config.json')
      const content = await readMaybe(cfg)
      if (content !== null) out[`plugins/${entry.name}/config.json`] = content
    }
  } catch {
    /* plugins 目录缺失：忽略 */
  }
  const usage = await readMaybe(join(dshHome, 'usage', 'config.json'))
  if (usage !== null) out['usage/config.json'] = usage
  return JSON.stringify(out)
}

/** 组装 dsh-profile.json 载荷。 */
export function extractProfile(
  packageJsonRaw: string,
  workspaceYamlRaw: string,
  profilePatchRaw: string,
): string {
  const bundle: ProfileBundle = {
    packageJson: packageJsonRaw,
    workspaceYaml: workspaceYamlRaw,
    profilePatch: profilePatchRaw,
  }
  return JSON.stringify(bundle)
}

/** 应用云端文件：先备份已存在文件 → 原子写或删除；plugins-config 展开为相对路径文件。 */
export async function applyRemoteFiles(
  dshHome: string,
  files: FileMap,
  backupDir: string,
): Promise<void> {
  await mkdir(backupDir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    if (name === META_FILENAME || name === ENC_FILENAME) continue
    if (name === PLUGINS_CONFIG_KEY) {
      await applyPluginsConfig(dshHome, content, backupDir)
      continue
    }
    await applyOne(
      join(dshHome, targetPathOf(name)),
      content,
      backupDir,
      backupNameOf(targetPathOf(name)),
    )
  }
}

/** 快照文件名 → $DSH_HOME 相对路径。 */
function targetPathOf(name: string): string {
  switch (name) {
    case 'dsh-settings.yaml':
      return SETTINGS_FILE
    case 'dsh-cordis-patch.yml':
      return PATCH_FILE
    case 'dsh-profile.json':
      return PROFILE_PKG
    default:
      throw new Error(`unknown snapshot file: ${name}`)
  }
}

async function applyOne(
  file: string,
  content: string | null,
  backupDir: string,
  backupName: string,
): Promise<void> {
  const existing = await readMaybe(file)
  if (content === null) {
    if (existing !== null) {
      await mkdir(backupDir, { recursive: true })
      await rename(file, join(backupDir, backupName))
    }
    return
  }
  if (existing !== null) {
    await mkdir(backupDir, { recursive: true })
    await rename(file, join(backupDir, backupName))
  }
  await atomicWrite(file, content)
}

/** 备份名 = 源文件相对 $DSH_HOME 的路径，分隔符统一替换为 `-`（避免同名冲突）。 */
function backupNameOf(rel: string): string {
  return rel.replace(/[\\/]/g, '-')
}

async function atomicWrite(file: string, content: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, content, 'utf8')
  await rename(tmp, file)
}

/** dsh-plugins-config.json → 逐个相对路径文件写回；拒绝路径穿越。 */
async function applyPluginsConfig(
  dshHome: string,
  content: string | null,
  backupDir: string,
): Promise<void> {
  if (content === null) return
  const map = splitPluginsConfig(content)
  // 与 collectPluginsConfig 的排除对称：云端残留/旧版本携带的自身 config.json
  // （含 clientId/passphrase）一律不写回，避免覆盖本机配置
  const selfConfig = normalize(join('plugins', PLUGIN_DIR, 'config.json'))
  for (const [rel, body] of Object.entries(map)) {
    if (rel === selfConfig) continue
    await applyOne(join(dshHome, rel), body, backupDir, backupNameOf(rel))
  }
}

/** 解析相对路径映射并做安全校验（必须 plugins/ 或 usage/ 开头、无 ..、无绝对路径）。 */
export function splitPluginsConfig(payload: string): Record<string, string> {
  const parsed: unknown = JSON.parse(payload)
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error('invalid plugins config payload')
  const out: Record<string, string> = {}
  for (const [rel, body] of Object.entries(parsed as Record<string, unknown>)) {
    const normalized = normalize(rel)
    if (
      typeof body !== 'string' ||
      normalized.startsWith('..') ||
      normalized.startsWith(sep) ||
      /^[A-Za-z]:/.test(normalized) ||
      !(normalized.startsWith('plugins' + sep) || normalized.startsWith('usage' + sep))
    ) {
      throw new Error(`unsafe plugins config path: ${rel}`)
    }
    out[normalized] = body
  }
  return out
}
