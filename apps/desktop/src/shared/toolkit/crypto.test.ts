import { describe, expect, it } from 'vitest'
import {
  aesDecrypt,
  aesEncrypt,
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  digest,
  generateRsaKeyPair,
  hexToBytes,
  rsaDecrypt,
  rsaEncrypt,
  rsaSign,
  rsaVerify
} from './crypto'

describe('AES-GCM', () => {
  it('加密后可解密还原原文', async () => {
    const cipher = await aesEncrypt('你好 Qizuo 🔐', '口令123', 256)
    expect(cipher).not.toContain('你好')
    expect(await aesDecrypt(cipher, '口令123')).toBe('你好 Qizuo 🔐')
  })

  it('密码错误时解密失败', async () => {
    const cipher = await aesEncrypt('secret', 'right', 256)
    await expect(aesDecrypt(cipher, 'wrong')).rejects.toThrow(/解密失败/)
  })

  it('128 位密钥同样可往返', async () => {
    const cipher = await aesEncrypt('data', 'pw', 128)
    expect(await aesDecrypt(cipher, 'pw')).toBe('data')
  })

  it('非 QZ1 格式的密文被拒绝', async () => {
    await expect(aesDecrypt(bytesToBase64(new Uint8Array([1, 2, 3, 4])), 'pw')).rejects.toThrow(
      /格式不正确/
    )
  })
})

describe('RSA-OAEP', () => {
  it('生成密钥对 → 公钥加密 → 私钥解密', async () => {
    const pair = await generateRsaKeyPair(2048)
    expect(pair.publicKey).toContain('BEGIN PUBLIC KEY')
    expect(pair.privateKey).toContain('BEGIN PRIVATE KEY')
    const cipher = await rsaEncrypt('机密内容', pair.publicKey)
    expect(await rsaDecrypt(cipher, pair.privateKey)).toBe('机密内容')
  })

  it('签名可被公钥验证，改内容则验签失败', async () => {
    const pair = await generateRsaKeyPair(2048)
    const signature = await rsaSign('原始内容', pair.privateKey)
    expect(await rsaVerify('原始内容', signature, pair.publicKey)).toBe(true)
    expect(await rsaVerify('被篡改', signature, pair.publicKey)).toBe(false)
  })
})

describe('摘要与编码', () => {
  it('SHA-256 结果与已知值一致', async () => {
    expect(await digest('abc', 'SHA-256')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  it('Base64 与 Hex 互转', () => {
    const bytes = new Uint8Array([0, 1, 127, 255])
    const b64 = bytesToBase64(bytes)
    expect(Array.from(base64ToBytes(b64))).toEqual([0, 1, 127, 255])
    const hex = bytesToHex(bytes)
    expect(hex).toBe('00017fff')
    expect(Array.from(hexToBytes(hex))).toEqual([0, 1, 127, 255])
  })
})
