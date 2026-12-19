import { createHash } from 'node:crypto'
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import type { Id } from '@edu/contracts'
import type { StorageConfig } from '../config.js'
import type {
  ObjectHead,
  ObjectStorage,
  PutObjectInput,
  S3ObjectStorage,
  StoredObject,
  StoredObjectBody,
} from './types.js'

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

function encodeKeySegment(segment: string): string {
  if (segment.length === 0) {
    throw new Error('对象存储键片段不能为空')
  }
  return encodeURIComponent(segment)
}

export function tenantObjectKey(tenantId: Id, ...segments: string[]): string {
  return ['tenants', encodeKeySegment(tenantId), ...segments.map(encodeKeySegment)].join('/')
}

export function platformObjectKey(...segments: string[]): string {
  return ['platform', ...segments.map(encodeKeySegment)].join('/')
}

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const metadata = (error as { $metadata?: { httpStatusCode?: number } }).$metadata
  if (metadata?.httpStatusCode === 404) return true
  const name = (error as { name?: string }).name
  return name === 'NotFound' || name === 'NoSuchKey'
}

export function createS3ObjectStorage(config: StorageConfig): S3ObjectStorage {
  const client = new S3Client({
    region: config.region,
    endpoint: config.endpoint,
    forcePathStyle: config.forcePathStyle,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  })

  const storage: ObjectStorage = {
    async putObject(input: PutObjectInput): Promise<StoredObject> {
      const digest = sha256Hex(input.body)
      await client.send(new PutObjectCommand({
        Bucket: config.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        ContentDisposition: input.contentDisposition,
        Metadata: input.metadata,
      }))
      return { key: input.key, digest, byteLength: input.body.byteLength }
    },

    async getObject(key: string): Promise<StoredObjectBody> {
      const response = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }))
      if (response.Body === undefined) {
        throw new Error(`对象 ${key} 缺少响应正文`)
      }
      const body = await response.Body.transformToByteArray()
      if (response.ContentType === undefined) {
        return response.Metadata === undefined
          ? { body }
          : { body, metadata: { ...response.Metadata } }
      }
      return response.Metadata === undefined
        ? { body, contentType: response.ContentType }
        : { body, contentType: response.ContentType, metadata: { ...response.Metadata } }
    },

    async headObject(key: string): Promise<ObjectHead | null> {
      try {
        const response = await client.send(new HeadObjectCommand({ Bucket: config.bucket, Key: key }))
        if (response.ContentLength === undefined) {
          throw new Error(`对象 ${key} 缺少内容长度`)
        }
        if (response.ContentType === undefined) {
          return response.Metadata === undefined
            ? { contentLength: response.ContentLength }
            : { contentLength: response.ContentLength, metadata: { ...response.Metadata } }
        }
        return response.Metadata === undefined
          ? { contentLength: response.ContentLength, contentType: response.ContentType }
          : {
              contentLength: response.ContentLength,
              contentType: response.ContentType,
              metadata: { ...response.Metadata },
            }
      } catch (error) {
        if (isNotFound(error)) return null
        throw error
      }
    },

    async deleteObject(key: string): Promise<void> {
      await client.send(new DeleteObjectCommand({ Bucket: config.bucket, Key: key }))
    },

    async createDownloadUrl(key: string, expiresInSeconds: number): Promise<string> {
      if (!Number.isInteger(expiresInSeconds) || expiresInSeconds <= 0) {
        throw new RangeError('下载地址有效期必须是正整数秒')
      }
      return getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.bucket, Key: key }),
        { expiresIn: expiresInSeconds },
      )
    },
  }

  return {
    ...storage,
    close: () => {
      client.destroy()
    },
  }
}
