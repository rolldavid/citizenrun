import { electionStandsAloneSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { choicesOf, nameKey, openSeatOf } from '@citizenrun/shared';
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
  /** What a result says of the first day of the terms; an election says nothing of it. */
  takesOfficeOn: string | null;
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
               null::text[] as winners, null as "takesOfficeOn"
        from elections e
        where e.office_id = ${officeId}::uuid
          and (e.retired_at is null
               or (e.election_date < ${today}::date and e.retired_at >= e.election_date))
          and ${electionStandsAloneSql('e')}
        union all
        select r.election_date::text, r.kind, null,
               array(select c ->> 'name' from jsonb_array_elements(
                       case when jsonb_typeof(r.candidates) = 'array' then r.candidates else '[]' end) c
                     where (c ->> 'winner')::boolean and c ->> 'name' is not null),
               r.takes_office_on::text
        from results r
        where r.office_id = ${officeId}::uuid and r.election_date < ${today}::date
          and r.kind in ('general', 'general_runoff', 'special')`,
    'objects',
  );
}

/**
 * Why each holder is not in the next race for their seat, by person id: only where the fact speaks
 * for the seat's next vote, so nothing is said once voters have chosen who follows. One statement
 * for the office, and none where no holder's row says either.
 */
export async function loadLeaving(
  db: Db,
  input: {
    office: Pick<OfficeSummary, 'id' | 'seats' | 'seatsKnown' | 'bodySize' | 'endedOn'> &
      Pick<OfficeDetail, 'termYears' | 'termLimitTerms'>;
    /** The office's own calendar day. */
    today: string;
    holders: readonly OfficeholderInput[];
    says: ReadonlyMap<string, HolderSays>;
  },
): Promise<ReadonlyMap<string, Leaving>> {
  const { office, today, holders, says } = input;
  if (says.size === 0 || office.endedOn !== null) {
    return new Map();
  }
  const votes = await readVotes(db, office.id, today);
  const choices = choicesOf(
    votes.map(({ takesOfficeOn, winners, ...vote }) =>
      winners === null ? vote : { ...vote, takesOfficeOn },
    ),
    today,
  );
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
            termCounted: said.termLimited?.derived !== undefined,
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
