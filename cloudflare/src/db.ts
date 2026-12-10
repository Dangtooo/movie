import { Client } from 'pg';
import type { Env, Row } from './types';

export class Database {
  private client: Client;
  private connected?: Promise<void>;
  constructor(env: Env) {
    this.client = new Client({
      connectionString: env.DB.connectionString,
      connectionTimeoutMillis: 10000,
      query_timeout: 25000,
      application_name: 'cinevo-worker',
    });
    // Never log connection configuration, SQL parameters, session tokens or passwords.
    this.client.on('error', () => {});
  }
  async query<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
    this.connected ??= this.client.connect().then(() => {});
    await this.connected;
    return (await this.client.query<T>(sql, params)).rows;
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    await this.query('BEGIN');
    try { const result = await fn(); await this.query('COMMIT'); return result; }
    catch (error) { await this.query('ROLLBACK'); throw error; }
  }
  async close() { if (this.connected) { await this.connected.catch(() => {}); await this.client.end(); } }
}
