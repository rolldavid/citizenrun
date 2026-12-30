// Shared official party affiliation join table: normalizes printed party statements from
// statewide books, candidate lists, and county lists into one canonical lookup joined
// to current holders after all directories have run. Pure, zero PII in logs or conflicts.
import {
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  nameKey,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type { FieldMetaRow, NameParts, Suffix } from '@citizenrun/shared';
import { z } from 'zod';

export const PartyStatementKindSchema = z.enum([
  'ballot_line',
  'enrollment',
  'official_directory',
  'candidate_filing',
  'party_list',
  'campaign_registration',
  'listed_by_county',
]);
export type PartyStatementKind = z.infer<typeof PartyStatementKindSchema>;

/** One row in the shared official party table (state, county, place, office, seat, name, party). */
export const OfficialPartyRowSchema = z.strictObject({
  state: StateCodeSchema,
  county: z.string().min(1).max(150).nullable(),
  place: z.string().min(1).max(150).nullable(),
  office: z.string().min(1).max(200),
  officeType: z.string().min(1).max(80).nullable().optional(),
  seat: z.string().min(1).max(100).nullable(),
  fullName: z.string().min(1).max(300),
  partyPrinted: z.string().min(1).max(100),
  partyKey: PartySchema,
  statementKind: PartyStatementKindSchema,
  electionDate: IsoDateSchema.nullable(),
  sourceUrl: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
  checkedAt: IsoInstantSchema,
});
export type OfficialPartyRow = z.infer<typeof OfficialPartyRowSchema>;

/** One current holder eligible to receive a party fill from the shared table. */
export type PartyJoinTarget = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly officeType?: string | null;
  readonly seat: string | null;
  readonly fullName: string;
  readonly firstName: string | null;
  readonly middleName?: string | null;
  readonly lastName: string | null;
  readonly suffix?: Suffix | null;
  readonly currentParty: string | null;
  readonly officePartisan: boolean | null;
};

export type PartyJoinFill = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly partyKey: string;
  readonly partyPrinted: string;
  readonly statementKind: PartyStatementKind;
  readonly electionDate: string | null;
  readonly proof: FieldMetaRow;
};

export type PartyJoinResult = {
  readonly fills: readonly PartyJoinFill[];
  readonly counts: {
    readonly matched: number;
    readonly filled: number;
    readonly already_known: number;
    readonly nonpartisan_skipped: number;
    readonly ambiguous: number;
    readonly personal_skipped: number;
  };
};

const NONPARTISAN_LABEL_RE =
  /^(?:non[\s-]?partisan|np|n\/p|none|no\s+party\s+listed|unknown|unlisted)$/iu;

/**
 * Normalizes a printed party code or label into a canonical `PartySchema` key.
 * Returns `null` for nonpartisan, blank, or unrecognized labels so nonpartisan rows never
 * receive an invented party key.
 */
export function normalizeOfficialPartyKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw
    .trim()
    .replace(/^\((.+)\)$/u, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || NONPARTISAN_LABEL_RE.test(cleaned)) return null;
  if (/^(?:d|dem|dem\.?|democrat|democratic|democratic\s+party)$/iu.test(cleaned)) {
    return 'democratic';
  }
  if (/^(?:r|rep|rep\.?|gop|republican|republican\s+party)$/iu.test(cleaned)) {
    return 'republican';
  }
  if (
    /^(?:i|ind|ind\.?|independent|unaffiliated|no\s+party|no\s+party\s+preference|npa|unenrolled)$/iu.test(
      cleaned,
    )
  ) {
    return 'independent';
  }
  if (/^(?:l|lib|lib\.?|libertarian|libertarian\s+party)$/iu.test(cleaned)) {
    return 'libertarian';
  }
  if (/^(?:g|grn|green|green\s+party)$/iu.test(cleaned)) {
    return 'green';
  }
  if (/^(?:wf|wfp|working\s+families|working\s+families\s+party)$/iu.test(cleaned)) {
    return 'working_families';
  }
  if (/^(?:c|con|cons|conservative|conservative\s+party)$/iu.test(cleaned)) {
    return 'conservative';
  }
  const slug = cleaned
    .toLowerCase()
    .replace(/\s+party$/u, '')
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_+|_+$/gu, '');
  return PartySchema.safeParse(slug).success ? slug : null;
}

function normToken(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:county|parish|borough|city|town|village|township)\s+of\b/gu, '')
    .replace(/\b(?:county|parish|borough|city|town|village|township)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normOffice(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

const OFFICE_TYPE_PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/\b(?:school\s+(?:board|director|trustee)|board\s+of\s+education)\b/iu, 'school-board'],
  [
    /\b(?:circuit|district|superior|common\s+pleas|county\s+court|probate|magisterial|trial)\s+judge\b|\bjustice\s+of\s+the\s+peace\b/iu,
    'trial-judge',
  ],
  [/\btownship\s+(?:board|trustee|supervisor)\b/iu, 'township-board'],
  [
    /\btownship\s+(?:clerk|treasurer|assessor|collector|highway\s+commissioner|road\s+commissioner)\b/iu,
    'township-officer',
  ],
  [/\bmayor\b/iu, 'mayor'],
  [
    /\b(?:city\s+council|common\s+council|town\s+council|village\s+(?:board|trustee)|board\s+of\s+aldermen|alder(?:man|person|woman)|council\s*member)\b/iu,
    'city-council',
  ],
  [
    /\b(?:clerk[\s/-]+treasurer|(?:city|town|village|municipal)\s+(?:clerk|treasurer|controller|comptroller|attorney))\b/iu,
    'city-officer',
  ],
  [
    /\b(?:county\s+commission(?:er)?|board\s+of\s+(?:county\s+)?commissioners|board\s+of\s+supervisors|county\s+board|county\s+council|county\s+legislature|police\s+jury|fiscal\s+court|quorum\s+court)\b/iu,
    'county-commission',
  ],
  [/\b(?:county\s+executive|parish\s+president)\b/iu, 'county-executive'],
  [/\bsheriff\b/iu, 'sheriff'],
  [
    /\b(?:prosecuting\s+attorney|district\s+attorney|state['’]?s\s+attorney|county\s+attorney|commonwealth['’]?s\s+attorney|solicitor)\b/iu,
    'district-attorney',
  ],
  [/\b(?:county\s+clerk|clerk\s+of\s+the\s+county\s+commission)\b/iu, 'county-clerk'],
  [
    /\b(?:county\s+treasurer|fiscal\s+officer|collector\s+of\s+revenue|collector[\s-]+treasurer|tax\s+collector)\b/iu,
    'county-treasurer',
  ],
  [/\b(?:county\s+assessor|assessor|property\s+appraiser)\b/iu, 'county-assessor'],
  [
    /\b(?:county\s+auditor|auditor|controller|comptroller|coroner|recorder(?:\s+of\s+deeds)?|register\s+of\s+deeds|clerk\s+of\s+(?:the\s+)?(?:circuit\s+court|courts|the\s+court\s+of\s+common\s+pleas)|circuit\s+clerk|prothonotary|surveyor|county\s+engineer|drain\s+commissioner|public\s+administrator)\b/iu,
    'county-row-other',
  ],
];

/**
 * Resolves a printed office title to a canonical office type key so directory rows and ballot
 * results join on office type rather than raw printed wording.
 */
export function canonicalOfficeTypeForParty(
  office: string,
  explicitOfficeType?: string | null,
): string {
  const explicit = explicitOfficeType?.trim().toLowerCase() ?? '';
  if (explicit !== '') return explicit;
  for (const [pattern, canonical] of OFFICE_TYPE_PATTERNS) {
    if (pattern.test(office)) return canonical;
  }
  return normOffice(office);
}

function normSeat(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:district|dist|seat|ward|place|position|pos|division|div|no|number)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function scopeKey(input: {
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly officeType?: string | null | undefined;
  readonly seat: string | null;
}): string {
  const place = normToken(input.place);
  // Municipal offices often differ on whether county is printed alongside the place name;
  // when a place is present, key on state + place + canonical office type + seat.
  const unitPart = place !== '' ? `p:${place}` : `c:${normToken(input.county)}`;
  return [
    input.state.toUpperCase(),
    unitPart,
    canonicalOfficeTypeForParty(input.office, input.officeType),
    normSeat(input.seat),
  ].join('|');
}

/**
 * Canonical given-name equivalence groups for safe one-person party matching.
 * Each group lists standard formal names and their established nicknames.
 */
const NICKNAME_GROUPS: readonly (readonly string[])[] = [
  ['albert', 'al', 'bert'],
  ['alexander', 'alex', 'al', 'sandy'],
  ['alexandra', 'alex', 'lexi', 'sandy'],
  ['alfred', 'al', 'fred', 'freddy'],
  ['allen', 'alan', 'allan', 'al'],
  ['amanda', 'mandy'],
  ['andrew', 'andy', 'drew'],
  ['anne', 'ann', 'annie', 'nancy'],
  ['anthony', 'tony'],
  ['arthur', 'art', 'artie'],
  ['barbara', 'barb', 'barbie'],
  ['benjamin', 'ben', 'benny', 'benji'],
  ['bradley', 'brad'],
  ['brian', 'bryan'],
  ['catherine', 'katherine', 'kathryn', 'kathy', 'cathy', 'kate', 'katie', 'kathi'],
  ['charles', 'charlie', 'chuck', 'chas'],
  ['christopher', 'chris'],
  ['cynthia', 'cindy'],
  ['daniel', 'dan', 'danny'],
  ['david', 'dave', 'davy'],
  ['deborah', 'debra', 'deb', 'debbie', 'debby'],
  ['donald', 'don', 'donny', 'donnie'],
  ['douglas', 'doug'],
  ['edward', 'ed', 'eddie', 'ted', 'teddy', 'ned'],
  ['elizabeth', 'liz', 'lizzie', 'beth', 'betty', 'betsy', 'eliza', 'libby'],
  ['francis', 'franklin', 'frank', 'frankie'],
  ['frederick', 'fred', 'freddy', 'freddie'],
  ['gerald', 'gerry', 'jerry'],
  ['gregory', 'greg'],
  ['harold', 'hal', 'harry'],
  ['henry', 'hank', 'hal', 'harry'],
  ['james', 'jim', 'jimmy', 'jamie'],
  ['jeffrey', 'geoffrey', 'jeff'],
  ['jennifer', 'jen', 'jenny'],
  ['john', 'jack', 'johnny'],
  ['jonathan', 'jon'],
  ['joseph', 'joe', 'joey'],
  ['joshua', 'josh'],
  ['judith', 'judy'],
  ['kenneth', 'ken', 'kenny'],
  ['kimberly', 'kim'],
  ['lawrence', 'laurence', 'larry'],
  ['margaret', 'maggie', 'meg', 'peggy', 'marge', 'margie'],
  ['martin', 'marty'],
  ['matthew', 'matt'],
  ['michael', 'mike', 'mikey'],
  ['nicholas', 'nick', 'nicky'],
  ['norman', 'norm'],
  ['pamela', 'pam'],
  ['patricia', 'pat', 'patty', 'patti', 'tricia', 'trish'],
  ['patrick', 'pat', 'paddy'],
  ['peter', 'pete'],
  ['philip', 'phillip', 'phil'],
  ['raymond', 'ray'],
  ['rebecca', 'becky', 'becca'],
  ['richard', 'rich', 'richie', 'rick', 'ricky', 'dick'],
  ['robert', 'rob', 'robbie', 'bob', 'bobby', 'bert'],
  ['ronald', 'ron', 'ronnie'],
  ['russell', 'russ'],
  ['samantha', 'sam', 'sammy'],
  ['samuel', 'sam', 'sammy'],
  ['sandra', 'sandy'],
  ['stanley', 'stan'],
  ['stephen', 'steven', 'steve', 'stevie'],
  ['susan', 'suzanne', 'sue', 'susie', 'suzy'],
  ['terence', 'terrence', 'terry'],
  ['teresa', 'theresa', 'terry', 'terri'],
  ['theodore', 'ted', 'teddy', 'theo'],
  ['thomas', 'tom', 'tommy'],
  ['timothy', 'tim', 'timmy'],
  ['victoria', 'vicky', 'vicki'],
  ['vincent', 'vince', 'vinny'],
  ['walter', 'walt'],
  ['wesley', 'wes'],
  ['william', 'will', 'willy', 'willie', 'bill', 'billy', 'liam'],
  ['zachary', 'zach', 'zack'],
];

export const NICKNAME_INDEX: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of NICKNAME_GROUPS) {
    for (const token of group) {
      const set = map.get(token) ?? new Set<string>();
      for (const peer of group) set.add(peer);
      map.set(token, set);
    }
  }
  return map;
})();

function normNameToken(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  return (nameKey(value, null) ?? '').replace(/\s+/gu, ' ').trim();
}

function tokenWords(value: string): string[] {
  return value === '' ? [] : value.split(' ').filter((w) => w !== '');
}

/** Normalized surname token for uniqueness grouping, or null when missing. */
export function normalizedSurname(parts: Pick<NameParts, 'last'>): string | null {
  return nameKey(null, parts.last);
}

/** True when two parsed names have conflicting generational suffixes (e.g., Jr. vs Sr. or II vs III). */
export function suffixesConflict(a: Suffix | null, b: Suffix | null): boolean {
  if (a === null || b === null) return false;
  return a !== b;
}

function givenTokensCompatible(aToken: string, bToken: string): boolean {
  if (aToken === '' || bToken === '') return false;
  if (aToken === bToken) return true;
  if (aToken.length === 1 && bToken.startsWith(aToken)) return true;
  if (bToken.length === 1 && aToken.startsWith(bToken)) return true;
  const peers = NICKNAME_INDEX.get(aToken);
  return peers !== undefined && peers.has(bToken);
}

function knownShortFirstNameMatch(aToken: string, bToken: string): boolean {
  if (aToken === '' || bToken === '') return false;
  if (aToken === bToken) return true;
  const peers = NICKNAME_INDEX.get(aToken);
  return peers !== undefined && peers.has(bToken);
}

/**
 * True when two parsed names represent the same person via exact normalized readings OR
 * matching surname, non-conflicting generational suffixes, and an established short first name
 * or nickname pair (for example Bill/William, Bob/Robert, Pat/Patricia). Never matches on
 * surname alone or on a bare single initial.
 */
export function samePersonByKnownNickname(
  a: Pick<NameParts, 'first' | 'middle' | 'last' | 'suffix' | 'nickname'>,
  b: Pick<NameParts, 'first' | 'middle' | 'last' | 'suffix' | 'nickname'>,
): boolean {
  if (suffixesConflict(a.suffix, b.suffix)) return false;
  const aReadings = nameKeyReadings(a);
  const bReadings = nameKeyReadings(b);
  if (
    aReadings.length > 0 &&
    bReadings.length > 0 &&
    aReadings.some((k) => bReadings.includes(k))
  ) {
    return true;
  }
  const aLast = normalizedSurname(a);
  const bLast = normalizedSurname(b);
  if (aLast === null || bLast === null || aLast !== bLast) return false;

  const aPrimary = tokenWords(normNameToken(a.first))[0] ?? '';
  const bPrimary = tokenWords(normNameToken(b.first))[0] ?? '';
  const aNick = normNameToken(a.nickname);
  const bNick = normNameToken(b.nickname);

  if (knownShortFirstNameMatch(aPrimary, bPrimary)) return true;
  if (aNick !== '' && knownShortFirstNameMatch(aNick, bPrimary)) return true;
  if (bNick !== '' && knownShortFirstNameMatch(aPrimary, bNick)) return true;
  if (aNick !== '' && bNick !== '' && knownShortFirstNameMatch(aNick, bNick)) return true;
  return false;
}

/**
 * True when two parsed names with the same surname can safely refer to the same person via a
 * first-initial match, a middle-name/initial bridge (e.g. `J. Michael Smith` <-> `Michael Smith`),
 * or an established nickname pair, with no conflicting generational suffixes.
 * Never matches on surname alone.
 */
export function compatibleGivenName(
  a: Pick<NameParts, 'first' | 'middle' | 'last' | 'suffix' | 'nickname'>,
  b: Pick<NameParts, 'first' | 'middle' | 'last' | 'suffix' | 'nickname'>,
): boolean {
  const aLast = normalizedSurname(a);
  const bLast = normalizedSurname(b);
  if (aLast === null || bLast === null || aLast !== bLast) return false;
  if (suffixesConflict(a.suffix, b.suffix)) return false;

  const aFirstWords = tokenWords(normNameToken(a.first));
  const bFirstWords = tokenWords(normNameToken(b.first));
  const aPrimary = aFirstWords[0] ?? '';
  const bPrimary = bFirstWords[0] ?? '';
  const aNick = normNameToken(a.nickname);
  const bNick = normNameToken(b.nickname);
  const aMiddle = tokenWords(normNameToken(a.middle))[0] ?? '';
  const bMiddle = tokenWords(normNameToken(b.middle))[0] ?? '';

  if (givenTokensCompatible(aPrimary, bPrimary)) return true;
  if (aNick !== '' && givenTokensCompatible(aNick, bPrimary)) return true;
  if (bNick !== '' && givenTokensCompatible(aPrimary, bNick)) return true;
  if (aNick !== '' && bNick !== '' && givenTokensCompatible(aNick, bNick)) return true;

  // Initial + middle name on one side matching the given name on the other (e.g. "J. Michael" vs "Michael").
  if (aPrimary.length === 1 && aMiddle.length >= 2 && givenTokensCompatible(aMiddle, bPrimary)) {
    return true;
  }
  if (bPrimary.length === 1 && bMiddle.length >= 2 && givenTokensCompatible(bMiddle, aPrimary)) {
    return true;
  }
  return false;
}

export type UniquePersonCandidate<T> = {
  readonly item: T;
  readonly parts: NameParts;
};

/**
 * Safe one-person surname + initial/nickname fallback matcher within a single office/scope.
 * Returns the unique matching candidate rows for `target` ONLY when:
 * 1. Exactly one distinct target holder in `allTargets` carries `target`'s normalized surname;
 * 2. Exactly one distinct candidate identity in `candidates` carries that surname (multiple rows
 *    for the exact same candidate name—e.g. fusion lines or repeat elections—still count as one
 *    person);
 * 3. Suffixes do not conflict and given names are compatible via initial or canonical nickname.
 * Otherwise returns `[]`. Never matches on surname alone.
 */
export function matchUniquePartyPerson<T>(
  target: NameParts,
  allTargets: readonly NameParts[],
  candidates: readonly UniquePersonCandidate<T>[],
): readonly T[] {
  const surname = normalizedSurname(target);
  if (surname === null) return [];

  // Require exactly one target holder with this surname in the office/scope.
  const sameSurnameTargets = allTargets.filter((p) => normalizedSurname(p) === surname);
  if (sameSurnameTargets.length !== 1) return [];

  // Gather all candidates sharing the surname and verify only one distinct candidate person exists.
  const sameSurnameCandidates = candidates.filter((c) => normalizedSurname(c.parts) === surname);
  if (sameSurnameCandidates.length === 0) return [];

  const distinctCandidateKeys = new Set<string>();
  const distinctSuffixes = new Set<Suffix>();
  for (const c of sameSurnameCandidates) {
    const key =
      nameKey(c.parts.first, c.parts.last) ?? `${normNameToken(c.parts.first)}|${surname}`;
    distinctCandidateKeys.add(`${key}|${c.parts.suffix ?? ''}`);
    if (c.parts.suffix !== null) distinctSuffixes.add(c.parts.suffix);
  }
  if (distinctCandidateKeys.size !== 1 || distinctSuffixes.size > 1) return [];

  const representative = sameSurnameCandidates[0];
  if (representative === undefined) return [];
  if (!compatibleGivenName(target, representative.parts)) return [];

  return sameSurnameCandidates.map((c) => c.item);
}

function targetParts(target: PartyJoinTarget): NameParts {
  const parsed = parseName(target.fullName, 'auto');
  if (target.firstName !== null || target.lastName !== null) {
    return {
      first: target.firstName,
      middle: target.middleName ?? parsed.middle,
      last: target.lastName,
      suffix: target.suffix ?? parsed.suffix,
      nickname: parsed.nickname,
    };
  }
  return parsed;
}

function targetNameReadings(target: PartyJoinTarget): readonly string[] {
  return nameKeyReadings(targetParts(target));
}

/**
 * Joins an official party table to current holders on state, unit (place or county), canonical
 * office type, seat, and exact normalized name—with a safe one-person surname + initial/nickname
 * fallback when exactly one holder and one candidate share the surname in that office.
 * Fill-only: never overwrites an existing party, never assigns a party to a nonpartisan office,
 * and drops any ambiguous multi-party match.
 */
export function joinOfficialPartyTable(
  targets: readonly PartyJoinTarget[],
  table: readonly OfficialPartyRow[],
  opts: { readonly allowUniqueSurnameFallback?: boolean } = {},
): PartyJoinResult {
  const counts = {
    matched: 0,
    filled: 0,
    already_known: 0,
    nonpartisan_skipped: 0,
    ambiguous: 0,
    personal_skipped: 0,
  };

  const exactIndex = new Map<
    string,
    { readonly row: OfficialPartyRow; readonly suffix: Suffix | null }[]
  >();
  const scopeRows = new Map<string, UniquePersonCandidate<OfficialPartyRow>[]>();
  for (const row of table) {
    if (looksPersonal(row.quote) || looksPersonal(row.sourceUrl)) {
      counts.personal_skipped += 1;
      continue;
    }
    const base = scopeKey(row);
    const parsed = parseName(row.fullName, 'auto');
    const readings = nameKeyReadings(parsed);
    for (const nk of readings) {
      const k = `${base}|${nk}`;
      const list = exactIndex.get(k) ?? [];
      list.push({ row, suffix: parsed.suffix });
      exactIndex.set(k, list);
    }
    const byScope = scopeRows.get(base) ?? [];
    byScope.push({ item: row, parts: parsed });
    scopeRows.set(base, byScope);
  }

  // Group target parsed names by scope so the one-person fallback can verify surname uniqueness.
  const targetsByScope = new Map<string, NameParts[]>();
  for (const target of targets) {
    const base = scopeKey(target);
    const list = targetsByScope.get(base) ?? [];
    list.push(targetParts(target));
    targetsByScope.set(base, list);
  }

  const fills: PartyJoinFill[] = [];
  const seenPersons = new Set<string>();

  for (const target of targets) {
    const base = scopeKey(target);
    const tParts = targetParts(target);
    const readings = targetNameReadings(target);
    const matches: OfficialPartyRow[] = [];
    const seenRows = new Set<OfficialPartyRow>();
    for (const nk of readings) {
      for (const entry of exactIndex.get(`${base}|${nk}`) ?? []) {
        if (suffixesConflict(tParts.suffix, entry.suffix)) continue;
        if (!seenRows.has(entry.row)) {
          seenRows.add(entry.row);
          matches.push(entry.row);
        }
      }
    }
    if (matches.length === 0 && opts.allowUniqueSurnameFallback !== false) {
      const fallback = matchUniquePartyPerson(
        tParts,
        targetsByScope.get(base) ?? [],
        scopeRows.get(base) ?? [],
      );
      for (const row of fallback) {
        if (!seenRows.has(row)) {
          seenRows.add(row);
          matches.push(row);
        }
      }
    }
    if (matches.length === 0) continue;
    counts.matched += 1;
    if (target.officePartisan === false) {
      counts.nonpartisan_skipped += 1;
      continue;
    }
    if (target.currentParty !== null) {
      counts.already_known += 1;
      continue;
    }
    const distinctParties = new Set(matches.map((m) => m.partyKey));
    if (distinctParties.size !== 1) {
      counts.ambiguous += 1;
      continue;
    }
    if (seenPersons.has(target.personKey)) continue;
    // Prefer the row with the newest election date, then newest check timestamp.
    const sorted = [...matches].sort((a, b) => {
      const dateCmp = (b.electionDate ?? '').localeCompare(a.electionDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return b.checkedAt.localeCompare(a.checkedAt);
    });
    const best = sorted[0];
    if (best === undefined) continue;
    seenPersons.add(target.personKey);
    const second = sorted.find((row) => row.sourceUrl !== best.sourceUrl);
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
    counts.filled += 1;
  }

  return { fills, counts };
}
