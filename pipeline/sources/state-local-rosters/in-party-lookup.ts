// Indiana 2023 (and 2022/2024) official municipal/local election winner party-table builder
// and one-person surname/initial/nickname party matcher.
// Reads official Indiana ENR AllOfficeResults.csv exports, deduplicates municipalities spanning
// multiple counties before joining, maps "Non Partisan" to null, and matches sitting holders on
// canonical office type and unit rather than raw printed office strings.
import { createHash } from 'node:crypto';
import {
  looksPersonal,
  nameKey,
  nameKeyReadings,
  parseName,
  type Suffix,
} from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  OfficialPartyRowSchema,
  joinOfficialPartyTable,
  type OfficialPartyRow,
  type PartyJoinFill,
  type PartyJoinResult,
  type PartyJoinTarget,
} from './party-table.ts';
import { fetchBody, words } from './types.ts';

export const SOURCE_IDS = ['in-party-lookup'] as const;

export const IN_2023_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2023General/download/AllOfficeResults.csv';
export const IN_2022_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2022General/download/AllOfficeResults.csv';
export const IN_2024_GENERAL_CSV_URL =
  'https://enr.indianavoters.in.gov/archive/2024General/download/AllOfficeResults.csv';

const MAX_CSV_BYTES = 25_000_000;

export type InOfficialPartyParseResult = {
  readonly rows: readonly OfficialPartyRow[];
  readonly contentHash: string;
  readonly winnerRowsRead: number;
  readonly deduplicatedMultiCounty: number;
  readonly nonPartisanSkipped: number;
  readonly personalSkipped: number;
  readonly unreadOffices: number;
};

export type InPartyLoadResult =
  | {
      readonly kind: 'ok';
      readonly rows: readonly OfficialPartyRow[];
      readonly contentHash: string;
      readonly changed: boolean;
      readonly preservedLastGood: false;
      readonly deduplicatedMultiCounty: number;
      readonly nonPartisanSkipped: number;
      readonly personalSkipped: number;
    }
  | {
      readonly kind: 'preserved_last_good';
      readonly rows: readonly OfficialPartyRow[];
      readonly contentHash: string | null;
      readonly changed: false;
      readonly preservedLastGood: true;
      readonly reason: string;
    }
  | {
      readonly kind: 'failed';
      readonly rows: readonly [];
      readonly contentHash: null;
      readonly changed: false;
      readonly preservedLastGood: false;
      readonly reason: string;
    };

const PARTY_MAP: Readonly<Record<string, string>> = Object.freeze({
  d: 'democratic',
  dem: 'democratic',
  democrat: 'democratic',
  democratic: 'democratic',
  r: 'republican',
  rep: 'republican',
  republican: 'republican',
  l: 'libertarian',
  lib: 'libertarian',
  libertarian: 'libertarian',
  g: 'green',
  grn: 'green',
  green: 'green',
  i: 'independent',
  ind: 'independent',
  independent: 'independent',
});

const NONPARTISAN_LABELS = new Set([
  '',
  'non partisan',
  'non-partisan',
  'nonpartisan',
  'np',
  'n',
  'none',
  'no party',
]);

/** Default nickname equivalence groups used when matching a unique surname in one office scope. */
const DEFAULT_NICKNAME_GROUPS: readonly (readonly string[])[] = [
  ['albert', 'al', 'bert'],
  ['alexander', 'alex', 'al', 'sandy'],
  ['andrew', 'andy', 'drew'],
  ['anthony', 'tony'],
  ['arthur', 'art'],
  ['barbara', 'barb', 'babs'],
  ['benjamin', 'ben', 'benny'],
  ['bradley', 'brad'],
  ['catherine', 'katherine', 'kathryn', 'kathleen', 'cathy', 'kathy', 'kate', 'katie'],
  ['charles', 'charlie', 'chuck', 'chas'],
  ['christopher', 'chris'],
  ['cynthia', 'cindy'],
  ['daniel', 'dan', 'danny'],
  ['david', 'dave', 'davy'],
  ['deborah', 'debra', 'deb', 'debbie'],
  ['donald', 'don', 'donny'],
  ['douglas', 'doug'],
  ['edward', 'ed', 'eddie', 'ted', 'ned'],
  ['elizabeth', 'beth', 'liz', 'lizzie', 'betty', 'betsy', 'libby'],
  ['eugene', 'gene'],
  ['francis', 'frank', 'fran'],
  ['francisco', 'paco', 'frank'],
  ['frederick', 'fred', 'freddy'],
  ['gerald', 'gerry', 'jerry'],
  ['gregory', 'greg'],
  ['harold', 'hal', 'harry'],
  ['henry', 'hank', 'harry'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['jeffrey', 'jeff'],
  ['jennifer', 'jen', 'jenny'],
  ['john', 'jack', 'johnny'],
  ['jonathan', 'jon'],
  ['jose', 'pepe'],
  ['joseph', 'joe', 'joey'],
  ['judith', 'judy'],
  ['kenneth', 'ken', 'kenny'],
  ['kimberly', 'kim'],
  ['lawrence', 'larry'],
  ['louis', 'lou', 'louie'],
  ['margaret', 'maggie', 'meg', 'peggy', 'marge'],
  ['martin', 'marty'],
  ['matthew', 'matt'],
  ['michael', 'mike', 'mikey'],
  ['mitchell', 'mitch'],
  ['nathan', 'nathaniel', 'nate'],
  ['nicholas', 'nick'],
  ['norman', 'norm'],
  ['pamela', 'pam'],
  ['patricia', 'pat', 'patty', 'trish', 'tricia'],
  ['patrick', 'pat', 'paddy'],
  ['peter', 'pete'],
  ['philip', 'phillip', 'phil'],
  ['randall', 'randy'],
  ['raymond', 'ray'],
  ['rebecca', 'becky', 'becca'],
  ['richard', 'rick', 'ricky', 'rich', 'dick'],
  ['robert', 'rob', 'bob', 'bobby', 'robby'],
  ['ronald', 'ron', 'ronny'],
  ['russell', 'russ'],
  ['samuel', 'sam', 'sammy'],
  ['sandra', 'sandy'],
  ['stanley', 'stan'],
  ['stephen', 'steven', 'steve'],
  ['stuart', 'stu'],
  ['susan', 'sue', 'susie', 'suzie'],
  ['terence', 'terry'],
  ['theodore', 'ted', 'theo'],
  ['thomas', 'tom', 'tommy'],
  ['timothy', 'tim', 'timmy'],
  ['victoria', 'vicky', 'vicki'],
  ['walter', 'walt', 'wally'],
  ['william', 'bill', 'billy', 'will', 'willy', 'liam'],
  ['zachary', 'zach', 'zack'],
];

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '');
}

function getCsvCol(row: Readonly<Record<string, string>>, candidates: readonly string[]): string {
  const byKey = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) {
    byKey.set(normalizeHeader(k), v);
  }
  for (const candidate of candidates) {
    const val = byKey.get(candidate);
    if (val !== undefined) return words(val);
  }
  return '';
}

function normalizeIndianaParty(raw: string): {
  readonly partyKey: string | null;
  readonly partyPrinted: string;
} {
  const printed = words(raw);
  const lowered = printed.toLowerCase();
  if (NONPARTISAN_LABELS.has(lowered)) {
    return { partyKey: null, partyPrinted: printed };
  }
  const stripped = lowered.replace(/\s+party$/u, '').trim();
  const mapped = PARTY_MAP[stripped] ?? null;
  return { partyKey: mapped, partyPrinted: printed };
}

function isWinnerFlag(raw: string): boolean {
  return /^(?:yes|y|true|1|w|winner)$/iu.test(words(raw));
}

function cleanPlaceName(raw: string): string {
  return words(
    raw
      .replace(/^(?:the\s+)?(?:city|town)\s+of\s+/iu, '')
      .replace(/\s+(?:city|town)$/iu, '')
      .replace(/^[,:\-\s]+|[,:\-\s]+$/gu, ''),
  );
}

function isWardOrDistrictCode(raw: string): boolean {
  return /^(?:w\d+|d\d+|\d+[a-z]?|ward\s*\d+|dist(?:rict)?\s*\d+|at[\s-]*large)$/iu.test(
    words(raw),
  );
}

function extractSeatLabel(text: string): string | null {
  if (/\bat[\s-]*large\b/iu.test(text)) return 'At-Large';
  const dist = /\b(?:district|dist\.?|ward|division|div\.?|seat)\s*#?\s*([A-Za-z0-9-]+)\b/iu.exec(
    text,
  );
  if (dist?.[1]) {
    const prefix = /^ward/iu.test(dist[0]) ? 'Ward' : 'District';
    return `${prefix} ${dist[1].toUpperCase()}`;
  }
  const shortWard = /\bW(\d+[A-Za-z]?)\b/u.exec(text);
  if (shortWard?.[1]) return `Ward ${shortWard[1].toUpperCase()}`;
  return null;
}

export type ParsedIndianaOffice = {
  readonly place: string | null;
  readonly office: string;
  readonly seat: string | null;
};

/**
 * Extracts canonical place, office type, and seat from an Indiana ENR `Office` string.
 * Reads municipal place names from `Office` text directly because `JurisdictionName` in Indiana
 * archive CSVs frequently holds a bare district/ward token such as `"4"` or `"W1"`.
 */
export function parseIndianaOfficeText(
  rawOffice: string,
  rawJurisdiction?: string,
): ParsedIndianaOffice | null {
  const officeText = words(rawOffice);
  if (officeText === '' || looksPersonal(officeText)) return null;

  let canonicalOffice: string | null = null;
  if (/\bmayor\b/iu.test(officeText)) {
    canonicalOffice = 'Mayor';
  } else if (/\bclerk[\s-]*treasurer\b/iu.test(officeText)) {
    canonicalOffice = 'Clerk-Treasurer';
  } else if (/\bcity\s+clerk\b/iu.test(officeText)) {
    canonicalOffice = 'City Clerk';
  } else if (/\btown\s+clerk\b/iu.test(officeText)) {
    canonicalOffice = 'Town Clerk';
  } else if (/\b(?:city\s+council|common\s+council)\b/iu.test(officeText)) {
    canonicalOffice = 'City Council';
  } else if (/\btown\s+council\b/iu.test(officeText)) {
    canonicalOffice = 'Town Council';
  } else if (/\b(?:city|town)\s+(?:court\s+)?judge\b/iu.test(officeText)) {
    canonicalOffice = 'City or Town Judge';
  } else if (/\bcounty\s+council\b/iu.test(officeText)) {
    canonicalOffice = 'County Council';
  } else if (/\bcounty\s+commissioner\b/iu.test(officeText)) {
    canonicalOffice = 'County Commissioner';
  } else if (
    /\bcounty\s+(?:clerk|auditor|treasurer|recorder|assessor|coroner|surveyor)\b/iu.test(officeText)
  ) {
    const m = /\bcounty\s+(clerk|auditor|treasurer|recorder|assessor|coroner|surveyor)\b/iu.exec(
      officeText,
    );
    const role = m?.[1] ? m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() : null;
    canonicalOffice = role ? `County ${role}` : null;
  } else if (/\bsheriff\b/iu.test(officeText)) {
    canonicalOffice = 'Sheriff';
  } else if (/\btownship\s+trustee\b/iu.test(officeText)) {
    canonicalOffice = 'Township Trustee';
  } else if (/\btownship\s+board\b/iu.test(officeText)) {
    canonicalOffice = 'Township Board';
  }

  if (canonicalOffice === null) return null;

  let seat = extractSeatLabel(officeText);
  const cleanedJurisdiction = words(rawJurisdiction ?? '');
  if (seat === null && cleanedJurisdiction !== '' && isWardOrDistrictCode(cleanedJurisdiction)) {
    seat = /^\d+[a-z]?$/iu.test(cleanedJurisdiction)
      ? `District ${cleanedJurisdiction.toUpperCase()}`
      : extractSeatLabel(cleanedJurisdiction);
  }

  let place: string | null = null;

  // Pattern 1: "... , City of Carmel" / "... - Town of Brownsburg" / "... of Fishers"
  const ofPlace =
    /\b(?:city|town)\s+of\s+([A-Za-z][A-Za-z.' -]{1,50}?)(?:,|\s+(?:district|dist\.?|ward|at[\s-]*large|member|seat)\b|$)/iu.exec(
      officeText,
    );
  if (ofPlace?.[1]) {
    place = cleanPlaceName(ofPlace[1]);
  }

  // Pattern 2: "<Place> City Council ..." / "<Place> Town Clerk-Treasurer" / "<Place> Mayor"
  if (place === null || place === '') {
    const leading =
      /^([A-Za-z][A-Za-z.' -]{1,50}?)\s+(?:city\s+council|common\s+council|town\s+council|city\s+clerk|town\s+clerk|clerk[\s-]*treasurer|mayor|city\s+court\s+judge|town\s+court\s+judge)\b/iu.exec(
        officeText,
      );
    if (
      leading?.[1] &&
      !/^(?:city|town|common|member|at[\s-]*large|district|ward)$/iu.test(words(leading[1]))
    ) {
      place = cleanPlaceName(leading[1]);
    }
  }

  // Pattern 3: "<Office> - <Place>" or "<Office>, <Place>"
  if (place === null || place === '') {
    const trailing = /(?:[-–—,:]\s*)([A-Za-z][A-Za-z.' -]{1,50}?)\s*$/u.exec(
      officeText
        .replace(/\b(?:district|dist\.?|ward|seat)\s*#?\s*[A-Za-z0-9-]+\b/giu, '')
        .replace(/\bat[\s-]*large\b/giu, '')
        .trim(),
    );
    if (
      trailing?.[1] &&
      !/^(?:mayor|council|member|clerk|treasurer|judge|county|township|trustee|board|sheriff|auditor|recorder|assessor|coroner|surveyor|commissioner)$/iu.test(
        words(trailing[1]),
      )
    ) {
      place = cleanPlaceName(trailing[1]);
    }
  }

  // Fallback to JurisdictionName only if it looks like a real municipality/township name, not a ward/district number.
  if (
    (place === null || place === '') &&
    cleanedJurisdiction !== '' &&
    !isWardOrDistrictCode(cleanedJurisdiction) &&
    !/\bcounty$/iu.test(cleanedJurisdiction)
  ) {
    place = cleanPlaceName(cleanedJurisdiction);
  }

  return {
    place: place && place !== '' ? place : null,
    office: canonicalOffice,
    seat,
  };
}

function normKey(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:county|city|town|village|township)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses an Indiana ENR `AllOfficeResults.csv` export into deduplicated `OfficialPartyRow` records.
 * Keeps `Winner = Yes` rows, deduplicates towns spanning multiple counties before joining, maps
 * `"Non Partisan"` to no party, and rejects any row carrying personal contact data.
 */
export function parseIndianaOfficialPartyCsv(
  csvText: string,
  opts: {
    readonly sourceUrl?: string;
    readonly electionDate?: string;
    readonly checkedAt: string;
  },
): InOfficialPartyParseResult {
  const sourceUrl = opts.sourceUrl ?? IN_2023_GENERAL_CSV_URL;
  const electionDate = opts.electionDate ?? '2023-11-07';
  const cleanedCsv = csvText.replace(/^\uFEFF/u, '');
  if (cleanedCsv.trim() === '') {
    return {
      rows: [],
      contentHash: createHash('sha256').update('').digest('hex'),
      winnerRowsRead: 0,
      deduplicatedMultiCounty: 0,
      nonPartisanSkipped: 0,
      personalSkipped: 0,
      unreadOffices: 0,
    };
  }

  let rawRecords: Record<string, string>[];
  try {
    rawRecords = parseCsv(cleanedCsv, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      relax_quotes: true,
      trim: true,
    });
  } catch {
    return {
      rows: [],
      contentHash: createHash('sha256').update(cleanedCsv).digest('hex'),
      winnerRowsRead: 0,
      deduplicatedMultiCounty: 0,
      nonPartisanSkipped: 0,
      personalSkipped: 0,
      unreadOffices: 0,
    };
  }

  let winnerRowsRead = 0;
  let deduplicatedMultiCounty = 0;
  let nonPartisanSkipped = 0;
  let personalSkipped = 0;
  let unreadOffices = 0;

  type CandidateEntry = {
    readonly counties: Set<string>;
    readonly place: string | null;
    readonly office: string;
    readonly seat: string | null;
    readonly fullName: string;
    readonly partyPrinted: string;
    readonly partyKey: string;
    readonly rawOffice: string;
  };

  const deduped = new Map<string, CandidateEntry>();

  for (const record of rawRecords) {
    const winner = getCsvCol(record, ['winner', 'iswinner', 'elected']);
    if (!isWinnerFlag(winner)) continue;
    winnerRowsRead += 1;

    const rawOffice = getCsvCol(record, ['office', 'officename', 'officetitle', 'contest', 'race']);
    const rawJurisdiction = getCsvCol(record, ['jurisdictionname', 'jurisdiction', 'district']);
    const rawCounty = getCsvCol(record, ['countyname', 'county']);
    const rawCandidate = getCsvCol(record, [
      'candidatename',
      'nameonballot',
      'candidate',
      'ballotname',
    ]);
    const rawParty = getCsvCol(record, ['party', 'politicalparty', 'partyname']);

    if (
      looksPersonal(rawCandidate) ||
      looksPersonal(rawOffice) ||
      looksPersonal(rawJurisdiction) ||
      looksPersonal(rawCounty) ||
      looksPersonal(rawParty)
    ) {
      personalSkipped += 1;
      continue;
    }

    const parsedName = parseName(rawCandidate, 'auto');
    if (
      rawCandidate === '' ||
      parsedName.last === null ||
      /\bwrite[\s-]*in\b/iu.test(rawCandidate)
    ) {
      continue;
    }

    const { partyKey, partyPrinted } = normalizeIndianaParty(rawParty);
    if (partyKey === null) {
      nonPartisanSkipped += 1;
      continue;
    }

    const officeInfo = parseIndianaOfficeText(rawOffice, rawJurisdiction);
    if (officeInfo === null) {
      unreadOffices += 1;
      continue;
    }

    const nk = nameKey(parsedName.first, parsedName.last) ?? rawCandidate.toLowerCase();
    // Municipal winners deduplicate across counties (towns spanning two counties print twice).
    // County/township offices without a municipal place keep county in the deduplication key.
    const dedupeScope =
      officeInfo.place !== null
        ? `place:${normKey(officeInfo.place)}`
        : `county:${normKey(rawCounty)}`;
    const key = [
      dedupeScope,
      officeInfo.office.toLowerCase(),
      (officeInfo.seat ?? '').toLowerCase(),
      nk,
      partyKey,
    ].join('|');

    const normalizedCounty =
      rawCounty !== '' ? (/\bcounty$/iu.test(rawCounty) ? rawCounty : `${rawCounty} County`) : '';

    const existing = deduped.get(key);
    if (existing !== undefined) {
      if (normalizedCounty !== '' && !existing.counties.has(normalizedCounty)) {
        existing.counties.add(normalizedCounty);
        deduplicatedMultiCounty += 1;
      }
      continue;
    }

    const counties = new Set<string>();
    if (normalizedCounty !== '') counties.add(normalizedCounty);
    deduped.set(key, {
      counties,
      place: officeInfo.place,
      office: officeInfo.office,
      seat: officeInfo.seat,
      fullName: rawCandidate,
      partyPrinted,
      partyKey,
      rawOffice,
    });
  }

  const rows: OfficialPartyRow[] = [];
  for (const entry of deduped.values()) {
    const countyList = [...entry.counties].sort(byteOrder);
    // Multi-county municipalities leave county null so joins match on state + place + office cleanly.
    const county = countyList.length === 1 ? (countyList[0] ?? null) : null;
    const scopeLabel = entry.place ?? county ?? 'Indiana';
    const seatPart = entry.seat !== null ? ` (${entry.seat})` : '';
    const quote = `${scopeLabel} | ${entry.office}${seatPart} | ${entry.fullName} (${entry.partyPrinted}) | Winner: Yes`;
    if (looksPersonal(quote)) {
      personalSkipped += 1;
      continue;
    }
    rows.push(
      OfficialPartyRowSchema.parse({
        state: 'IN',
        county,
        place: entry.place,
        office: entry.office,
        seat: entry.seat,
        fullName: entry.fullName,
        partyPrinted: entry.partyPrinted,
        partyKey: entry.partyKey,
        statementKind: 'ballot_line',
        electionDate,
        sourceUrl,
        quote,
        checkedAt: opts.checkedAt,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.place ?? ''}|${a.county ?? ''}|${a.office}|${a.seat ?? ''}|${a.fullName}`,
      `${b.place ?? ''}|${b.county ?? ''}|${b.office}|${b.seat ?? ''}|${b.fullName}`,
    ),
  );

  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        rows.map((r) => [r.county, r.place, r.office, r.seat, r.fullName, r.partyKey]),
      ),
    )
    .digest('hex');

  return {
    rows,
    contentHash,
    winnerRowsRead,
    deduplicatedMultiCounty,
    nonPartisanSkipped,
    personalSkipped,
    unreadOffices,
  };
}

// --- One-person unique-surname + initial/nickname party matching --------------------------------

export type NicknameAliasPair = {
  readonly canonical: string;
  readonly alias: string;
};

type ParsedPersonKey = {
  readonly first: string | null;
  readonly last: string | null;
  readonly suffix: Suffix | null;
};

function personParts(
  fullName: string,
  explicit?: { readonly firstName: string | null; readonly lastName: string | null },
): ParsedPersonKey {
  const parsed = parseName(fullName, 'auto');
  const first = explicit?.firstName ?? parsed.first;
  const last = explicit?.lastName ?? parsed.last;
  return { first, last, suffix: parsed.suffix };
}

function normNamePart(value: string | null): string | null {
  if (value === null) return null;
  const key = nameKey(null, value);
  return key !== null && key !== '' ? key : null;
}

function buildNicknameIndex(
  extraPairs: readonly NicknameAliasPair[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    const na = normNamePart(a);
    const nb = normNamePart(b);
    if (na === null || nb === null) return;
    const sa = map.get(na) ?? new Set<string>([na]);
    const sb = map.get(nb) ?? new Set<string>([nb]);
    sa.add(nb);
    sb.add(na);
    map.set(na, sa);
    map.set(nb, sb);
  };
  for (const group of DEFAULT_NICKNAME_GROUPS) {
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i];
        const b = group[j];
        if (a !== undefined && b !== undefined) link(a, b);
      }
    }
  }
  for (const pair of extraPairs) {
    link(pair.canonical, pair.alias);
  }
  return map;
}

function givenNamesCompatible(
  firstA: string | null,
  firstB: string | null,
  nicknames: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const a = normNamePart(firstA);
  const b = normNamePart(firstB);
  if (a === null || b === null) return false;
  // Compare first token only (ignores trailing middle initials embedded in first-name strings).
  const tokA = a.split(' ')[0] ?? '';
  const tokB = b.split(' ')[0] ?? '';
  if (tokA === '' || tokB === '') return false;
  if (tokA === tokB) return true;
  // Known nickname pair (handles Bob/Robert, Bill/William, Jack/John, Dick/Richard, etc.).
  if (nicknames.get(tokA)?.has(tokB) === true) return true;
  // Shared first initial (e.g., "J." vs "James", "Dave" vs "David", "Mike" vs "Michael").
  if (tokA[0] !== undefined && tokA[0] === tokB[0]) return true;
  return false;
}

function hasSuffixConflict(suffixA: Suffix | null, suffixB: Suffix | null): boolean {
  // Refuse whenever both sides state a generational suffix and they differ (e.g. Jr. vs Sr., II vs III).
  if (suffixA !== null && suffixB !== null && suffixA !== suffixB) return true;
  return false;
}

function officeScopeKey(input: {
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
}): string {
  const unit = input.place !== null ? `p:${normKey(input.place)}` : `c:${normKey(input.county)}`;
  return [
    input.state.toUpperCase(),
    unit,
    input.office
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim(),
  ].join('|');
}

export type OnePersonSurnameJoinOptions = {
  readonly nicknameAliases?: readonly NicknameAliasPair[];
};

/**
 * Joins official party rows to current officeholders using two strict stages:
 * 1. Exact normalized-name matching within the canonical `(state, unit, office)` scope.
 * 2. One-person unique-surname matching for remaining unmatched holders when:
 *    - exactly ONE holder target and ONE party-table winner share that surname in that office scope,
 *    - their given names share a first initial or a known nickname pair (never surname alone),
 *    - there is no generational suffix conflict (e.g., `Jr.` vs `Sr.`),
 *    - the office is not nonpartisan and the holder does not already carry a party.
 */
export function joinIndianaPartyTable(
  targets: readonly PartyJoinTarget[],
  table: readonly OfficialPartyRow[],
  opts: OnePersonSurnameJoinOptions = {},
): PartyJoinResult & {
  readonly exactFilled: number;
  readonly onePersonSurnameFilled: number;
  readonly suffixConflictSkipped: number;
  readonly multiSurnameSkipped: number;
} {
  // Filter personal contact rows up front so neither stage ever emits PII.
  const safeTable: OfficialPartyRow[] = [];
  let personalSkipped = 0;
  for (const row of table) {
    if (looksPersonal(row.quote) || looksPersonal(row.sourceUrl) || looksPersonal(row.fullName)) {
      personalSkipped += 1;
      continue;
    }
    safeTable.push(row);
  }

  // Stage 1: exact normalized match via shared party-table joiner (aligning municipal scope when
  // multi-county rows omit county).
  const normalizedTargets = targets.map((t) =>
    t.place !== null ? { ...t, county: null, seat: null } : t,
  );
  const normalizedTable = safeTable.map((r) =>
    r.place !== null ? { ...r, county: null, seat: null } : r,
  );
  const exact = joinOfficialPartyTable(normalizedTargets, normalizedTable, {
    allowUniqueSurnameFallback: false,
  });
  const exactFilledKeys = new Set(exact.fills.map((f) => f.personKey));

  const fills: PartyJoinFill[] = [...exact.fills];
  let matched = exact.counts.matched;
  let filled = exact.counts.filled;
  let alreadyKnown = exact.counts.already_known;
  let nonpartisanSkipped = exact.counts.nonpartisan_skipped;
  let ambiguous = exact.counts.ambiguous;
  let onePersonSurnameFilled = 0;
  let suffixConflictSkipped = 0;
  let multiSurnameSkipped = 0;

  const nicknames = buildNicknameIndex(opts.nicknameAliases ?? []);

  // Index ALL table rows by `(officeScope | surname)` (including multiple people with same surname
  // so father/son or siblings on the same ballot are detected and refused).
  const tableByScopeSurname = new Map<string, OfficialPartyRow[]>();
  const distinctWinnersByScopeSurname = new Map<string, Set<string>>();
  for (const row of safeTable) {
    const parts = personParts(row.fullName);
    const surname = normNamePart(parts.last);
    if (surname === null) continue;
    const scope = officeScopeKey(row);
    const key = `${scope}|${surname}`;
    const list = tableByScopeSurname.get(key) ?? [];
    list.push(row);
    tableByScopeSurname.set(key, list);

    const winnerIdent = `${nameKeyReadings(parseName(row.fullName, 'auto'))[0] ?? row.fullName.toLowerCase()}|${parts.suffix ?? ''}`;
    const idents = distinctWinnersByScopeSurname.get(key) ?? new Set<string>();
    idents.add(winnerIdent);
    distinctWinnersByScopeSurname.set(key, idents);
  }

  // Index ALL targets by `(officeScope | surname)` to enforce exactly ONE holder with that surname.
  const targetsByScopeSurname = new Map<string, PartyJoinTarget[]>();
  for (const target of targets) {
    const parts = personParts(target.fullName, {
      firstName: target.firstName,
      lastName: target.lastName,
    });
    const surname = normNamePart(parts.last);
    if (surname === null) continue;
    const key = `${officeScopeKey(target)}|${surname}`;
    const list = targetsByScopeSurname.get(key) ?? [];
    list.push(target);
    targetsByScopeSurname.set(key, list);
  }

  const seenPersons = new Set<string>(exactFilledKeys);

  for (const target of targets) {
    if (seenPersons.has(target.personKey)) continue;
    const tParts = personParts(target.fullName, {
      firstName: target.firstName,
      lastName: target.lastName,
    });
    const surname = normNamePart(tParts.last);
    if (surname === null) continue;

    const scope = officeScopeKey(target);
    const key = `${scope}|${surname}`;
    const candidateRows = tableByScopeSurname.get(key);
    if (candidateRows === undefined || candidateRows.length === 0) continue;

    const targetGroup = targetsByScopeSurname.get(key) ?? [];
    const distinctWinners = distinctWinnersByScopeSurname.get(key) ?? new Set<string>();

    // Strict one-person rule: refuse when more than one holder or more than one ballot winner
    // shares the surname in this office scope.
    if (targetGroup.length !== 1 || distinctWinners.size !== 1) {
      multiSurnameSkipped += 1;
      ambiguous += 1;
      continue;
    }

    const winnerRow = candidateRows[0];
    if (winnerRow === undefined) continue;
    const wParts = personParts(winnerRow.fullName);

    // Refuse generational suffix mismatch (e.g., father Sr. vs son Jr.).
    if (hasSuffixConflict(tParts.suffix, wParts.suffix)) {
      suffixConflictSkipped += 1;
      ambiguous += 1;
      continue;
    }

    // Never match on surname alone: require shared first initial or known nickname pair.
    if (!givenNamesCompatible(tParts.first, wParts.first, nicknames)) {
      continue;
    }

    // If both sides specify a seat and they differ, do not match across seats.
    if (
      target.seat !== null &&
      winnerRow.seat !== null &&
      normKey(target.seat) !== normKey(winnerRow.seat)
    ) {
      continue;
    }

    matched += 1;
    if (target.officePartisan === false) {
      nonpartisanSkipped += 1;
      continue;
    }
    if (target.currentParty !== null) {
      alreadyKnown += 1;
      continue;
    }

    const distinctParties = new Set(candidateRows.map((r) => r.partyKey));
    if (distinctParties.size !== 1) {
      ambiguous += 1;
      continue;
    }

    const sorted = [...candidateRows].sort((a, b) => {
      const dateCmp = (b.electionDate ?? '').localeCompare(a.electionDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return b.checkedAt.localeCompare(a.checkedAt);
    });
    const best = sorted[0];
    if (best === undefined) continue;

    seenPersons.add(target.personKey);
    const second = sorted.find((r) => r.sourceUrl !== best.sourceUrl);
    fills.push({
      personKey: target.personKey,
      officeKey: target.officeKey,
      partyKey: best.partyKey,
      partyPrinted: best.partyPrinted,
      statementKind: best.statementKind,
      electionDate: best.electionDate,
      proof: {
        source_url: best.sourceUrl,
        quote: best.quote,
        confidence: second !== undefined ? 'high' : 'medium',
        checked_at: best.checkedAt,
        ...(second !== undefined ? { second_source_url: second.sourceUrl } : {}),
      },
    });
    filled += 1;
    onePersonSurnameFilled += 1;
  }

  return {
    fills,
    disagreements: exact.disagreements,
    counts: {
      matched,
      filled,
      already_known: alreadyKnown,
      nonpartisan_skipped: nonpartisanSkipped,
      appointed_skipped: exact.counts.appointed_skipped,
      term_mismatch_skipped: exact.counts.term_mismatch_skipped,
      ambiguous,
      disagreements: exact.counts.disagreements,
      personal_skipped: personalSkipped + exact.counts.personal_skipped,
    },
    exactFilled: exact.counts.filled,
    onePersonSurnameFilled,
    suffixConflictSkipped,
    multiSurnameSkipped,
  };
}

/**
 * Fetches an Indiana official election CSV via the shared fetcher, parses party-lookup rows with
 * SHA-256 change detection, and preserves last-good rows if the fetch or parse fails.
 */
export async function readIndianaOfficialPartyCsv(
  ctx: RunContext,
  opts: {
    readonly url?: string;
    readonly electionDate?: string;
    readonly previousRows?: readonly OfficialPartyRow[];
    readonly previousHash?: string | null;
  } = {},
): Promise<InPartyLoadResult> {
  const url = opts.url ?? IN_2023_GENERAL_CSV_URL;
  const previousRows = opts.previousRows ?? [];
  const previousHash = opts.previousHash ?? null;

  const preserve = (reason: string): InPartyLoadResult =>
    previousRows.length > 0
      ? {
          kind: 'preserved_last_good',
          rows: previousRows,
          contentHash: previousHash,
          changed: false,
          preservedLastGood: true,
          reason,
        }
      : {
          kind: 'failed',
          rows: [],
          contentHash: null,
          changed: false,
          preservedLastGood: false,
          reason,
        };

  const fetched = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_CSV_BYTES,
    state: 'IN',
  });
  if (fetched.kind !== 'ok') {
    return preserve(`fetch_${fetched.kind}`);
  }

  const csvText = Buffer.from(fetched.bytes).toString('utf8');
  const parsed = parseIndianaOfficialPartyCsv(csvText, {
    sourceUrl: fetched.finalUrl,
    electionDate: opts.electionDate ?? '2023-11-07',
    checkedAt: ctx.now.toISOString(),
  });

  if (parsed.rows.length === 0) {
    return preserve('empty_or_unrecognized_csv');
  }

  return {
    kind: 'ok',
    rows: parsed.rows,
    contentHash: parsed.contentHash,
    changed: previousHash === null || previousHash !== parsed.contentHash,
    preservedLastGood: false,
    deduplicatedMultiCounty: parsed.deduplicatedMultiCounty,
    nonPartisanSkipped: parsed.nonPartisanSkipped,
    personalSkipped: parsed.personalSkipped,
  };
}
