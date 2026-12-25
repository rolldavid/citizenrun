import type { Db } from '@citizenrun/db';
import {
  daysUntil,
  displayPersonName,
  nameKey,
  namesShareKey,
  nicknameHit,
  parseName,
  parseSafeUrl,
  SOURCE_URL_MAX,
} from '@citizenrun/shared';
import type {
  NameParts,
  NicknamePairs,
  OfficeDetail,
  OfficeSummary,
  TakesOfficeBasis,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// L-incoming-winners (D-1134): the people elected to an office who do not hold it yet. They are read
// from the certified result, never from a holder row: a holder row without an end is the holder now.

/** The days a winner stays announced: after the first day, or after the election with none known. */
export const INCOMING_WINNER_DAYS = 100;

export type IncomingWinners = NonNullable<OfficeDetail['incomingWinners']>;

/** The office's newest certified general as stored, with what has happened since. */
export type IncomingResult = {
  electionDate: string;
  takesOfficeOn: string | null;
  takesOfficeBasis: TakesOfficeBasis | null;
  candidates: ReadonlyArray<{ name: string; winner: boolean }> | null;
  sourceUrl: string | null;
  checkedAt: string | null;
  /** A certified special election or unexpired term of a later day: who holds the seat has changed since. */
  supersededBySpecial: boolean;
};

/** One current holder by every name on file. */
export type HolderNames = {
  name: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  aliases: readonly string[];
};

/** Two running mates on one line of a result: "Jane Roe / John Doe". */
const TICKET = /\s*(?:\/|&|\+|;)\s*|\s+and\s+/iu;

function winnerForms(name: string): NameParts[] {
  const mates = name.split(TICKET).filter((part) => part !== '');
  return [name, ...(mates.length > 1 ? mates : [])].map((part) => parseName(part));
}

function holderForms(holder: HolderNames): NameParts[] {
  const own = parseName(holder.name);
  return [
    own,
    ...(holder.first === null && holder.last === null
      ? []
      : [{ ...own, first: holder.first, middle: holder.middle, last: holder.last }]),
    ...holder.aliases.map((alias) => parseName(alias)),
  ];
}

/** Whether two first names may be one person's: one missing, an initial, a nickname or a middle name. */
function firstNamesAgree(a: NameParts, b: NameParts, pairs: NicknamePairs): boolean {
  const firstA = nameKey(a.first, null);
  const firstB = nameKey(b.first, null);
  if (firstA === null || firstB === null) {
    return true;
  }
  if ((firstA.length === 1 || firstB.length === 1) && firstA.charAt(0) === firstB.charAt(0)) {
    return true;
  }
  const middles = (parts: NameParts): string[] => (nameKey(parts.middle, null) ?? '').split(' ');
  return (
    middles(a).includes(firstB) ||
    middles(b).includes(firstA) ||
    nicknameHit(a.first, b.first, a.nickname, b.nickname, pairs)
  );
}

/**
 * Whether a winner's name can be the holder's: a shared name key, or the same last name with first
 * names that may be one person's. A doubt counts as the same person, because a holder who was
 * elected again must never be announced as new. Two different suffixes, Jr. and Sr., are two people.
 */
export function mayBeHolder(winner: string, holder: HolderNames, pairs: NicknamePairs): boolean {
  const forms = holderForms(holder);
  return winnerForms(winner).some((a) =>
    forms.some((b) => {
      if (a.suffix !== null && b.suffix !== null && a.suffix !== b.suffix) {
        return false;
      }
      const lastA = nameKey(null, a.last);
      return (
        namesShareKey(a, b) ||
        (lastA !== null && lastA === nameKey(null, b.last) && firstNamesAgree(a, b, pairs))
      );
    }),
  );
}

/**
 * The winners to announce, or null. By D-1134: only with a basis, never with more winners than
 * seats, never once a later special election was certified, and until the winner stands among the
 * holders or INCOMING_WINNER_DAYS after the first day (after the election when none is known), by
 * the calendar of the office's own zone.
 */
export function incomingWinnersOf(input: {
  result: IncomingResult | null;
  seats: number;
  holders: readonly HolderNames[];
  nicknames: NicknamePairs;
  timezone: string | null;
  now: Date;
}): IncomingWinners | null {
  const { result } = input;
  if (result === null || result.takesOfficeBasis === null || result.supersededBySpecial) {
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
    .filter(({ name }) => !input.holders.some((each) => mayBeHolder(name, each, input.nicknames)))
    .map(({ name }) => displayPersonName(name));
  if (names.length === 0) {
    return null;
  }
  return {
    names,
    takesOfficeOn: result.takesOfficeOn,
    electionDate: result.electionDate,
    sourceUrl: parseSafeUrl(result.sourceUrl ?? '', SOURCE_URL_MAX)?.url ?? null,
    checkedAt: result.checkedAt,
  };
}

/** SQL: whether a result is of an unexpired term, as its key says. */
function unexpiredSql(key: SQL): SQL {
  return sql`${key} ~* '\\munexpired\\M'`;
}

/** The nickname pairs that name one of these first names, on either side. */
async function nicknamePairsOf(db: Db, names: readonly NameParts[]): Promise<NicknamePairs> {
  const firsts = [
    ...new Set(
      names.map((parts) => nameKey(parts.first, null)).filter((key): key is string => key !== null),
    ),
  ];
  if (firsts.length === 0) {
    return new Set();
  }
  // index: given_name_aliases_pkey, given_name_aliases_alias
  const rows = await db.execute<{ pair: string }>(
    sql`select canonical || '|' || alias as pair
        from given_name_aliases
        where canonical = any(${sql.param(firsts)}::text[]) or alias = any(${sql.param(firsts)}::text[])`,
    'objects',
  );
  return new Set(rows.map((row) => row.pair));
}

/** The winners of one office who do not hold it yet; null from the last day of its government on. */
export async function loadIncomingWinners(
  db: Db,
  input: {
    office: Pick<OfficeSummary, 'id' | 'seats' | 'endedOn'>;
    timezone: string | null;
    now: Date;
  },
): Promise<IncomingWinners | null> {
  const { office, timezone, now } = input;
  if (office.endedOn !== null) {
    return null;
  }
  // index: results_contest_key (office prefix, backward)
  const [result] = await db.execute<IncomingResult>(
    sql`select r.election_date::text as "electionDate",
               r.takes_office_on::text as "takesOfficeOn",
               r.takes_office_basis as "takesOfficeBasis",
               r.candidates,
               r.source_url as "sourceUrl",
               to_char(r.checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "checkedAt",
               exists (select 1 from results s
                       where s.office_id = r.office_id and s.certified
                         and s.election_date > r.election_date
                         and (s.kind = 'special' or ${unexpiredSql(sql`s.source_key`)}))
                 as "supersededBySpecial"
        from results r
        where r.office_id = ${office.id}::uuid and r.certified and r.party is null
          and r.kind in ('general', 'general_runoff')
          and not ${unexpiredSql(sql`r.source_key`)}
        order by r.election_date desc, r.kind desc
        limit 1`,
    'objects',
  );
  const read = { result: result ?? null, seats: office.seats, timezone, now };
  const unmatched = incomingWinnersOf({ ...read, holders: [], nicknames: new Set() });
  // Nearly every office stops here, before its holders are read a second time.
  if (unmatched === null) {
    return null;
  }
  // Every current holder, one the page leaves out included: nobody of them is new.
  // index: officeholders_office, people_pkey, person_aliases_pkey
  const holders = await db.execute<HolderNames>(
    sql`select p.name, p.first_name as first, p.middle_name as middle, p.last_name as last,
               array(select a.alias from person_aliases a where a.person_id = p.id) as aliases
        from officeholders oh
        join people p on p.id = oh.person_id
        where oh.office_id = ${office.id}::uuid and oh.until is null`,
    'objects',
  );
  const nicknames =
    holders.length === 0
      ? new Set<string>()
      : await nicknamePairsOf(db, [
          ...unmatched.names.flatMap(winnerForms),
          ...holders.flatMap(holderForms),
        ]);
  return incomingWinnersOf({ ...read, holders, nicknames });
}
