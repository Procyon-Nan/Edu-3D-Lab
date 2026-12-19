import { importOfficialAssets } from '@edu/server-catalog'
import {
  assetManifest, definitions, scenes, courseEditions, visualModels, materials, displayConfig,
  libraries, behaviors, electricals, mechanicals,
} from '@edu/assets'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  collectOrderedMigrations,
  readMigrationBundle,
  runMigrations,
  type MigrationFile,
} from './src/index.js'

function requiredEnv(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') {
    throw new Error(`缺少迁移配置环境变量: ${name}`)
  }
  return value
}

async function loadMigrations(dir: string): Promise<MigrationFile[]> {
  if (existsSync(join(dir, 'manifest.json'))) {
    return readMigrationBundle(dir)
  }
  const serverRoot = dirname(dir)
  return collectOrderedMigrations(serverRoot)
}

async function main(): Promise<void> {
  const connectionString = requiredEnv('MIGRATION_DATABASE_URL')
  const dir = dirname(fileURLToPath(import.meta.url))
  const migrations = await loadMigrations(dir)
  const result = await runMigrations({
    connectionString,
    applicationRole: decodeURIComponent(new URL(requiredEnv('DATABASE_URL')).username),
    migrations,
    async initialize(client) {
      const result = await importOfficialAssets(client, {
        manifest: assetManifest, definitions, scenes, courseEditions, visualModels, materials,
        displayConfig, libraries, behaviors, electricals, mechanicals,
      })
      console.log(`已核对 ${result.assets} 项内置资产、${result.courses} 门课程、${result.documents} 份检索资料`)
    },
    logger: (message) => {
      console.log(message)
    },
  })
  if (result.applied.length === 0) {
    console.log('数据库迁移已是最新')
  } else {
    console.log(`数据库迁移完成，共应用 ${result.applied.length} 项`)
  }
}

await main()
