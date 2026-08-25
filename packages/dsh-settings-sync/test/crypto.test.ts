import { describe, expect, it } from 'vitest'
import { decryptBlob, encryptBlob } from '../src/crypto.js'

describe('crypto', () => {
  it('加密 → 解密 往返还原原文', async () => {
    const data = JSON.stringify({ files: { a: 'hello', b: '世界' } })
    const blob = await encryptBlob('口令123', data)
    expect(blob.v).toBe(1)
    expect(blob.kdf).toBe('scrypt')
    expect(await decryptBlob('口令123', blob)).toBe(data)
  })
  it('相同明文不同 salt → 密文不同（随机性）', async () => {
    const a = await encryptBlob('p', 'same')
    const b = await encryptBlob('p', 'same')
    expect(a.salt).not.toBe(b.salt)
    expect(a.ct).not.toBe(b.ct)
  })
  it('错误口令 → 抛错（不返回垃圾数据）', async () => {
    const blob = await encryptBlob('right', 'secret')
    await expect(decryptBlob('wrong', blob)).rejects.toThrow()
  })
  it('格式不符（缺字段/版本不符）→ 抛错', async () => {
    await expect(
      decryptBlob('p', { v: 99, kdf: 'scrypt', salt: 'x', iv: 'x', tag: 'x', ct: 'x' }),
    ).rejects.toThrow()
    await expect(decryptBlob('p', null as never)).rejects.toThrow()
  })
})
