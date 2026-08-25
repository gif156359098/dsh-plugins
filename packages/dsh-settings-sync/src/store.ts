import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** 读 JSON；文件缺失或解析失败返回 fallback（配置损坏不阻塞插件）。 */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'))
    return parsed as T
  } catch {
    return fallback
  }
}

/** 原子写 JSON（tmp + rename），目标目录不存在时创建。 */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8')
  await rename(tmp, file)
}

/** 删除文件；不存在时静默成功。 */
export async function removeFile(file: string): Promise<void> {
  try {
    await unlink(file)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
}
