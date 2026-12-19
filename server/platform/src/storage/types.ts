export interface PutObjectInput {
  readonly key: string
  readonly body: Uint8Array
  readonly contentType: string
  readonly contentDisposition?: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface StoredObject {
  readonly key: string
  readonly digest: string
  readonly byteLength: number
}

export interface ObjectHead {
  readonly contentLength: number
  readonly contentType?: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface StoredObjectBody {
  readonly body: Uint8Array
  readonly contentType?: string
  readonly metadata?: Readonly<Record<string, string>>
}

export interface ObjectStorage {
  putObject(input: PutObjectInput): Promise<StoredObject>
  getObject(key: string): Promise<StoredObjectBody>
  headObject(key: string): Promise<ObjectHead | null>
  deleteObject(key: string): Promise<void>
  createDownloadUrl(key: string, expiresInSeconds: number): Promise<string>
}

export interface S3ObjectStorage extends ObjectStorage {
  close(): void
}
