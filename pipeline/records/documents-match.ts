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
