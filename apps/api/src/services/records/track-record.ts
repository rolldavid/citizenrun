import type { PersonPosition, TrackRecord } from '@citizenrun/shared';
import type { Db, Tx } from '@citizenrun/db';
import type { BodyMemberRow, RecordBodyRow } from '@citizenrun/db/records';
import type { RecordContext } from '@citizenrun/shared/record';
import { trackRecordFunding } from '../funding/track-record.ts';
import { memberCoverageOf } from './section-gate.ts';
import type { RecordSection } from './section-gate.ts';

// The track record of a listed person: the votes and the campaign money. One rule and one shape for
// every person (INV-76). The votes come from the Record sections the caller has already read; the
// money is one read for everyone listed.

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
 * Whether a person's row carries something of the Record or of Funding, which a hold or a switch
 * must take back at once: an answer with one is never kept by a cache (PC12C-01).
 */
export function sendsRecord(row: {
  positions: PersonPosition[] | null;
  trackRecord: TrackRecord;
}): boolean {
  return (
    row.positions !== null ||
    row.trackRecord.votes.status === 'known' ||
    row.trackRecord.funding.status === 'known'
  );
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

function votesOf(ctx: RecordContext, section: RecordSection | undefined): TrackRecord['votes'] {
  if (!ctx.switches.recordsOn) {
    return { status: 'off', bodies: [] };
  }
  const bodies = section === undefined ? [] : trackBodiesOf(section);
  return { status: bodies.length === 0 ? 'not_known' : 'known', bodies };
}

/** The money of a person none was read for: `off` while `funding_on` is off, else not known. */
function fundingWithout(ctx: RecordContext): TrackRecord['funding'] {
  return { status: ctx.switches.fundingOn ? 'not_known' : 'off', period: null };
}

/**
 * Each person's track record, by person id (every id given has an entry): a half is `off` for
 * everyone while its switch is off, and `not_known` for a person with nothing to show. A person on a
 * board roster only has no Funding section, so none is read for them.
 */
export async function loadTrackRecords(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    people: readonly { personId: string; rosterOnly: boolean }[];
    sections: ReadonlyMap<string, RecordSection>;
  },
): Promise<Map<string, TrackRecord>> {
  const withFunding = input.people.filter((person) => !person.rosterOnly);
  const funding = await trackRecordFunding(tx, ctx, [
    ...new Set(withFunding.map((person) => person.personId)),
  ]);
  return new Map(
    input.people.map(({ personId }): [string, TrackRecord] => [
      personId,
      {
        votes: votesOf(ctx, input.sections.get(personId)),
        funding: funding.get(personId) ?? fundingWithout(ctx),
      },
    ]),
  );
}
