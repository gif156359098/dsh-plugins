import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt as scryptCb,
  timingSafeEqual,
  type ScryptOptions,
} from 'node:crypto'
import { promisify } from 'node:util'

// @types/node 22 对重载函数 scrypt 经 promisify 推断为 3 参数且 TResult=unknown，显式标注真实签名
const scrypt = promisify(scryptCb) as unknown as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>

export interface EncryptedBlob {
  v: 1
  kdf: 'scrypt'
  salt: string
  iv: string
  tag: string
  ct: string
}

const SALT_BYTES = 16
const IV_BYTES = 12
const KEY_BYTES = 32
const SCRYPT_N = 2 ** 15
const SCRYPT_R = 8
const SCRYPT_P = 1

async function deriveKey(passphrase: string, salt: Buffer): Promise<Buffer> {
  // OpenSSL 3 默认 maxmem 32MiB，N=2^15/r=8 需 128*N*r=32MiB 恰好触顶，显式放宽至 64MiB
  return (await scrypt(passphrase, salt, KEY_BYTES, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  })) as Buffer
}

function isBlob(value: unknown): value is EncryptedBlob {
  if (typeof value !== 'object' || value === null) return false
  const b = value as Record<string, unknown>
  return (
    b.v === 1 &&
    b.kdf === 'scrypt' &&
    typeof b.salt === 'string' &&
    typeof b.iv === 'string' &&
    typeof b.tag === 'string' &&
    typeof b.ct === 'string'
  )
}

/** 口令 → scrypt 派生密钥 → AES-256-GCM 加密，输出 base64 载荷。 */
export async function encryptBlob(passphrase: string, data: string): Promise<EncryptedBlob> {
  const salt = randomBytes(SALT_BYTES)
  const key = await deriveKey(passphrase, salt)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    v: 1,
    kdf: 'scrypt',
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: ct.toString('base64'),
  }
}

/** 解密；口令错误或格式不符一律抛错。 */
export async function decryptBlob(passphrase: string, blob: unknown): Promise<string> {
  if (!isBlob(blob)) throw new Error('invalid encrypted blob')
  const key = await deriveKey(passphrase, Buffer.from(blob.salt, 'base64'))
  const iv = Buffer.from(blob.iv, 'base64')
  const tag = Buffer.from(blob.tag, 'base64')
  const ct = Buffer.from(blob.ct, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  // GCM 认证失败（口令错误）在 final() 时抛错
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8')
}

/** 常量时间比较（供口令确认场景，v1 未用，保留）。 */
export function blobsEqual(a: EncryptedBlob, b: EncryptedBlob): boolean {
  return timingSafeEqual(Buffer.from(a.ct, 'base64'), Buffer.from(b.ct, 'base64'))
}
