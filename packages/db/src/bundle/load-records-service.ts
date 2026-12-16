import type { KindBundleStats } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import { partsOf, personMapCte } from './load-records-effective.ts';

// The committee and attendance parts of PIPE-records-loader step 7 (T-record_committees,
// T-committee_seats, T-member_attendance), inside the load transaction and after
// record_body_members. Per scope part: the file's committees are upserted, parents before their
// subcommittees, the part's live committees the file no longer has are retired (never deleted)
// and their seats dropped; the part's seats are upserted and the ones the file no longer has
// deleted. Per body part: the file's attendance rows are upserted and the part's rows the file no
// longer has deleted. A row is updated only where a value differs. A bundle that does not list a
// file stages no part of it and touches nothing.

/** The staged files this loader reads. */
export const RECORD_COMMITTEES_FILE = 'record_committees';
export const COMMITTEE_SEATS_FILE = 'committee_seats';
export const MEMBER_ATTENDANCE_FILE = 'member_attendance';

export type RecordsServiceStaged = {
  readonly bundleId: string;
  /** Person key to resolved person id (F9). */
  readonly persons: ReadonlyMap<string, string>;
  /** The load's time, written as a retired committee's retired_at. */
  readonly now: Date;
};

export type RecordsServiceParts = {
  /** The scopes whose record_committees part this load staged. */
  readonly committeeScopes: readonly string[];
  /** The scopes whose committee_seats part this load staged. */
  readonly seatScopes: readonly string[];
  /** The body keys whose member_attendance part this load staged. */
  readonly attendanceBodies: readonly string[];
};

export type RecordsServiceCounts = KindBundleStats['counts'];
type Written = { inserted: number; updated: number };

/** The staged parts of the three files among `<file>/<part>` keys. */
export function recordsServiceParts(stagedParts: ReadonlySet<string>): RecordsServiceParts {
  return {
    committeeScopes: partsOf(stagedParts, RECORD_COMMITTEES_FILE),
    seatScopes: partsOf(stagedParts, COMMITTEE_SEATS_FILE),
    attendanceBodies: partsOf(stagedParts, MEMBER_ATTENDANCE_FILE),
  };
}

const COMMITTEE_COLUMNS = [
  'source_key',
  'scope',
  'chamber',
  'parent_id',
  'classification',
  'name',
  'url',
  'source_url',
  'checked_at',
  'retired_at',
] as const;
const SEAT_COLUMNS = [
  'role',
  'role_as_written',
  'side',
  'rank',
  'sources',
  'conflict',
  'checked_at',
] as const;
const ATTENDANCE_COLUMNS = [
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
const textArray = (values: readonly string[]): SQL => sql`${sql.param([...values])}::text[]`;

/** `on conflict ... do update set` of `columns`, only where one of them differs. */
function updateWhereChanged(table: string, columns: readonly string[]): SQL {
  const live = columns.map((name) => sql`${ident(table)}.${ident(name)}`);
  const incoming = columns.map((name) => sql`excluded.${ident(name)}`);
  const set = columns.map((name) => sql`${ident(name)} = excluded.${ident(name)}`);
  return sql`do update set ${join(set)} where row(${join(live)}) is distinct from row(${join(incoming)})`;
}

/** The staged rows of `file` in the given parts, aliased `s`. */
function staged(bundleId: string, file: string, parts: SQL): SQL {
  return sql`staging.money_records_rows s
    where s.bundle_id = ${bundleId}::uuid and s.file = ${file} and s.part = any(${parts})`;
}

async function stagedCount(tx: Tx, bundleId: string, file: string, parts: SQL): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from ${staged(bundleId, file, parts)}`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Runs `insert ... returning (xmax = 0) as inserted` inside `with up as (...)` and counts. */
async function countWritten(tx: Tx, prefix: SQL, insert: SQL): Promise<Written> {
  const [row] = await tx.execute<Written>(
    sql`with ${prefix} up as (${insert} returning (xmax = 0) as inserted)
        select count(*) filter (where inserted)::int as inserted,
               count(*) filter (where not inserted)::int as updated
        from up`,
    'objects',
  );
  return { inserted: row?.inserted ?? 0, updated: row?.updated ?? 0 };
}

async function countDeleted(tx: Tx, prefix: SQL, statement: SQL): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`with ${prefix} gone as (${statement} returning 1) select count(*)::int as n from gone`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Upserts the staged committees of `scopes`, committees before subcommittees; a returning committee is no longer retired. */
async function upsertCommittees(tx: Tx, s: RecordsServiceStaged, scopes: SQL): Promise<Written> {
  return countWritten(
    tx,
    sql``,
    sql`insert into record_committees (id, ${join(COMMITTEE_COLUMNS.map(ident))})
        select s.id, s.source_key, s.data ->> 'scope', s.data ->> 'chamber',
               (select p.id from staging.money_records_rows p
                where p.bundle_id = s.bundle_id and p.file = ${RECORD_COMMITTEES_FILE}
                  and p.source_key = s.data ->> 'parent_key'),
               s.data ->> 'classification', s.data ->> 'name', s.data ->> 'url',
               s.data ->> 'source_url', (s.data ->> 'checked_at')::timestamptz, null::timestamptz
        from ${staged(s.bundleId, RECORD_COMMITTEES_FILE, scopes)}
        order by s.data ->> 'classification', s.source_key
        on conflict (id) ${updateWhereChanged('record_committees', COMMITTEE_COLUMNS)}`,
  );
}

/** Retires the live committees of `scopes` that the staged parts no longer have. */
async function retireCommittees(tx: Tx, s: RecordsServiceStaged, scopes: SQL): Promise<number> {
  // index: record_committees_scope (scope prefix, live rows)
  return countDeleted(
    tx,
    sql``,
    sql`update record_committees c set retired_at = ${s.now.toISOString()}::timestamptz
        where c.scope = any(${scopes}) and c.retired_at is null
          and not exists (select 1 from staging.money_records_rows x
                          where x.bundle_id = ${s.bundleId}::uuid
                            and x.file = ${RECORD_COMMITTEES_FILE}
                            and x.source_key = c.source_key)`,
  );
}

/** Drops the seats of the retired committees of `scopes`. */
async function dropRetiredSeats(tx: Tx, scopes: SQL): Promise<number> {
  return countDeleted(
    tx,
    sql``,
    sql`delete from committee_seats cs using record_committees c
        where c.id = cs.committee_id and c.scope = any(${scopes}) and c.retired_at is not null`,
  );
}

async function upsertSeats(tx: Tx, s: RecordsServiceStaged, scopes: SQL): Promise<Written> {
  return countWritten(
    tx,
    sql`${personMapCte(s.persons)},`,
    sql`insert into committee_seats (committee_id, person_id, ${join(SEAT_COLUMNS.map(ident))})
        select (select c.id from record_committees c where c.source_key = s.data ->> 'committee_key'),
               (select pm.id from pm where pm.key = s.data ->> 'person_key'),
               s.data ->> 'role', s.data ->> 'role_as_written', s.data ->> 'side',
               (s.data ->> 'rank')::smallint,
               array(select jsonb_array_elements_text(s.data -> 'sources')),
               (s.data ->> 'conflict')::boolean, (s.data ->> 'checked_at')::timestamptz
        from ${staged(s.bundleId, COMMITTEE_SEATS_FILE, scopes)}
        on conflict (committee_id, person_id) ${updateWhereChanged('committee_seats', SEAT_COLUMNS)}`,
  );
}

/** Deletes the seats on committees of `scopes` that the staged parts no longer have. */
async function deleteMissingSeats(tx: Tx, s: RecordsServiceStaged, scopes: SQL): Promise<number> {
  return countDeleted(
    tx,
    sql`${personMapCte(s.persons)},`,
    sql`delete from committee_seats cs using record_committees c
        where c.id = cs.committee_id and c.scope = any(${scopes})
          and not exists (select 1 from staging.money_records_rows x
                          join pm on pm.key = x.data ->> 'person_key'
                          where x.bundle_id = ${s.bundleId}::uuid
                            and x.file = ${COMMITTEE_SEATS_FILE} and x.part = c.scope
                            and x.data ->> 'committee_key' = c.source_key
                            and pm.id = cs.person_id)`,
  );
}

async function upsertAttendance(tx: Tx, s: RecordsServiceStaged, bodies: SQL): Promise<Written> {
  return countWritten(
    tx,
    sql`${personMapCte(s.persons)},`,
    sql`insert into member_attendance (body_id, person_id, period_key, ${join(ATTENDANCE_COLUMNS.map(ident))})
        select (select rb.id from record_bodies rb where rb.source_key = s.data ->> 'body_key'),
               (select pm.id from pm where pm.key = s.data ->> 'person_key'),
               s.data ->> 'period_key', s.data ->> 'period_kind',
               (s.data ->> 'period_from')::date, (s.data ->> 'period_to')::date,
               (s.data ->> 'roll_calls_held')::int, (s.data ->> 'recorded')::int,
               (s.data ->> 'present')::int, (s.data ->> 'missed')::int,
               (s.data ->> 'excused')::int, (s.data ->> 'complete')::boolean,
               s.data ->> 'source_url', (s.data ->> 'as_of')::date
        from ${staged(s.bundleId, MEMBER_ATTENDANCE_FILE, bodies)}
        on conflict (body_id, person_id, period_key) ${updateWhereChanged('member_attendance', ATTENDANCE_COLUMNS)}`,
  );
}

async function deleteMissingAttendance(
  tx: Tx,
  s: RecordsServiceStaged,
  bodies: SQL,
): Promise<number> {
  // index: member_attendance_pkey (body_id prefix)
  return countDeleted(
    tx,
    sql`${personMapCte(s.persons)},`,
    sql`delete from member_attendance ma using record_bodies rb
        where rb.id = ma.body_id and rb.source_key = any(${bodies})
          and not exists (select 1 from staging.money_records_rows x
                          join pm on pm.key = x.data ->> 'person_key'
                          where x.bundle_id = ${s.bundleId}::uuid
                            and x.file = ${MEMBER_ATTENDANCE_FILE} and x.part = rb.source_key
                            and pm.id = ma.person_id and x.data ->> 'period_key' = ma.period_key)`,
  );
}

/**
 * Loads the staged committee, seat and attendance parts. Returns the counts of the tables it
 * wrote (a seat dropped with its retired committee counts as retired), and nothing for a table
 * none of whose parts was staged.
 */
export async function loadRecordsService(
  tx: Tx,
  s: RecordsServiceStaged,
  parts: RecordsServiceParts,
): Promise<RecordsServiceCounts> {
  const counts: RecordsServiceCounts = {};
  let seatsRetired = 0;
  if (parts.committeeScopes.length > 0) {
    const scopes = textArray(parts.committeeScopes);
    const written = await upsertCommittees(tx, s, scopes);
    const retired = await retireCommittees(tx, s, scopes);
    counts.record_committees = {
      rows: await stagedCount(tx, s.bundleId, RECORD_COMMITTEES_FILE, scopes),
      ...written,
      retired,
    };
  }
  if (parts.seatScopes.length > 0) {
    const scopes = textArray(parts.seatScopes);
    const written = await upsertSeats(tx, s, scopes);
    seatsRetired += await deleteMissingSeats(tx, s, scopes);
    counts.committee_seats = {
      rows: await stagedCount(tx, s.bundleId, COMMITTEE_SEATS_FILE, scopes),
      ...written,
      retired: seatsRetired,
    };
  }
  if (parts.committeeScopes.length > 0) {
    seatsRetired += await dropRetiredSeats(tx, textArray(parts.committeeScopes));
    counts.committee_seats = {
      ...(counts.committee_seats ?? { rows: 0, inserted: 0, updated: 0 }),
      retired: seatsRetired,
    };
  }
  if (parts.attendanceBodies.length > 0) {
    const bodies = textArray(parts.attendanceBodies);
    const written = await upsertAttendance(tx, s, bodies);
    const retired = await deleteMissingAttendance(tx, s, bodies);
    counts.member_attendance = {
      rows: await stagedCount(tx, s.bundleId, MEMBER_ATTENDANCE_FILE, bodies),
      ...written,
      retired,
    };
  }
  return counts;
}
