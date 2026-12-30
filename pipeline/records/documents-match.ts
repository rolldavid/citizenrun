// PIPE-records-documents matching (D-944: two facts link a person). M1 links a House financial
// disclosure filing to the Member who held its seat in the filing's year when the names agree; M2
// links a candidate report to the filed candidate of that seat; M3 links a name a federal ethics
// document prints to the one Member of the chamber serving on its date whose name tokens agree
// (PIPE-prior-office's token rule); M4 links a state record's name only through a reviewed alias of
// `data/records/aliases/<ST>.yaml`, and proposes the rest that agree with an officeholder. Pure but
// for the alias file's read; names stay in memory and are never logged.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';
import { parseYamlWith } from '../lib/yaml.ts';
import type { CongressMember } from '../sources/congress-terms.ts';
import type { PeopleFacts } from './own-words-people.ts';

export type MatchBasis = 'state_district_name' | 'filing_name' | 'title_name' | 'reviewed_alias';

/** The suffixes PIPE-prior-office drops from a name. */
const SUFFIXES: ReadonlySet<string> = new Set(['JR', 'SR', 'II', 'III', 'IV', 'V']);

/** NFKD with combining marks removed, upper case, every character outside A to Z read as a space. */
function letters(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(' ')
    .filter((token) => token !== '');
}

/** PIPE-prior-office's name tokens: one-letter tokens and the suffixes dropped. */
export function nameTokens(name: string): string[] {
  return letters(name).filter((token) => token.length > 1 && !SUFFIXES.has(token));
}

/** A family name's comparison form: NFKD, upper case, suffixes dropped, tokens joined by a space. */
export function familyKey(name: string): string {
  return letters(name)
    .filter((token) => !SUFFIXES.has(token))
    .join(' ');
}

/** PIPE-prior-office's agreement: two tokens or more each, one set holds the other, last tokens equal. */
export function tokensAgree(a: readonly string[], b: readonly string[]): boolean {
  if (a.length < 2 || b.length < 2 || a.at(-1) !== b.at(-1)) {
    return false;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  return [...setA].every((token) => setB.has(token)) || [...setB].every((t) => setA.has(t));
}

/** The given-name pairs of the national alias list (B-given_name_aliases), lower case. */
export type NicknameIndex = { readonly agree: (a: string, b: string) => boolean };

export function nicknameIndex(
  rows: readonly { readonly canonical: string; readonly alias: string }[],
): NicknameIndex {
  const pairs = new Set<string>();
  for (const row of rows) {
    const canonical = row.canonical.toUpperCase();
    const alias = row.alias.toUpperCase();
    pairs.add(`${canonical}|${alias}`);
    pairs.add(`${alias}|${canonical}`);
  }
  return { agree: (a, b) => a === b || pairs.has(`${a}|${b}`) };
}

/** A person the matchers can link: the key, the family name's form, the given tokens and all tokens. */
export type KnownPerson = {
  readonly personKey: string;
  readonly name: string;
  readonly family: string;
  readonly given: readonly string[];
  readonly tokens: readonly string[];
};

/** A person's name parts from the full bundle's `name` and `last_name`. */
export function knownPerson(
  personKey: string,
  name: string,
  lastName: string | null,
): KnownPerson | null {
  const words = letters(name).filter((token) => !SUFFIXES.has(token));
  const family = familyKey(lastName ?? words.at(-1) ?? '');
  if (family === '') {
    return null;
  }
  const familyTokens = new Set(family.split(' '));
  return {
    personKey,
    name,
    family,
    given: words.filter((token) => token.length > 1 && !familyTokens.has(token)),
    tokens: nameTokens(name),
  };
}

/** True when a given token of the filing and one of the person are equal or a nickname pair. */
export function givenAgrees(
  filingFirst: string,
  person: KnownPerson,
  nicknames: NicknameIndex,
): boolean {
  const filingGiven = nameTokens(filingFirst);
  return filingGiven.some((a) => person.given.some((b) => nicknames.agree(a, b)));
}

/** The two names agree: the family names are equal and a given name or a nickname agrees. */
export function namesAgree(
  filing: { readonly lastName: string; readonly firstName: string },
  person: KnownPerson,
  nicknames: NicknameIndex,
): boolean {
  return (
    familyKey(filing.lastName) === person.family && givenAgrees(filing.firstName, person, nicknames)
  );
}

// ---- The Members ------------------------------------------------------------------------------

export type SeatTerm = {
  readonly personKey: string;
  readonly type: 'rep' | 'sen';
  readonly state: string;
  readonly district: number | null;
  readonly start: string;
  readonly end: string;
};

export type MemberIndex = {
  readonly people: ReadonlyMap<string, KnownPerson>;
  readonly terms: readonly SeatTerm[];
};

/**
 * The Members of congress-legislators whose `bioguide:` key the full bundle's people hold with a
 * name, with every term (state, district, start, end). A Member the people do not hold is left out.
 */
export function buildMemberIndex(
  members: ReadonlyMap<string, CongressMember>,
  person: (personKey: string) => KnownPerson | null,
): MemberIndex {
  const people = new Map<string, KnownPerson>();
  const terms: SeatTerm[] = [];
  for (const member of members.values()) {
    const personKey = `bioguide:${member.bioguide}`;
    const known = person(personKey);
    if (known === null) continue;
    people.set(personKey, known);
    for (const term of member.terms) {
      terms.push({
        personKey,
        type: term.type,
        state: term.state,
        district: term.district,
        start: term.start,
        end: term.end,
      });
    }
  }
  return { people, terms };
}

/** `CA12` as state and district; `CA00` is an at-large seat (district 0); null for anything else. */
export function parseSeat(
  stateDistrict: string | null,
): { state: string; district: number } | null {
  const match = /^([A-Z]{2})(\d{2})$/.exec(stateDistrict ?? '');
  if (match === null) return null;
  const [, state = '', district = ''] = match;
  return { state, district: Number(district) };
}

export type Link = { readonly personKey: string; readonly basis: MatchBasis };
export type Miss = {
  readonly miss:
    | 'no_seat'
    | 'no_seat_holder'
    | 'name_disagrees'
    | 'ambiguous'
    | 'no_date'
    | 'no_member'
    | 'no_alias';
  /** For `ambiguous` and a proposal: the people whose names agree. */
  readonly candidates?: readonly KnownPerson[];
};
export type MatchResult = Link | Miss;

export function isLink(result: MatchResult): result is Link {
  return 'personKey' in result;
}

function distinct(people: readonly KnownPerson[]): KnownPerson[] {
  const seen = new Map<string, KnownPerson>();
  for (const person of people) if (!seen.has(person.personKey)) seen.set(person.personKey, person);
  return [...seen.values()];
}

/**
 * M1: the Member who held the filing's seat in the filing's year (a term of the seat that overlaps
 * the year, read from the terms, never the current seat), when the names agree; basis
 * `state_district_name`. A filing with no seat (an officer, staff) or one that no Member's name
 * agrees with links nobody.
 */
export function matchMemberFiling(
  filing: {
    readonly stateDistrict: string | null;
    readonly year: number;
    readonly lastName: string;
    readonly firstName: string;
  },
  index: MemberIndex,
  nicknames: NicknameIndex,
): MatchResult {
  const seat = parseSeat(filing.stateDistrict);
  if (seat === null) return { miss: 'no_seat' };
  const from = `${String(filing.year)}-01-01`;
  const to = `${String(filing.year)}-12-31`;
  const holders = distinct(
    index.terms
      .filter(
        (term) =>
          term.type === 'rep' &&
          term.state === seat.state &&
          term.district === seat.district &&
          term.start <= to &&
          term.end >= from,
      )
      .flatMap((term) => {
        const person = index.people.get(term.personKey);
        return person === undefined ? [] : [person];
      }),
  );
  if (holders.length === 0) return { miss: 'no_seat_holder' };
  const agreeing = holders.filter((person) => namesAgree(filing, person, nicknames));
  if (agreeing.length === 1 && agreeing[0] !== undefined) {
    return { personKey: agreeing[0].personKey, basis: 'state_district_name' };
  }
  return agreeing.length === 0 ? { miss: 'name_disagrees' } : { miss: 'ambiguous' };
}

/** A filed candidate for the House (stage 8's filing, by its `filing:` key, F9). */
export type CandidateFiling = {
  readonly personKey: string; // filing:<filing key>
  readonly state: string;
  readonly district: number | null;
  readonly electionYear: number;
  readonly firstName: string;
  readonly lastName: string;
};

/**
 * M2: the filed candidate whose filing is for the report's state and district in the report's year
 * or the next even year, when the names agree; basis `filing_name`. Several filings of the agreeing
 * name (one candidate filed through two sources) link the first filing key in byte order.
 */
export function matchCandidateFiling(
  filing: {
    readonly stateDistrict: string | null;
    readonly year: number;
    readonly lastName: string;
    readonly firstName: string;
  },
  candidates: readonly CandidateFiling[],
  nicknames: NicknameIndex,
): MatchResult {
  const seat = parseSeat(filing.stateDistrict);
  if (seat === null) return { miss: 'no_seat' };
  const years = new Set([filing.year, filing.year % 2 === 0 ? filing.year : filing.year + 1]);
  const atSeat = candidates.filter(
    (candidate) =>
      candidate.state === seat.state &&
      candidate.district === seat.district &&
      years.has(candidate.electionYear),
  );
  if (atSeat.length === 0) return { miss: 'no_seat_holder' };
  const agreeing = atSeat
    .filter((candidate) => {
      const person = knownPerson(
        candidate.personKey,
        `${candidate.firstName} ${candidate.lastName}`,
        candidate.lastName,
      );
      return person !== null && namesAgree(filing, person, nicknames);
    })
    .map((candidate) => candidate.personKey)
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const first = agreeing[0];
  return first === undefined
    ? { miss: 'name_disagrees' }
    : { personKey: first, basis: 'filing_name' };
}

/**
 * M3: the one Member of the chamber serving on the publication date whose name tokens agree with
 * the printed name; basis `title_name`. Two or more agreeing Members link nobody.
 */
export function matchEthicsName(
  name: string,
  chamber: 'rep' | 'sen',
  publishedOn: string | null,
  index: MemberIndex,
): MatchResult {
  if (publishedOn === null) return { miss: 'no_date' };
  const tokens = nameTokens(name);
  const serving = distinct(
    index.terms
      .filter(
        (term) => term.type === chamber && term.start <= publishedOn && term.end >= publishedOn,
      )
      .flatMap((term) => {
        const person = index.people.get(term.personKey);
        return person === undefined ? [] : [person];
      }),
  );
  const agreeing = serving.filter((person) => tokensAgree(tokens, person.tokens));
  if (agreeing.length === 1 && agreeing[0] !== undefined) {
    return { personKey: agreeing[0].personKey, basis: 'title_name' };
  }
  return agreeing.length === 0
    ? { miss: 'no_member' }
    : { miss: 'ambiguous', candidates: agreeing };
}

// ---- State records (M4) -------------------------------------------------------------------------

/** One reviewed alias of `data/records/aliases/<ST>.yaml` (DATA-records-aliases). */
export type AliasEntry = { readonly source_name: string; readonly person: string };

export const AliasFileSchema = z.array(
  z.strictObject({
    source_name: z.string().min(1).max(200),
    person: z
      .string()
      .min(1)
      .max(600)
      .refine(
        (key) => !key.startsWith('filing:'),
        'an alias names a people key, never a filing key',
      ),
  }),
);

/** The readers' normalisation of a name: NFC, trimmed, each run of whitespace as one space, case kept. */
export function aliasName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/** The state's reviewed aliases; none when the file does not exist. */
export function loadDocumentAliases(state: string, dir: string = dataDir()): AliasEntry[] {
  if (!/^[A-Z]{2}$/.test(state)) return [];
  const file = join('records', 'aliases', `${state}.yaml`);
  const path = join(dir, file);
  if (!existsSync(path)) return [];
  return parseYamlWith(readFileSync(path, 'utf8'), file, AliasFileSchema);
}

/**
 * M4: a state record's name links only through a reviewed alias; basis `reviewed_alias`. An
 * unlinked name whose tokens agree with an officeholder or a filed candidate of the state is a
 * proposal (`no_alias` with candidates); any other name is counted only (`no_alias` alone).
 */
export function matchStateName(
  name: string,
  aliases: readonly AliasEntry[],
  pool: readonly KnownPerson[],
): MatchResult {
  const wanted = aliasName(name);
  const hits = [
    ...new Set(
      aliases.filter((entry) => aliasName(entry.source_name) === wanted).map((e) => e.person),
    ),
  ];
  if (hits.length === 1 && hits[0] !== undefined) {
    return { personKey: hits[0], basis: 'reviewed_alias' };
  }
  const tokens = nameTokens(name);
  const candidates = distinct(pool.filter((person) => tokensAgree(tokens, person.tokens)));
  return candidates.length === 0 ? { miss: 'no_alias' } : { miss: 'no_alias', candidates };
}

/** The tokens two names share, for a proposal's evidence. */
export function sharedTokens(a: string, b: readonly string[]): string[] {
  const other = new Set(b);
  return [...new Set(nameTokens(a))].filter((token) => other.has(token)).sort();
}

// ---- State financial disclosure statements (seat + full name) ----------------------------------
// Kept strictly separate from `matchStateName` so enforcement orders stay alias-only and never
// risk attaching a charge to the wrong person.

/** Structured seat/office descriptor carried by a state disclosure statement (memory only). */
export type StatementSeat = {
  readonly state: string;
  readonly officeTypeId?: string | null;
  readonly officeTitle?: string | null;
  readonly jurisdictionName?: string | null;
  readonly county?: string | null;
  readonly district?: string | null;
  readonly seatLabel?: string | null;
  /**
   * When true (for sources whose public register omits legislative district numbers, such as North
   * Dakota's statement grid), allows office-level matching across holders of the same office type
   * while `matchStateStatement` still requires a unique full-name match to one current holder.
   */
  readonly allowDistrictlessOfficeMatch?: boolean;
};

/** One known officeholder sitting in a state or local seat, for statement matching only. */
export type StatementHolder = {
  readonly person: KnownPerson;
  readonly state: string;
  readonly officeKey: string;
  readonly officeTypeId: string;
  readonly officeTitle: string | null;
  readonly jurisdictionName: string | null;
  readonly jurisdictionKind: string | null;
  readonly countyName: string | null;
  readonly district: string | null;
  readonly seatLabel: string | null;
  readonly since: string | null;
  readonly until: string | null;
  readonly personSourceUrl: string | null;
};

const COMMA_SUFFIX = /^(?:JR|SR|II|III|IV|V|VI)\.?$/iu;

/** Reorders an explicit non-suffix `Last, First [Middle]` name into `First [Middle] Last`. */
function normalizeStatementName(raw: string): string {
  const cleaned = aliasName(raw);
  if (!cleaned.includes(',')) return cleaned;
  const parts = cleaned
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  if (parts.length < 2) return cleaned;
  const [firstPart = '', ...rest] = parts;
  if (rest.every((part) => COMMA_SUFFIX.test(part))) {
    return `${firstPart} ${rest.join(' ')}`.trim();
  }
  const suffixes = rest.filter((part) => COMMA_SUFFIX.test(part));
  const given = rest.filter((part) => !COMMA_SUFFIX.test(part));
  if (given.length === 0) return cleaned;
  return [...given, firstPart, ...suffixes].join(' ');
}

function splitFirstAndLast(normalized: string): { firstName: string; lastName: string } | null {
  const words = letters(normalized).filter((token) => !SUFFIXES.has(token));
  if (words.length < 2) return null;
  const lastName = words.at(-1) ?? '';
  const firstName = words.slice(0, -1).join(' ');
  return firstName === '' || lastName === '' ? null : { firstName, lastName };
}

/**
 * Full-name agreement for a disclosure statement: requires both family name and given name
 * (or national nickname pair) to agree, or token-set agreement with the same last token.
 * Never links on family name alone.
 */
export function statementNameAgrees(
  filerName: string,
  person: KnownPerson,
  nicknames: NicknameIndex,
): boolean {
  const normalized = normalizeStatementName(filerName);
  const tokens = nameTokens(normalized);
  if (tokensAgree(tokens, person.tokens)) return true;
  const split = splitFirstAndLast(normalized);
  if (split !== null && namesAgree(split, person, nicknames)) return true;
  // Support multi-word family names (e.g., "De La Cruz", "Van Der Berg") when given agrees.
  const personFamilyTokens = person.family.split(' ').filter(Boolean);
  if (personFamilyTokens.length >= 2) {
    const words = letters(normalized).filter((token) => !SUFFIXES.has(token));
    if (words.length > personFamilyTokens.length) {
      const tail = words.slice(-personFamilyTokens.length).join(' ');
      const head = words.slice(0, -personFamilyTokens.length).join(' ');
      if (tail === person.family && givenAgrees(head, person, nicknames)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Name agreement for an already-proven `person_id` link (such as earlier WA PDC filings where
 * legacy rows print `SURNAME FIRST` without a comma): accepts `statementNameAgrees`, or an exact
 * reversed token match where the person's family name leads and a given name/nickname follows.
 */
export function statementNameAgreesForId(
  filerName: string,
  person: KnownPerson,
  nicknames: NicknameIndex,
): boolean {
  if (statementNameAgrees(filerName, person, nicknames)) return true;
  const words = letters(filerName).filter((token) => !SUFFIXES.has(token));
  const personFamilyTokens = person.family.split(' ').filter(Boolean);
  if (personFamilyTokens.length >= 1 && words.length > personFamilyTokens.length) {
    const leading = words.slice(0, personFamilyTokens.length).join(' ');
    const trailing = words.slice(personFamilyTokens.length).join(' ');
    if (leading === person.family && givenAgrees(trailing, person, nicknames)) {
      return true;
    }
  }
  return false;
}

/** Normalizes a legislative or numbered district string (`District 09` -> `9`). */
export function normalizeDistrictToken(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  const patterns = [
    /(?:^|[-:\s])(?:district|dist\.?|leg\s+district|sldu|sldl)[-:\s#]*0*([1-9]\d{0,2}[a-z]?)(?:\b|$)/iu,
    /^0*([1-9]\d{0,2}[a-z]?)$/iu,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(trimmed);
    if (match?.[1] !== undefined) return match[1].toUpperCase();
  }
  return null;
}

function normalizeCountyKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/^county\s+of\s+/u, '')
    .replace(/\s+county$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  return cleaned === '' ? null : cleaned;
}

const PLACE_NOISE_WORDS = new Set([
  'city',
  'town',
  'township',
  'twp',
  'borough',
  'boro',
  'village',
  'vlg',
  'municipality',
  'county',
  'of',
  'the',
  'public',
  'school',
  'schools',
  'district',
  'dist',
  'sd',
  'board',
  'education',
  'unified',
  'consolidated',
  'regional',
  'elec',
  'no',
]);

/** Canonical jurisdiction key for local-seat comparison; preserves distinguishing numbers. */
export function normalizePlaceKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const tokens = raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .split(/\s+/u)
    .filter((token) => token !== '')
    .map((token) => (/^\d+$/u.test(token) ? String(Number(token)) : token))
    .filter((token) => !PLACE_NOISE_WORDS.has(token));
  if (tokens.length === 0) return null;
  return tokens.join(' ');
}

/** Canonical seat/position label (`Position 02` / `Pos. 2` / `Seat 2` -> `position:2`). */
export function normalizeSeatLabelKey(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;
  const atLarge = /^at\s+large(?:\s+(?:position|pos|seat)\s+0*([1-9]\d{0,2}|[a-z]))?$/u.exec(text);
  if (atLarge !== null) {
    return atLarge[1] === undefined ? 'at-large' : `at-large:${atLarge[1]}`;
  }
  const labelled =
    /\b(position|pos|seat|place|post|district|dist|ward|division|zone)\s+(?:no\s+)?0*([1-9]\d{0,2}[a-z]?|[a-z])\b/u.exec(
      text,
    );
  if (labelled?.[1] !== undefined && labelled[2] !== undefined) {
    const kind = labelled[1];
    const id = labelled[2];
    const canonical =
      kind === 'pos' || kind === 'seat' || kind === 'place' || kind === 'post'
        ? 'position'
        : kind === 'dist'
          ? 'district'
          : kind;
    return `${canonical}:${id}`;
  }
  if (/^0*([1-9]\d{0,2})$/u.test(text)) {
    return `position:${String(Number(text))}`;
  }
  return text;
}

const MUNICIPAL_BODY_TYPES: ReadonlySet<string> = new Set(['city-council', 'township-board']);

function officeTypesAgree(seatType: string, holderType: string): boolean {
  if (seatType === holderType) return true;
  if (MUNICIPAL_BODY_TYPES.has(seatType) && MUNICIPAL_BODY_TYPES.has(holderType)) return true;
  return false;
}

function titleMatchesOffice(seatTitle: string, holder: StatementHolder): boolean {
  const norm = (value: string) =>
    value
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  const wanted = norm(seatTitle);
  if (wanted === '') return false;
  const holderTitle = norm(holder.officeTitle ?? '');
  if (holderTitle !== '' && (holderTitle.includes(wanted) || wanted.includes(holderTitle))) {
    return true;
  }
  const typeWords = holder.officeTypeId.replace(/-/gu, ' ');
  return wanted.includes(typeWords) || typeWords.includes(wanted);
}

/**
 * True when a disclosure statement's seat descriptor strictly agrees with a known officeholder's
 * seat in state, office/chamber, district (for legislative seats), local jurisdiction (plus county
 * disambiguation when both are present), and seat/position label (when both are present).
 */
export function seatMatchesHolder(seat: StatementSeat, holder: StatementHolder): boolean {
  if (seat.state !== holder.state) return false;
  const hasSeatConstraint =
    (seat.officeTypeId ?? null) !== null ||
    (seat.officeTitle ?? null) !== null ||
    (seat.district ?? null) !== null ||
    (seat.jurisdictionName ?? null) !== null;
  if (!hasSeatConstraint) return false;

  // Office / chamber agreement.
  if (seat.officeTypeId != null) {
    if (!officeTypesAgree(seat.officeTypeId, holder.officeTypeId)) return false;
  } else if (seat.officeTitle != null) {
    if (!titleMatchesOffice(seat.officeTitle, holder)) return false;
  } else {
    return false;
  }

  // Legislative / numbered district agreement.
  const seatDistrict = normalizeDistrictToken(seat.district);
  const isLegislative =
    holder.officeTypeId === 'state-house' || holder.officeTypeId === 'state-senate';
  if (
    seatDistrict !== null ||
    (isLegislative && holder.district !== null && seat.allowDistrictlessOfficeMatch !== true)
  ) {
    if (seatDistrict === null || holder.district === null || seatDistrict !== holder.district) {
      return false;
    }
  }

  // Local jurisdiction + county disambiguation.
  const seatPlace = normalizePlaceKey(seat.jurisdictionName);
  const isLocalHolder = holder.jurisdictionKind !== null && holder.jurisdictionKind !== 'state';
  if (seatPlace !== null || isLocalHolder) {
    if (seatPlace === null) return false;
    const holderPlace =
      normalizePlaceKey(holder.jurisdictionName) ?? normalizePlaceKey(holder.officeTitle);
    if (holderPlace === null || seatPlace !== holderPlace) return false;
    const seatCounty = normalizeCountyKey(seat.county);
    const holderCounty = normalizeCountyKey(holder.countyName);
    if (seatCounty !== null && holderCounty !== null && seatCounty !== holderCounty) {
      return false;
    }
  }

  // Specific seat/position label agreement when both sides name one.
  const seatPos = normalizeSeatLabelKey(seat.seatLabel);
  const holderPos = normalizeSeatLabelKey(holder.seatLabel);
  if (seatPos !== null && holderPos !== null && seatPos !== holderPos) {
    return false;
  }

  return true;
}

/** Builds the state's seat-holding index from full-bundle `PeopleFacts` for statement matching. */
export function buildStatementHolders(state: string, people: PeopleFacts): StatementHolder[] {
  const holdings = people.stateSeatHoldings?.(state) ?? [];
  const out: StatementHolder[] = [];
  for (const holding of holdings) {
    if (!people.known.has(holding.personKey)) continue;
    const name = people.nameOf(holding.personKey);
    if (name === null) continue;
    const person = knownPerson(holding.personKey, name, people.lastNameOf(holding.personKey));
    if (person === null) continue;
    const district =
      normalizeDistrictToken(holding.districtKey) ??
      normalizeDistrictToken(holding.officeKey) ??
      normalizeDistrictToken(holding.officeTitle);
    out.push({
      person,
      state,
      officeKey: holding.officeKey,
      officeTypeId: holding.officeTypeId,
      officeTitle: holding.officeTitle,
      jurisdictionName: holding.jurisdictionName,
      jurisdictionKind: holding.jurisdictionKind,
      countyName: holding.countyName,
      district,
      seatLabel: holding.seatLabel,
      since: holding.since,
      until: holding.until,
      personSourceUrl: holding.personSourceUrl,
    });
  }
  return out;
}

/**
 * Shared state financial-disclosure statement matcher (statement links only — never enforcement
 * orders). Checks reviewed aliases first; then a pre-verified exact person_id link (when provided
 * and name agrees); then strictly `(state, seat/office, full name)` against known officeholders.
 * Fail-closed: a seat must resolve to exactly ONE person, or the statement is held.
 */
export function matchStateStatement(
  statement: {
    readonly filerName: string;
    readonly year: number | null;
    readonly seats?: readonly StatementSeat[];
    readonly knownPersonKey?: string | null;
  },
  opts: {
    readonly aliases: readonly AliasEntry[];
    readonly holders: readonly StatementHolder[];
    readonly nicknames: NicknameIndex;
    readonly proposalPool: readonly KnownPerson[];
  },
): MatchResult {
  // 1. Explicit reviewed alias always takes precedence.
  const wanted = aliasName(statement.filerName);
  const aliasHits = [
    ...new Set(
      opts.aliases
        .filter((entry) => aliasName(entry.source_name) === wanted)
        .map((entry) => entry.person),
    ),
  ];
  if (aliasHits.length === 1 && aliasHits[0] !== undefined) {
    return { personKey: aliasHits[0], basis: 'reviewed_alias' };
  }

  // 2. Pre-verified exact register person_id (e.g. WA PDC earlier yearly statements), requiring
  //    name agreement on this filing as a second check.
  if (statement.knownPersonKey != null) {
    const matchedHolder = opts.holders.find(
      (holder) => holder.person.personKey === statement.knownPersonKey,
    );
    if (
      matchedHolder !== undefined &&
      statementNameAgreesForId(statement.filerName, matchedHolder.person, opts.nicknames)
    ) {
      const basis: MatchBasis =
        matchedHolder.district !== null ||
        (matchedHolder.jurisdictionKind !== null && matchedHolder.jurisdictionKind !== 'state')
          ? 'state_district_name'
          : 'title_name';
      return { personKey: matchedHolder.person.personKey, basis };
    }
  }

  // 3. Strict (state, seat/office, full name) matching — fail-closed if no seat is present.
  const seats = statement.seats ?? [];
  if (seats.length === 0) {
    const tokens = nameTokens(normalizeStatementName(statement.filerName));
    const candidates = distinct(
      opts.proposalPool.filter((person) => tokensAgree(tokens, person.tokens)),
    );
    return candidates.length === 0 ? { miss: 'no_alias' } : { miss: 'no_alias', candidates };
  }

  const atSeat = opts.holders.filter((holder) => {
    if (
      statement.year !== null &&
      holder.until !== null &&
      Number(holder.until.slice(0, 4)) < statement.year
    ) {
      return false;
    }
    return seats.some((seat) => seatMatchesHolder(seat, holder));
  });
  if (atSeat.length === 0) {
    return { miss: 'no_seat_holder' };
  }

  const agreeingByPerson = new Map<string, { holder: StatementHolder; seat: StatementSeat }>();
  for (const holder of atSeat) {
    if (!statementNameAgrees(statement.filerName, holder.person, opts.nicknames)) continue;
    const seat = seats.find((candidate) => seatMatchesHolder(candidate, holder));
    if (seat !== undefined && !agreeingByPerson.has(holder.person.personKey)) {
      agreeingByPerson.set(holder.person.personKey, { holder, seat });
    }
  }

  if (agreeingByPerson.size === 1) {
    const only = [...agreeingByPerson.values()][0];
    if (only !== undefined) {
      const basis: MatchBasis =
        only.seat.district != null || only.seat.jurisdictionName != null
          ? 'state_district_name'
          : 'title_name';
      return { personKey: only.holder.person.personKey, basis };
    }
  }
  if (agreeingByPerson.size > 1) {
    return {
      miss: 'ambiguous',
      candidates: [...agreeingByPerson.values()].map((entry) => entry.holder.person),
    };
  }
  return { miss: 'name_disagrees' };
}
