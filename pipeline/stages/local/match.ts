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
  /** Optional full office title used when routing distinct township officer offices. */
  readonly title?: string | null | undefined;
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
  /\b(?:council|commission|board of supervisors|commissioners|alder(?:men|persons?)|trustees|select(?:men| ?board)|legislature|assembly)\b/i;

/**
 * Specialized non-governing boards whose names share words like "supervisors", "trustees", or
 * "commissioners" with real governing bodies and must never be chosen as a client's main body.
 * Blocks only the full specialized phrases so county Boards of Supervisors, Michigan/PA township
 * Supervisors, and village/township Trustees remain eligible.
 */
const NON_MAIN_BODY_NAME =
  /\b(?:supervisors?\s+of\s+(?:the\s+)?checklist|checklist\s+supervisors?|checklist|trust\s+funds?|public\s+funds?|cemeter(?:y|ies)|library|(?:road|highway|hwy\.?)\s+commissioners?|commissioners?\s+of\s+(?:roads|highways))\b/i;

/** Non-governing town/township boards that must never fall through onto a Select Board or township board. */
const NON_TOWNSHIP_BOARD_RECORD =
  /\b(?:supervisors?\s+of\s+(?:the\s+)?checklist|checklist\s+supervisors?|checklist|trust\s+funds?|public\s+funds?|cemeter(?:y|ies)|library|(?:road|highway|hwy\.?)\s+commissioners?|commissioners?\s+of\s+(?:roads|highways)|planning|zoning|water|sewer|wastewater|health|parks?|recreation|conservation|housing|finance|budget|school\s+(?:board|committee|district|trustees?|directors?)|board\s+of\s+education|elections?|canvass|appeals|assessment|equalization|review|ethics|personnel|civil\s+service|fire\s+(?:commission|board|district)|police\s+(?:commission|board))\b/i;

type TownshipOfficerBucket =
  | 'lister'
  | 'checklist_supervisor'
  | 'trust_fund_trustee'
  | 'library_trustee'
  | 'auditor'
  | 'moderator'
  | 'first_constable'
  | 'second_constable'
  | 'constable'
  | 'clerk'
  | 'treasurer'
  | 'tax_collector'
  | 'tree_warden'
  | 'road_commissioner'
  | 'board_of_assessment_appeals'
  | 'board_of_finance';

const TOWNSHIP_OFFICER_PATTERNS: readonly (readonly [RegExp, TownshipOfficerBucket])[] = [
  [
    /\b(?:supervisors?\s+of\s+(?:the\s+)?checklist|checklist\s+supervisors?)\b/i,
    'checklist_supervisor',
  ],
  [
    /\b(?:(?:trustees?|commissioners?)\s+of\s+(?:the\s+)?(?:trust|public)\s+funds?|(?:trust|public)\s+funds?\s+(?:trustees?|commissioners?))\b/i,
    'trust_fund_trustee',
  ],
  [
    /\b(?:(?:public\s+)?library\s+trustees?|trustees?\s+of\s+(?:the\s+)?(?:public\s+)?library)\b/i,
    'library_trustee',
  ],
  [/\blisters?\b/i, 'lister'],
  [/\bauditors?\b/i, 'auditor'],
  [/\bmoderator\b/i, 'moderator'],
  [/\bfirst\s+constables?\b/i, 'first_constable'],
  [/\bsecond\s+constables?\b/i, 'second_constable'],
  [/\bconstables?\b/i, 'constable'],
  [
    /\b(?:(?:road|highway|hwy\.?)\s+(?:commissioners?|superintendent)|commissioners?\s+of\s+(?:roads|highways)|superintendent\s+of\s+highways)\b/i,
    'road_commissioner',
  ],
  [/\btree\s+warden\b/i, 'tree_warden'],
  [/\bboard\s+of\s+assessment\s+appeals\b/i, 'board_of_assessment_appeals'],
  [/\bboard\s+of\s+finance\b/i, 'board_of_finance'],
  [/\b(?:tax\s+collector|collector\s+of\s+(?:taxes|revenue))\b/i, 'tax_collector'],
  [/\b(?:town(?:ship)?\s+)?treasurer\b/i, 'treasurer'],
  [/\b(?:town(?:ship)?\s+)?clerk\b/i, 'clerk'],
];

const NON_PRINCIPAL_OFFICER = /\b(?:deputy|assistant|asst\.?|acting|interim)\b/i;

function townshipOfficerBucket(text: string | null | undefined): TownshipOfficerBucket | null {
  const trimmed = text?.trim() ?? '';
  if (trimmed === '') return null;
  for (const [pattern, bucket] of TOWNSHIP_OFFICER_PATTERNS) {
    if (pattern.test(trimmed)) return bucket;
  }
  return null;
}

function compatibleTownshipOfficerBucket(
  recordBucket: TownshipOfficerBucket,
  officeBucket: TownshipOfficerBucket | null,
): boolean {
  if (officeBucket === null) return false;
  if (recordBucket === officeBucket) return true;
  if (recordBucket === 'constable' && officeBucket === 'first_constable') return true;
  if (recordBucket === 'first_constable' && officeBucket === 'constable') return true;
  return false;
}

const SEAT_KIND_ALIASES: Readonly<Record<string, string>> = {
  dist: 'District',
  div: 'Division',
  pct: 'Precinct',
  pl: 'Place',
  pos: 'Position',
  sec: 'Section',
  sect: 'Section',
  'sub-district': 'Subdistrict',
  'sub-dist': 'Subdistrict',
  subdist: 'Subdistrict',
  wd: 'Ward',
};
const ORDINAL_NUMBERS: Readonly<Record<string, string>> = {
  '1st': '1',
  '2nd': '2',
  '3rd': '3',
  '4th': '4',
  '5th': '5',
  '6th': '6',
  '7th': '7',
  '8th': '8',
  '9th': '9',
  '10th': '10',
  '11th': '11',
  '12th': '12',
  '13th': '13',
  '14th': '14',
  '15th': '15',
  '16th': '16',
  '17th': '17',
  '18th': '18',
  '19th': '19',
  '20th': '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
  thirteenth: '13',
  fourteenth: '14',
  fifteenth: '15',
  sixteenth: '16',
  seventeenth: '17',
  eighteenth: '18',
  nineteenth: '19',
  twentieth: '20',
};

/** The label a record's title or member type names. */
const LABEL =
  /(?:^|\b)(District|Dist\.?|Ward|Wd\.?|Position|Pos\.?|Seat|Place|Pl\.?|Precinct|Pct\.?|Section|Sect\.?|Sec\.?|Zone|Area|Division|Div\.?|Sub-?dist(?:rict)?\.?|Post|Region|Group)\s*(?:No\.?|Number|#|[:–—-])?\s*([0-9A-Z]{1,5})\b/i;
const ORDINAL_LABEL =
  /(?:^|\b)(1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th|11th|12th|13th|14th|15th|16th|17th|18th|19th|20th|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\s+(District|Dist\.?|Ward|Wd\.?|Position|Pos\.?|Seat|Place|Pl\.?|Precinct|Pct\.?|Section|Sect\.?|Sec\.?|Zone|Area|Division|Div\.?|Sub-?dist(?:rict)?\.?|Post|Region|Group)\b/i;

/** A member type that names no member of the body (clerks, staff, non-voting seats). */
const NON_MEMBER = /\b(?:clerk|staff|non-voting)\b/i;

const MAYOR_TITLES: ReadonlySet<string> = new Set([
  'mayor',
  'city mayor',
  'town mayor',
  'village mayor',
]);

const COUNTY_EXECUTIVE_TITLES: ReadonlySet<string> = new Set([
  'county executive',
  'county mayor',
  'county judge',
  'county judge executive',
  'county judgeexecutive',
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
  const candidates = bodies.filter(
    (body) => body.active && MAIN_BODY_NAME.test(body.name) && !NON_MAIN_BODY_NAME.test(body.name),
  );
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
  if (jurisdictionKind === 'city' && MAYOR_TITLES.has(title)) {
    return 'mayor';
  }
  if (jurisdictionKind === 'county' && COUNTY_EXECUTIVE_TITLES.has(title)) {
    return 'county_executive';
  }
  return 'seat';
}

function canonicalSeatKind(raw: string): string {
  const clean = raw.toLowerCase().replace(/\.$/u, '');
  return SEAT_KIND_ALIASES[clean] ?? clean.charAt(0).toUpperCase() + clean.slice(1);
}

function canonicalSeatId(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d+[A-Za-z]?$/u.test(trimmed)) {
    return trimmed.replace(/^0+(?=\d)/u, '').toUpperCase();
  }
  return trimmed.toUpperCase();
}

/** `District 3`, `Ward 2`, `Position 8`, `Seat A`: read from the title, else the member type. */
export function seatLabel(record: Pick<StoredRecord, 'title' | 'memberType'>): string | null {
  for (const text of [record.title, record.memberType]) {
    if (!text) continue;
    const found = LABEL.exec(text);
    if (found?.[1] !== undefined && found[2] !== undefined) {
      const id = found[2];
      // Reject ordinary English words after a seat kind (`Ward Member`, `District Office`).
      if (
        /^\d{1,3}[A-Za-z]?$/u.test(id) ||
        /^[A-Z]$/u.test(id) ||
        /^(?:II|III|IV|VI|VII|VIII|IX|XI|XII|XIII|XIV|XV|XVI|XVII|XVIII|XIX|XX)$/u.test(id)
      ) {
        return `${canonicalSeatKind(found[1])} ${canonicalSeatId(id)}`;
      }
    }
    const ordinal = ORDINAL_LABEL.exec(text);
    if (ordinal?.[1] !== undefined && ordinal[2] !== undefined) {
      const num = ORDINAL_NUMBERS[ordinal[1].toLowerCase()];
      if (num !== undefined) {
        return `${canonicalSeatKind(ordinal[2])} ${num}`;
      }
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
  const recordText = `${record.title ?? ''} ${record.memberType ?? ''}`.trim();
  if (kind === 'township') {
    const officerBucket =
      townshipOfficerBucket(record.title) ?? townshipOfficerBucket(record.memberType);
    if (officerBucket !== null) {
      if (NON_PRINCIPAL_OFFICER.test(recordText)) {
        return { unmatched: 'no_office' };
      }
      const officerMatches = offices.filter(
        (office) =>
          office.officeTypeId === 'township-officer' &&
          compatibleTownshipOfficerBucket(officerBucket, townshipOfficerBucket(office.title)),
      );
      const [onlyOfficer] = officerMatches;
      if (onlyOfficer === undefined) {
        return { unmatched: 'no_office' };
      }
      if (officerMatches.length === 1) {
        return { slug: onlyOfficer.slug, seatLabel: null };
      }
      const officerLabel = seatLabel(record);
      if (officerLabel === null) {
        return { unmatched: 'seat_unknown' };
      }
      const wantedOfficer = kebab(officerLabel);
      const matchedOfficer = officerMatches.filter(
        (office) => office.label !== null && kebab(office.label) === wantedOfficer,
      );
      const [onlyMatched] = matchedOfficer;
      return matchedOfficer.length === 1 && onlyMatched !== undefined
        ? { slug: onlyMatched.slug, seatLabel: officerLabel }
        : { unmatched: 'seat_unknown' };
    }
    if (recordText !== '' && NON_TOWNSHIP_BOARD_RECORD.test(recordText)) {
      return { unmatched: 'no_office' };
    }
  } else if (recordText !== '' && NON_MAIN_BODY_NAME.test(recordText)) {
    return { unmatched: 'no_office' };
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
