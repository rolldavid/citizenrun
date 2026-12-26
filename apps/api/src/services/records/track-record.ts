import type { PersonPosition, TrackRecord } from '@citizenrun/shared';
import type { Db, Tx } from '@citizenrun/db';
import type { BodyMemberRow, RecordBodyRow } from '@citizenrun/db/records';
import type { RecordContext } from '@citizenrun/shared/record';
import { trackRecordFunding } from '../funding/track-record.ts';
import { memberCoverageOf } from './section-gate.ts';
import type { MemberCoverage, RecordSection, RecordStandings } from './section-gate.ts';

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
  coverage: MemberCoverage,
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
    votesCast: coverage === 'covered' ? member.votesCast : null,
    // Some of the votes are on file, so "not known" is untrue of them.
    incomplete:
      coverage === 'incomplete' && (member.rollCallsLinked > 0 || member.rollCallsInService === 0),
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
    const coverage = section.memberCoverage.get(body.id) ?? memberCoverageOf(member);
    return member === undefined ? [] : [trackBodyOf(body, member, 'current', coverage)];
  });
  const earlier = section.priorBodies.map(({ body, member }) =>
    trackBodyOf(body, member, 'prior_office', memberCoverageOf(member)),
  );
  return [...current, ...earlier].filter((body) => body !== null);
}

/** Whether the section rests on votes of the person that no body of the track record can say. */
function holdsVotes(section: RecordSection | undefined): boolean {
  return (
    section !== undefined &&
    (section.priorBodies.length > 0 ||
      [...section.memberCoverage.values()].some((coverage) => coverage !== 'no_votes_yet'))
  );
}

/** A person's votes: `off` for everyone while the switch is off, and for whom nothing is said of. */
function votesOf(
  ctx: RecordContext,
  standings: RecordStandings,
  personId: string,
): TrackRecord['votes'] {
  if (!ctx.switches.recordsOn) {
    return { status: 'off', bodies: [] };
  }
  const section = standings.sections.get(personId);
  const bodies = section === undefined ? [] : trackBodiesOf(section);
  if (bodies.length > 0) {
    return { status: 'known', bodies };
  }
  const unsaid = standings.votesOff.has(personId) || holdsVotes(section);
  return { status: unsaid ? 'off' : 'not_known', bodies };
}

/** The money of a person none was read for: `off` while `funding_on` is off, else not known. */
function fundingWithout(ctx: RecordContext): TrackRecord['funding'] {
  return { status: ctx.switches.fundingOn ? 'not_known' : 'off', period: null };
}

/**
 * Each person's track record, by person id (every id given has an entry): a half is `off` for
 * everyone while its switch is off, and for a person of whom it is held and not shown or whose
 * office has none; it is `not_known` for a person nothing is on file for. A person on a board roster
 * only has no Funding section, so none is read for them.
 */
export async function loadTrackRecords(
  tx: Db | Tx,
  ctx: RecordContext,
  input: {
    people: readonly { personId: string; rosterOnly: boolean }[];
    standings: RecordStandings;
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
        votes: votesOf(ctx, input.standings, personId),
        funding: funding.get(personId) ?? fundingWithout(ctx),
      },
    ]),
  );
}
