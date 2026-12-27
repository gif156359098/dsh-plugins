import {
  compareSemver,
  formatSemver,
  isCompatibleFastsh,
  parseReleaseTag,
  parseSemver,
  type Semver,
} from './semver.js'

export const FASTSH_REPO = 'QwinkleTee/fastsh'
export const FASTSH_X64_ASSET = 'fastsh-windows-x86_64.exe'
export const RELEASES_API = `https://api.github.com/repos/${FASTSH_REPO}/releases?per_page=50`

export interface GithubAsset {
  name: string
  size: number
  digest: string | null
  downloadUrl: string
}

export interface GithubRelease {
  tag: string
  version: Semver
  prerelease: boolean
  draft: boolean
  publishedAt: string
  assets: GithubAsset[]
}

export interface CompatibleRelease {
  version: string
  tag: string
  publishedAt: string
  assetName: string
  assetUrl: string
  size: number
  sha256: string | null
}

export interface ReleaseSelection {
  latestCompatible: CompatibleRelease | null
  compatibleReleases: CompatibleRelease[]
  latestStableAny: string | null
  requiresPluginUpgrade: boolean
}

function digestSha(digest: unknown): string | null {
  if (typeof digest !== 'string') return null
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim())
  return match === null ? null : match[1].toLowerCase()
}

/** 解析 GitHub releases 响应；丢弃格式不符的条目。 */
export function parseReleases(payload: unknown): GithubRelease[] {
  if (!Array.isArray(payload)) return []
  const releases: GithubRelease[] = []
  for (const item of payload) {
    if (item === null || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    if (typeof raw.tag_name !== 'string') continue
    const parsed = parseReleaseTag(raw.tag_name)
    if (parsed === undefined) continue
    const assets: GithubAsset[] = []
    if (Array.isArray(raw.assets)) {
      for (const asset of raw.assets) {
        if (asset === null || typeof asset !== 'object') continue
        const a = asset as Record<string, unknown>
        if (typeof a.name !== 'string' || typeof a.browser_download_url !== 'string') continue
        assets.push({
          name: a.name,
          size: typeof a.size === 'number' ? a.size : 0,
          digest: digestSha(a.digest),
          downloadUrl: a.browser_download_url,
        })
      }
    }
    releases.push({
      tag: raw.tag_name,
      version: parsed.version,
      prerelease: parsed.prerelease || raw.prerelease === true,
      draft: raw.draft === true,
      publishedAt: typeof raw.published_at === 'string' ? raw.published_at : '',
      assets,
    })
  }
  return releases
}

/** 选出 >= 2.0.1 < 3.0.0 的稳定版列表与其中最高版；更高稳定版超出兼容范围时标记需要升级插件。 */
export function selectLatestCompatible(releases: readonly GithubRelease[]): ReleaseSelection {
  const stable = releases.filter((release) => !release.draft && !release.prerelease)
  let latestStable: GithubRelease | undefined
  const compatibleReleases: CompatibleRelease[] = []
  for (const release of stable) {
    if (latestStable === undefined || compareSemver(release.version, latestStable.version) > 0) {
      latestStable = release
    }
    if (!isCompatibleFastsh(release.version)) continue
    const asset = release.assets.find((entry) => entry.name === FASTSH_X64_ASSET)
    if (asset === undefined) continue
    compatibleReleases.push({
      version: formatSemver(release.version),
      tag: release.tag,
      publishedAt: release.publishedAt,
      assetName: asset.name,
      assetUrl: asset.downloadUrl,
      size: asset.size,
      sha256: asset.digest,
    })
  }
  compatibleReleases.sort((a, b) =>
    compareSemver(parseSemver(b.version) ?? [0, 0, 0], parseSemver(a.version) ?? [0, 0, 0]),
  )
  const latestCompatible = compatibleReleases[0] ?? null
  const latestStableAny = latestStable === undefined ? null : formatSemver(latestStable.version)
  const requiresPluginUpgrade =
    latestStable !== undefined && latestStable.version[0] >= 3 && latestCompatible !== null
  return { latestCompatible, compatibleReleases, latestStableAny, requiresPluginUpgrade }
}

/** 解析 SHA256SUMS.txt：每行 `<64位hex>  <文件名>`。 */
export function parseChecksumFile(text: string, assetName: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(line.trim())
    if (match !== null && match[2].trim() === assetName) return match[1].toLowerCase()
  }
  return null
}
