import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { personMapCte } from './load-records-effective.ts';

// The member attendance part of PIPE-records-loader step 7 (T-member_attendance), inside the load
// transaction and after record_body_members: for each body part staged, the file's rows are
// inserted or updated where a value differs, then the part's live rows the file no longer has are
// deleted. A bundle that does not list the file stages no part and touches nothing.

/** The staged file this loader reads. */
export const MEMBER_ATTENDANCE_FILE = 'member_attendance';

export type RecordsServiceStaged = {
  readonly bundleId: string;
  /** Person key to resolved person id (F9). */
  readonly persons: ReadonlyMap<string, string>;
};

export type RecordsServiceParts = {
  /** The body keys whose member_attendance part this load staged. */
  readonly attendanceBodies: readonly string[];
};

export type RecordsServiceCounts = KindBundleStats['counts'];

/** The parts of `file` among `<file>/<part>` keys of staged files. */
export function stagedPartsOf(stagedParts: ReadonlySet<string>, file: string): string[] {
  const prefix = `${file}/`;
  return [...stagedParts]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}

const COLUMNS = [
  'period_kind',
  'period_from',
  'period_to',
  'roll_calls_held',
  'recorded',
  'present',
  'missed',
  'excused',
  'complete',
  'source_url',
  'as_of',
] as const;

const ident = (name: string): SQL => sql`${sql.identifier(name)}`;
const join = (items: readonly SQL[]): SQL => sql.join([...items], sql`, `);

/** The staged attendance rows of the given body parts, aliased `s`. */
function stagedAttendance(staged: RecordsServiceStaged, bodies: SQL): SQL {
  return sql`staging.money_records_rows s
    where s.bundle_id = ${staged.bundleId}::uuid and s.file = ${MEMBER_ATTENDANCE_FILE}
      and s.part = any(${bodies})`;
}

async function upsertAttendance(
  tx: Tx,
  staged: RecordsServiceStaged,
  bodies: SQL,
): Promise<{ inserted: number; updated: number }> {
  const live = COLUMNS.map((name) => sql`member_attendance.${ident(name)}`);
  const incoming = COLUMNS.map((name) => sql`excluded.${ident(name)}`);
  const set = COLUMNS.map((name) => sql`${ident(name)} = excluded.${ident(name)}`);
  const [row] = await tx.execute<{ inserted: number; updated: number }>(
    sql`with ${personMapCte(staged.persons)}, up as (
          insert into member_attendance (body_id, person_id, period_key, ${join(COLUMNS.map(ident))})
          select (select rb.id from record_bodies rb where rb.source_key = s.data ->> 'body_key'),
                 (select pm.id from pm where pm.key = s.data ->> 'person_key'),
                 s.data ->> 'period_key', s.data ->> 'period_kind',
                 (s.data ->> 'period_from')::date, (s.data ->> 'period_to')::date,
                 (s.data ->> 'roll_calls_held')::int, (s.data ->> 'recorded')::int,
                 (s.data ->> 'present')::int, (s.data ->> 'missed')::int,
                 (s.data ->> 'excused')::int, (s.data ->> 'complete')::boolean,
                 s.data ->> 'source_url', (s.data ->> 'as_of')::date
          from ${stagedAttendance(staged, bodies)}
          on conflict (body_id, person_id, period_key) do update set ${join(set)}
          where row(${join(live)}) is distinct from row(${join(incoming)})
          returning (xmax = 0) as inserted
        )
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  return { inserted: row?.inserted ?? 0, updated: row?.updated ?? 0 };
}

async function deleteMissingAttendance(
  tx: Tx,
  staged: RecordsServiceStaged,
  bodies: SQL,
): Promise<number> {
  // index: member_attendance_pkey (body_id prefix)
  const [row] = await tx.execute<{ n: number }>(
    sql`with ${personMapCte(staged.persons)}, gone as (
          delete from member_attendance ma using record_bodies rb
          where rb.id = ma.body_id and rb.source_key = any(${bodies})
            and not exists (select 1 from staging.money_records_rows s
                            join pm on pm.key = s.data ->> 'person_key'
                            where s.bundle_id = ${staged.bundleId}::uuid
                              and s.file = ${MEMBER_ATTENDANCE_FILE} and s.part = rb.source_key
                              and pm.id = ma.person_id and s.data ->> 'period_key' = ma.period_key)
          returning 1
        )
        select count(*)::int as n from gone`,
    'objects',
  );
  return row?.n ?? 0;
}

async function stagedCount(tx: Tx, staged: RecordsServiceStaged, bodies: SQL): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from ${stagedAttendance(staged, bodies)}`,
    'objects',
  );
  return row?.n ?? 0;
}

/**
 * Loads the staged member_attendance body parts. Returns the counts of the tables it wrote, and
 * nothing for a table none of whose parts was staged.
 */
export async function loadRecordsService(
  tx: Tx,
  staged: RecordsServiceStaged,
  parts: RecordsServiceParts,
): Promise<RecordsServiceCounts> {
  const counts: RecordsServiceCounts = {};
  if (parts.attendanceBodies.length > 0) {
    const bodies = sql`${sql.param([...parts.attendanceBodies])}::text[]`;
    const written = await upsertAttendance(tx, staged, bodies);
    const retired = await deleteMissingAttendance(tx, staged, bodies);
    counts.member_attendance = {
      rows: await stagedCount(tx, staged, bodies),
      ...written,
      retired,
    };
  }
  return counts;
}
