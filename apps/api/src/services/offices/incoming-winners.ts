import { shortTermSeatSql } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  daysUntil,
  displayPersonName,
  nameKey,
  parseSafeUrl,
  sendableAddress,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type {
  NicknamePairs,
  OfficeDetail,
  OfficeSummary,
  TakesOfficeBasis,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { mayBePerson, namesNoPerson, wordsOfNames } from './winner-names.ts';
import type { PersonNames } from './winner-names.ts';

// L-incoming-winners (D-1134): the people elected to an office who do not hold it yet. They are read
// from the certified result, never from a holder row: a holder row without an end is the holder now.
// The line is about a real person, so every doubt ends in silence.

/** The days a winner stays announced: after the first day, or after the election with none known. */
export const INCOMING_WINNER_DAYS = 100;

export type IncomingWinners = NonNullable<OfficeDetail['incomingWinners']>;

/** The winners of one day, with the page that names them. */
type DayWinners = Omit<IncomingWinners, 'earlier'>;

/** The office's newest certified general as stored, with what else is on file since. */
export type IncomingResult = {
  electionDate: string;
  takesOfficeOn: string | null;
  takesOfficeBasis: TakesOfficeBasis | null;
  totalVotes: number | null;
  winnerVotes: number | null;
  candidates: ReadonlyArray<{ name: string; votes: number | null; winner: boolean }> | null;
  sourceUrl: string | null;
  checkedAt: string | null;
  /** A runoff of this general has a result, which is not certified: nobody is elected yet. */
  runoffCounted: boolean;
  /** A runoff of this general is an election on file: the law sets its day whether it is needed or not. */
  runoffDue: boolean;
  /** The day of the last certified special election or unexpired term after this general. */
  specialOn: string | null;
};

/**
 * Whether the one winner of a single seat has more than half of all votes, after which no runoff can
 * follow. A number that is not known, a total below the votes of the named candidates, or a number
 * stated for the winner that is not the winner's own, says no.
 */
function wonByMajority(result: IncomingResult, seats: number, seatsKnown: boolean): boolean {
  const { totalVotes, winnerVotes } = result;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter(({ winner }) => winner);
  if (!seatsKnown || seats !== 1 || winners.length !== 1) {
    return false;
  }
  if (totalVotes === null || winnerVotes === null || winners[0]?.votes !== winnerVotes) {
    return false;
  }
  let named = 0;
  for (const { votes } of candidates) {
    if (votes === null) {
      return false;
    }
    named += votes;
  }
  return totalVotes >= named && winnerVotes * 2 > totalVotes;
}

/**
 * Whether a later special election leaves open who won what. With one seat it always does. On a
 * board no result says whose seat a special election filled; before the first day it can only be a
 * seat of the sitting board, and from that day on, or with no first day known, it can be a winner's.
 */
function unsettledBySpecial(result: IncomingResult, seats: number): boolean {
  const { specialOn, takesOfficeOn } = result;
  return specialOn !== null && (seats <= 1 || takesOfficeOn === null || specialOn >= takesOfficeOn);
}

/**
 * The winners to announce, or null. By D-1134: only with a basis, never with more winners than
 * seats, never while a runoff is open or once a later special election leaves the seat in doubt,
 * and until the winner has stood among the holders or INCOMING_WINNER_DAYS after the first day
 * (after the election when none is known), by the calendar of the office's own zone.
 */
export function incomingWinnersOf(input: {
  result: IncomingResult | null;
  seats: number;
  /** False when `seats` states nothing (D-1111). */
  seatsKnown: boolean;
  /** The people never to announce: whoever holds or held the seat since, and whoever a takedown names. */
  others: readonly PersonNames[];
  nicknames: NicknamePairs;
  timezone: string | null;
  now: Date;
}): DayWinners | null {
  const { result } = input;
  if (
    result === null ||
    result.takesOfficeBasis === null ||
    result.runoffCounted ||
    (result.runoffDue && !wonByMajority(result, input.seats, input.seatsKnown)) ||
    unsettledBySpecial(result, input.seats) ||
    (result.takesOfficeOn !== null && result.takesOfficeOn < result.electionDate)
  ) {
    return null;
  }
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  if (winners.length > input.seats) {
    return null;
  }
  const countedFrom = result.takesOfficeOn ?? result.electionDate;
  if (daysUntil(countedFrom, input.timezone, input.now) < -INCOMING_WINNER_DAYS) {
    return null;
  }
  const names = winners
    .map(({ name }) => name)
    .filter(
      (name) =>
        !namesNoPerson(name) &&
        !input.others.some((each) => mayBePerson(name, each, input.nicknames)),
    )
    .map((name) => displayPersonName(name));
  if (names.length === 0) {
    return null;
  }
  return {
    names,
    takesOfficeOn: result.takesOfficeOn,
    electionDate: result.electionDate,
    sourceUrl: sendableAddress(parseSafeUrl(result.sourceUrl ?? '', SOURCE_URL_MAX)?.url ?? null),
    checkedAt: result.checkedAt,
  };
}

/**
 * The certified results of one day as one: a board that filled two seats in contests of their own has
 * the winners of both, each once. Votes are of one contest and are never added up. Null where the
 * contests differ in the first day or in the source, which one line cannot say of all of them.
 */
export function oneDayOf(rows: readonly IncomingResult[]): IncomingResult | null {
  const [first, ...rest] = rows;
  if (first === undefined || rest.length === 0) {
    return first ?? null;
  }
  const same = rest.every(
    (row) =>
      row.takesOfficeOn === first.takesOfficeOn &&
      row.takesOfficeBasis === first.takesOfficeBasis &&
      row.sourceUrl === first.sourceUrl,
  );
  if (!same) {
    return null;
  }
  const winners = new Map<string, NonNullable<IncomingResult['candidates']>[number]>();
  for (const candidate of rows.flatMap((row) => row.candidates ?? [])) {
    const key = nameKey(candidate.name, null) ?? candidate.name;
    if (candidate.winner && !winners.has(key)) {
      winners.set(key, candidate);
    }
  }
  // The line is as old as the oldest reading it rests on.
  const checked = rows.map((row) => row.checkedAt);
  return {
    ...first,
    totalVotes: null,
    winnerVotes: null,
    candidates: [...winners.values()],
    checkedAt: checked.includes(null)
      ? null
      : checked.reduce((a, b) => (a !== null && b !== null && b < a ? b : a)),
    runoffCounted: rows.some((row) => row.runoffCounted),
    runoffDue: rows.some((row) => row.runoffDue),
  };
}

/** A certified result of the office's newest regular vote: of the general, or of a runoff of it. */
type VoteRow = IncomingResult & { sourceKey: string; seat: string | null };

/**
 * The newest regular vote day by day, the newest first, without the contests whose runoff is still
 * open: a seat of a board can be won in the general and another in a runoff weeks later, on another
 * page. Null when the vote has more winners than the office has seats.
 */
function daysOf(
  rows: readonly VoteRow[],
  office: Pick<OfficeSummary, 'seats' | 'seatsKnown'>,
): IncomingResult[] | null {
  // An election on file names no seat, so a runoff can be of any: a contest of one seat is settled
  // by a majority of its own votes.
  const settled = rows.filter(
    (row) =>
      !row.runoffCounted &&
      (!row.runoffDue ||
        (row.seat === null
          ? wonByMajority(row, office.seats, office.seatsKnown)
          : wonByMajority(row, 1, true))),
  );
  const winners = settled.flatMap((row) =>
    (row.candidates ?? [])
      .filter(({ winner }) => winner)
      .map(({ name }) => nameKey(name, null) ?? name),
  );
  if (new Set(winners).size > office.seats) {
    return null;
  }
  const days = new Map<string, IncomingResult[]>();
  for (const row of settled) {
    days.set(row.electionDate, [
      ...(days.get(row.electionDate) ?? []),
      { ...row, runoffDue: false },
    ]);
  }
  return [...days.values()].flatMap((day) => oneDayOf(day) ?? []);
}

/** SQL: whether a winner of the result `r` stands in the result `s` too, whatever its seat is called. */
function winnerStandsInSql(r: SQL, s: SQL): SQL {
  const people = (of: SQL): SQL =>
    sql`jsonb_array_elements(case when jsonb_typeof(${of}.candidates) = 'array' then ${of}.candidates else '[]' end)`;
  return sql`exists (select 1 from ${people(r)} won, ${people(s)} stood
                     where won -> 'winner' = 'true'::jsonb
                       and os_name_key(won ->> 'name', null) = os_name_key(stood ->> 'name', null))`;
}

/** SQL: whether the result `r` is of an unexpired term, as its key says. */
function unexpiredSql(r: SQL): SQL {
  return sql`(${r}.source_key ~* '\\munexpired\\M' or ${shortTermSeatSql(r)})`;
}

/** SQL: whether a general of the office was held, or is due, after the result `r` and before a day. */
function generalBetweenSql(day: SQL): SQL {
  return sql`(exists (select 1 from results g where g.office_id = r.office_id and g.kind = 'general'
                        and g.election_date > r.election_date and g.election_date < ${day})
              or exists (select 1 from elections g where g.office_id = r.office_id and g.kind = 'general'
                           and g.election_date > r.election_date and g.election_date < ${day}))`;
}

/** The nickname pairs that name one of these words, on either side. */
export async function nicknamePairsOf(db: Db, words: readonly string[]): Promise<NicknamePairs> {
  // index: given_name_aliases_pkey, given_name_aliases_alias
  const rows = await db.execute<{ pair: string }>(
    sql`select canonical || '|' || alias as pair
        from given_name_aliases
        where canonical = any(${sql.param(words)}::text[]) or alias = any(${sql.param(words)}::text[])`,
    'objects',
  );
  return new Set(rows.map((row) => row.pair));
}

/** The person keys that end in the person's name (contracts/02 1.4). */
const NAMED_PERSON_KEY = /^(?:(?:result|roster|irs990):[^:]+:|filing:.*\|)([^:|]+)$/u;

type TakedownRow = PersonNames & { table: string; personKey: string; known: boolean };

/**
 * The names of everybody a whole-row takedown keeps out who may be a winner of the office: by a seat
 * of this office, or by a candidacy or as a person anywhere. A deleted row leaves only its key, so the name is read from the person, from the key, or from both. Null when a seat of this
 * office was taken down and nothing says whose it was: it can have been any winner's.
 */
async function takenDownNames(db: Db, officeKey: string): Promise<PersonNames[] | null> {
  // index: suppressions_target_key; people_source_key_key, person_aliases_pkey
  const rows = await db.execute<TakedownRow>(
    sql`select x.target_table as "table", x.person_key as "personKey",
               p.id is not null as known, coalesce(p.name, '') as name, p.first_name as first,
               p.middle_name as middle, p.last_name as last,
               array(select a.alias from person_aliases a where a.person_id = p.id) as aliases
        from (select s.target_table, s.target_key,
                     case s.target_table
                       when 'people' then s.target_key
                       when 'candidacies' then 'filing:' || s.target_key
                       else regexp_replace(substr(s.target_key, length(${officeKey}::text) + 2),
                                           '\\|[^|]*$', '')
                     end as person_key
              from suppressions s
              where s.field = '*'
                and (s.target_table in ('people', 'candidacies')
                     or (s.target_table = 'officeholders'
                         and starts_with(s.target_key, ${`${officeKey}|`}::text)))) x
        left join people p on p.source_key = x.person_key`,
    'objects',
  );
  const out: PersonNames[] = [];
  for (const { table, personKey, known, ...person } of rows) {
    const named = NAMED_PERSON_KEY.exec(personKey)?.[1];
    if (known) {
      out.push(person);
    }
    if (named !== undefined) {
      out.push({ name: named, first: null, middle: null, last: null, aliases: [] });
    }
    if (table === 'officeholders' && !known && named === undefined) {
      return null;
    }
  }
  return out;
}

/** The winners of one office who do not hold it yet; null from the last day of its government on. */
export async function loadIncomingWinners(
  db: Db,
  input: {
    office: Pick<OfficeSummary, 'id' | 'seats' | 'seatsKnown' | 'endedOn'>;
    timezone: string | null;
    now: Date;
  },
): Promise<IncomingWinners | null> {
  const { office, timezone, now } = input;
  if (office.endedOn !== null) {
    return null;
  }
  // A runoff belongs to this general unless another general lies between them. A retired election
  // counts: a load that no longer names a runoff does not say who won it. A runoff of one seat leaves
  // the other seats' winners as they are; one without a seat can be of any.
  // index: offices_pkey; results_contest_key (office prefix, backward), elections_contest_key
  const rows = await db.execute<VoteRow>(
    sql`with newest as (
          select r.election_date, r.kind
          from results r
          where r.office_id = ${office.id}::uuid and r.certified and r.party is null
            and r.kind in ('general', 'general_runoff')
            and not ${unexpiredSql(sql`r`)}
          order by r.election_date desc, r.kind desc
          limit 1)
        select o.source_key as "sourceKey",
               r.seat,
               r.election_date::text as "electionDate",
               r.takes_office_on::text as "takesOfficeOn",
               r.takes_office_basis as "takesOfficeBasis",
               r.total_votes as "totalVotes",
               r.winner_votes as "winnerVotes",
               r.candidates,
               r.source_url as "sourceUrl",
               to_char(r.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt",
               exists (select 1 from results s
                       where s.office_id = r.office_id and s.kind = 'general_runoff'
                         and s.election_date > r.election_date
                         and (s.seat is null or r.seat is null or s.seat = r.seat
                              or ${winnerStandsInSql(sql`r`, sql`s`)})
                         and not ${generalBetweenSql(sql`s.election_date`)}) as "runoffCounted",
               exists (select 1 from elections e
                       where e.office_id = r.office_id and e.kind = 'general_runoff'
                         and e.election_date > r.election_date
                         and not ${generalBetweenSql(sql`e.election_date`)}) as "runoffDue",
               (select max(s.election_date)::text from results s
                where s.office_id = r.office_id and s.certified
                  and s.election_date > r.election_date
                  and (s.kind = 'special' or ${unexpiredSql(sql`s`)})) as "specialOn"
        from newest
        join results r on (r.election_date = newest.election_date and r.kind = newest.kind)
                       or (newest.kind = 'general_runoff' and r.kind in ('general', 'general_runoff')
                           and r.seat is not null and r.election_date < newest.election_date
                           and not ${generalBetweenSql(sql`newest.election_date`)})
        join offices o on o.id = r.office_id and o.retired_at is null
        where r.office_id = ${office.id}::uuid and r.certified and r.party is null
          and not ${unexpiredSql(sql`r`)}
        order by r.election_date desc, length(r.seat) nulls first, r.seat`,
    'objects',
  );
  const [row] = rows;
  const days = daysOf(rows, office) ?? [];
  const announced = (others: readonly PersonNames[], nicknames: NicknamePairs): DayWinners[] =>
    days.flatMap(
      (result) =>
        incomingWinnersOf({
          result,
          seats: office.seats,
          seatsKnown: office.seatsKnown,
          others,
          nicknames,
          timezone,
          now,
        }) ?? [],
    );
  const unmatched = announced([], new Set());
  const oldest = unmatched.at(-1);
  // Nearly every office stops here, before its holders and the takedowns are read.
  if (row === undefined || oldest === undefined) {
    return null;
  }
  const [holders, takenDown] = await Promise.all([
    // Everybody who holds the office or left it since the election, one the page leaves out included.
    // index: officeholders_office, people_pkey, person_aliases_pkey
    db.execute<PersonNames>(
      sql`select p.name, p.first_name as first, p.middle_name as middle, p.last_name as last,
                 array(select a.alias from person_aliases a where a.person_id = p.id) as aliases
          from officeholders oh
          join people p on p.id = oh.person_id
          where oh.office_id = ${office.id}::uuid
            and (oh.until is null or oh.until >= ${oldest.electionDate}::date)`,
      'objects',
    ),
    takenDownNames(db, row.sourceKey),
  ]);
  if (takenDown === null) {
    return null;
  }
  const others = [...holders, ...takenDown];
  const nicknames =
    others.length === 0
      ? new Set<string>()
      : await nicknamePairsOf(
          db,
          wordsOfNames(
            unmatched.flatMap(({ names }) => names),
            others,
          ),
        );
  const [newest, ...earlier] = announced(others, nicknames);
  return newest === undefined ? null : { ...newest, earlier };
}
