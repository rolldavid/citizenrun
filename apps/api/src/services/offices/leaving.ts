import { electionStandsAloneSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { choicesOf, nameKey, openSeatOf, termsAtLimit } from '@citizenrun/shared';
import type { ElectionView, FieldMeta, OfficeDetail, OfficeSummary } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { OfficeholderInput } from './office-detail.ts';

// Who of an office's holders is known not to be in the next race for their seat: they have reached
// the term limit, or are not running. The meaning is the shared openSeatOf's, asked of one holder.

type Leaving = OfficeDetail['officeholders'][number]['leaving'];

/** What a holder's row says of the next race, each with its proof; a fact with no proof is not said. */
export type HolderSays = {
  first: string | null;
  last: string | null;
  suffix: string | null;
  termLimited: FieldMeta | null;
  notRunning: FieldMeta | null;
};

type VoteRow = Pick<ElectionView, 'electionDate' | 'kind'> & {
  electsOutright: boolean | null;
  /** The winners a result names; null for an election. */
  winners: string[] | null;
};

const SUFFIX = / (jr|sr|ii|iii|iv|v)$/u;

/** Whether a winner's name is the person's: the whole first and last name, in that order, and the same mark after it. */
export function namesThePerson(
  winner: string,
  person: Pick<HolderSays, 'first' | 'last' | 'suffix'>,
): boolean {
  const key = nameKey(winner, null);
  const first = nameKey(person.first, null);
  const last = nameKey(person.last, null);
  if (key === null || first === null || last === null) {
    return false;
  }
  const mark = SUFFIX.exec(key)?.[1] ?? null;
  const name = key.replace(SUFFIX, '');
  return (
    mark === nameKey(person.suffix, null) &&
    (name === `${first} ${last}` || (name.startsWith(`${first} `) && name.endsWith(` ${last}`)))
  );
}

/** The votes on the office, held and to come, on file as an election or as a result. */
async function readVotes(db: Db, officeId: string, today: string): Promise<VoteRow[]> {
  // An election the files dropped after its day was held; one dropped before it was withdrawn.
  // index: elections_contest_key (office_id prefix), results_contest_key (office_id prefix)
  return db.execute<VoteRow>(
    sql`select e.election_date::text as "electionDate", e.kind, e.elects_outright as "electsOutright",
               null::text[] as winners
        from elections e
        where e.office_id = ${officeId}::uuid
          and (e.retired_at is null
               or (e.election_date < ${today}::date and e.retired_at >= e.election_date))
          and ${electionStandsAloneSql('e')}
        union all
        select r.election_date::text, r.kind, null,
               array(select c ->> 'name' from jsonb_array_elements(
                       case when jsonb_typeof(r.candidates) = 'array' then r.candidates else '[]' end) c
                     where (c ->> 'winner')::boolean and c ->> 'name' is not null)
        from results r
        where r.office_id = ${officeId}::uuid and r.election_date < ${today}::date
          and r.kind in ('general', 'general_runoff', 'special')`,
    'objects',
  );
}

const NAMESAKES_MAX = 1000;

type OtherWin = { name: string; electionDate: string };

/**
 * The wins on file in other offices of the state after `since`, of people whose name holds one of the
 * last names. The names are in lower case, as written and as their key: a coarse and quick sieve,
 * after which each name is held against the person's.
 */
async function readOtherWins(
  db: Db,
  input: { officeId: string; state: string; since: string; lastNames: readonly string[] },
): Promise<OtherWin[]> {
  // The few wins of the names first, so only their offices are looked up: the limit is far above
  // them, and tells the planner that they are few.
  // index: results_date, offices_pkey
  return db.execute<OtherWin>(
    sql`with won as materialized (
          select r.office_id, r.election_date, c ->> 'name' as name
          from results r
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(r.candidates) = 'array' then r.candidates else '[]' end) c
          where r.election_date > ${input.since}::date
            and r.kind in ('general', 'general_runoff', 'special')
            and r.office_id <> ${input.officeId}::uuid
            and (c ->> 'winner')::boolean
            and exists (
              select 1 from unnest(${sql.param([...input.lastNames])}::text[]) as last(name)
              where strpos(lower(c ->> 'name'), last.name) > 0)
          limit ${NAMESAKES_MAX}
        )
        select won.name, won.election_date::text as "electionDate"
        from won
        join offices o on o.id = won.office_id
        where o.state = ${input.state}`,
    'objects',
  );
}

/**
 * What the holders' rows say, less a term limit of our own count that does not stand: one that is
 * not the limit itself by the holder's days in the seat, or that runs over years in which the holder
 * won another office. What a source says itself stands.
 */
async function standing(
  db: Db,
  input: Parameters<typeof loadLeaving>[1],
): Promise<Map<string, HolderSays>> {
  const { office, today } = input;
  const since = new Map(input.holders.map((holder) => [holder.person.id, holder.since]));
  const counted = new Map<string, { since: string; last: string[] }>();
  const says = new Map<string, HolderSays>();
  for (const [id, said] of input.says) {
    if (said.termLimited?.derived === undefined) {
      says.set(id, said);
      continue;
    }
    const from = since.get(id) ?? null;
    const key = nameKey(said.last, null);
    if (from !== null && key !== null && termsAtLimit({ ...office, since: from }, today) !== null) {
      counted.set(id, { since: from, last: [key, (said.last ?? key).toLowerCase()] });
      says.set(id, said);
    } else if (said.notRunning !== null) {
      says.set(id, { ...said, termLimited: null });
    }
  }
  const [first] = [...counted.values()].map((each) => each.since).sort();
  if (first === undefined) {
    return says;
  }
  const wins = await readOtherWins(db, {
    officeId: office.id,
    state: office.state,
    since: first,
    lastNames: [...counted.values()].flatMap(({ last }) => last),
  });
  for (const [id, count] of counted) {
    const said = says.get(id);
    if (
      said !== undefined &&
      wins.some((win) => win.electionDate > count.since && namesThePerson(win.name, said))
    ) {
      says.set(id, { ...said, termLimited: null });
    }
  }
  return says;
}

/**
 * Why each holder is not in the next race for their seat, by person id: only where the fact speaks
 * for the seat's next vote, so nothing is said once voters have chosen who follows. No statement
 * where no holder's row says either; else one for the office, and one more for a count of ours.
 */
export async function loadLeaving(
  db: Db,
  input: {
    office: Pick<OfficeSummary, 'id' | 'state' | 'seats' | 'seatsKnown' | 'bodySize' | 'endedOn'> &
      Pick<OfficeDetail, 'termYears' | 'termLimitTerms'>;
    /** The office's own calendar day. */
    today: string;
    holders: readonly OfficeholderInput[];
    says: ReadonlyMap<string, HolderSays>;
  },
): Promise<ReadonlyMap<string, Leaving>> {
  const { office, today, holders } = input;
  if (input.says.size === 0 || office.endedOn !== null) {
    return new Map();
  }
  const says = await standing(db, input);
  if (says.size === 0) {
    return new Map();
  }
  const votes = await readVotes(db, office.id, today);
  const choices = choicesOf(votes, today);
  const winners = votes.flatMap((vote) =>
    vote.electionDate === choices.lastChoice ? (vote.winners ?? []) : [],
  );
  const seat = { ...office, vacantSeatsUpNext: null, leftOn: null, ...choices };
  return new Map(
    holders.flatMap((holder): [string, Leaving][] => {
      const said = says.get(holder.person.id);
      if (said === undefined) {
        return [];
      }
      const reason = openSeatOf(
        seat,
        [
          {
            until: holder.until,
            termEndedOn: holder.termEndedOn,
            since: holder.since,
            termEnd: holder.termEnd,
            wonLastChoice: winners.some((winner) => namesThePerson(winner, said)),
            seatUpNext: holder.seatUpNext,
            termLimited: said.termLimited === null ? null : true,
            notRunning: said.notRunning === null ? null : true,
          },
        ],
        today,
      );
      const meta = reason === 'term_limited' ? said.termLimited : said.notRunning;
      return (reason === 'term_limited' || reason === 'not_running') && meta !== null
        ? [[holder.person.id, { reason, meta }]]
        : [];
    }),
  );
}
