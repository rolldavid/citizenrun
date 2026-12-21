// PIPE-local-bodies steps 1, 3 and 5: a Legistar client's main body, the role and seat label of an
// office record, the office it holds, and whether it states a vacancy. All pure.
import { kebab } from '@citizenrun/shared';
import type { LegistarBody } from '../../sources/legistar-model.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { StoredRecord } from './state.ts';

type JurisdictionKind = OfficeRefRow['jurisdiction_kind'];

/** One office of a jurisdiction, as matching reads it. */
export type LocalOffice = {
  readonly slug: string;
  readonly officeTypeId: string;
  readonly jurisdictionKind: JurisdictionKind;
  /** The office's seat label, from its title's `{label}` part or its district key; null for none. */
  readonly label: string | null;
};

export type RecordRole = 'mayor' | 'county_executive' | 'seat';

export type MatchResult =
  | { readonly slug: string; readonly seatLabel: string | null }
  | { readonly unmatched: 'seat_unknown' | 'no_office' };

/** The seat office type of each jurisdiction kind (DATA-records-bodies "Local bodies"; PIPE-expand step 3). */
export const SEAT_TYPE: Readonly<Partial<Record<JurisdictionKind, string>>> = Object.freeze({
  city: 'city-council',
  county: 'county-commission',
  township: 'township-board',
});

/** The office type a mayor or county executive record holds. */
export const ROLE_TYPE: Readonly<Record<Exclude<RecordRole, 'seat'>, string>> = Object.freeze({
  mayor: 'mayor',
  county_executive: 'county-executive',
});

/** A body that can be a client's main body (DATA-records-legistar-clients). */
const MAIN_BODY_NAME =
  /\b(?:council|commission|board of supervisors|commissioners|aldermen|trustees|selectmen|legislature|assembly)\b/i;

/** The label a record's title or member type names (PIPE-local-bodies step 3). */
const LABEL = /^(?:.*\b)?(District|Ward|Position|Seat|Place)\s+([0-9A-Z]{1,4})\b/;

/** A member type that names no member of the body (clerks, staff, non-voting seats). */
const NON_MEMBER = /\b(?:clerk|staff|non-voting)\b/i;

const COUNTY_EXECUTIVE_TITLES: ReadonlySet<string> = new Set([
  'county executive',
  'county mayor',
  'county judge',
]);

/** Lower case, punctuation removed, spaces collapsed. */
export function fold(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function numericOrder(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The client's main body: among the active bodies whose name is a council, a commission, a board of
 * supervisors, commissioners, aldermen, trustees or selectmen, a legislature or an assembly, the one
 * with the most events in the last 365 days, ties to the lowest body id; null when none qualifies.
 */
export function mainBody(
  bodies: readonly LegistarBody[],
  eventCounts: ReadonlyMap<string, number>,
): string | null {
  const candidates = bodies.filter((body) => body.active && MAIN_BODY_NAME.test(body.name));
  candidates.sort(
    (a, b) =>
      (eventCounts.get(b.id) ?? 0) - (eventCounts.get(a.id) ?? 0) || numericOrder(a.id, b.id),
  );
  return candidates[0]?.id ?? null;
}

/** The role a record's folded title gives in a jurisdiction of `kind`. */
export function recordRole(
  record: Pick<StoredRecord, 'title'>,
  jurisdictionKind: JurisdictionKind,
): RecordRole {
  const title = fold(record.title ?? '');
  if (jurisdictionKind === 'city' && title === 'mayor') {
    return 'mayor';
  }
  if (jurisdictionKind === 'county' && COUNTY_EXECUTIVE_TITLES.has(title)) {
    return 'county_executive';
  }
  return 'seat';
}

/** `District 3`, `Ward 2`, `Position 8`, `Seat A`: read from the title, else the member type. */
export function seatLabel(record: Pick<StoredRecord, 'title' | 'memberType'>): string | null {
  for (const text of [record.title, record.memberType]) {
    const found = LABEL.exec(text ?? '');
    if (found?.[1] !== undefined && found[2] !== undefined) {
      return `${found[1]} ${found[2]}`;
    }
  }
  return null;
}

/** An office's seat label from its title, else from the last part of a ward or fallback district key. */
export function officeLabel(title: string | null, districtKey: string): string | null {
  const fromTitle = title === null ? null : seatLabel({ title, memberType: null });
  if (fromTitle !== null) {
    return fromTitle;
  }
  if (districtKey.startsWith('ward:') || districtKey.startsWith('parent_fallback:')) {
    const last = districtKey.slice(districtKey.lastIndexOf(':') + 1);
    return last === '' || last === 'all' ? null : last;
  }
  return null;
}

/** A record whose member type names no member of the body (`Clerk`, `Staff`, `Non-Voting`). */
export function isNonMemberRecord(record: Pick<StoredRecord, 'memberType'>): boolean {
  return NON_MEMBER.test(record.memberType ?? '');
}

/**
 * The office a record of the main body holds among the jurisdiction's `offices` (PIPE-local-bodies step 3): a mayor
 * or county executive record holds the one office of that type; any other record a seat: the one
 * office of the seat type, or the office whose label equals the record's.
 */
export function matchRecord(
  record: Pick<StoredRecord, 'title' | 'memberType'>,
  offices: readonly LocalOffice[],
): MatchResult {
  const kind = offices[0]?.jurisdictionKind;
  if (kind === undefined) {
    return { unmatched: 'no_office' };
  }
  const role = recordRole(record, kind);
  if (role !== 'seat') {
    const held = offices.filter((office) => office.officeTypeId === ROLE_TYPE[role]);
    if (held.length === 0) {
      return { unmatched: 'no_office' };
    }
    const [only] = held;
    return held.length === 1 && only !== undefined
      ? { slug: only.slug, seatLabel: null }
      : { unmatched: 'seat_unknown' };
  }
  const seatType = SEAT_TYPE[kind];
  const seats =
    seatType === undefined ? [] : offices.filter((office) => office.officeTypeId === seatType);
  const [first] = seats;
  if (first === undefined) {
    return { unmatched: 'no_office' };
  }
  if (seats.length === 1) {
    return { slug: first.slug, seatLabel: null };
  }
  const label = seatLabel(record);
  if (label === null) {
    return { unmatched: 'seat_unknown' };
  }
  const wanted = kebab(label);
  const found = seats.filter((office) => office.label !== null && kebab(office.label) === wanted);
  const [match] = found;
  return found.length === 1 && match !== undefined
    ? { slug: match.slug, seatLabel: label }
    : { unmatched: 'seat_unknown' };
}

const VACANT_NAMES: ReadonlySet<string> = new Set(['vacant', 'vacancy', 'vacant seat']);

/** A record whose full name states the seat is vacant (PIPE-local-bodies step 5); a missing record never is. */
export function isVacancyRecord(record: Pick<StoredRecord, 'personName'>): boolean {
  const name = record.personName.trim().toLowerCase();
  return VACANT_NAMES.has(name) || name.startsWith('vacant ') || name.startsWith('vacancy ');
}
