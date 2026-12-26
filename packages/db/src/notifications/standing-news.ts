import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { standingNewsSql } from '../sql/listed-notifications.ts';
import { HolderChangedTargetSchema, ResultCertifiedTargetSchema } from './storage.ts';
import type { HolderChangedTarget, ResultCertifiedTarget } from './storage.ts';

/** A row for many offices as it is shown now. */
export type StandingNews = {
  /** Of the newest news that stands, with no summary. */
  target: ResultCertifiedTarget | HolderChangedTarget;
  /** The offices whose news still stands. */
  officeCount: number;
  /** Those of them the row keeps by id. */
  officeIds: readonly string[];
};

function officeOf(key: string): string {
  return key.slice(0, key.indexOf(':'));
}

function standingOf(target: unknown, type: string, keys: readonly string[]): StandingNews | null {
  const parsed =
    type === 'result_certified'
      ? ResultCertifiedTargetSchema.safeParse(target)
      : HolderChangedTargetSchema.safeParse(target);
  const [newest] = keys;
  if (!parsed.success || parsed.data.summary === undefined || newest === undefined) {
    return null;
  }
  const { summary, ...own } = parsed.data;
  const [id = '', second = '', since = ''] = newest.split(':');
  const officeIds = [...new Set(keys.map(officeOf))];
  // The offices beyond the kept ones cannot be looked up, and count as they were counted.
  const beyond = Math.max(0, summary.office_count - new Set(summary.keys.map(officeOf)).size);
  return {
    target:
      'person_id' in own
        ? {
            ...own,
            id,
            person_id: second,
            since,
            // How many others came is kept for the office of the target alone.
            more_count: own.id === id && own.person_id === second ? own.more_count : 0,
          }
        : { ...own, id, election_date: second },
    officeCount: officeIds.length + beyond,
    officeIds,
  };
}

/**
 * The rows for many offices among `rows` as they stand now, by row: a result that was taken back, a
 * retired office and a person who was taken down are no longer counted or named. A row of one
 * office, and one of whose news nothing stands, is not in the answer.
 */
export async function readStandingNews(
  db: Db | Tx,
  rows: readonly { id: string; target: unknown }[],
): Promise<ReadonlyMap<string, StandingNews>> {
  const ids = rows
    .filter(({ target }) => typeof target === 'object' && target !== null && 'summary' in target)
    .map((row) => row.id);
  if (ids.length === 0) {
    return new Map();
  }
  // index: notifications_pkey
  const found = await db.execute<{ id: string; type: string; target: unknown; keys: string[] }>(
    sql`select n.id, n.type, n.target,
               array(select s.key from ${standingNewsSql()} s order by s.place) as keys
        from notifications n
        where n.id = any(${sql.param(ids)}::uuid[]) and n.target ? 'summary'`,
    'objects',
  );
  return new Map(
    found.flatMap((row) => {
      const standing = standingOf(row.target, row.type, row.keys);
      return standing === null ? [] : [[row.id, standing] as const];
    }),
  );
}
