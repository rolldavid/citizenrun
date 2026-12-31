// Body members and the completeness check (PIPE-records-claims steps 1 and 6; PC12B-44): one
// `record_body_members` row per current member with a linked row in the window, and an earlier
// member's row only through a reviewed earlier-office link (DATA-records-prior-office), measured
// against the member's own service, with tally-only roll calls left out. Pure.
import {
  BRecordBodyMemberSchema,
  type BMemberVote,
  type BRecordBodyMember,
} from '@citizenrun/shared/kinds';
import { bodyMemberKey } from '@citizenrun/shared/record';
import { byteOrder, maxDate, minDate } from './claims.ts';

type MemberVoteRow = BMemberVote;
type VoteBasis = NonNullable<MemberVoteRow['vote_basis']>;
type MemberRow = BRecordBodyMember;

export type ServiceWindow = {
  readonly personKey: string;
  readonly firstDay: string;
  readonly lastDay: string | null;
};

export type MembersInput = {
  readonly body: { readonly key: string; readonly windowFrom: string };
  /** Every ingested roll call of the body in the window; committee votes excluded; hasMemberVotes false for a tally-only roll call. */
  readonly chamberRollCalls: readonly {
    readonly key: string;
    readonly date: string;
    readonly hasMemberVotes: boolean;
    /** `tally_derived` for a roll call worked out from its result; absent reads as named (D-1138). */
    readonly voteBasis?: VoteBasis | undefined;
  }[];
  /** Linked rows of known people. */
  readonly votes: readonly {
    readonly rollCallKey: string;
    readonly personKey: string;
    readonly option: MemberVoteRow['option'];
    /** The vote's own basis; absent reads as its roll call's. */
    readonly voteBasis?: VoteBasis | undefined;
  }[];
  /** Adapter service dates (states, PC12B-39) or serviceFromVotes (Congress). */
  readonly service: readonly ServiceWindow[];
  /** Person key -> office key: the body's current officeholders. */
  readonly current: ReadonlyMap<string, string>;
  /**
   * Person key -> start date of the current officeholding (`officeholder.since`), when known.
   * Prevents partial-session special-election winners or returning members with a service break
   * from being measured against roll calls before their current term began.
   */
  readonly currentSince?: ReadonlyMap<string, string>;
  /** Person key -> reviewed window in this body (applyPriorOfficeLinks().windows); absent reads as none. */
  readonly priorOffice?: ReadonlyMap<string, { readonly from: string; readonly to: string }>;
};

export type BodyMembersResult = {
  readonly members: MemberRow[];
  readonly counts: {
    /** A reviewed link to the body the person sits in now: the person is current. */
    readonly prior_office_current: number;
  };
};

/** The options that are a vote cast (the summary's T). */
const CAST: ReadonlySet<MemberVoteRow['option']> = new Set(['yes', 'no', 'present', 'abstain']);

/**
 * Whether a vote counts in `votes_cast`: a yes, no, present or abstain the record prints by name. A
 * vote worked out from the result is linked and never a recorded vote cast (D-1138).
 */
export function isRecordedCast(
  option: MemberVoteRow['option'],
  voteBasis: VoteBasis | undefined,
  rollCallBasis: VoteBasis | undefined,
): boolean {
  return CAST.has(option) && (voteBasis ?? rollCallBasis ?? 'named') === 'named';
}

/** First and last roll call with a linked row, per person, for a source with no service dates (Voteview). */
export function serviceFromVotes(
  rollCalls: MembersInput['chamberRollCalls'],
  votes: MembersInput['votes'],
): ServiceWindow[] {
  const dateOf = new Map(rollCalls.map((rollCall) => [rollCall.key, rollCall.date] as const));
  const spans = new Map<string, { first: string; last: string }>();
  for (const vote of votes) {
    const date = dateOf.get(vote.rollCallKey);
    if (date === undefined) {
      continue;
    }
    const span = spans.get(vote.personKey);
    spans.set(
      vote.personKey,
      span === undefined
        ? { first: date, last: date }
        : { first: minDate(span.first, date), last: maxDate(span.last, date) },
    );
  }
  return [...spans.keys()].sort(byteOrder).flatMap((personKey) => {
    const span = spans.get(personKey);
    return span === undefined ? [] : [{ personKey, firstDay: span.first, lastDay: span.last }];
  });
}

export function buildBodyMembers(i: MembersInput): MemberRow[] {
  return buildBodyMembersCounted(i).members;
}

/**
 * The body's member rows with their counts. A current officeholder gets the current row (a
 * reviewed link to the same body changes nothing). A person who is not current gets a row only
 * through a reviewed earlier-office link: `is_current` false, no office key, the days clipped to
 * the link's window and the body's window, the counts taken over those days. Every other former
 * member gets no row (DATA-records-prior-office).
 */
export function buildBodyMembersCounted(i: MembersInput): BodyMembersResult {
  const inWindow = i.chamberRollCalls.filter((rollCall) => rollCall.date >= i.body.windowFrom);
  const dateOf = new Map(inWindow.map((rollCall) => [rollCall.key, rollCall.date] as const));
  const rowsOf = new Map<string, Map<string, MembersInput['votes'][number]>>();
  for (const vote of i.votes) {
    if (!dateOf.has(vote.rollCallKey)) {
      continue;
    }
    const rows = rowsOf.get(vote.personKey) ?? new Map<string, MembersInput['votes'][number]>();
    rows.set(vote.rollCallKey, vote);
    rowsOf.set(vote.personKey, rows);
  }
  const serviceOf = new Map(i.service.map((window) => [window.personKey, window] as const));
  const priorOffice = i.priorOffice ?? new Map<string, { from: string; to: string }>();
  const withVotes = inWindow.filter((rollCall) => rollCall.hasMemberVotes);
  const members: MemberRow[] = [];
  let priorOfficeCurrent = 0;
  for (const [personKey, rows] of rowsOf) {
    const office = i.current.get(personKey);
    const link = priorOffice.get(personKey);
    const service = serviceOf.get(personKey);
    let firstDay: string;
    let lastDay: string | null = null;
    if (office !== undefined) {
      if (link !== undefined) {
        priorOfficeCurrent += 1; // a link to the body the person sits in now is no earlier office
      }
      const linkedDates = [...rows.keys()].flatMap((key) => {
        const date = dateOf.get(key);
        return date === undefined ? [] : [date];
      });
      const baseFirstDay = maxDate(
        service?.firstDay ?? linkedDates.reduce(minDate),
        i.body.windowFrom,
      );
      firstDay = baseFirstDay;
      const since = i.currentSince?.get(personKey);
      const sinceFloor = since === undefined ? null : maxDate(since, i.body.windowFrom);
      if (sinceFloor !== null && sinceFloor > baseFirstDay) {
        const baseServed = withVotes.filter((rollCall) => rollCall.date >= baseFirstDay);
        let baseLinked = 0;
        for (const rollCall of baseServed) {
          if (rows.has(rollCall.key)) baseLinked += 1;
        }
        if (baseLinked * 20 < baseServed.length * 19) {
          const sinceServed = withVotes.filter((rollCall) => rollCall.date >= sinceFloor);
          let sinceLinked = 0;
          for (const rollCall of sinceServed) {
            if (rows.has(rollCall.key)) sinceLinked += 1;
          }
          if (sinceLinked > 0) {
            firstDay = sinceFloor;
          }
        }
      }
    } else if (link !== undefined) {
      firstDay = maxDate(maxDate(service?.firstDay ?? link.from, link.from), i.body.windowFrom);
      lastDay = minDate(service?.lastDay ?? link.to, link.to);
      if (lastDay < firstDay) {
        continue; // the reviewed service lies wholly before the body's window
      }
    } else {
      continue; // a former member with no reviewed link has no row
    }
    const end = lastDay;
    const served = withVotes.filter(
      (rollCall) => rollCall.date >= firstDay && (end === null || rollCall.date <= end),
    );
    let linked = 0;
    let cast = 0;
    for (const rollCall of served) {
      const vote = rows.get(rollCall.key);
      if (vote === undefined) {
        continue;
      }
      linked += 1;
      if (isRecordedCast(vote.option, vote.voteBasis, rollCall.voteBasis)) {
        cast += 1;
      }
    }
    const row = BRecordBodyMemberSchema.safeParse({
      source_key: bodyMemberKey({ bodyKey: i.body.key, personKey }),
      body_key: i.body.key,
      person_key: personKey,
      office_key: office ?? null,
      first_day: firstDay,
      last_day: lastDay,
      is_current: office !== undefined,
      roll_calls_in_service: served.length,
      roll_calls_linked: linked,
      complete: linked * 20 >= served.length * 19,
      votes_cast: cast,
    });
    if (!row.success) {
      throw new RangeError(
        `member builder produced an invalid row: ${row.error.issues.map((issue) => issue.message).join(', ')}`,
      );
    }
    members.push(row.data);
  }
  members.sort((a, b) => byteOrder(a.source_key, b.source_key));
  return { members, counts: { prior_office_current: priorOfficeCurrent } };
}

/** Latest in-window floor roll with member-level source data, even if no votes were linked. */
export function latestMemberRoll(
  rolls: readonly { kind: string; vote_date: string; tally_only: boolean }[],
  asOf: string,
): string | null {
  let latest: string | null = null;
  for (const row of rolls) {
    if (row.kind === 'committee' || row.tally_only || row.vote_date > asOf) continue;
    if (latest === null || row.vote_date > latest) latest = row.vote_date;
  }
  return latest;
}

/**
 * PC12B-34. Include current people independently known to have served during a member-level
 * floor vote. An unlinked person can only lower the share, never acquire a published record.
 * Only when there is no current member do reviewed former members supply the denominator.
 */
export function completeShare(
  members: readonly MemberRow[],
  serving: Iterable<string> = [],
): {
  complete: number;
  of: number;
  moreThanHalf: boolean;
} {
  const current = members.filter((member) => member.is_current);
  const people = new Set(serving);
  for (const member of current) people.add(member.person_key);
  const pool = people.size > 0 ? current : members;
  const of = people.size || members.length;
  const complete = pool.filter((member) => member.complete).length;
  return { complete, of, moreThanHalf: complete * 2 > of };
}
