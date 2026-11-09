import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { normalizeData, type QuickPhrasesData } from './data.js'

/**
 * config.json 的读写实现：
 * - 原子写：先写同目录临时文件再 rename，避免半截文件；
 * - 损坏备份：JSON 解析失败时把原文件改名 config.json.bak-<timestamp> 再以空库启动；
 * - 写盘串行队列由调用方（host index）维护，本类只提供单次 save。
 */
export class ConfigStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<QuickPhrasesData> {
    let text = ''
    try {
      text = await readFile(this.filePath, 'utf8')
    } catch {
      return normalizeData(undefined)
    }
    try {
      return normalizeData(JSON.parse(text))
    } catch {
      // 损坏备份：只改名、不删除，用户还能手工找回。
      await rename(this.filePath, `${this.filePath}.bak-${Date.now()}`).catch(() => undefined)
      return normalizeData(undefined)
    }
  }

  async save(data: QuickPhrasesData): Promise<boolean> {
    const tmp = `${this.filePath}.tmp-${process.pid}`
    try {
      await mkdir(dirname(this.filePath), { recursive: true })
      await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8')
      await rename(tmp, this.filePath)
      return true
    } catch {
      return false
    }
  }
}
