/** 插件数据目录名（相对 $DSH_HOME/plugins/）。 */
export const PLUGIN_DIR = 'dsh-settings-sync'
/** 本地源 spec 协议前缀：指向开发者本机路径/workspace，跨机不可达，同步时剥离/跳过。 */
export const LOCAL_SOURCE_PREFIXES = ['file:', 'link:', 'workspace:']
/** Gist 识别标记（description 精确匹配）。 */
export const GIST_DESCRIPTION = 'DSH Settings Sync Backup'
export const META_FILENAME = 'dsh-sync-meta.json'
export const ENC_FILENAME = 'dsh-backup.enc'
/** 明文模式下的 4 个数据快照文件（加密模式合并进 ENC_FILENAME）。 */
export const DATA_FILES = [
  'dsh-settings.yaml',
  'dsh-cordis-patch.yml',
  'dsh-profile.json',
  'dsh-plugins-config.json',
] as const
export const SCHEMA_VERSION = 1

/** 插件自管配置（config.json）。 */
export interface PluginConfig {
  autoSync: boolean
  encryption: { enabled: boolean; passphrase: string | null }
  clientId: string
}

/** 同步运行时状态（state.json）。 */
export interface SyncState {
  machineId: string
  gistId: string | null
  /** 上次同步成功的文件 hash 集合（三方对比基线），null = 从未同步。 */
  baseline: Record<string, string> | null
  lastSyncAt: string | null
  lastRemoteAt: string | null
  conflict: { localAt: string; remoteAt: string } | null
}

/** Gist meta 文件（恒明文）。 */
export interface SyncMeta {
  schemaVersion: number
  machineId: string
  updatedAt: string
  encrypted: boolean
  /** 文件名 → sha256（加密模式仅含 ENC_FILENAME）。 */
  files: Record<string, string>
}

/** dsh-profile.json 载荷：profiles/web 三个文件的原文。 */
export interface ProfileBundle {
  packageJson: string
  workspaceYaml: string
  profilePatch: string
}

/** 文件名 → 内容；null = 文件不存在/已删除。 */
export type FileMap = Record<string, string | null>
