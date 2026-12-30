import { randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { createPool } from '../client.ts';
import { connectHarnessClient, databaseUrlFor, dropDatabase, harnessSettings } from './settings.ts';

/** Empty databases for the key log, which has one of its own, beside those of the harness. */
export class KeyLogDatabases {
  readonly #made: { name: string; pool: Pool }[] = [];

  /** `copyOf`: the name of one that nobody uses any more, as a backup would hold it. */
  async make(copyOf?: string): Promise<{ name: string; url: string; pool: Pool }> {
    const name = `os_klog_${String(Date.now())}_${randomBytes(4).toString('hex')}`;
    await this.#asAdmin((admin) =>
      admin.query(
        `create database ${admin.escapeIdentifier(name)}${
          copyOf === undefined ? '' : ` template ${admin.escapeIdentifier(copyOf)}`
        }`,
      ),
    );
    const url = databaseUrlFor(harnessSettings().databaseUrl, name);
    // One connection, as a service has.
    const pool = createPool(url, { max: 1, applicationName: 'os-test-key-log' });
    this.#made.push({ name, pool });
    return { name, url, pool };
  }

  async end(): Promise<void> {
    for (const { name, pool } of this.#made.splice(0)) {
      await pool.end().catch(() => undefined);
      await this.#asAdmin((admin) => dropDatabase(admin, name));
    }
  }

  async #asAdmin(
    work: (admin: Awaited<ReturnType<typeof connectHarnessClient>>) => Promise<unknown>,
  ): Promise<void> {
    const admin = await connectHarnessClient(harnessSettings().databaseUrl, 'os-test-key-log');
    try {
      await work(admin);
    } finally {
      await admin.end().catch(() => undefined);
    }
  }
}
