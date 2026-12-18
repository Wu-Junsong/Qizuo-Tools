/**
 * 纯密码学工具（Web Crypto）。渲染层使用，主进程不参与。
 * 所有对称/非对称运算都在浏览器原生 crypto.subtle 中完成，密钥不出本机。
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export type AesKeyBits = 128 | 256
export type DigestAlgo = 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512'
export type RsaBits = 2048 | 4096

const AES_MAGIC = 'QZ1'
const AES_SALT_LEN = 16
const AES_IV_LEN = 12
const PBKDF2_ITERATIONS = 210_000
const PBKDF2_HASH = 'SHA-256'

export interface RsaKeyPair {
  id: string
  label: string
  publicKey: string
  privateKey: string
  bits: RsaBits
  createdAt: number
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const normalized = b64.replace(/\s+/g, '')
  const binary = atob(normalized)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '')
  if (clean.length % 2 !== 0) throw new Error('十六进制长度必须为偶数')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function requireSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('当前环境不支持 Web Crypto（需要安全上下文）')
  return subtle
}

/* ---------------------------------- AES ---------------------------------- */

async function deriveAesKey(
  password: string,
  salt: Uint8Array,
  bits: AesKeyBits,
  usage: KeyUsage
): Promise<CryptoKey> {
  const subtle = requireSubtle()
  const base = await subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: PBKDF2_ITERATIONS, hash: PBKDF2_HASH },
    base,
    { name: 'AES-GCM', length: bits },
    false,
    [usage]
  )
}

/** AES-256-GCM + PBKDF2 口令派生；输出 Base64（QZ1 格式：魔数+salt+iv+密文） */
export async function aesEncrypt(
  plain: string,
  password: string,
  bits: AesKeyBits = 256
): Promise<string> {
  if (!password) throw new Error('请输入密码')
  const subtle = requireSubtle()
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(AES_SALT_LEN))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(AES_IV_LEN))
  const key = await deriveAesKey(password, salt, bits, 'encrypt')
  const cipher = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(AES_MAGIC) },
      key,
      encoder.encode(plain)
    )
  )
  const magic = encoder.encode(AES_MAGIC)
  const out = new Uint8Array(magic.length + salt.length + iv.length + cipher.length)
  out.set(magic, 0)
  out.set(salt, magic.length)
  out.set(iv, magic.length + salt.length)
  out.set(cipher, magic.length + salt.length + iv.length)
  return bytesToBase64(out)
}

export async function aesDecrypt(payload: string, password: string): Promise<string> {
  if (!password) throw new Error('请输入密码')
  const subtle = requireSubtle()
  const bytes = base64ToBytes(payload.trim())
  const magicLen = AES_MAGIC.length
  if (bytes.length < magicLen + AES_SALT_LEN + AES_IV_LEN + 1) throw new Error('密文格式不正确')
  const magic = decoder.decode(bytes.subarray(0, magicLen))
  if (magic !== AES_MAGIC) throw new Error('密文格式不正确（非 QZ1 格式）')
  const salt = bytes.subarray(magicLen, magicLen + AES_SALT_LEN)
  const iv = bytes.subarray(magicLen + AES_SALT_LEN, magicLen + AES_SALT_LEN + AES_IV_LEN)
  const cipher = bytes.subarray(magicLen + AES_SALT_LEN + AES_IV_LEN)
  // 密钥长度尝试：先 256 再 128（两者派生结果不同，逐个尝试）
  for (const bits of [256, 128] as AesKeyBits[]) {
    try {
      const key = await deriveAesKey(password, salt, bits, 'decrypt')
      const plain = await subtle.decrypt(
        { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(AES_MAGIC) },
        key,
        cipher as BufferSource
      )
      return decoder.decode(plain)
    } catch {
      // 继续尝试下一种密钥长度
    }
  }
  throw new Error('解密失败：密码不正确或数据已损坏')
}

/* ---------------------------------- RSA ---------------------------------- */

function toPem(label: string, der: ArrayBuffer): string {
  const body = bytesToBase64(new Uint8Array(der)).replace(/(.{64})/g, '$1\n')
  return `-----BEGIN ${label}-----\n${body}${body.endsWith('\n') ? '' : '\n'}-----END ${label}-----\n`
}

function fromPem(pem: string): Uint8Array<ArrayBuffer> {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '')
  if (!body) throw new Error('密钥内容为空')
  return base64ToBytes(body)
}

export async function generateRsaKeyPair(bits: RsaBits = 2048): Promise<RsaKeyPair> {
  const subtle = requireSubtle()
  const pair = await subtle.generateKey(
    {
      name: 'RSA-OAEP',
      modulusLength: bits,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256'
    },
    true,
    ['encrypt', 'decrypt']
  )
  const publicKey = toPem('PUBLIC KEY', await subtle.exportKey('spki', pair.publicKey))
  const privateKey = toPem('PRIVATE KEY', await subtle.exportKey('pkcs8', pair.privateKey))
  return {
    id: `rsa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    label: `${bits} 位密钥 ${new Date().toLocaleString('zh-CN')}`,
    publicKey,
    privateKey,
    bits,
    createdAt: Date.now()
  }
}

async function importPublicKey(pem: string, usage: KeyUsage): Promise<CryptoKey> {
  const subtle = requireSubtle()
  return subtle.importKey(
    'spki',
    fromPem(pem) as BufferSource,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    [usage]
  )
}

async function importPrivateKey(pem: string, usage: KeyUsage): Promise<CryptoKey> {
  const subtle = requireSubtle()
  return subtle.importKey(
    'pkcs8',
    fromPem(pem) as BufferSource,
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    [usage]
  )
}

export async function rsaEncrypt(plain: string, publicKeyPem: string): Promise<string> {
  const subtle = requireSubtle()
  const key = await importPublicKey(publicKeyPem, 'encrypt')
  const cipher = await subtle.encrypt({ name: 'RSA-OAEP' }, key, encoder.encode(plain))
  return bytesToBase64(new Uint8Array(cipher))
}

export async function rsaDecrypt(payload: string, privateKeyPem: string): Promise<string> {
  const subtle = requireSubtle()
  const key = await importPrivateKey(privateKeyPem, 'decrypt')
  const plain = await subtle.decrypt({ name: 'RSA-OAEP' }, key, base64ToBytes(payload.trim()))
  return decoder.decode(plain)
}

export async function rsaSign(plain: string, privateKeyPem: string): Promise<string> {
  const subtle = requireSubtle()
  const key = await subtle.importKey(
    'pkcs8',
    fromPem(privateKeyPem) as BufferSource,
    { name: 'RSA-PSS', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, key, encoder.encode(plain))
  return bytesToBase64(new Uint8Array(signature))
}

export async function rsaVerify(
  plain: string,
  signatureB64: string,
  publicKeyPem: string
): Promise<boolean> {
  const subtle = requireSubtle()
  const key = await subtle.importKey(
    'spki',
    fromPem(publicKeyPem) as BufferSource,
    { name: 'RSA-PSS', hash: 'SHA-256' },
    false,
    ['verify']
  )
  return subtle.verify(
    { name: 'RSA-PSS', saltLength: 32 },
    key,
    base64ToBytes(signatureB64.trim()) as BufferSource,
    encoder.encode(plain)
  )
}

/* --------------------------------- 摘要 ---------------------------------- */

export async function digest(text: string, algo: DigestAlgo): Promise<string> {
  const subtle = requireSubtle()
  const hash = await subtle.digest(algo, encoder.encode(text))
  return bytesToHex(new Uint8Array(hash))
}

/** HMAC-SHA256（用于校验口令/消息完整性） */
export async function hmacSha256(text: string, secret: string): Promise<string> {
  const subtle = requireSubtle()
  const key = await subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const mac = await subtle.sign('HMAC', key, encoder.encode(text))
  return bytesToHex(new Uint8Array(mac))
}
