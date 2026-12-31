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
  officeKey: z.string().min(1).max(200).nullable().optional(),
  office: z.string().min(1).max(200),
  officeType: z.string().min(1).max(80).nullable().optional(),
  seat: z.string().min(1).max(100).nullable(),
  fullName: z.string().min(1).max(300),
  partyPrinted: z.string().min(1).max(100),
  partyKey: PartySchema,
  statementKind: PartyStatementKindSchema,
  electionDate: IsoDateSchema.nullable(),
  electionKind: z
    .enum(['general', 'general_runoff', 'special', 'special_runoff', 'primary', 'primary_runoff'])
    .nullable()
    .optional(),
  certified: z.boolean().optional(),
  winner: z.boolean().optional(),
  unopposedPrimaryWonGeneral: z.boolean().optional(),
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
  /** First day of the holder's current term (`YYYY-MM-DD`), when known. */
  readonly termStart?: string | null;
  /** Date the holder was appointed without an election for this seat (`YYYY-MM-DD`), if appointed. */
  readonly appointedOn?: string | null;
  /** Explicit party key stated in an official appointment paper. */
  readonly officialAppointmentParty?: string | null;
  /** Verbatim quote from the official appointment paper naming the party. */
  readonly officialAppointmentQuote?: string | null;
  /** Regular election dates for this office (`YYYY-MM-DD`), used to verify the vote began this term. */
  readonly regularElectionDates?: readonly string[];
  /** Evaluation date (`YYYY-MM-DD`) when filtering out future/pre-handover elections. */
  readonly asOfDate?: string | null;
};

export type PartyJoinFill = {
  readonly personKey: string;
  readonly officeKey: string;
  /** Canonical party key, or `null` when cross-filed on both major parties (no single party of the person). */
  readonly partyKey: string | null;
  /** All distinct ballot party lines preserved in file order (populated for fusion/cross-filing). */
  readonly lines?: readonly string[];
  readonly crossFiled?: boolean;
  readonly partyPrinted: string;
  readonly statementKind: PartyStatementKind;
  readonly electionDate: string | null;
  readonly proof: FieldMetaRow;
};

export type PartyJoinDisagreement = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly parties: readonly string[];
  readonly sources: readonly string[];
  readonly clearsExistingParty: boolean;
};

export type PartyJoinResult = {
  readonly fills: readonly PartyJoinFill[];
  readonly disagreements: readonly PartyJoinDisagreement[];
  readonly counts: {
    readonly matched: number;
    readonly filled: number;
    readonly already_known: number;
    readonly nonpartisan_skipped: number;
    readonly appointed_skipped: number;
    readonly term_mismatch_skipped: number;
    readonly ambiguous: number;
    readonly disagreements: number;
    readonly personal_skipped: number;
  };
};

const NONPARTISAN_LABEL_RE =
  /^(?:non[\s-]?partisan|np|n\/p|none|no\s+party\s+listed|no\s+party\s+designated|nopty|not\s+listed|not\s+applicable|n\/?a|inc|incumbent|vacant|unknown|unlisted|tx)$/iu;

const MAJOR_PARTY_KEYS: ReadonlySet<string> = new Set(['democratic', 'republican']);

/**
 * Normalizes a printed party code or label into a canonical `PartySchema` key.
 * Returns `null` for nonpartisan, blank, or unknown labels — never invents a party key.
 */
export function normalizeOfficialPartyKey(
  raw: string | null | undefined,
  state?: string,
): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw
    .trim()
    .replace(/^\((.+)\)$/u, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '' || NONPARTISAN_LABEL_RE.test(cleaned)) return null;
  const st = state?.trim().toUpperCase();
  const lower = cleaned.toLowerCase();

  if (lower === 'con' || lower === 'cons') {
    return st === 'NY' ? 'conservative' : 'constitution';
  }
  if (lower === 'independent party' || lower === 'ind' || lower === 'ind.') {
    if (st === 'CT') return 'independent_party_of_connecticut';
    if (st === 'OR') return 'independent_party_of_oregon';
    if (st === 'NY') return 'independence';
    return 'independent';
  }
  if (/^(?:d|dem|dem\.?|democrat|democratic|democratic\s+party)$/iu.test(cleaned)) {
    return 'democratic';
  }
  if (/^(?:r|rep|rep\.?|gop|republican|republican\s+party)$/iu.test(cleaned)) {
    return 'republican';
  }
  if (
    /^(?:i|independent|unaffiliated|uaf|no\s+party|no\s+party\s+preference|npa|unenrolled)$/iu.test(
      cleaned,
    )
  ) {
    return 'independent';
  }
  if (/^(?:l|lp|lib|lib\.?|libertarian|libertarian\s+party)$/iu.test(cleaned)) {
    return 'libertarian';
  }
  if (/^(?:g|grn|green|green\s+party)$/iu.test(cleaned)) {
    return 'green';
  }
  if (/^(?:wf|wfp|wor|working\s+families|working\s+families\s+party)$/iu.test(cleaned)) {
    return 'working_families';
  }
  if (/^(?:c|crv|conservative|conservative\s+party)$/iu.test(cleaned)) {
    return 'conservative';
  }
  if (/^(?:constitution|constitution\s+party)$/iu.test(cleaned)) {
    return 'constitution';
  }
  if (/^(?:p|pro|prog|progressive|progressive\s+party)$/iu.test(cleaned)) {
    return 'progressive';
  }
  if (/^(?:fwd|forward|forward\s+party)$/iu.test(cleaned)) {
    return 'forward';
  }
  if (/^(?:uc|ucp|united\s+citizen|united\s+citizen\s+party)$/iu.test(cleaned)) {
    return 'united_citizen';
  }
  if (/^(?:dfl|democratic[- ]farmer[- ]labor)$/iu.test(cleaned)) {
    return 'democratic_farmer_labor';
  }
  if (/^(?:npl|dnl|dem[- ]npl|democratic[- ]nonpartisan\s+league)$/iu.test(cleaned)) {
    return 'democratic_nonpartisan_league';
  }
  if (/^(?:ai|aip|american\s+independent|american\s+independent\s+party)$/iu.test(cleaned)) {
    return st === 'AK' ? 'alaskan_independence' : 'american_independent';
  }
  if (/^(?:aki|alp|alaskan\s+independence|alaskan\s+independence\s+party)$/iu.test(cleaned)) {
    return 'alaskan_independence';
  }
  if (
    /^(?:pf|paf|pfp|peace\s+(?:and|&)\s+freedom|peace\s+(?:and|&)\s+freedom\s+party)$/iu.test(
      cleaned,
    )
  ) {
    return 'peace_and_freedom';
  }
  if (/^(?:idp|independence|independence\s+party)$/iu.test(cleaned)) {
    return 'independence';
  }
  if (/^independent\s+party\s+of\s+connecticut$/iu.test(cleaned)) {
    return 'independent_party_of_connecticut';
  }
  if (/^independent\s+party\s+of\s+oregon$/iu.test(cleaned)) {
    return 'independent_party_of_oregon';
  }
  // Never invent a party key from an unknown or ambiguous code (e.g. COM, LAB, XYZ).
  return null;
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

function rowVoteBeganTerm(
  row: OfficialPartyRow,
  target: PartyJoinTarget,
  asOfDate: string | null,
): boolean {
  if (row.electionDate === null) return true;
  if (asOfDate !== null && row.electionDate > asOfDate) return false;
  const termStart = target.termStart ?? null;
  if (termStart === null) return true;
  if (row.electionDate > termStart) return false;
  for (const regDate of target.regularElectionDates ?? []) {
    if (regDate > row.electionDate && regDate <= termStart) {
      return false;
    }
  }
  return true;
}

function rowEligibleByRule(row: OfficialPartyRow, target: PartyJoinTarget): boolean {
  if (row.certified === false) return false;
  if (row.winner === false) return false;
  if (
    (row.electionKind === 'primary' || row.electionKind === 'primary_runoff') &&
    row.unopposedPrimaryWonGeneral !== true
  ) {
    return false;
  }
  // Rule 9 / Case 19: party_list / county party pages apply ONLY to party committee offices.
  if (row.statementKind === 'party_list') {
    const officeType = canonicalOfficeTypeForParty(target.office, target.officeType);
    if (officeType !== 'party-committee' && officeType !== 'party-precinct-committee') {
      return false;
    }
  }
  return true;
}

/**
 * Joins an official party table to current holders enforcing the 12 partisan-by-law rules:
 * 1. Joins on `officeKey` when supplied (never loose name+county), or exact state/unit/officeType/seat.
 * 2. Requires vote day to be the vote that began the current term (`electionDate <= termStart` and
 *    no regular election between them; `electionDate <= asOfDate`).
 * 3. Accepts only certified general/special winners (or sole primary nominee whose general won).
 * 4. Refuses any office whose `officePartisan` is `false`, `null`, or empty.
 * 5. Enforces strict suffix agreement (refuses father/son one-sided suffixes).
 * 6. Preserves fusion & cross-filing lines from the same source; cross-filed major-party winners
 *    carry both lines and `partyKey: null`.
 * 8. Refuses ballot lines for appointed holders with no vote for this seat yet.
 * 10. Logs source disagreements (including disagreements with `currentParty`) and shows NEITHER.
 */
export function joinOfficialPartyTable(
  targets: readonly PartyJoinTarget[],
  table: readonly OfficialPartyRow[],
  opts: {
    readonly allowUniqueSurnameFallback?: boolean;
    readonly requireOfficeKey?: boolean;
    readonly asOfDate?: string | null;
  } = {},
): PartyJoinResult {
  const counts = {
    matched: 0,
    filled: 0,
    already_known: 0,
    nonpartisan_skipped: 0,
    appointed_skipped: 0,
    term_mismatch_skipped: 0,
    ambiguous: 0,
    disagreements: 0,
    personal_skipped: 0,
  };

  type IndexedPartyRow = { readonly row: OfficialPartyRow; readonly suffix: Suffix | null };
  const exactByOfficeKey = new Map<string, IndexedPartyRow[]>();
  const officeKeyRows = new Map<string, UniquePersonCandidate<OfficialPartyRow>[]>();
  const exactByScope = new Map<string, IndexedPartyRow[]>();
  const scopeRows = new Map<string, UniquePersonCandidate<OfficialPartyRow>[]>();

  for (const row of table) {
    if (looksPersonal(row.quote) || looksPersonal(row.sourceUrl)) {
      counts.personal_skipped += 1;
      continue;
    }
    const rowOfficeKey = row.officeKey ?? null;
    if (opts.requireOfficeKey === true && rowOfficeKey === null) {
      continue;
    }
    const parsed = parseName(row.fullName, 'auto');
    const readings = nameKeyReadings(parsed);
    if (rowOfficeKey !== null) {
      for (const nk of readings) {
        const k = `${rowOfficeKey}|${nk}`;
        const list = exactByOfficeKey.get(k) ?? [];
        list.push({ row, suffix: parsed.suffix });
        exactByOfficeKey.set(k, list);
      }
      const byOffice = officeKeyRows.get(rowOfficeKey) ?? [];
      byOffice.push({ item: row, parts: parsed });
      officeKeyRows.set(rowOfficeKey, byOffice);
    } else {
      const base = scopeKey(row);
      for (const nk of readings) {
        const k = `${base}|${nk}`;
        const list = exactByScope.get(k) ?? [];
        list.push({ row, suffix: parsed.suffix });
        exactByScope.set(k, list);
      }
      const byScope = scopeRows.get(base) ?? [];
      byScope.push({ item: row, parts: parsed });
      scopeRows.set(base, byScope);
    }
  }

  // Group target parsed names by officeKey and by scope for safe one-person fallback.
  const targetsByOfficeKey = new Map<string, NameParts[]>();
  const targetsByScope = new Map<string, NameParts[]>();
  for (const target of targets) {
    const tParts = targetParts(target);
    const byOff = targetsByOfficeKey.get(target.officeKey) ?? [];
    byOff.push(tParts);
    targetsByOfficeKey.set(target.officeKey, byOff);
    const base = scopeKey(target);
    const list = targetsByScope.get(base) ?? [];
    list.push(tParts);
    targetsByScope.set(base, list);
  }

  const fills: PartyJoinFill[] = [];
  const disagreements: PartyJoinDisagreement[] = [];
  const seenPersons = new Set<string>();

  for (const target of targets) {
    const base = scopeKey(target);
    const tParts = targetParts(target);
    const readings = targetNameReadings(target);
    const asOfDate = target.asOfDate ?? opts.asOfDate ?? null;

    // Rule 8: Appointed holder without a vote for this seat gets no ballot line.
    if (target.appointedOn !== undefined && target.appointedOn !== null) {
      counts.appointed_skipped += 1;
      continue;
    }

    const matches: OfficialPartyRow[] = [];
    const seenRows = new Set<OfficialPartyRow>();
    const consider = (entry: IndexedPartyRow): void => {
      // Rule 5 / Case 11: Strict suffix equality (refuse one-sided suffix such as father vs. son).
      if (tParts.suffix !== entry.suffix) return;
      if (!rowEligibleByRule(entry.row, target)) return;
      if (!seenRows.has(entry.row)) {
        seenRows.add(entry.row);
        matches.push(entry.row);
      }
    };

    for (const nk of readings) {
      for (const entry of exactByOfficeKey.get(`${target.officeKey}|${nk}`) ?? []) {
        consider(entry);
      }
      if (opts.requireOfficeKey !== true) {
        for (const entry of exactByScope.get(`${base}|${nk}`) ?? []) {
          consider(entry);
        }
      }
    }

    if (matches.length === 0 && opts.allowUniqueSurnameFallback !== false) {
      const officeFallback = matchUniquePartyPerson(
        tParts,
        targetsByOfficeKey.get(target.officeKey) ?? [],
        (officeKeyRows.get(target.officeKey) ?? []).filter(
          (c) => tParts.suffix === c.parts.suffix && rowEligibleByRule(c.item, target),
        ),
      );
      for (const row of officeFallback) {
        if (!seenRows.has(row)) {
          seenRows.add(row);
          matches.push(row);
        }
      }
      if (officeFallback.length === 0 && opts.requireOfficeKey !== true) {
        const scopeFallback = matchUniquePartyPerson(
          tParts,
          targetsByScope.get(base) ?? [],
          (scopeRows.get(base) ?? []).filter(
            (c) => tParts.suffix === c.parts.suffix && rowEligibleByRule(c.item, target),
          ),
        );
        for (const row of scopeFallback) {
          if (!seenRows.has(row)) {
            seenRows.add(row);
            matches.push(row);
          }
        }
      }
    }

    if (matches.length === 0) continue;

    // Rule 2: Filter to votes that began the holder's current term.
    const termMatches = matches.filter((row) => rowVoteBeganTerm(row, target, asOfDate));
    if (termMatches.length === 0) {
      counts.term_mismatch_skipped += 1;
      continue;
    }

    counts.matched += 1;
    // Rule 4: Office must be explicitly partisan (`true`); refuse `false` AND `null`.
    if (target.officePartisan !== true) {
      counts.nonpartisan_skipped += 1;
      continue;
    }

    // Prefer rows from the newest eligible election date when multiple cycles exist.
    const datedMatches = termMatches.filter((m) => m.electionDate !== null);
    let activeMatches = termMatches;
    if (datedMatches.length > 0) {
      const newestDate = datedMatches
        .map((m) => m.electionDate ?? '')
        .sort()
        .at(-1);
      if (newestDate !== undefined) {
        activeMatches = termMatches.filter(
          (m) => m.electionDate === null || m.electionDate === newestDate,
        );
      }
    }

    // Rule 6 & Rule 10: Group by sourceUrl to distinguish same-source fusion from inter-source disagreement.
    const bySource = new Map<string, string[]>();
    for (const row of activeMatches) {
      const list = bySource.get(row.sourceUrl) ?? [];
      if (!list.includes(row.partyKey)) list.push(row.partyKey);
      bySource.set(row.sourceUrl, list);
    }

    const sourceSignatures = new Set(
      [...bySource.values()].map((lines) => [...lines].sort().join('|')),
    );
    if (sourceSignatures.size > 1) {
      // Two distinct sources disagree: log both and show neither.
      counts.ambiguous += 1;
      counts.disagreements += 1;
      disagreements.push({
        personKey: target.personKey,
        officeKey: target.officeKey,
        parties: [...new Set([...bySource.values()].flat())].sort(),
        sources: [...bySource.keys()].sort(),
        clearsExistingParty: target.currentParty !== null,
      });
      continue;
    }

    const orderedLines: string[] = [];
    for (const row of activeMatches) {
      if (!orderedLines.includes(row.partyKey)) orderedLines.push(row.partyKey);
    }

    // Rule 10: Check whether an existing `currentParty` disagrees with the matched official source.
    if (target.currentParty !== null) {
      const agrees = orderedLines.length === 1 && orderedLines[0] === target.currentParty;
      if (agrees) {
        counts.already_known += 1;
      } else {
        counts.ambiguous += 1;
        counts.disagreements += 1;
        disagreements.push({
          personKey: target.personKey,
          officeKey: target.officeKey,
          parties: [...new Set([target.currentParty, ...orderedLines])].sort(),
          sources: [...bySource.keys()].sort(),
          clearsExistingParty: true,
        });
      }
      continue;
    }

    if (seenPersons.has(target.personKey)) continue;
    const sorted = [...activeMatches].sort((a, b) => {
      const dateCmp = (b.electionDate ?? '').localeCompare(a.electionDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return b.checkedAt.localeCompare(a.checkedAt);
    });
    const best = sorted[0];
    if (best === undefined) continue;
    seenPersons.add(target.personKey);
    const second = sorted.find((row) => row.sourceUrl !== best.sourceUrl);

    const majorLines = orderedLines.filter((line) => MAJOR_PARTY_KEYS.has(line));
    const crossFiled = majorLines.length >= 2;
    const resolvedPartyKey = crossFiled
      ? null
      : (majorLines[0] ?? orderedLines[0] ?? best.partyKey);

    fills.push({
      personKey: target.personKey,
      officeKey: target.officeKey,
      partyKey: resolvedPartyKey,
      ...(orderedLines.length >= 2 ? { lines: orderedLines } : {}),
      ...(crossFiled ? { crossFiled: true } : {}),
      partyPrinted: orderedLines.length >= 2 ? orderedLines.join(' / ') : best.partyPrinted,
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

  return { fills, disagreements, counts };
}
