import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { Db } from '../client.ts';

/** One line of holders-not-known.sql; `state` is `all` for the whole kind, and a count is a string. */
export type HoldersNotKnownRow = {
  kind: string;
  state: string;
  offices: string;
  with_line: string;
  with_line_pct: string;
  seats_not_known: string;
  nobody_on_file: string;
  some_on_file: string;
  more_holders_than_seats: string;
  size_without_source: string;
  term_long_over_only: string;
  size_not_known: string;
  board_of_several_offices: string;
};

/** What holders-not-known.sql prints, for a test: its query, without the transaction psql runs it in. */
export async function holdersNotKnownByKind(db: Db): Promise<HoldersNotKnownRow[]> {
  const file = readFileSync(new URL('./holders-not-known.sql', import.meta.url), 'utf8');
  const query = file.slice(file.indexOf('with office as'), file.indexOf(';\ncommit;'));
  return db.execute<HoldersNotKnownRow>(sql.raw(query), 'objects');
}
