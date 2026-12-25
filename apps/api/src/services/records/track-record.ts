import type { PersonPosition, TrackRecord } from '@citizenrun/shared';
import type { BodyMemberRow, RecordBodyRow } from '@citizenrun/db/records';
import type { RecordContext } from '@citizenrun/shared/record';
import { memberCoverageOf } from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';

// The track record of a listed person: the votes part. One rule and one shape for every person
// (INV-76), from the Record sections the caller has already read; no statement of its own.

type TrackRecordBody = TrackRecord['votes']['bodies'][number];

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

/**
 * One body of the person's service, or null when its votes have no date to run to. The years are
 * those the count covers: from the first day of service, or the first day the body's votes are on
 * file when that is later, to the last day of service, or the date of the body's newest votes.
 */
function trackBodyOf(
  body: RecordBodyRow,
  member: BodyMemberRow,
  relation: TrackRecordBody['relation'],
): TrackRecordBody | null {
  const lastDay = member.lastDay ?? body.asOf;
  if (lastDay === null || lastDay < member.firstDay) {
    return null;
  }
  const { windowFrom } = body;
  const firstDay =
    windowFrom !== null && windowFrom > member.firstDay && windowFrom <= lastDay
      ? windowFrom
      : member.firstDay;
  return {
    bodyKey: body.sourceKey,
    name: body.name,
    relation,
    years: { from: yearOf(firstDay), to: yearOf(lastDay) },
    // A count the member's coverage does not support is never sent.
    votesCast: memberCoverageOf(member) === 'covered' ? member.votesCast : null,
  };
}

/**
 * Whether a person's row carries something of the Record, which a hold or a switch must take back
 * at once: an answer with one is never kept by a cache (PC12C-01).
 */
export function sendsRecord(row: {
  positions: PersonPosition[] | null;
  trackRecord: TrackRecord;
}): boolean {
  return row.positions !== null || row.trackRecord.votes.status === 'known';
}

/** The bodies the section shows, current first, then earlier offices, newest first. */
function trackBodiesOf(section: RecordSection): TrackRecordBody[] {
  const current = section.bodies.flatMap((body) => {
    const member = section.members.get(body.id);
    return member === undefined ? [] : [trackBodyOf(body, member, 'current')];
  });
  const earlier = section.priorBodies.map(({ body, member }) =>
    trackBodyOf(body, member, 'prior_office'),
  );
  return [...current, ...earlier].filter((body) => body !== null);
}

/**
 * Each person's track record, by person id (every id given has an entry): `off` for everyone while
 * `records_on` is off, `not_known` for a person with no body to show.
 */
export function trackRecordsOf(
  ctx: RecordContext,
  sections: ReadonlyMap<string, RecordSection>,
  personIds: readonly string[],
): Map<string, TrackRecord> {
  return new Map(
    personIds.map((id): [string, TrackRecord] => {
      if (!ctx.switches.recordsOn) {
        return [id, { votes: { status: 'off', bodies: [] } }];
      }
      const section = sections.get(id);
      const bodies = section === undefined ? [] : trackBodiesOf(section);
      return [id, { votes: { status: bodies.length === 0 ? 'not_known' : 'known', bodies } }];
    }),
  );
}
