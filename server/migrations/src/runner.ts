import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Client } from 'pg'
import { MIGRATION_ORDER, type MigrationOrderEntry } from './order.js'

export interface MigrationFile {
  readonly id: string
  readonly sql: string
}

export interface MigrationBundleEntry {
  readonly id: string
  readonly file: string
  readonly checksum: string
}

export interface MigrationBundle {
  readonly migrations: readonly MigrationBundleEntry[]
}

export class MigrationError extends Error {
  readonly migrationId: string

  constructor(migrationId: string, cause: unknown) {
    super(`迁移执行失败: ${migrationId}`, { cause })
    this.name = 'MigrationError'
    this.migrationId = migrationId
  }
}

export function checksumOfSql(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex')
}

const SCHEMA_MIGRATIONS_DDL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
)`

const MIGRATION_FILENAME = /^\d{4}_[a-z0-9_]+\.sql$/

async function listModuleMigrations(
  serverRoot: string,
  module: string,
): Promise<MigrationFile[]> {
  const dir = join(serverRoot, module, 'migrations')
  let names: string[]
  try {
    names = await readdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
  const sqlNames = names.filter((name) => name.endsWith('.sql')).sort()
  const migrations: MigrationFile[] = []
  for (const name of sqlNames) {
    if (!MIGRATION_FILENAME.test(name)) {
      throw new Error(`迁移文件名不符合 NNNN_name.sql 约定: ${module}/migrations/${name}`)
    }
    const sql = await readFile(join(dir, name), 'utf8')
    migrations.push({ id: `${module}/${name}`, sql })
  }
  return migrations
}

export async function collectOrderedMigrations(
  serverRoot: string,
  order: readonly MigrationOrderEntry[] = MIGRATION_ORDER,
): Promise<MigrationFile[]> {
  const seen = new Set<string>()
  const migrations: MigrationFile[] = []
  for (const entry of order) {
    if ('module' in entry) {
      for (const migration of await listModuleMigrations(serverRoot, entry.module)) {
        if (seen.has(migration.id)) {
          throw new Error(`迁移顺序中存在重复标识: ${migration.id}`)
        }
        seen.add(migration.id)
        migrations.push(migration)
      }
      continue
    }
    if (seen.has(entry.id)) {
      throw new Error(`迁移顺序中存在重复标识: ${entry.id}`)
    }
    seen.add(entry.id)
    const sql = await readFile(join(serverRoot, entry.path), 'utf8')
    migrations.push({ id: entry.id, sql })
  }
  return migrations
}

export async function writeMigrationBundle(options: {
  readonly serverRoot: string
  readonly outDir: string
  readonly order?: readonly MigrationOrderEntry[]
}): Promise<MigrationBundle> {
  const migrations = await collectOrderedMigrations(options.serverRoot, options.order)
  await mkdir(options.outDir, { recursive: true })
  const entries: MigrationBundleEntry[] = []
  const usedFiles = new Set<string>()
  for (const migration of migrations) {
    const file = migration.id.replaceAll('/', '_')
    if (usedFiles.has(file)) {
      throw new Error(`迁移输出文件名冲突: ${file}`)
    }
    usedFiles.add(file)
    await writeFile(join(options.outDir, file), migration.sql, 'utf8')
    entries.push({ id: migration.id, file, checksum: checksumOfSql(migration.sql) })
  }
  const bundle: MigrationBundle = { migrations: entries }
  await writeFile(
    join(options.outDir, 'manifest.json'),
    `${JSON.stringify(bundle, null, 2)}\n`,
    'utf8',
  )
  return bundle
}

function isValidBundleEntry(value: unknown): value is MigrationBundleEntry {
  if (typeof value !== 'object' || value === null) return false
  const entry = value as Record<string, unknown>
  return typeof entry.id === 'string'
    && entry.id.length > 0
    && typeof entry.file === 'string'
    && entry.file.length > 0
    && typeof entry.checksum === 'string'
    && /^[0-9a-f]{64}$/.test(entry.checksum)
}

export async function readMigrationBundle(dir: string): Promise<MigrationFile[]> {
  const manifestText = await readFile(join(dir, 'manifest.json'), 'utf8')
  const manifest: unknown = JSON.parse(manifestText)
  if (typeof manifest !== 'object' || manifest === null || !Array.isArray((manifest as { migrations?: unknown }).migrations)) {
    throw new Error('迁移清单格式错误: manifest.json 缺少 migrations 数组')
  }
  const rawEntries = (manifest as { migrations: unknown[] }).migrations
  const entries: MigrationBundleEntry[] = []
  const seen = new Set<string>()
  for (const raw of rawEntries) {
    if (!isValidBundleEntry(raw)) {
      throw new Error('迁移清单条目格式错误')
    }
    if (seen.has(raw.id)) {
      throw new Error(`迁移清单存在重复标识: ${raw.id}`)
    }
    seen.add(raw.id)
    entries.push(raw)
  }

  const migrations: MigrationFile[] = []
  for (const entry of entries) {
    const sql = await readFile(join(dir, entry.file), 'utf8')
    if (checksumOfSql(sql) !== entry.checksum) {
      throw new Error(`迁移文件摘要与清单不一致: ${entry.id}`)
    }
    migrations.push({ id: entry.id, sql })
  }
  return migrations
}

export interface RunMigrationsOptions {
  readonly connectionString: string
  readonly applicationRole: string
  readonly migrations: readonly MigrationFile[]
  readonly initialize?: (client: Client) => Promise<void>
  readonly logger?: (message: string) => void
}

export interface RunMigrationsResult {
  readonly applied: readonly string[]
}

const MIGRATION_LOCK_KEY = 684317205

export async function runMigrations(options: RunMigrationsOptions): Promise<RunMigrationsResult> {
  const migrationsById = new Map<string, MigrationFile>()
  for (const migration of options.migrations) {
    if (migrationsById.has(migration.id)) {
      throw new Error(`迁移列表存在重复标识: ${migration.id}`)
    }
    migrationsById.set(migration.id, migration)
  }

  const client = new Client({ connectionString: options.connectionString })
  await client.connect()
  try {
    await client.query(`SELECT pg_advisory_lock(${MIGRATION_LOCK_KEY})`)
    try {
      await client.query(SCHEMA_MIGRATIONS_DDL)
      const appliedRows = await client.query<{ id: string; checksum: string }>(
        'SELECT id, checksum FROM schema_migrations',
      )
      const appliedById = new Map(appliedRows.rows.map((row) => [row.id, row.checksum]))

      for (const [appliedId, appliedChecksum] of appliedById) {
        const migration = migrationsById.get(appliedId)
        if (migration === undefined) {
          throw new Error(`数据库存在当前迁移包未包含的已执行迁移: ${appliedId}`)
        }
        if (checksumOfSql(migration.sql) !== appliedChecksum) {
          throw new Error(`数据库已执行迁移与当前文件摘要不一致: ${appliedId}`)
        }
      }

      const applied: string[] = []
      for (const migration of options.migrations) {
        if (appliedById.has(migration.id)) continue
        const checksum = checksumOfSql(migration.sql)
        await applyMigration(client, migration, checksum)
        applied.push(migration.id)
        options.logger?.(`已应用迁移 ${migration.id}`)
      }
      await client.query('BEGIN')
      try {
        await grantApplicationAccess(client, options.applicationRole)
        await options.initialize?.(client)
        await client.query('COMMIT')
      } catch (error) {
        await client.query('ROLLBACK')
        throw error
      }
      return { applied }
    } finally {
      await client.query(`SELECT pg_advisory_unlock(${MIGRATION_LOCK_KEY})`)
    }
  } finally {
    await client.end()
  }
}

async function grantApplicationAccess(client: Client, applicationRole: string) {
  const role = await client.query<{ name: string }>(
    `SELECT quote_ident(rolname) AS name FROM pg_roles
     WHERE rolname = $1 AND rolname <> current_user AND NOT rolsuper AND NOT rolbypassrls`,
    [applicationRole]
  )
  if (role.rowCount === 0) throw new Error('DATABASE_URL 必须指定已存在且受行级安全策略约束的独立业务账号')
  const user = role.rows[0].name
  const tables = await client.query<{ name: string; immutable: boolean }>(
    `SELECT format('%I.%I', schemaname, tablename) AS name,
            tablename = ANY ($1) AS immutable
       FROM pg_tables WHERE schemaname = current_schema() AND tableowner = current_user
         AND (starts_with(tablename, 'lab_') OR tablename IN ('model_provider', 'provider_model', 'model_assignment'))`,
    [['lab_assignment', 'lab_asset_version', 'lab_asset_dependency', 'lab_course_edition', 'lab_course_edition_asset']]
  )
  const writable = tables.rows.filter(t => !t.immutable).map(t => t.name).join(', ')
  const published = tables.rows.filter(t => t.immutable).map(t => t.name).join(', ')
  if (writable) await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${writable} TO ${user}`)
  if (published) {
    await client.query(`REVOKE UPDATE, DELETE ON ${published} FROM ${user}`)
    await client.query(`GRANT SELECT, INSERT ON ${published} TO ${user}`)
    // 发布设备时仅允许补记上传文件的发布时间。
    await client.query(`GRANT UPDATE (published_at) ON lab_asset_version TO ${user}`)
  }
}

async function applyMigration(
  client: Client,
  migration: MigrationFile,
  checksum: string,
): Promise<void> {
  await client.query('BEGIN')
  try {
    await client.query(migration.sql)
    await client.query(
      'INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)',
      [migration.id, checksum],
    )
    await client.query('COMMIT')
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch (rollbackError) {
      const combined = new AggregateError([error, rollbackError], '迁移失败且回滚失败')
      throw new MigrationError(migration.id, combined)
    }
    throw new MigrationError(migration.id, error)
  }
}
