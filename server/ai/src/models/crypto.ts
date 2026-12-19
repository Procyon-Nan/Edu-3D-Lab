import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { AiError } from '../errors'

const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

export interface EncryptedApiKey {
  ciphertext: string
  iv: string
  tag: string
}

function configError(message: string): AiError {
  return new AiError(500, 'CONFIG_ERROR', message)
}

export function parseEncryptionKey(encoded: string): Buffer {
  if (typeof encoded !== 'string' || encoded.length === 0) {
    throw configError('AI_ENCRYPTION_KEY 必须是 32 字节 Base64 字符串')
  }
  const key = Buffer.from(encoded, 'base64')
  if (key.length !== KEY_BYTES || key.toString('base64') !== encoded) {
    throw configError('AI_ENCRYPTION_KEY 必须是 32 字节 Base64 字符串')
  }
  return key
}

export function encryptApiKey(plain: string, encryptionKey: string): EncryptedApiKey {
  if (typeof plain !== 'string' || plain.length === 0) {
    throw new AiError(422, 'VALIDATION_ERROR', 'apiKey 不能为空', { field: 'apiKey' })
  }
  const key = parseEncryptionKey(encryptionKey)
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  }
}

export function decryptApiKey(
  encrypted: EncryptedApiKey,
  encryptionKey: string,
): string {
  const key = parseEncryptionKey(encryptionKey)
  const iv = Buffer.from(encrypted.iv, 'base64')
  const tag = Buffer.from(encrypted.tag, 'base64')
  const ciphertext = Buffer.from(encrypted.ciphertext, 'base64')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
    throw configError('模型供应商密钥密文格式无效')
  }
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
  } catch {
    throw configError('模型供应商密钥解密失败')
  }
}
