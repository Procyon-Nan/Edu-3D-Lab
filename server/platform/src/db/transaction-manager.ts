import type { Pool, PoolClient } from 'pg'

type Work<T> = (client: PoolClient) => Promise<T>

export function createPostgresTransactionManager({ pool }: { pool: Pool }) {
  async function withPlatformContext<T>(work: Work<T>): Promise<T> {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const value = await work(client)
      await client.query('COMMIT')
      return value
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  function withTenantContext<T>(tenantId: string, work: Work<T>) {
    return withPlatformContext(async client => {
      await client.query("SELECT set_config('lab.tenant_id', $1, true)", [tenantId])
      return work(client)
    })
  }

  return { withPlatformContext, withTenantContext, close: () => pool.end() }
}

export type TransactionManager = ReturnType<typeof createPostgresTransactionManager>
