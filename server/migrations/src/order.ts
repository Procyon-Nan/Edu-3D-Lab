export type DomainModuleName =
  | 'identity'
  | 'entitlements'
  | 'catalog'
  | 'projects'
  | 'teaching'
  | 'ai'

export interface ModuleMigrationOrder {
  readonly module: DomainModuleName
}

export interface FileMigrationOrder {
  readonly id: string
  readonly path: string
}

export type MigrationOrderEntry = ModuleMigrationOrder | FileMigrationOrder

/**
 * 全局迁移顺序，路径相对于 server 目录。
 * 模块条目自动发现 `server/<module>/migrations/NNNN_name.sql` 并按文件名排序。
 * 存在跨域外键先后矛盾时，用显式文件条目替换对应模块条目以精确交错。
 */
export const MIGRATION_ORDER: readonly MigrationOrderEntry[] = [
  { module: 'identity' },
  { module: 'entitlements' },
  { module: 'catalog' },
  { id: 'teaching/0001_teaching.sql', path: 'teaching/migrations/0001_teaching.sql' },
  { module: 'projects' },
  { id: 'teaching/0002_grades.sql', path: 'teaching/migrations/0002_grades.sql' },
  { module: 'ai' },
  { id: 'integration/0001_outbox.sql', path: 'migrations/sql/0001_outbox.sql' },
]
