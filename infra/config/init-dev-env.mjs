#!/usr/bin/env node
// 生成本地随机开发配置，不覆盖已有文件。
// 用法: node infra/config/init-dev-env.mjs [--root <仓库根目录>]

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function parseRoot(argv) {
  let root = defaultRoot
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--root') {
      const value = argv[index + 1]
      if (!value) {
        throw new Error('--root 需要目录参数')
      }
      root = resolve(value)
      index += 1
      continue
    }
    throw new Error(`未知参数: ${argument}`)
  }
  return root
}

function randomHex(byteLength) {
  return randomBytes(byteLength).toString('hex')
}

const root = parseRoot(process.argv.slice(2))
const rootEnvPath = resolve(root, '.env')
const composeEnvPath = resolve(root, 'infra/deploy/.env')

if (existsSync(rootEnvPath) || existsSync(composeEnvPath)) {
  console.log('已有开发配置，未覆盖任何文件：')
  console.log(`  ${rootEnvPath}${existsSync(rootEnvPath) ? ' (已存在)' : ''}`)
  console.log(`  ${composeEnvPath}${existsSync(composeEnvPath) ? ' (已存在)' : ''}`)
  process.exit(0)
}

const migrationPassword = randomHex(18)
const appPassword = randomHex(18)
const redisPassword = randomHex(18)
const postgresSuperuserPassword = randomHex(18)
const s3RootUser = `lab${randomHex(6)}`
const s3RootPassword = randomHex(24)
const aiEncryptionKey = randomBytes(32).toString('base64')

const rootEnv = [
  'WEB_PORT=5173',
  'API_PORT=3100',
  `MIGRATION_DATABASE_URL=postgresql://lab_migrator:${migrationPassword}@localhost:5432/lab`,
  `DATABASE_URL=postgresql://lab_app:${appPassword}@localhost:5432/lab`,
  `REDIS_URL=redis://:${redisPassword}@localhost:6379/0`,
  'S3_ENDPOINT=http://localhost:9000',
  'S3_REGION=us-east-1',
  'S3_BUCKET=edu-3d-lab',
  `S3_ACCESS_KEY_ID=${s3RootUser}`,
  `S3_SECRET_ACCESS_KEY=${s3RootPassword}`,
  'S3_FORCE_PATH_STYLE=true',
  `AI_ENCRYPTION_KEY=${aiEncryptionKey}`,
  '',
].join('\n')

const composeEnv = [
  'POSTGRES_DB=lab',
  `POSTGRES_SUPERUSER_PASSWORD=${postgresSuperuserPassword}`,
  'MIGRATION_DB_USER=lab_migrator',
  `MIGRATION_DB_PASSWORD=${migrationPassword}`,
  'APP_DB_USER=lab_app',
  `APP_DB_PASSWORD=${appPassword}`,
  `REDIS_PASSWORD=${redisPassword}`,
  `S3_ROOT_USER=${s3RootUser}`,
  `S3_ROOT_PASSWORD=${s3RootPassword}`,
  'S3_BUCKET=edu-3d-lab',
  '',
].join('\n')

mkdirSync(dirname(composeEnvPath), { recursive: true })
writeFileSync(rootEnvPath, rootEnv, { mode: 0o600 })
writeFileSync(composeEnvPath, composeEnv, { mode: 0o600 })

console.log('已生成本地开发配置：')
console.log(`  ${rootEnvPath}`)
console.log(`  ${composeEnvPath}`)
console.log(
  '启动开发依赖：docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml up -d',
)
