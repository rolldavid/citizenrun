import type { Db, Tx } from '@citizenrun/db';
import {
  activeHoldsFor,
  activeOverridesFor,
  personAttendance,
  personCommitteeSeats,
  recordBodies,
} from '@citizenrun/db/records';
import type { AttendanceReadRow, CommitteeSeatReadRow, TargetRef } from '@citizenrun/db/records';
import type {
  AttendancePeriod,
  CommitteeSeatView,
  Logger,
  PersonService,
  RenderedLine,
} from '@citizenrun/shared';
import { line, parseCommitteeKey, recordShownForScope } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { resolvePerson } from '../people/resolve-person.ts';
import { recordScopeOf } from './record-scope.ts';

// A person's committee seats and attendance (`GET /v1/people/:id/service`), behind the Record
// section's switches: committees of the scopes of the person's current seats' bodies, attendance
// of those bodies whose coverage is `votes`. Data only (counts, dates, enums, names as written);
// writes nothing and keeps nothing between requests (INV-87). A held seat is sent as the
// under-review line; a withdrawn one is left out. Holds and overrides are read on every request.

const SEAT_TARGET_TYPE = 'committee_assignment';

/** A committee seat's dispute key: `<committee key>|<person key>`. */
export function committeeSeatKey(committeeKey: string, personKey: string): string {
  return `${committeeKey}|${personKey}`;
}

/** The committee key and person key of a seat's dispute key; null when it is not one. */
export function parseCommitteeSeatKey(
  key: string,
): { committeeKey: string; personKey: string } | null {
  const parts = key.split('|');
  const [committeeKey, personKey] = parts;
  if (parts.length !== 2 || committeeKey === undefined || personKey === undefined) {
    return null;
  }
  return committeeKey === '' || personKey === '' ? null : { committeeKey, personKey };
}

/**
 * The page of each data/sources.yaml source that lists committee seats, as its `url` gives it. The
 * Senate's membership file is one per committee and is built from the committee's code.
 */
export const SEAT_SOURCE_URLS: Readonly<Record<string, string>> = Object.freeze({
  'congress-committees':
    'https://unitedstates.github.io/congress-legislators/committees-current.yaml',
  'congress-committee-membership':
    'https://unitedstates.github.io/congress-legislators/committee-membership-current.yaml',
  'house-clerk-members': 'https://clerk.house.gov/xml/lists/MemberData.xml',
  'openstates-people': 'https://github.com/openstates/people',
});

const SENATE_MEMBERSHIP_SOURCE = 'senate-committee-membership';

/** The link of one source of a seat, or null when the source id has none. */
export function seatSourceUrl(sourceId: string, committeeKey: string): string | null {
  if (sourceId === SENATE_MEMBERSHIP_SOURCE) {
    const parsed = parseCommitteeKey(committeeKey);
    if (parsed?.source !== 'congress') {
      return null;
    }
    const code = parsed.parentThomasId ?? parsed.thomasId;
    return `https://www.senate.gov/general/committee_membership/committee_memberships_${code}.xml`;
  }
  return SEAT_SOURCE_URLS[sourceId] ?? null;
}

/**
 * The seat as a sentence: a template per stored role; an `other` seat reads its source's own title,
 * or as a member's seat when the source gives none.
 */
export function seatLine(
  row: Pick<CommitteeSeatReadRow, 'role' | 'roleAsWritten' | 'name'>,
): RenderedLine {
  const committee = row.name;
  switch (row.role) {
    case 'chair':
      return line('record.committee_chair', { committee });
    case 'vice_chair':
      return line('record.committee_vice_chair', { committee });
    case 'ranking_member':
      return line('record.committee_ranking', { committee });
    case 'ex_officio':
      return line('record.committee_ex_officio', { committee });
    case 'other':
      return row.roleAsWritten === null
        ? line('record.committee_member', { committee })
        : line('record.committee_role', { role: row.roleAsWritten, committee });
    case 'member':
      return line('record.committee_member', { committee });
  }
}

/**
 * The period's attendance as sentences (O-N): recorded votes present out of roll calls held, then
 * the excused absences where the source records them.
 */
export function attendanceLines(
  row: Pick<AttendanceReadRow, 'present' | 'rollCallsHeld' | 'periodFrom' | 'periodTo' | 'excused'>,
): RenderedLine[] {
  const lines = [
    line('record.attendance', {
      present: row.present,
      count: row.rollCallsHeld,
      from: row.periodFrom,
      to: row.periodTo,
    }),
  ];
  if (row.excused !== null) {
    lines.push(line('record.attendance_excused', { count: row.excused }));
  }
  return lines;
}

function seatOf(
  row: CommitteeSeatReadRow,
  target: TargetRef,
  held: boolean,
  log: Logger,
): CommitteeSeatView {
  const sources: CommitteeSeatView['sources'] = [];
  for (const sourceId of row.sources) {
    const url = seatSourceUrl(sourceId, row.committeeKey);
    if (url === null) {
      // A source with no known link is left out rather than given one it does not have.
      log.warn('record.seat_source_unknown', { sourceId });
      continue;
    }
    sources.push({ sourceId, url });
  }
  return {
    committeeKey: row.committeeKey,
    scope: row.scope,
    chamber: row.chamber,
    name: row.name,
    parent: row.parent,
    role: row.role,
    roleAsWritten: row.roleAsWritten,
    side: row.side,
    rank: row.rank,
    url: row.url,
    sources,
    conflict: row.conflict,
    checkedAt: row.checkedAt.toISOString(),
    line: held ? line('record.under_review', {}) : seatLine(row),
    underReview: held,
    reportTarget: { targetType: SEAT_TARGET_TYPE, targetKey: target.targetKey },
  };
}

/** The person's own key, which a seat's dispute key carries. */
async function personKeyOf(tx: Db | Tx, personId: string): Promise<string | null> {
  // index: people_pkey
  const [row] = await tx.execute<{ source_key: string }>(
    sql`select source_key from people where id = ${personId}::uuid`,
    'objects',
  );
  return row?.source_key ?? null;
}

function periodOf(row: AttendanceReadRow): AttendancePeriod['period'] {
  switch (row.periodKind) {
    case 'congress':
      return { kind: 'congress', congress: Number(row.periodKey.slice(1)) };
    case 'session':
      return { kind: 'session', session: row.periodKey.slice(1) };
    case 'term':
      return { kind: 'term' };
  }
}

function attendanceOf(row: AttendanceReadRow): AttendancePeriod {
  return {
    bodyKey: row.bodyKey,
    bodyName: row.bodyName,
    period: periodOf(row),
    from: row.periodFrom,
    to: row.periodTo,
    rollCallsHeld: row.rollCallsHeld,
    recorded: row.recorded,
    present: row.present,
    missed: row.missed,
    excused: row.excused,
    complete: row.complete,
    sourceUrl: row.sourceUrl,
    asOf: row.asOf,
    lines: attendanceLines(row),
  };
}

/**
 * The person's committee seats and attendance, or `not_found` when the person does not resolve
 * (L-person-resolve: unknown or roster-only), has no record scope, or `recordShownForScope` is
 * false for it. A candidate with no current seat gets two empty lists.
 */
export async function getPersonService(
  tx: Db | Tx,
  ctx: RecordContext & { log: Logger },
  personId: string,
): Promise<PersonService | 'not_found'> {
  // The switch first: while it is off nothing is read and the answer is the unknown id's.
  if (!ctx.switches.recordsOn) {
    return 'not_found';
  }
  const person = await resolvePerson(tx, personId);
  if (person === null) {
    return 'not_found';
  }
  const scope = await recordScopeOf(tx, person.id);
  if (scope === null || !recordShownForScope(ctx, scope.scope)) {
    return 'not_found';
  }
  // Current seats only: an earlier office's body gives neither committees nor attendance.
  const bodies = scope.via === 'seat' ? await recordBodies(tx, { ids: scope.bodyIds }) : [];
  const seats = await personCommitteeSeats(tx, person.id, [
    ...new Set(bodies.map((body) => body.scope)),
  ]);
  // Attendance needs no label, so a body shown `off` for want of labels still shows it; a scope
  // whose lists rule is off shows none (`recordShownForScope` holds every case `bodyStageShown`
  // would let through).
  const attendanceBodyIds = bodies
    .filter((body) => body.coverage === 'votes' && recordShownForScope(ctx, body.scope))
    .map((body) => body.id);
  const rows = await personAttendance(tx, person.id, attendanceBodyIds);
  const personKey = seats.length === 0 ? null : await personKeyOf(tx, person.id);
  const targeted =
    personKey === null
      ? []
      : seats.map((row) => ({
          row,
          target: {
            targetType: SEAT_TARGET_TYPE,
            targetKey: committeeSeatKey(row.committeeKey, personKey),
          },
        }));
  const targets = targeted.map((seat) => seat.target);
  const held = new Set((await activeHoldsFor(tx, targets)).map((hold) => hold.targetKey));
  const withdrawn = new Set(
    (await activeOverridesFor(tx, targets))
      .filter((row) => row.value.action === 'withdraw')
      .map((row) => row.targetKey),
  );
  return {
    personId: person.id,
    committees: targeted
      .filter((seat) => !withdrawn.has(seat.target.targetKey))
      .map((seat) => seatOf(seat.row, seat.target, held.has(seat.target.targetKey), ctx.log)),
    attendance: rows.map(attendanceOf),
  };
}
