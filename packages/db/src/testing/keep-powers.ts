import { sql } from 'drizzle-orm';
import { afterEach, beforeEach } from 'vitest';
import { getTestDb } from './worker.ts';

type PowerState = { id: string; phrases: string[]; search: string | null };

/**
 * Registers hooks that put every `powers` row's `phrases` and `search` back after each test of
 * the file. `powers` is a reference table resetDb() keeps, and a bundle's `power_phrases` file
 * writes it, so a file that loads a bundle holding phrases calls this once at its top.
 */
export function restorePowersAfterEach(): void {
  let before: PowerState[] = [];
  beforeEach(async () => {
    before = await getTestDb().execute<PowerState>(
      sql`select id, phrases, search::text as search from powers`,
      'objects',
    );
  });
  afterEach(async () => {
    await getTestDb().execute(
      sql`update powers p set phrases = s.phrases, search = s.search::tsvector
          from (select * from jsonb_to_recordset(${JSON.stringify(before)}::jsonb)
                as x(id text, phrases text[], search text)) s
          where p.id = s.id`,
    );
  });
}
