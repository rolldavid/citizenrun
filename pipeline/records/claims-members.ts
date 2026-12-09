// Body members and the completeness check (PIPE-records-claims steps 1 and 6; PC12B-44): one
// `record_body_members` row per person with a linked row in the window, measured against the
// member's own service, with tally-only roll calls left out. Pure.
import {
  BRecordBodyMemberSchema,
  type BMemberVote,
  type BRecordBodyMember,
} from '@citizenrun/shared/kinds';
import { bodyMemberKey } from '@citizenrun/shared/record';
import { byteOrder, maxDate, minDate } from './claims.ts';

type MemberVoteRow = BMemberVote;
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
  }[];
  /** Linked rows of known people. */
  readonly votes: readonly {
    readonly rollCallKey: string;
    readonly personKey: string;
    readonly option: MemberVoteRow['option'];
  }[];
  /** Adapter service dates (states, PC12B-39) or serviceFromVotes (Congress). */
  readonly service: readonly ServiceWindow[];
  /** Person key -> office key: the body's current officeholders. */
  readonly current: ReadonlyMap<string, string>;
};

/** The options that are a recorded vote cast (the summary's T). */
const CAST: ReadonlySet<MemberVoteRow['option']> = new Set(['yes', 'no', 'present', 'abstain']);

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
  const inWindow = i.chamberRollCalls.filter((rollCall) => rollCall.date >= i.body.windowFrom);
  const dateOf = new Map(inWindow.map((rollCall) => [rollCall.key, rollCall.date] as const));
  const rowsOf = new Map<string, Map<string, MemberVoteRow['option']>>();
  for (const vote of i.votes) {
    if (!dateOf.has(vote.rollCallKey)) {
      continue;
    }
    const rows = rowsOf.get(vote.personKey) ?? new Map<string, MemberVoteRow['option']>();
    rows.set(vote.rollCallKey, vote.option);
    rowsOf.set(vote.personKey, rows);
  }
  const serviceOf = new Map(i.service.map((window) => [window.personKey, window] as const));
  const withVotes = inWindow.filter((rollCall) => rollCall.hasMemberVotes);
  const members: MemberRow[] = [];
  for (const [personKey, rows] of rowsOf) {
    const linkedDates = [...rows.keys()].flatMap((key) => {
      const date = dateOf.get(key);
      return date === undefined ? [] : [date];
    });
    const firstLinked = linkedDates.reduce(minDate);
    const lastLinked = linkedDates.reduce(maxDate);
    const service = serviceOf.get(personKey);
    const firstDay = maxDate(service?.firstDay ?? firstLinked, i.body.windowFrom);
    const office = i.current.get(personKey);
    let lastDay: string | null = null;
    if (office === undefined) {
      const end = service?.lastDay ?? lastLinked;
      lastDay = end < firstDay ? firstDay : end;
    }
    const served = withVotes.filter(
      (rollCall) => rollCall.date >= firstDay && (lastDay === null || rollCall.date <= lastDay),
    );
    let linked = 0;
    let cast = 0;
    for (const rollCall of served) {
      const option = rows.get(rollCall.key);
      if (option === undefined) {
        continue;
      }
      linked += 1;
      if (CAST.has(option)) {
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
  return members.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/** PC12B-34: more than half of the body's current members complete (all members when none is current). */
export function completeShare(members: readonly MemberRow[]): {
  complete: number;
  of: number;
  moreThanHalf: boolean;
} {
  const current = members.filter((member) => member.is_current);
  const pool = current.length > 0 ? current : members;
  const complete = pool.filter((member) => member.complete).length;
  return { complete, of: pool.length, moreThanHalf: complete * 2 > pool.length };
}
