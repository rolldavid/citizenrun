// A winner who takes another seat of the same body leaves the seat won before: a council member
// elected mayor, or a board member elected to another numbered seat. Pure.
import { middleConflict, namesShareKey, parseName, suffixConflict } from '@citizenrun/shared';
import type { BOffice, NameParts } from '@citizenrun/shared';
import { matchUniquePartyPerson } from '../../sources/state-local-rosters/party-table.ts';

type OfficeOfBody = Pick<
  BOffice,
  'slug' | 'jurisdiction_key' | 'office_type_id' | 'seats' | 'body_size'
>;

/**
 * The offices of one governing body, by type: nobody holds two of them at a time. Row offices,
 * township officers and judges are left out, since the law often lets one person hold two.
 */
const BODY_OF_TYPE: Readonly<Record<string, string>> = {
  mayor: 'municipal',
  'city-council': 'municipal',
  'county-commission': 'county',
  'county-executive': 'county',
  'school-board': 'school-board',
  'community-college-board': 'community-college-board',
  'township-board': 'township-board',
};

/** The governing body an office belongs to, or null when its type may be held beside another. */
export function bodyOf(office: OfficeOfBody): string | null {
  const body = BODY_OF_TYPE[office.office_type_id];
  return body === undefined ? null : `${office.jurisdiction_key}|${body}`;
}

/**
 * Whether two offices are seats of one body. Two offices of one type are, when each states that it
 * is a part of a larger board of the same size: a town can also elect two boards of one type.
 */
export function sameBody(a: OfficeOfBody, b: OfficeOfBody): boolean {
  if (a.slug === b.slug || bodyOf(a) === null || bodyOf(a) !== bodyOf(b)) return false;
  if (a.office_type_id !== b.office_type_id) return true;
  return a.body_size !== null && a.body_size === b.body_size && a.body_size > a.seats;
}

/** One name written twice: a shared reading, and no other middle initial or suffix. */
export function samePersonName(a: NameParts, b: NameParts): boolean {
  return (
    namesShareKey(a, b) &&
    !suffixConflict(a.suffix, b.suffix) &&
    !middleConflict(a.middle, b.middle)
  );
}

/** Whether both names have the same suffix or neither has one. */
export function sameSuffix(a: NameParts, b: NameParts): boolean {
  return (a.suffix === null) === (b.suffix === null) && !suffixConflict(a.suffix, b.suffix);
}

/**
 * Whether `name` is one of `others`, both of one office: the same name, or the only person of that
 * surname on both sides with an initial or a known short form of the first name.
 */
export function namedAmong(
  name: NameParts,
  side: readonly NameParts[],
  others: readonly NameParts[],
): boolean {
  if (others.some((other) => samePersonName(name, other))) return true;
  return matchUniquePartyPerson(
    name,
    side,
    others.map((parts) => ({ item: parts, parts })),
  ).some(
    (other) =>
      !suffixConflict(name.suffix, other.suffix) && !middleConflict(name.middle, other.middle),
  );
}

/** A certified vote whose winners are in office by today. */
export type SeatWin = {
  readonly officeKey: string;
  readonly electionDate: string;
  readonly resultKey: string;
  /** The first day of the term, cited or estimated. */
  readonly firstDay: string;
  /** Whether a rule states that day. */
  readonly cited: boolean;
  /** Whether that term lasts today. */
  readonly running: boolean;
  readonly winners: readonly NameParts[];
};

/** The rule is for terms that began since this day: an older win says little of who left what. */
export const MOVED_SEAT_SINCE = '2025-11-01';

/**
 * Whether a name of one seat is the winner of another: a suffix on one side only can be a father
 * and a son, so the two must have the same one or none.
 */
function sameOnOtherSeat(a: NameParts, b: NameParts): boolean {
  return samePersonName(a, b) && sameSuffix(a, b);
}

/** The later win of another seat of the same body by which `name` left the seat, or null. */
export type MovedTo = (officeKey: string, wonOn: string | null, name: NameParts) => SeatWin | null;

/**
 * Finds the winners who took another seat of the same body. `winsOf` gives an office's certified
 * votes whose term has begun, so a winner leaves the old seat on the first day of the new term and
 * not on the day of the vote. Two seats won on one day tell nothing.
 */
export function movedSeats(
  offices: readonly OfficeOfBody[],
  winsOf: (officeKey: string) => readonly SeatWin[],
): MovedTo {
  const bodies = new Map<string, string[]>();
  const byKey = new Map(offices.map((office) => [office.slug, office]));
  for (const office of offices) {
    const body = bodyOf(office);
    if (body === null) continue;
    const list = bodies.get(body) ?? [];
    list.push(office.slug);
    bodies.set(body, list);
  }
  const wins = new Map<string, readonly SeatWin[]>();
  const winsIn = (body: string): readonly SeatWin[] => {
    const known = wins.get(body);
    if (known !== undefined) return known;
    const members = bodies.get(body) ?? [];
    const found = members.length < 2 ? [] : members.flatMap((key) => [...winsOf(key)]);
    wins.set(body, found);
    return found;
  };
  return (officeKey, wonOn, name) => {
    const office = byKey.get(officeKey);
    const body = office === undefined ? null : bodyOf(office);
    if (office === undefined || body === null) return null;
    let latest: SeatWin | null = null;
    for (const win of winsIn(body)) {
      const sameDay = latest !== null && win.electionDate === latest.electionDate;
      if (latest !== null && win.electionDate < latest.electionDate) continue;
      // Of two seats won on one day, the one asked for counts: it was not left.
      if (sameDay && win.officeKey !== officeKey) continue;
      if (wonOn !== null && win.electionDate <= wonOn) continue;
      if (win.officeKey !== officeKey && win.firstDay < MOVED_SEAT_SINCE) continue;
      const other = byKey.get(win.officeKey);
      if (win.officeKey !== officeKey && (other === undefined || !sameBody(office, other)))
        continue;
      const same = win.officeKey === officeKey ? samePersonName : sameOnOtherSeat;
      if (win.winners.some((winner) => same(winner, name))) latest = win;
    }
    // Elected to this very seat last: there is no other seat to have left it for.
    return latest === null || latest.officeKey === officeKey ? null : latest;
  };
}

/** The parts of a name as a result row writes it. */
export function nameParts(name: string): NameParts {
  return parseName(name, 'auto');
}
