import type { QueryResultRow } from 'pg';

export interface IdentitySqlResult<Row> {
  rows: Row[];
  rowCount: number | null;
}

export interface IdentitySqlClient {
  query<Row extends QueryResultRow = QueryResultRow>(
    sql: string,
    values?: unknown[],
  ): Promise<IdentitySqlResult<Row>>;
}
