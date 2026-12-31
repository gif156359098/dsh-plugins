// 构建期下载并校验内置 FastSH：pin 版本 + SHA-256；二进制不入 git。
// 缓存放在系统 TMP（按 sha256 命名），校验通过后才写入 vendor/fastsh/win32-x64/。
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  createWriteStream,
} from 'node:fs'
import { copyFile, mkdir, open, rm } from 'node:fs/promises'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

export const PIN = Object.freeze({
  version: '2.0.3',
  tag: 'v2.0.3',
  repo: 'QwinkleTee/fastsh',
  asset: 'fastsh-windows-x86_64.exe',
  sha256: '3623fb92307a8c8a8ccd74666a30551531201717bc58008f7e88824d9c90a809',
  size: 21085184,
  license: 'MIT',
  assetUrl:
    'https://github.com/QwinkleTee/fastsh/releases/download/v2.0.3/fastsh-windows-x86_64.exe',
  licenseUrl: 'https://raw.githubusercontent.com/QwinkleTee/fastsh/v2.0.3/LICENSE',
  thirdPartyUrl:
    'https://github.com/QwinkleTee/fastsh/releases/download/v2.0.3/THIRD_PARTY_LICENSES.txt',
  maxBytes: 64 * 1024 * 1024,
  timeoutMs: 600_000,
})

export const VENDOR_DIR = join(ROOT, 'vendor', 'fastsh', 'win32-x64')

function cacheDir() {
  const dir = join(os.tmpdir(), 'dsh-fastsh-vendor-cache')
  mkdirSync(dir, { recursive: true })
  return dir
}

async function sha256File(file) {
  const hash = createHash('sha256')
  const handle = await open(file, 'r')
  try {
    const buffer = Buffer.allocUnsafe(1024 * 1024)
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await handle.close()
  }
  return hash.digest('hex')
}

async function downloadVerified(url, dest, options) {
  const { expectedSha, expectedSize, maxBytes = PIN.maxBytes } = options
  const tmp = dest + '.tmp-' + process.pid + '-' + Date.now()
  await mkdir(dirname(dest), { recursive: true })
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(PIN.timeoutMs),
      headers: { 'user-agent': 'dsh-fastsh-build' },
    })
    if (!res.ok || res.body === null) {
      throw new Error(`GET ${url} failed: HTTP ${res.status}`)
    }
    const hash = createHash('sha256')
    let size = 0
    const out = createWriteStream(tmp)
    const streamFailure = new Promise((_, reject) => {
      out.on('error', (error) => reject(error))
    })
    const reader = res.body.getReader()
    try {
      for (;;) {
        const { done, value } = await Promise.race([reader.read(), streamFailure])
        if (done) break
        const buf = Buffer.from(value)
        size += buf.byteLength
        if (size > maxBytes) throw new Error(`download exceeds ${maxBytes} bytes: ${url}`)
        hash.update(buf)
        if (!out.write(buf)) {
          await Promise.race([new Promise((r) => out.once('drain', r)), streamFailure])
        }
      }
      await Promise.race([
        new Promise((r, j) => out.end((err) => (err ? j(err) : r(undefined)))),
        streamFailure,
      ])
    } catch (error) {
      out.destroy()
      throw error
    }
    const digest = hash.digest('hex')
    if (expectedSha !== undefined && digest !== expectedSha) {
      throw new Error(
        `sha256 mismatch for ${url}: expected ${expectedSha}, got ${digest} (${size} bytes)`,
      )
    }
    if (expectedSize !== undefined && size !== expectedSize) {
      throw new Error(`size mismatch for ${url}: expected ${expectedSize}, got ${size}`)
    }
    await rm(dest, { force: true })
    renameSync(tmp, dest)
    return { sha256: digest, size }
  } catch (error) {
    rmSync(tmp, { force: true })
    throw error
  }
}

async function ensureCached(name, url, options) {
  const dest = join(cacheDir(), name)
  if (existsSync(dest)) {
    try {
      if (options.expectedSize === undefined || statSync(dest).size === options.expectedSize) {
        if (options.expectedSha === undefined) return dest
        if ((await sha256File(dest)) === options.expectedSha) return dest
      }
    } catch {
      // 缓存损坏时重新下载
    }
    rmSync(dest, { force: true })
  }
  await downloadVerified(url, dest, options)
  return dest
}

async function copyVerified(source, target, expectedSha) {
  if (existsSync(target)) {
    try {
      const same = expectedSha === undefined || (await sha256File(target)) === expectedSha
      if (same && statSync(target).size === statSync(source).size) return false
    } catch {
      // 重新拷贝
    }
  }
  const tmp = target + '.tmp-' + process.pid
  await copyFile(source, tmp)
  if (expectedSha !== undefined) {
    const digest = await sha256File(tmp)
    if (digest !== expectedSha) {
      rmSync(tmp, { force: true })
      throw new Error(`copied vendor file failed sha256 check: ${target}`)
    }
  }
  rmSync(target, { force: true })
  renameSync(tmp, target)
  return true
}

export function bundledVersionInfo() {
  return {
    version: PIN.version,
    tag: PIN.tag,
    repo: PIN.repo,
    asset: PIN.asset,
    sha256: PIN.sha256,
    size: PIN.size,
    source: PIN.assetUrl,
    license: PIN.license,
    licenseFile: 'LICENSE',
    thirdPartyLicenses: 'THIRD_PARTY_LICENSES.txt',
  }
}

export async function ensureFastshVendor(options = {}) {
  const { force = false, log = console.log } = options
  const exePath = join(VENDOR_DIR, 'fastsh.exe')
  const versionPath = join(VENDOR_DIR, 'VERSION.json')
  const licensePath = join(VENDOR_DIR, 'LICENSE')
  const thirdPartyPath = join(VENDOR_DIR, 'THIRD_PARTY_LICENSES.txt')
  const expected = bundledVersionInfo()
  if (
    !force &&
    existsSync(exePath) &&
    existsSync(versionPath) &&
    existsSync(licensePath) &&
    existsSync(thirdPartyPath)
  ) {
    try {
      const current = JSON.parse(readFileSync(versionPath, 'utf8'))
      const sizeOk = statSync(exePath).size === PIN.size
      if (sizeOk && current.version === expected.version && current.sha256 === expected.sha256) {
        return { ...expected, exePath, cached: true }
      }
    } catch {
      // 重新生成
    }
  }
  log(`[dsh-fastsh] fetching FastSH ${PIN.version} (${PIN.asset})...`)
  const exeCache = await ensureCached(`fastsh-${PIN.version}-${PIN.asset}`, PIN.assetUrl, {
    expectedSha: PIN.sha256,
    expectedSize: PIN.size,
  })
  const licenseCache = await ensureCached(`fastsh-${PIN.version}-LICENSE.txt`, PIN.licenseUrl, {})
  const thirdPartyCache = await ensureCached(
    `fastsh-${PIN.version}-THIRD_PARTY_LICENSES.txt`,
    PIN.thirdPartyUrl,
    {},
  )
  mkdirSync(VENDOR_DIR, { recursive: true })
  await copyVerified(exeCache, exePath, PIN.sha256)
  await copyVerified(licenseCache, licensePath, undefined)
  await copyVerified(thirdPartyCache, thirdPartyPath, undefined)
  const versionJson = JSON.stringify(expected, null, 2) + '\n'
  let previous = ''
  try {
    previous = readFileSync(versionPath, 'utf8')
  } catch {
    previous = ''
  }
  if (previous !== versionJson) {
    const tmp = versionPath + '.tmp-' + process.pid
    writeFileSync(tmp, versionJson, 'utf8')
    renameSync(tmp, versionPath)
  }
  log(
    `[dsh-fastsh] FastSH ${PIN.version} verified (sha256 ${PIN.sha256.slice(0, 12)}...) -> ${VENDOR_DIR}`,
  )
  return { ...expected, exePath, cached: false }
}

if (
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  await ensureFastshVendor({ force: process.argv.includes('--force') })
}
