export interface DatabaseConfig {
  readonly appUrl: string
}

export interface RedisConfig {
  readonly url: string
}

export interface StorageConfig {
  readonly endpoint: string
  readonly region: string
  readonly bucket: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly forcePathStyle: boolean
}

export interface ServerConfig {
  readonly database: DatabaseConfig
  readonly redis: RedisConfig
  readonly storage: StorageConfig
  readonly aiEncryptionKey: string
}

export type Env = Readonly<Record<string, string | undefined>>

function requireEnv(env: Env, name: string): string {
  const value = env[name]
  if (value === undefined || value === '') {
    throw new Error(`缺少服务端配置环境变量: ${name}`)
  }
  return value
}

function optionalBoolean(env: Env, name: string, defaultValue: boolean): boolean {
  const value = env[name]
  if (value === undefined || value === '') return defaultValue
  if (value === 'true') return true
  if (value === 'false') return false
  throw new Error(`环境变量 ${name} 只接受 true 或 false`)
}

export function loadDatabaseConfig(env: Env): DatabaseConfig {
  return { appUrl: requireEnv(env, 'DATABASE_URL') }
}

export function loadRedisConfig(env: Env): RedisConfig {
  return { url: requireEnv(env, 'REDIS_URL') }
}

export function loadStorageConfig(env: Env): StorageConfig {
  return {
    endpoint: requireEnv(env, 'S3_ENDPOINT'),
    region: requireEnv(env, 'S3_REGION'),
    bucket: requireEnv(env, 'S3_BUCKET'),
    accessKeyId: requireEnv(env, 'S3_ACCESS_KEY_ID'),
    secretAccessKey: requireEnv(env, 'S3_SECRET_ACCESS_KEY'),
    forcePathStyle: optionalBoolean(env, 'S3_FORCE_PATH_STYLE', false),
  }
}

export function loadServerConfig(env: Env): ServerConfig {
  return {
    database: loadDatabaseConfig(env),
    redis: loadRedisConfig(env),
    storage: loadStorageConfig(env),
    aiEncryptionKey: requireEnv(env, 'AI_ENCRYPTION_KEY'),
  }
}

export function loadMigrationDatabaseUrl(env: Env): string {
  return requireEnv(env, 'MIGRATION_DATABASE_URL')
}
