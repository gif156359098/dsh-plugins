// 封面壁纸下载器（2026-08-27）：必应每日壁纸 → 插件数据目录缓存。
// 壳（dsh-desktop-shell 的 splash_wallpaper 命令）只读缓存文件展示，不感知开关；
// 本模块负责：开关关闭时删缓存、今日已下载跳过、后台下载 + 原子写 + meta。
// 任何失败 console.warn 并保留旧缓存（下次触发重试），绝不抛错影响插件运行。
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const WALLPAPER_FILE = 'splash-wallpaper.jpg'
export const META_FILE = 'splash-meta.json'

/** 必应 HPImageArchive 接口（每日一张，无需 key）。 */
const ARCHIVE_URL = 'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1'
const BING_BASE = 'https://cn.bing.com'

export interface SplashMeta {
  date: string
  url: string
  copyright: string
}

/** 本地时区日期 YYYY-MM-DD（"每天一张"语义；避免 UTC 跨天 8 小时偏差）。 */
export function today(): string {
  const d = new Date()
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** API 返回的 images[0].url 可能是相对路径（/th?id=...）——相对则拼全 URL。 */
export function resolveImageUrl(raw: string): string {
  return new URL(raw, BING_BASE).href
}

async function readMeta(dir: string): Promise<SplashMeta | null> {
  try {
    const text = await readFile(join(dir, META_FILE), 'utf8')
    const parsed = JSON.parse(text) as Partial<SplashMeta>
    if (typeof parsed.date === 'string' && typeof parsed.url === 'string') {
      return parsed as SplashMeta
    }
    return null
  } catch {
    return null
  }
}

/** 模块级 in-flight 标志：apply / 每日定时 / 配置变更并发调用时只跑一次下载。 */
let inFlight = false

/**
 * 后台下载最新必应壁纸（幂等，不抛错）：
 * - enabled=false → 删除缓存（下次启动纯色）；
 * - meta.date === today() → 跳过（已最新）；
 * - 其余 → HPImageArchive → images[0].url → 下载 JPEG → 原子写（.tmp + rename）→ meta。
 * 失败 console.warn 并保留旧缓存；下一次触发时重试。
 */
export async function ensureSplashWallpaper(
  dir: string,
  enabled: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!enabled) {
    await rm(join(dir, WALLPAPER_FILE), { force: true }).catch(() => {})
    await rm(join(dir, META_FILE), { force: true }).catch(() => {})
    return
  }
  if (inFlight) return
  inFlight = true
  try {
    const meta = await readMeta(dir)
    if (meta && meta.date === today()) return
    const res = await fetchImpl(ARCHIVE_URL)
    if (!res.ok) throw new Error(`HPImageArchive HTTP ${res.status}`)
    const data = (await res.json()) as { images?: { url?: string; copyright?: string }[] }
    const rawUrl = data.images?.[0]?.url
    if (!rawUrl) throw new Error('HPImageArchive 无 images[0].url')
    const imageUrl = resolveImageUrl(rawUrl)
    const imgRes = await fetchImpl(imageUrl)
    if (!imgRes.ok) throw new Error(`壁纸下载 HTTP ${imgRes.status}`)
    const bytes = Buffer.from(await imgRes.arrayBuffer())
    await mkdir(dir, { recursive: true })
    const tmp = join(dir, WALLPAPER_FILE + '.tmp')
    await writeFile(tmp, bytes)
    await rename(tmp, join(dir, WALLPAPER_FILE))
    const nextMeta: SplashMeta = {
      date: today(),
      url: imageUrl,
      copyright: data.images?.[0]?.copyright ?? '',
    }
    await writeFile(join(dir, META_FILE), JSON.stringify(nextMeta, null, 2) + '\n', 'utf8')
  } catch (e) {
    console.warn(`[dsh-desktop] 必应壁纸更新失败（保留旧缓存）: ${String(e)}`)
  } finally {
    inFlight = false
  }
}
