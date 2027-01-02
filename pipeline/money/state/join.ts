// The join of a state's persons to its adapter's filers, the used links and the link queue
// (PIPE-money-state step 2). Pure: it reads nothing and writes nothing. Names are compared as whole
// tokens and name keys, never as substrings or similarity scores; a proposal is never a link
// (D-583), and a nickname hit only proposes (D-291).
import { kebab, nameKey, parseName } from '@citizenrun/shared';
import { nameTokens } from '../inputs.ts';
import { cycleOfDate } from '../period.ts';
import type { StatePerson } from './inputs.ts';
import {
  jurisdictionKeyOf,
  jurisdictionMatches,
  jurisdictionNameKey,
  seatLabelKey,
} from './local.ts';
import type { JurisdictionName } from './local.ts';
import { STATE_MONEY_FIRST_YEAR, datedCyclesSince } from './scope.ts';
import type {
  Chamber,
  JoinTier,
  LinksFileEntry,
  StateAdapterProfile,
  StateFiler,
  StateWindowRule,
} from './types.ts';

// ---------------------------------------------------------------------------------------------
// Given names

const canonicalIndexes = new WeakMap<ReadonlySet<string>, ReadonlyMap<string, readonly string[]>>();

/** alias -> every canonical name it is listed under, built once per pair set. */
function canonicalsByAlias(pairs: ReadonlySet<string>): ReadonlyMap<string, readonly string[]> {
  const known = canonicalIndexes.get(pairs);
  if (known !== undefined) {
    return known;
  }
  const index = new Map<string, string[]>();
  for (const pair of pairs) {
    const bar = pair.indexOf('|');
    if (bar <= 0) {
      continue;
    }
    const canonical = pair.slice(0, bar);
    const alias = pair.slice(bar + 1);
    const list = index.get(alias);
    if (list === undefined) {
      index.set(alias, [canonical]);
    } else {
      list.push(canonical);
    }
  }
  canonicalIndexes.set(pairs, index);
  return index;
}

function givenKey(name: string | null): string | null {
  return name === null ? null : nameKey(name, null);
}

/**
 * L-nickname-hit: true when two different first names are a listed pair, two nicknames of one
 * name, or a quoted nickname equals the other's first name; names compared as `nameKey(x, null)`.
 */
export function nicknameHit(
  firstA: string | null,
  firstB: string | null,
  nicknameA: string | null,
  nicknameB: string | null,
  pairs: ReadonlySet<string>,
): boolean {
  const a = givenKey(firstA);
  const b = givenKey(firstB);
  if (a !== null && b !== null && a === b) {
    return false;
  }
  const nickA = givenKey(nicknameA);
  const nickB = givenKey(nicknameB);
  if ((nickA !== null && nickA === b) || (nickB !== null && nickB === a)) {
    return true;
  }
  if (a === null || b === null) {
    return false;
  }
  if (pairs.has(`${a}|${b}`) || pairs.has(`${b}|${a}`)) {
    return true;
  }
  const index = canonicalsByAlias(pairs);
  const ofA = index.get(a) ?? [];
  const ofB = new Set(index.get(b) ?? []);
  return ofA.some((canonical) => ofB.has(canonical));
}

export type NameVariant = {
  readonly first: string | null;
  readonly last: string | null;
  readonly nickname: string | null;
  readonly tokens: readonly string[];
};

/** L-name-parse of a filer's name; a parenthetical second name of two or more words is a second variant. */
export function filerNameVariants(
  candidateName: string,
  format: 'first_last' | 'last_first',
): NameVariant[] {
  const tokens = nameTokens(candidateName);
  const parts = parseName(candidateName, format);
  const variants: NameVariant[] = [
    { first: parts.first, last: parts.last, nickname: parts.nickname, tokens },
  ];
  if (parts.nickname !== null && parts.nickname.trim().split(/\s+/u).length >= 2) {
    const second = parseName(parts.nickname, 'auto');
    variants.push({ first: second.first, last: second.last, nickname: second.nickname, tokens });
  }
  return variants;
}

/** `exact` when a variant's first name has the person's name key, `nickname` on a nickname hit, else `none`. */
export function givenNameRule(
  firstName: string | null,
  variants: readonly NameVariant[],
  pairs: ReadonlySet<string>,
): 'exact' | 'nickname' | 'none' {
  const key = givenKey(firstName);
  if (key !== null && variants.some((variant) => givenKey(variant.first) === key)) {
    return 'exact';
  }
  if (variants.some((v) => nicknameHit(firstName, v.first, null, v.nickname, pairs))) {
    return 'nickname';
  }
  return 'none';
}

// ---------------------------------------------------------------------------------------------
// Proposals

export type LinkProposal = {
  readonly personKey: string;
  readonly filerId: string;
  readonly cycle: number | null;
  readonly tier: JoinTier;
  readonly outcome:
    'proposed' | 'given_name_disagrees' | 'office_unconfirmed' | 'ambiguous' | 'unique_name_match';
  readonly evidence: {
    readonly officeText: string | null;
    readonly district: string | null;
    readonly filerName: string;
    readonly electionYear: number | null;
    readonly agreeingTokens: readonly string[];
    readonly givenNameRule: 'exact' | 'nickname' | 'none' | 'not_required';
  };
};

type FilerView = {
  readonly filer: StateFiler;
  readonly chamber: Chamber | null;
  /** The statewide office type its office text names; null for any other office. */
  readonly officeType: string | null;
  /** Optional specific statewide office key when two offices share one `officeType`. */
  readonly officeSubKey: string | null;
  /**
   * The local office its office and jurisdiction texts name: the office type, the jurisdiction
   * key its name resolves to (null when none or two do) and its compared district label.
   */
  readonly local: {
    readonly officeTypeId: string;
    readonly jurisdictionKey: string | null;
    readonly district: string | null;
  } | null;
  readonly district: number | null;
  readonly variants: readonly NameVariant[];
  readonly tokens: ReadonlySet<string>;
  /** Normalised `FIRST|LAST` key from the matched candidate record on a candidate-to-committee join. */
  readonly linkedFullNameKey: string | null;
};

/** Normalised whole-word tokens: NFKD, diacritics removed, apostrophes dropped, A-Z and 0-9. */
function normalizedFullNameTokens(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/['’`]/gu, '')
    .replace(/[^A-Z0-9\s]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token !== '');
}

type FullNameIdentity = {
  readonly firstTokens: readonly string[];
  readonly lastTokens: readonly string[];
  readonly key: string;
};

/**
 * Extracts a normalised full-name key (`FIRST|LAST`) from a candidate or person name after
 * stripping prefixes, quoted nicknames, middle names/initials, punctuation and suffixes. Returns
 * null when either the first name or the last name lacks a token of at least two characters so
 * surname-only or initial-only names never match.
 */
function fullNameIdentityFromParts(
  first: string | null,
  last: string | null,
): FullNameIdentity | null {
  if (first === null || last === null) return null;
  const firstTokens = normalizedFullNameTokens(first);
  const lastTokens = normalizedFullNameTokens(last);
  if (
    firstTokens.length === 0 ||
    lastTokens.length === 0 ||
    !firstTokens.some((token) => token.length >= 2) ||
    !lastTokens.some((token) => token.length >= 2)
  ) {
    return null;
  }
  return {
    firstTokens,
    lastTokens,
    key: `${firstTokens.join(' ')}|${lastTokens.join(' ')}`,
  };
}

function fullNameIdentityFromRaw(
  raw: string,
  format: 'first_last' | 'last_first',
): FullNameIdentity | null {
  const parts = parseName(raw, format);
  return fullNameIdentityFromParts(parts.first, parts.last);
}

function personFullNameKey(person: StatePerson): string | null {
  return (
    fullNameIdentityFromParts(person.firstName, person.lastName)?.key ??
    fullNameIdentityFromRaw(person.name, 'first_last')?.key ??
    null
  );
}

function committeeContainsFullName(
  committeeTokens: ReadonlySet<string>,
  identity: FullNameIdentity,
): boolean {
  return (
    identity.firstTokens.every((token) => committeeTokens.has(token)) &&
    identity.lastTokens.every((token) => committeeTokens.has(token))
  );
}

function candidateSeatKey(filer: StateFiler): string | null {
  if (filer.officeText === null) return null;
  const office = filer.officeText.trim().toUpperCase();
  if (office === '') return null;
  const district = (filer.district ?? '').trim().toUpperCase();
  return `${office}|${district}`;
}

function isActiveCandidateFiler(filer: StateFiler): boolean {
  return filer.filerStatus?.trim().toUpperCase() === 'ACTIVE';
}

/**
 * Two-step candidate-to-committee join for registers whose candidate records name the office and
 * district without filing gifts while authorised committees file gifts without naming an office.
 *
 * 1. Indexes candidate records (`filerKind === 'candidate'` or `officeText !== null`) by normalised
 *    full name (first + last, stripping middle names/initials, punctuation and suffixes). Multiple
 *    records for the same full name collapse only when every record names the exact same seat
 *    `(officeText, district)` OR when at least one `ACTIVE` record exists and every `ACTIVE`
 *    record agrees on one single seat (historical `TERMINATED` records from prior districts or
 *    chambers do not block an unambiguous active seat). Any name with two or more conflicting
 *    active seats, or conflicting seats with no active disambiguation, is marked ambiguous and
 *    excluded.
 * 2. Keeps active filers (`activeIds.has(filerId)`) and enriches an active committee (`officeText`
 *    null) with a unique candidate's `officeText`, `district` and `linkedCandidateName` only when
 *    the committee name carries BOTH the candidate's first and last name tokens, zero ambiguous
 *    candidates match, and zero other candidates match (never surname alone).
 */
export function matchCandidateCommittees(
  listed: readonly StateFiler[],
  activeIds: ReadonlySet<string>,
  nameFormat: 'first_last' | 'last_first' = 'first_last',
): {
  readonly filers: StateFiler[];
  readonly matched: number;
  readonly rejectedAmbiguous: number;
} {
  const candidatesByKey = new Map<string, { identity: FullNameIdentity; filers: StateFiler[] }>();
  for (const filer of listed) {
    const isCandidate = filer.filerKind === 'candidate' || filer.officeText !== null;
    if (!isCandidate || filer.officeText === null) continue;
    const identity = fullNameIdentityFromRaw(filer.candidateName, nameFormat);
    if (identity === null) continue;
    const bucket = candidatesByKey.get(identity.key);
    if (bucket === undefined) {
      candidatesByKey.set(identity.key, { identity, filers: [filer] });
    } else {
      bucket.filers.push(filer);
    }
  }

  const uniqueCandidates: { identity: FullNameIdentity; candidate: StateFiler }[] = [];
  const ambiguousIdentities: FullNameIdentity[] = [];
  for (const bucket of candidatesByKey.values()) {
    const seats = new Set(
      bucket.filers.map(candidateSeatKey).filter((seat): seat is string => seat !== null),
    );
    if (seats.size === 1) {
      const preferred = bucket.filers.find(isActiveCandidateFiler) ?? bucket.filers[0];
      if (preferred !== undefined) {
        uniqueCandidates.push({ identity: bucket.identity, candidate: preferred });
      }
      continue;
    }
    const activeCandidates = bucket.filers.filter(isActiveCandidateFiler);
    const activeSeats = new Set(
      activeCandidates.map(candidateSeatKey).filter((seat): seat is string => seat !== null),
    );
    if (activeSeats.size === 1 && activeCandidates[0] !== undefined) {
      uniqueCandidates.push({ identity: bucket.identity, candidate: activeCandidates[0] });
    } else {
      ambiguousIdentities.push(bucket.identity);
    }
  }

  const filers: StateFiler[] = [];
  let matched = 0;
  let rejectedAmbiguous = 0;
  for (const filer of listed) {
    if (!activeIds.has(filer.filerId)) continue;
    const isCommittee = filer.filerKind === 'committee' || filer.officeText === null;
    if (!isCommittee || filer.officeText !== null) {
      filers.push(filer);
      continue;
    }
    const tokens = new Set(normalizedFullNameTokens(filer.candidateName));
    if (ambiguousIdentities.some((identity) => committeeContainsFullName(tokens, identity))) {
      rejectedAmbiguous += 1;
      filers.push(filer);
      continue;
    }
    const hits = uniqueCandidates.filter(({ identity }) =>
      committeeContainsFullName(tokens, identity),
    );
    if (hits.length === 1 && hits[0] !== undefined) {
      const { candidate } = hits[0];
      matched += 1;
      filers.push({
        ...filer,
        officeText: candidate.officeText,
        district: candidate.district,
        linkedCandidateName: candidate.candidateName,
      });
    } else {
      if (hits.length > 1) {
        rejectedAmbiguous += 1;
      }
      filers.push(filer);
    }
  }
  return { filers, matched, rejectedAmbiguous };
}

function districtNumber(text: string | null): number | null {
  return text !== null && /^\d+$/u.test(text) ? Number(text) : null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function nullableNumberOrder(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a - b;
}

function nullableStringOrder(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return byteOrder(a, b);
}

/** Person key, then filer id, then cycle. */
function keyOrder(
  a: { personKey: string; filerId: string | null; cycle: number | null },
  b: { personKey: string; filerId: string | null; cycle: number | null },
): number {
  return (
    byteOrder(a.personKey, b.personKey) ||
    nullableStringOrder(a.filerId, b.filerId) ||
    nullableNumberOrder(a.cycle, b.cycle)
  );
}

function familyMatch(person: StatePerson, view: FilerView): boolean {
  const family = nameTokens(person.lastName ?? '');
  return family.length > 0 && family.every((token) => view.tokens.has(token));
}

function fullNameMatch(person: StatePerson, view: FilerView): boolean {
  const given = nameTokens(person.firstName ?? '');
  return (
    given.length > 0 && familyMatch(person, view) && given.every((token) => view.tokens.has(token))
  );
}

function sameSeat(person: StatePerson, view: FilerView): boolean {
  return (
    person.chamber !== null &&
    view.chamber === person.chamber &&
    person.district !== null &&
    view.district === person.district
  );
}

/**
 * Recognised office-key patterns that distinguish statewide offices sharing one broad
 * `office_type_id` (such as Lt. Governor vs Auditor, Controller vs Treasurer, Land vs Railroad
 * Commissioner, or Supreme Court vs Court of Appeals).
 */
const STATEWIDE_OFFICE_SUBKEY_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['lieutenant-governor', /(?:^|[-:])(?:lieutenant|lt)-governor(?:$|-)/u],
  ['auditor', /(?:^|[-:])(?:state-)?auditor(?:$|-)/u],
  ['controller', /(?:^|[-:])(?:state-)?controller(?:$|-)/u],
  ['treasurer', /(?:^|[-:])(?:state-)?treasurer(?:$|-)/u],
  ['comptroller', /(?:^|[-:])(?:state-)?comptroller(?:$|-)/u],
  ['board-of-equalization', /(?:^|[-:])board-of-equalization(?:$|-)/u],
  ['land-commissioner', /(?:^|[-:])(?:general-)?land-commissioner(?:$|-)/u],
  ['railroad-commissioner', /(?:^|[-:])railroad-commission(?:er)?(?:$|-)/u],
  [
    'agriculture-commissioner',
    /(?:^|[-:])(?:commissioner-of-agriculture|agriculture-commissioner)(?:$|-)/u,
  ],
  ['tax-commissioner', /(?:^|[-:])tax-commissioner(?:$|-)/u],
  [
    'superintendent-of-public-instruction',
    /(?:^|[-:])superintendent-of-public-instruction(?:$|-)/u,
  ],
  ['court-of-criminal-appeals', /(?:^|[-:])court-of-criminal-appeals(?:$|-)/u],
  ['court-of-appeals', /(?:^|[-:])(?:court-of-appeals|appeals-court)(?:$|-)/u],
  ['supreme-court', /(?:^|[-:])supreme-court(?:$|-)/u],
];

function statewideSubKeyOf(officeKey: string): string | null {
  const lower = officeKey.toLowerCase();
  for (const [subKey, pattern] of STATEWIDE_OFFICE_SUBKEY_PATTERNS) {
    if (pattern.test(lower)) {
      return subKey;
    }
  }
  return null;
}

/** A statewide person's office type (and specific sub-key when disambiguated) is the filer's. */
function sameStatewideOffice(person: StatePerson, view: FilerView): boolean {
  if (
    person.chamber !== null ||
    person.officeTypeId === undefined ||
    view.officeType === null ||
    view.officeType !== person.officeTypeId
  ) {
    return false;
  }
  if (view.officeSubKey !== null) {
    const personSubKey = statewideSubKeyOf(person.officeKey);
    if (personSubKey !== null && personSubKey !== view.officeSubKey) {
      return false;
    }
  }
  return true;
}

/** A person of a local office: one whose office has a jurisdiction key. */
function isLocalPerson(person: StatePerson): boolean {
  return person.jurisdictionKey !== undefined && person.jurisdictionKey !== null;
}

/**
 * A local person's office is the one the filer's texts name: the same office type, the filed
 * jurisdiction name resolving to the person's jurisdiction, and the same district or position
 * when both are known.
 */
function sameLocalOffice(person: StatePerson, view: FilerView): boolean {
  if (!isLocalPerson(person) || view.local === null || view.local.jurisdictionKey === null) {
    return false;
  }
  if (
    person.officeTypeId === undefined ||
    view.local.officeTypeId !== person.officeTypeId ||
    view.local.jurisdictionKey !== person.jurisdictionKey
  ) {
    return false;
  }
  const mine = seatLabelKey(person.localDistrict ?? null);
  return mine === null || view.local.district === null || mine === view.local.district;
}

/**
 * Whether the filer's office, as its texts name it, is the person's own: a local person's office
 * type, jurisdiction and seat; a legislator's chamber; a statewide person's office type. A filer
 * whose texts name no office, or another one, does not agree.
 */
function officeAgrees(person: StatePerson, view: FilerView): boolean {
  if (isLocalPerson(person)) {
    return sameLocalOffice(person, view);
  }
  if (person.chamber !== null) {
    return view.chamber === person.chamber;
  }
  return sameStatewideOffice(person, view);
}

/**
 * The tiers a person is tried on, in the profile's order. A legislator is never tried on
 * office_full_name or jurisdiction_office_full_name; a statewide person only on office_full_name
 * and full_name, or, where the profile matches by name, office and district, on that one tier with
 * no district; a local person only on jurisdiction_office_full_name, then full_name where the
 * profile lists it.
 */
function tiersFor(person: StatePerson, profile: StateAdapterProfile): readonly JoinTier[] {
  if (isLocalPerson(person)) {
    return profile.tiers.includes('full_name')
      ? ['jurisdiction_office_full_name', 'full_name']
      : ['jurisdiction_office_full_name'];
  }
  if (person.chamber !== null) {
    if (profile.statewideOnly === true) {
      return [];
    }
    return profile.tiers.filter(
      (tier) => tier !== 'office_full_name' && tier !== 'jurisdiction_office_full_name',
    );
  }
  if (profile.tiers.includes('name_office_district_unique')) {
    return ['name_office_district_unique'];
  }
  const listed = profile.tiers.filter(
    (tier): tier is 'office_full_name' | 'full_name' =>
      tier === 'office_full_name' || tier === 'full_name',
  );
  return listed.includes('office_full_name') ? listed : ['office_full_name', ...listed];
}

function satisfiesTier(
  tier: JoinTier,
  person: StatePerson,
  view: FilerView,
  pairs: ReadonlySet<string>,
  personFullNameCounts: ReadonlyMap<string, number>,
): boolean {
  if (view.linkedFullNameKey !== null) {
    // A committee linked via a candidate record is only eligible when zero other persons in the
    // scope share that full name and the person matches the candidate record's normalised full
    // name exactly (never surname alone, never nickname-only).
    const key = personFullNameKey(person);
    if (key === null || personFullNameCounts.get(key) !== 1) return false;
    if (key !== view.linkedFullNameKey) return false;
    if (givenNameRule(person.firstName, view.variants, pairs) !== 'exact') return false;
  }
  switch (tier) {
    case 'chamber_district_family':
      return sameSeat(person, view) && familyMatch(person, view);
    case 'chamber_full_name':
      return (
        person.chamber !== null && view.chamber === person.chamber && fullNameMatch(person, view)
      );
    case 'full_name':
      // Never cross office groups when the filer's office group is known.
      if (person.chamber !== null && view.officeType !== null) return false;
      if (person.chamber === null && view.chamber !== null) return false;
      if (isLocalPerson(person) && view.officeType !== null) return false;
      return fullNameMatch(person, view);
    case 'name_office_district_unique':
      return (
        (person.chamber === null ? sameStatewideOffice(person, view) : sameSeat(person, view)) &&
        familyMatch(person, view) &&
        givenNameRule(person.firstName, view.variants, pairs) !== 'none'
      );
    case 'office_full_name':
      // The family name in full, and the given name or a listed nickname of it.
      return (
        sameStatewideOffice(person, view) &&
        familyMatch(person, view) &&
        givenNameRule(person.firstName, view.variants, pairs) !== 'none'
      );
    case 'jurisdiction_office_full_name':
      // The office type, the jurisdiction and the seat; the family name in full, and the given
      // name or a listed nickname of it.
      return (
        sameLocalOffice(person, view) &&
        familyMatch(person, view) &&
        givenNameRule(person.firstName, view.variants, pairs) !== 'none'
      );
  }
}

function agreeingTokens(person: StatePerson, view: FilerView): string[] {
  return [...new Set(nameTokens(person.name))].filter((token) => view.tokens.has(token));
}

/**
 * The number of filers whose local office's jurisdiction name matches two or more of
 * `jurisdictions`: none of them can be placed in a jurisdiction, so none is linked through
 * jurisdiction_office_full_name.
 */
export function ambiguousJurisdictionFilers(input: {
  filers: readonly StateFiler[];
  profile: StateAdapterProfile;
  jurisdictions: readonly JurisdictionName[];
}): number {
  const { profile } = input;
  if (profile.localOfficeOf === undefined) {
    return 0;
  }
  return input.filers.filter((filer) => {
    const local = profile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null) ?? null;
    return (
      local !== null && jurisdictionMatches(local.jurisdictionName, input.jurisdictions).length > 1
    );
  }).length;
}

/**
 * Proposes each person's filer by the profile's tiers, in order; the first tier with a match
 * decides. A local filer's jurisdiction name is resolved among `jurisdictions` (the B-jurisdictions
 * of the scope's state; none by default).
 */
export function proposeLinks(input: {
  persons: readonly StatePerson[];
  filers: readonly StateFiler[];
  profile: StateAdapterProfile;
  rule: StateWindowRule;
  pairs: ReadonlySet<string>;
  today: string;
  jurisdictions?: readonly JurisdictionName[];
}): { proposals: LinkProposal[]; noFiler: string[] } {
  const { profile, pairs } = input;
  const jurisdictions = input.jurisdictions ?? [];
  // A scope that covers local offices lists every local campaign beside the state's own, so a
  // full name alone does not single out the person's campaign: there a full_name match whose filer
  // names no office, or another office, waits for a hand decision and is never `proposed`.
  const officeChecked = profile.localOfficeOf !== undefined;
  // Count normalised full names across all persons in the scope so candidate-to-committee joins
  // reject whenever two sitting legislators or candidates share the same full name.
  const personFullNameCounts = new Map<string, number>();
  for (const person of input.persons) {
    const key = personFullNameKey(person);
    if (key !== null) {
      personFullNameCounts.set(key, (personFullNameCounts.get(key) ?? 0) + 1);
    }
  }
  const views: FilerView[] = [...input.filers]
    .sort((a, b) => byteOrder(a.filerId, b.filerId))
    .map((filer) => {
      const linkedName = filer.linkedCandidateName ?? null;
      const variants =
        linkedName !== null
          ? [
              ...filerNameVariants(linkedName, profile.nameFormat),
              ...filerNameVariants(filer.candidateName, profile.nameFormat),
            ]
          : filerNameVariants(filer.candidateName, profile.nameFormat);
      const local =
        profile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null) ?? null;
      return {
        filer,
        chamber: profile.chamberOf(filer.officeText),
        officeType: profile.statewideOfficeOf?.(filer.officeText) ?? null,
        officeSubKey: profile.statewideOfficeKeyOf?.(filer.officeText) ?? null,
        local:
          local === null
            ? null
            : {
                officeTypeId: local.officeTypeId,
                jurisdictionKey: jurisdictionKeyOf(local.jurisdictionName, jurisdictions),
                district: seatLabelKey(local.district ?? filer.district),
              },
        district: districtNumber(filer.district),
        variants,
        tokens: new Set(variants.flatMap((variant) => variant.tokens)),
        linkedFullNameKey:
          linkedName === null
            ? null
            : (fullNameIdentityFromRaw(linkedName, profile.nameFormat)?.key ?? null),
      };
    });
  const datedCycle = input.rule === 'two_year_dated' ? cycleOfDate(input.today) : null;
  // A seat held under the dated rule reads every two-year period since the floor (D-1024).
  const datedCycles = datedCycle === null ? [] : datedCyclesSince(datedCycle);
  const currentYear = Number(input.today.slice(0, 4));
  const proposal = (
    person: StatePerson,
    view: FilerView,
    tier: JoinTier,
    outcome: LinkProposal['outcome'],
    rule: LinkProposal['evidence']['givenNameRule'],
    cycle: number | null = view.filer.electionYear ?? datedCycle,
  ): LinkProposal => ({
    personKey: person.personKey,
    filerId: view.filer.filerId,
    cycle,
    tier,
    outcome,
    evidence: {
      officeText: view.filer.officeText,
      district: view.filer.district,
      filerName: view.filer.candidateName,
      electionYear: view.filer.electionYear,
      agreeingTokens: agreeingTokens(person, view),
      givenNameRule: rule,
    },
  });

  const proposals: LinkProposal[] = [];
  const noFiler: string[] = [];
  for (const person of input.persons) {
    // A filed candidate is matched only to a campaign of the filing's year, or one with no year.
    const yearRestricted = person.role === 'candidate' && person.electionYear !== null;
    // A campaign of an election before the floor is never matched (D-1024).
    const sinceFloor = views.filter(
      (v) => v.filer.electionYear === null || v.filer.electionYear >= STATE_MONEY_FIRST_YEAR,
    );
    const eligible = yearRestricted
      ? sinceFloor.filter(
          (v) => v.filer.electionYear === null || v.filer.electionYear === person.electionYear,
        )
      : sinceFloor;
    // The campaign for the seat now held is never one for a later election: a committee
    // registered early for a later year is left out of every tier but the unique one (D-1011).
    const held = yearRestricted
      ? eligible
      : eligible.filter(
          (v) => v.filer.electionYear === null || v.filer.electionYear <= currentYear,
        );
    let decided = false;
    for (const tier of tiersFor(person, profile)) {
      if (tier === 'name_office_district_unique') {
        // Every filer that satisfies the tier counts; the latest-campaign rule is not applied.
        const matched = eligible.filter((view) =>
          satisfiesTier(tier, person, view, pairs, personFullNameCounts),
        );
        if (matched.length === 0) {
          continue;
        }
        decided = true;
        for (const view of matched) {
          const rule = givenNameRule(person.firstName, view.variants, pairs);
          proposals.push(
            proposal(
              person,
              view,
              tier,
              matched.length === 1 ? 'unique_name_match' : 'ambiguous',
              rule,
            ),
          );
        }
        break;
      }
      const matched = held.filter((view) =>
        satisfiesTier(tier, person, view, pairs, personFullNameCounts),
      );
      if (matched.length === 0) {
        continue;
      }
      decided = true;
      // Every campaign of the person since the floor, each election year its own (D-1024); a filer
      // with no year counts only when no matched campaign has one.
      const dated = matched.some((view) => view.filer.electionYear !== null);
      const kept = matched.filter((view) => (view.filer.electionYear !== null) === dated);
      const perYear = new Map<number | null, number>();
      for (const view of kept) {
        perYear.set(view.filer.electionYear, (perYear.get(view.filer.electionYear) ?? 0) + 1);
      }
      // Multiple authorised committees for one unambiguously matched candidate-committee person
      // (such as cycle-specific committees sharing the same unique candidate record) are all kept.
      const allCandidateCommittees =
        kept.length > 0 && kept.every((view) => view.linkedFullNameKey !== null);
      for (const view of kept) {
        const rule = givenNameRule(person.firstName, view.variants, pairs);
        const outcome =
          !allCandidateCommittees && (perYear.get(view.filer.electionYear) ?? 0) > 1
            ? 'ambiguous'
            : rule === 'none'
              ? 'given_name_disagrees'
              : tier === 'full_name' && officeChecked && !officeAgrees(person, view)
                ? 'office_unconfirmed'
                : 'proposed';
        // A dated filer with no year for a seat held is proposed for every period since the floor.
        const cycles: readonly (number | null)[] =
          view.filer.electionYear === null && datedCycle !== null && !yearRestricted
            ? datedCycles
            : [view.filer.electionYear ?? datedCycle];
        for (const cycle of cycles) {
          proposals.push(proposal(person, view, tier, outcome, rule, cycle));
        }
      }
      break;
    }
    if (!decided) {
      noFiler.push(person.personKey);
    }
  }

  // One filer, one person: a filer that is the single proposal of two persons is ambiguous for both.
  // Outside the unique tier a person's proposals are counted per cycle, one campaign each.
  const personOf = (p: LinkProposal): string =>
    p.tier === 'name_office_district_unique'
      ? JSON.stringify([p.personKey])
      : JSON.stringify([p.personKey, p.cycle]);
  const filerOf = (p: LinkProposal): string =>
    p.tier === 'name_office_district_unique'
      ? JSON.stringify([p.filerId])
      : JSON.stringify([p.filerId, p.cycle]);
  const single = new Map<string, number>();
  const perPerson = new Map<string, number>();
  for (const p of proposals) {
    perPerson.set(personOf(p), (perPerson.get(personOf(p)) ?? 0) + 1);
  }
  for (const p of proposals) {
    if (perPerson.get(personOf(p)) === 1) {
      single.set(filerOf(p), (single.get(filerOf(p)) ?? 0) + 1);
    }
  }
  const out = proposals.map((p) =>
    perPerson.get(personOf(p)) === 1 && (single.get(filerOf(p)) ?? 0) > 1
      ? { ...p, outcome: 'ambiguous' as const }
      : p,
  );
  return { proposals: out.sort(keyOrder), noFiler: [...new Set(noFiler)].sort(byteOrder) };
}

// ---------------------------------------------------------------------------------------------
// Used links and the queue

export type UsedLink = {
  readonly personKey: string;
  readonly filerId: string;
  readonly cycle: number;
  readonly method: 'state_rule' | 'name_match' | 'auto_link';
  readonly reviewedOn: string | null;
  readonly committeeName: string;
};

export type StateLinkQueueItem = {
  readonly kind:
    | 'state_link_proposed'
    | 'state_given_name_disagrees'
    | 'state_office_unconfirmed'
    | 'state_ambiguous'
    | 'state_no_filer'
    | 'state_reviewed_filer_absent';
  readonly personKey: string;
  readonly cycle: number | null;
  readonly filerId: string | null;
  readonly evidence: {
    readonly officeText: string | null;
    readonly district: string | null;
    readonly tier: JoinTier | null;
    readonly givenNameRule: 'exact' | 'nickname' | 'none' | 'not_required' | null;
    readonly agreeingTokenCount: number;
  };
};

/** The counts `usedLinks` always reports, each present with 0 when nothing was counted. */
export const USED_LINK_COUNTS = [
  'state_rule',
  'name_match',
  'auto_link',
  'no_link_removed',
  'link_cycle_missing',
  'link_cycle_invalid',
  'state_link_proposed',
  'state_given_name_disagrees',
  'state_office_unconfirmed',
  'state_ambiguous',
  'state_no_filer',
  'state_reviewed_filer_absent',
] as const;

const QUEUE_KIND: Readonly<
  Record<Exclude<LinkProposal['outcome'], 'unique_name_match'>, StateLinkQueueItem['kind']>
> = {
  proposed: 'state_link_proposed',
  given_name_disagrees: 'state_given_name_disagrees',
  office_unconfirmed: 'state_office_unconfirmed',
  ambiguous: 'state_ambiguous',
};

function tripleKey(personKey: string, filerId: string, cycle: number | null): string {
  return JSON.stringify([personKey, filerId, cycle]);
}

const NO_EVIDENCE: StateLinkQueueItem['evidence'] = {
  officeText: null,
  district: null,
  tier: null,
  givenNameRule: null,
  agreeingTokenCount: 0,
};

/**
 * The links the run uses (a reviewed `links.yaml` state entry as `state_rule`, a unique three-way
 * name match as `name_match`, and when `autoLink` is enabled, unambiguous exact seat + full-name
 * proposals as `auto_link`) and the queue of everything else.
 */
export function usedLinks(input: {
  state: string;
  rule: StateWindowRule;
  proposals: readonly LinkProposal[];
  noFiler: readonly string[];
  entries: readonly LinksFileEntry[];
  filers: ReadonlyMap<string, StateFiler>;
  today?: string;
  autoLink?: boolean;
}): { links: UsedLink[]; queue: StateLinkQueueItem[]; counts: Record<string, number> } {
  const counts: Record<string, number> = Object.fromEntries(
    USED_LINK_COUNTS.map((key) => [key, 0]),
  );
  const add = (key: string): void => {
    counts[key] = (counts[key] ?? 0) + 1;
  };
  const stateEntries = input.entries.filter(
    (entry) => entry.scope === input.state && entry.state_filer_id !== null,
  );
  const covered = new Set<string>();
  const noLink = new Set<string>();
  const noLinkPairs = new Set<string>();
  for (const entry of stateEntries) {
    const key = tripleKey(entry.person, entry.state_filer_id ?? '', entry.cycle);
    covered.add(key);
    if (entry.decision === 'no_link') {
      noLink.add(key);
      noLinkPairs.add(JSON.stringify([entry.person, entry.state_filer_id ?? '']));
    }
  }

  const candidates = new Map<string, UsedLink>();
  const absent: StateLinkQueueItem[] = [];
  const ongoingReviewed = new Map<
    string,
    { personKey: string; filerId: string; reviewedOn: string | null; committeeName: string }
  >();
  for (const entry of stateEntries) {
    const filerId = entry.state_filer_id;
    if (entry.decision !== 'link' || filerId === null) {
      continue;
    }
    const filer = input.filers.get(filerId);
    if (filer === undefined) {
      // Its name is not known, so the link cannot be written.
      absent.push({
        kind: 'state_reviewed_filer_absent',
        personKey: entry.person,
        cycle: entry.cycle,
        filerId,
        evidence: NO_EVIDENCE,
      });
      continue;
    }
    const key = tripleKey(entry.person, filerId, entry.cycle);
    candidates.set(key, {
      personKey: entry.person,
      filerId,
      cycle: entry.cycle,
      method: 'state_rule',
      reviewedOn: entry.decided_on,
      committeeName: filer.candidateName,
    });
    // Under two_year_dated, a reviewed committee with no election year applies across every
    // two-year period up to today so ongoing committees do not stop at the last reviewed cycle.
    if (
      input.rule === 'two_year_dated' &&
      input.today !== undefined &&
      filer.electionYear === null &&
      entry.cycle % 2 === 0 &&
      !noLink.has(key)
    ) {
      const pairKey = JSON.stringify([entry.person, filerId]);
      const prev = ongoingReviewed.get(pairKey);
      const bestReviewedOn =
        prev === undefined || prev.reviewedOn === null || entry.decided_on > prev.reviewedOn
          ? entry.decided_on
          : prev.reviewedOn;
      ongoingReviewed.set(pairKey, {
        personKey: entry.person,
        filerId,
        reviewedOn: bestReviewedOn,
        committeeName: filer.candidateName,
      });
    }
  }
  if (input.rule === 'two_year_dated' && input.today !== undefined && ongoingReviewed.size > 0) {
    const cycles = datedCyclesSince(cycleOfDate(input.today));
    for (const reviewed of ongoingReviewed.values()) {
      for (const cycle of cycles) {
        const key = tripleKey(reviewed.personKey, reviewed.filerId, cycle);
        covered.add(key);
        if (!candidates.has(key) && !noLink.has(key)) {
          candidates.set(key, {
            personKey: reviewed.personKey,
            filerId: reviewed.filerId,
            cycle,
            method: 'state_rule',
            reviewedOn: reviewed.reviewedOn,
            committeeName: reviewed.committeeName,
          });
        }
      }
    }
  }
  for (const p of input.proposals) {
    if (p.outcome !== 'unique_name_match') {
      continue;
    }
    if (p.cycle === null) {
      add('link_cycle_missing');
      continue;
    }
    const key = tripleKey(p.personKey, p.filerId, p.cycle);
    if (candidates.has(key)) {
      continue; // a reviewed entry of the same person, filer and cycle is used instead
    }
    candidates.set(key, {
      personKey: p.personKey,
      filerId: p.filerId,
      cycle: p.cycle,
      method: 'name_match',
      reviewedOn: null,
      committeeName: input.filers.get(p.filerId)?.candidateName ?? p.evidence.filerName,
    });
  }
  if (input.autoLink === true) {
    for (const p of input.proposals) {
      if (
        p.outcome !== 'proposed' ||
        p.tier === 'full_name' ||
        p.evidence.givenNameRule !== 'exact'
      ) {
        continue;
      }
      if (p.cycle === null) {
        add('link_cycle_missing');
        continue;
      }
      const key = tripleKey(p.personKey, p.filerId, p.cycle);
      if (
        candidates.has(key) ||
        noLink.has(key) ||
        noLinkPairs.has(JSON.stringify([p.personKey, p.filerId]))
      ) {
        continue;
      }
      candidates.set(key, {
        personKey: p.personKey,
        filerId: p.filerId,
        cycle: p.cycle,
        method: 'auto_link',
        reviewedOn: null,
        committeeName: input.filers.get(p.filerId)?.candidateName ?? p.evidence.filerName,
      });
      covered.add(key);
    }
  }

  const links: UsedLink[] = [];
  for (const [key, link] of candidates) {
    if (noLink.has(key)) {
      add('no_link_removed');
      continue;
    }
    if (input.rule === 'two_year_dated' && link.cycle % 2 !== 0) {
      add('link_cycle_invalid');
      continue;
    }
    links.push(link);
    add(link.method);
  }

  const queue: StateLinkQueueItem[] = [];
  for (const p of input.proposals) {
    if (
      p.outcome === 'unique_name_match' ||
      covered.has(tripleKey(p.personKey, p.filerId, p.cycle))
    ) {
      continue;
    }
    queue.push({
      kind: QUEUE_KIND[p.outcome],
      personKey: p.personKey,
      cycle: p.cycle,
      filerId: p.filerId,
      evidence: {
        officeText: p.evidence.officeText,
        district: p.evidence.district,
        tier: p.tier,
        givenNameRule: p.evidence.givenNameRule,
        agreeingTokenCount: p.evidence.agreeingTokens.length,
      },
    });
  }
  for (const personKey of input.noFiler) {
    queue.push({
      kind: 'state_no_filer',
      personKey,
      cycle: null,
      filerId: null,
      evidence: NO_EVIDENCE,
    });
  }
  queue.push(...absent);
  for (const item of queue) {
    add(item.kind);
  }
  return {
    links: links.sort(keyOrder),
    queue: queue.sort((a, b) => keyOrder(a, b) || byteOrder(a.kind, b.kind)),
    counts,
  };
}

function normalizedRegisterId(id: string | null | undefined): string | null {
  const trimmed = id?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * True when both filer and person carry the same non-empty source register identifier. A
 * differing identifier never disproves identity because registers sometimes assign one person two
 * numbers.
 */
function sameRegisterId(filer: StateFiler, person: StatePerson): boolean {
  const filerId = normalizedRegisterId(filer.registerId);
  const personId = normalizedRegisterId(person.registerId);
  return filerId !== null && personId !== null && filerId === personId;
}

function rosterOfficeSlug(personKey: string): string | null {
  if (!personKey.startsWith('roster:')) return null;
  const parts = personKey.split(':');
  if (parts.length < 3) return null;
  const slug = parts[1]?.trim() ?? '';
  return slug === '' ? null : slug;
}

function legistarClient(personKey: string): string | null {
  if (!personKey.startsWith('legistar:')) return null;
  const parts = personKey.split(':');
  if (parts.length < 3) return null;
  const client = parts[1]?.trim().toLowerCase() ?? '';
  return client === '' ? null : client;
}

function slugJurisdictionCandidates(jurisdiction: JurisdictionName): string[] {
  const full = kebab(jurisdiction.name);
  const core = kebab(jurisdictionNameKey(jurisdiction.name));
  const candidates = new Set<string>();
  if (full !== '') candidates.add(full);
  if (core !== '') {
    candidates.add(core);
    if (jurisdiction.kind === 'city' || full.startsWith('city-of-') || full.endsWith('-city')) {
      candidates.add(`${core}-city`);
      candidates.add(`city-of-${core}`);
    }
    if (jurisdiction.kind === 'county' || full.endsWith('-county')) {
      candidates.add(`${core}-county`);
    }
    if (
      jurisdiction.kind === 'township' ||
      full.startsWith('town-of-') ||
      full.endsWith('-town') ||
      full.endsWith('-township')
    ) {
      candidates.add(`${core}-township`);
      candidates.add(`${core}-town`);
      candidates.add(`town-of-${core}`);
    }
    if (jurisdiction.kind === 'school_district' || full.endsWith('-school-district')) {
      candidates.add(`${core}-school-district`);
      candidates.add(`${core}-school`);
    }
  }
  return [...candidates];
}

function jurisdictionKeyFromRosterSlug(
  slug: string,
  jurisdictions: readonly JurisdictionName[],
): string | null {
  const normalized = kebab(slug);
  const withoutState = /^[a-z]{2}-/u.test(normalized) ? normalized.slice(3) : normalized;
  if (withoutState === '') return null;
  let bestLength = 0;
  const bestKeys = new Set<string>();
  for (const jurisdiction of jurisdictions) {
    let matchedLength = 0;
    for (const prefix of slugJurisdictionCandidates(jurisdiction)) {
      if (
        (withoutState === prefix || withoutState.startsWith(`${prefix}-`)) &&
        prefix.length > matchedLength
      ) {
        matchedLength = prefix.length;
      }
    }
    if (matchedLength === 0) continue;
    if (matchedLength > bestLength) {
      bestLength = matchedLength;
      bestKeys.clear();
      bestKeys.add(jurisdiction.source_key);
    } else if (matchedLength === bestLength) {
      bestKeys.add(jurisdiction.source_key);
    }
  }
  return bestKeys.size === 1 ? ([...bestKeys][0] ?? null) : null;
}

function jurisdictionKeyFromLegistarClient(
  client: string,
  jurisdictions: readonly JurisdictionName[],
): string | null {
  const compact = client.replace(/[^a-z0-9]/gu, '');
  if (compact === '') return null;
  let bestLength = 0;
  const bestKeys = new Set<string>();
  for (const jurisdiction of jurisdictions) {
    let matchedLength = 0;
    for (const candidate of slugJurisdictionCandidates(jurisdiction)) {
      const compactCandidate = candidate.replace(/-/gu, '');
      if (compact === compactCandidate && compactCandidate.length > matchedLength) {
        matchedLength = compactCandidate.length;
      }
    }
    if (matchedLength === 0) continue;
    if (matchedLength > bestLength) {
      bestLength = matchedLength;
      bestKeys.clear();
      bestKeys.add(jurisdiction.source_key);
    } else if (matchedLength === bestLength) {
      bestKeys.add(jurisdiction.source_key);
    }
  }
  return bestKeys.size === 1 ? ([...bestKeys][0] ?? null) : null;
}

/**
 * When a filer states no known office, requires a matching place/jurisdiction between the filer's
 * filed jurisdiction (or the prior roster/legistar key) and the candidate person, and rejects
 * conflicting places between the old person key and the filer or candidate; returns false whenever
 * no unambiguous place match can be established.
 */
function placeMatchesWithoutOffice(input: {
  readonly oldPersonKey: string;
  readonly filer: StateFiler;
  readonly person: StatePerson;
  readonly jurisdictions: readonly JurisdictionName[];
}): boolean {
  const oldSlug = rosterOfficeSlug(input.oldPersonKey);
  const oldClient = legistarClient(input.oldPersonKey);
  const newClient = legistarClient(input.person.personKey);
  if (oldClient !== null && newClient !== null && oldClient !== newClient) {
    return false;
  }
  const oldJurisdictionKey =
    oldSlug !== null
      ? jurisdictionKeyFromRosterSlug(oldSlug, input.jurisdictions)
      : oldClient !== null
        ? jurisdictionKeyFromLegistarClient(oldClient, input.jurisdictions)
        : null;
  const filerJurisdictionText = input.filer.jurisdictionText?.trim() ?? '';
  if (filerJurisdictionText !== '') {
    const filerJurisdictionKey = jurisdictionKeyOf(filerJurisdictionText, input.jurisdictions);
    if (filerJurisdictionKey === null) {
      return false;
    }
    if (oldJurisdictionKey !== null && oldJurisdictionKey !== filerJurisdictionKey) {
      return false;
    }
    return (
      input.person.jurisdictionKey !== undefined &&
      input.person.jurisdictionKey !== null &&
      input.person.jurisdictionKey === filerJurisdictionKey
    );
  }
  if (oldSlug !== null) {
    if (oldSlug === input.person.officeKey) {
      return true;
    }
    return (
      oldJurisdictionKey !== null &&
      input.person.jurisdictionKey !== undefined &&
      input.person.jurisdictionKey !== null &&
      input.person.jurisdictionKey === oldJurisdictionKey
    );
  }
  if (oldClient !== null) {
    if (newClient !== null) {
      return oldClient === newClient;
    }
    return (
      oldJurisdictionKey !== null &&
      input.person.jurisdictionKey !== undefined &&
      input.person.jurisdictionKey !== null &&
      input.person.jurisdictionKey === oldJurisdictionKey
    );
  }
  return false;
}

function rosterNameSuffix(personKey: string): string | null {
  if (!personKey.startsWith('roster:')) return null;
  const parts = personKey.split(':');
  if (parts.length < 3) return null;
  const suffix = parts.slice(2).join(':').trim();
  return suffix === '' ? null : suffix;
}

/**
 * Resolves reviewed `state_rule` links whose stored `personKey` disappeared after a key migration
 * (e.g., an updated office slug in a `roster:` key or a `legistar:` id change) to the single
 * current person in `persons` whose exact full name, prior roster name suffix, and office match
 * the linked filer. When the filer states no known office, a matching place/jurisdiction or source
 * register identifier is required; otherwise the link remains absent so a namesake in another
 * county or jurisdiction is never linked by name alone. Departed officials not present in
 * `persons`, successors with different names, and ambiguous names are never rebound.
 */
export function recoverChangedPersonLinks(input: {
  readonly links: readonly UsedLink[];
  readonly persons: readonly StatePerson[];
  readonly filers: ReadonlyMap<string, StateFiler>;
  readonly profile: StateAdapterProfile;
  readonly pairs: ReadonlySet<string>;
  readonly jurisdictions?: readonly JurisdictionName[];
  readonly noLinkPairs?: ReadonlySet<string>;
}): {
  readonly links: UsedLink[];
  readonly absent: number;
  readonly recoveredTriples: ReadonlySet<string>;
  readonly recoveredWithoutOffice: number;
} {
  const personByKey = new Map<string, StatePerson>(input.persons.map((p) => [p.personKey, p]));
  const jurisdictions = input.jurisdictions ?? [];
  const viewCache = new Map<string, FilerView>();
  const viewOf = (filer: StateFiler): FilerView => {
    const cached = viewCache.get(filer.filerId);
    if (cached !== undefined) return cached;
    const variants = filerNameVariants(filer.candidateName, input.profile.nameFormat);
    const local =
      input.profile.localOfficeOf?.(filer.officeText, filer.jurisdictionText ?? null) ?? null;
    const built: FilerView = {
      filer,
      chamber: input.profile.chamberOf(filer.officeText),
      officeType: input.profile.statewideOfficeOf?.(filer.officeText) ?? null,
      officeSubKey: input.profile.statewideOfficeKeyOf?.(filer.officeText) ?? null,
      local:
        local === null
          ? null
          : {
              officeTypeId: local.officeTypeId,
              jurisdictionKey: jurisdictionKeyOf(local.jurisdictionName, jurisdictions),
              district: seatLabelKey(local.district ?? filer.district),
            },
      district: districtNumber(filer.district),
      variants,
      tokens: new Set(variants.flatMap((variant) => variant.tokens)),
      linkedFullNameKey:
        filer.linkedCandidateName == null
          ? null
          : (fullNameIdentityFromRaw(filer.linkedCandidateName, input.profile.nameFormat)?.key ??
            null),
    };
    viewCache.set(filer.filerId, built);
    return built;
  };

  const kept = new Map<string, UsedLink>();
  const recoveredTriples = new Set<string>();
  let absent = 0;
  let recoveredWithoutOffice = 0;

  for (const link of input.links) {
    if (personByKey.has(link.personKey)) {
      kept.set(tripleKey(link.personKey, link.filerId, link.cycle), link);
      continue;
    }
    if (link.method !== 'state_rule') {
      absent += 1;
      continue;
    }
    const filer = input.filers.get(link.filerId);
    if (filer === undefined) {
      absent += 1;
      continue;
    }
    const view = viewOf(filer);
    const expectedRosterName = rosterNameSuffix(link.personKey);
    const filerHasOffice = view.chamber !== null || view.officeType !== null || view.local !== null;
    const matches = input.persons.filter((person) => {
      if (link.personKey.startsWith('filing:') !== person.personKey.startsWith('filing:')) {
        return false;
      }
      if (input.noLinkPairs?.has(JSON.stringify([person.personKey, link.filerId])) === true) {
        return false;
      }
      if (!familyMatch(person, view)) return false;
      if (givenNameRule(person.firstName, view.variants, input.pairs) !== 'exact') return false;
      if (
        expectedRosterName !== null &&
        nameKey(person.firstName, person.lastName) !== expectedRosterName
      ) {
        return false;
      }
      if (filerHasOffice) {
        return officeAgrees(person, view);
      }
      return (
        sameRegisterId(filer, person) ||
        placeMatchesWithoutOffice({
          oldPersonKey: link.personKey,
          filer,
          person,
          jurisdictions,
        })
      );
    });
    if (matches.length !== 1 || matches[0] === undefined) {
      absent += 1;
      continue;
    }
    const target = matches[0];
    recoveredTriples.add(tripleKey(link.personKey, link.filerId, link.cycle));
    if (!filerHasOffice) {
      recoveredWithoutOffice += 1;
    }
    const nextKey = tripleKey(target.personKey, link.filerId, link.cycle);
    if (!kept.has(nextKey)) {
      kept.set(nextKey, { ...link, personKey: target.personKey });
    }
  }

  return {
    links: [...kept.values()].sort(keyOrder),
    absent,
    recoveredTriples,
    recoveredWithoutOffice,
  };
}
