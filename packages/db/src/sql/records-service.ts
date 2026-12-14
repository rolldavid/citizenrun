import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// A person's committee seats and attendance (T-committee_seats, T-legislative_committees,
// T-member_attendance), read for `GET /v1/people/:id/service`. Each read is one statement by the
// person's index; the caller chooses the scopes and bodies the switches let it show.

export type CommitteeSeatReadRow = {
  committeeKey: string;
  scope: string;
  chamber: 'house' | 'senate' | 'joint' | 'lower' | 'upper' | 'legislature';
  name: string;
  url: string | null;
  parent: { committeeKey: string; name: string } | null;
  role: 'chair' | 'vice_chair' | 'ranking_member' | 'member' | 'ex_officio' | 'other';
  roleAsWritten: string | null;
  side: 'majority' | 'minority' | null;
  rank: number | null;
  sources: string[];
  conflict: boolean;
  checkedAt: Date;
};

type CommitteeSeatDbRow = {
  source_key: string;
  scope: string;
  chamber: CommitteeSeatReadRow['chamber'];
  name: string;
  url: string | null;
  parent_key: string | null;
  parent_name: string | null;
  role: CommitteeSeatReadRow['role'];
  role_as_written: string | null;
  side: CommitteeSeatReadRow['side'];
  rank: number | null;
  sources: string[];
  conflict: boolean;
  checked_at: Date | string;
};

export type AttendanceReadRow = {
  bodyId: string;
  bodyKey: string;
  bodyName: string;
  periodKey: string;
  periodKind: 'congress' | 'session' | 'term';
  periodFrom: string;
  periodTo: string;
  rollCallsHeld: number;
  recorded: number;
  present: number;
  missed: number;
  excused: number | null;
  complete: boolean;
  sourceUrl: string;
  asOf: string;
};

type AttendanceDbRow = {
  body_id: string;
  body_key: string;
  body_name: string;
  period_key: string;
  period_kind: AttendanceReadRow['periodKind'];
  period_from: Date | string;
  period_to: Date | string;
  roll_calls_held: number;
  recorded: number;
  present: number;
  missed: number;
  excused: number | null;
  complete: boolean;
  source_url: string;
  as_of: Date | string;
};

function instantOf(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function dayOf(value: Date | string): string {
  return typeof value === 'string' ? value : value.toISOString().slice(0, 10);
}

/**
 * The person's seats on the non-retired committees of the given scopes, each with its parent
 * committee: by scope, chamber, then each committee before its subcommittees, by name.
 */
export async function personCommitteeSeats(
  db: Db | Tx,
  personId: string,
  scopes: readonly string[],
): Promise<CommitteeSeatReadRow[]> {
  if (scopes.length === 0) {
    return [];
  }
  // index: committee_seats_person, legislative_committees_pkey
  const rows = await db.execute<CommitteeSeatDbRow>(
    sql`select c.source_key, c.scope, c.chamber, c.name, c.url,
               p.source_key as parent_key, p.name as parent_name,
               s.role, s.role_as_written, s.side, s.rank, s.sources, s.conflict, s.checked_at
        from committee_seats s
        join legislative_committees c on c.id = s.committee_id
        left join legislative_committees p on p.id = c.parent_id
        where s.person_id = ${personId}::uuid
          and c.retired_at is null
          and c.scope = any(${sql.param([...scopes])}::text[])
        order by c.scope, c.chamber, coalesce(p.name, c.name), coalesce(p.source_key, c.source_key),
                 c.parent_id is not null, c.name, c.source_key`,
    'objects',
  );
  return rows.map((row) => ({
    committeeKey: row.source_key,
    scope: row.scope,
    chamber: row.chamber,
    name: row.name,
    url: row.url,
    parent:
      row.parent_key === null || row.parent_name === null
        ? null
        : { committeeKey: row.parent_key, name: row.parent_name },
    role: row.role,
    roleAsWritten: row.role_as_written,
    side: row.side,
    rank: row.rank,
    sources: row.sources,
    conflict: row.conflict,
    checkedAt: instantOf(row.checked_at),
  }));
}

/**
 * The person's attendance rows in the given bodies: by the body's order, then within a body the
 * term row first and the periods newest first.
 */
export async function personAttendance(
  db: Db | Tx,
  personId: string,
  bodyIds: readonly string[],
): Promise<AttendanceReadRow[]> {
  if (bodyIds.length === 0) {
    return [];
  }
  // index: member_attendance_person, record_bodies_pkey
  const rows = await db.execute<AttendanceDbRow>(
    sql`select a.body_id, b.source_key as body_key, b.name as body_name, a.period_key,
               a.period_kind, a.period_from, a.period_to, a.roll_calls_held, a.recorded,
               a.present, a.missed, a.excused, a.complete, a.source_url, a.as_of
        from member_attendance a
        join record_bodies b on b.id = a.body_id
        where a.person_id = ${personId}::uuid
          and a.body_id = any(${sql.param([...bodyIds])}::uuid[])
        order by b.sort, b.source_key, a.period_key = 'term' desc, a.period_to desc,
                 a.period_from desc, a.period_key desc`,
    'objects',
  );
  return rows.map((row) => ({
    bodyId: row.body_id,
    bodyKey: row.body_key,
    bodyName: row.body_name,
    periodKey: row.period_key,
    periodKind: row.period_kind,
    periodFrom: dayOf(row.period_from),
    periodTo: dayOf(row.period_to),
    rollCallsHeld: row.roll_calls_held,
    recorded: row.recorded,
    present: row.present,
    missed: row.missed,
    excused: row.excused,
    complete: row.complete,
    sourceUrl: row.source_url,
    asOf: dayOf(row.as_of),
  }));
}
