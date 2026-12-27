// What the own-site roll-call parsers share (DATA-records-daily, D-945): the rows they emit in the
// Open States dump decoders' shapes, the link from a name on a legislature's page to a person
// through the dump's own linked rows and the state's reviewed aliases (PIPE-records-openstates
// step 4), and deterministic vote-event ids. Nothing here fetches, and no voter name is written.
import { createHash } from 'node:crypto';
import type { DumpRow } from '../../../sources/openstates-dump/tables.ts';
import { ARTEFACT_VOTER_NAMES, bump } from '../../openstates-build.ts';
import type { Counts, RawMembership } from '../../openstates-build.ts';

/** A body the parser cannot read as the source's roll-call format. */
export class OwnSiteFormatError extends Error {
  override readonly name = 'OwnSiteFormatError';
  readonly code = 'own_site_format';
}

// --- Names ---------------------------------------------------------------------------------

/** The alias files' normalisation: NFC, trimmed, each run of whitespace as one space, case kept. */
export function normaliseName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/gu, ' ');
}

/**
 * The form a page's name is compared with the dump's linked names in: NFC with no whitespace,
 * case kept. The dump's scrapers drop the spaces inside some names (`JohnLowery`), so the two
 * sides meet only without them.
 */
export function compactName(name: string): string {
  return name.normalize('NFC').replace(/\s+/gu, '');
}

/** A name the dump's rows link to a person on one chamber (`opencivicdata_personvote`). */
export type DumpNameLink = {
  readonly orgId: string;
  readonly name: string;
  /** `ocd-person/<uuid>`. */
  readonly personId: string;
};

/** An entry of DATA-records-aliases, optionally scoped to a chamber and inclusive date range. */
export type AliasEntry = {
  readonly source_name: string;
  readonly person: string;
  /** Optional chamber organization id (`ocd-organization/...`); unscoped when absent. */
  readonly chamber?: string | null;
  /** Optional inclusive start date (`YYYY-MM-DD`); open-ended when absent. */
  readonly from?: string | null;
  /** Optional inclusive end date (`YYYY-MM-DD`); open-ended when absent. */
  readonly to?: string | null;
  /** True for presiding-officer title entries resolved by chamber and date range. */
  readonly presiding?: boolean;
};

/**
 * A legislator roster member (from Open States people, a dump profile, or an incoming member list
 * before their first dump roll call) used by `NameIndex` for structured and cross-chamber matching.
 */
export type RosterMember = {
  /** `ocd-person/<uuid>`. */
  readonly personId: string;
  /** Optional chamber organization id (`ocd-organization/...`) for incoming/synthetic memberships. */
  readonly orgId?: string | null;
  readonly name: string;
  readonly givenName?: string | null;
  readonly familyName?: string | null;
  readonly otherNames?: readonly string[];
  readonly district?: string | null;
  readonly party?: string | null;
  readonly town?: string | null;
  readonly start?: string | null;
  readonly end?: string | null;
};

/** Optional qualifiers supplied alongside a printed voter name to break ties. */
export type NameResolveHint = {
  readonly district?: string | null;
  readonly party?: string | null;
  readonly town?: string | null;
};

/**
 * The names Open States linked in the dump: each person vote with a voter id and a voter name, on
 * a vote event of a known organization. Each name and person pair of a chamber is listed once.
 */
export function dumpNameLinks(
  voteEvents: Iterable<DumpRow>,
  personVotes: Iterable<DumpRow>,
): DumpNameLink[] {
  const orgOf = new Map<string, string>();
  for (const event of voteEvents) {
    const id = event['id'] ?? '';
    const org = event['organization_id'] ?? '';
    if (id !== '' && org !== '') orgOf.set(id, org);
  }
  const seen = new Set<string>();
  const out: DumpNameLink[] = [];
  for (const vote of personVotes) {
    const orgId = orgOf.get(vote['vote_event_id'] ?? '');
    const personId = vote['voter_id'] ?? '';
    const name = vote['voter_name'] ?? '';
    if (orgId === undefined || personId === '' || name.trim() === '') continue;
    const key = `${orgId}\u0000${compactName(name)}\u0000${personId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ orgId, name, personId });
  }
  return out;
}

/** A date or a year-month or a year, widened to the first or the last day it covers. */
function boundary(value: string | null, end: boolean): string | null {
  const text = (value ?? '').trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return text;
  if (/^\d{4}-\d{2}$/u.test(text)) return end ? `${text}-31` : `${text}-01`;
  if (/^\d{4}$/u.test(text)) return end ? `${text}-12-31` : `${text}-01-01`;
  return null;
}

/** True when one of the person's memberships of `orgId` holds `date`, its last day included. */
export function servesOn(
  memberships: readonly RawMembership[] | undefined,
  orgId: string,
  date: string,
): boolean {
  for (const membership of memberships ?? []) {
    if (membership.orgId !== orgId) continue;
    const start = boundary(membership.start, false);
    const end = boundary(membership.end, true);
    if ((start === null || start <= date) && (end === null || date <= end)) return true;
  }
  return false;
}

export type NameMatch =
  { readonly personId: string } | { readonly miss: 'unmatched' | 'ambiguous' };

const NAME_SUFFIXES: ReadonlySet<string> = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
const LEADING_TITLE =
  /^(?:Rep(?:resentative)?|Sen(?:ator)?|Speaker|Mr|Mrs|Ms|Miss|Dr|Del(?:egate)?|President|Assemblym\w+|Assemblyw\w+|HON|Hon)\.?\s+(?=\S)/u;
const QUOTED_NICKNAME = /"([^"]+)"|“([^”]+)”/gu;
const DISTRICT_QUALIFIER = /\((\d+)(?:st|nd|rd|th)?\)|\bDistrict\s+(\d+)\b/i;
const PARTY_QUALIFIER = /\(([DRI])\)|[-,]\s*([DRI])$/i;
const TRAILING_INITIAL = /\(([A-Z])\)$/u;
const TOWN_QUALIFIER = /\s+of\s+(?:the\s+)?([A-Z][^,()]+)$/u;

function tokenizeName(raw: string): string[] {
  const withoutQuotes = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/['’‘]/gu, '')
    .replace(QUOTED_NICKNAME, ' ');
  return withoutQuotes
    .replace(/[^a-z]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter((token) => token !== '' && !NAME_SUFFIXES.has(token));
}

function extractNicknames(raw: string): string[] {
  const out: string[] = [];
  for (const match of raw.matchAll(QUOTED_NICKNAME)) {
    const inner = match[1] ?? match[2] ?? '';
    const [first] = tokenizeName(inner);
    if (first !== undefined) out.push(first);
  }
  return out;
}

function normaliseTitleKey(name: string): string {
  return normaliseName(name).replace(/\./gu, '').replace(/\s+/gu, ' ').toLowerCase();
}

function stripLeadingTitles(raw: string): string {
  let out = raw.trim();
  while (LEADING_TITLE.test(out)) {
    out = out.replace(LEADING_TITLE, '').trim();
  }
  return out;
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((token, i) => token === b[i]);
}

function normalizeDistrict(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim().replace(/(\d)[A-Za-z]+$/u, '$1');
  const digits = /^0*(\d+)$/u.exec(trimmed)?.[1];
  return digits ?? (trimmed === '' ? null : trimmed.toLowerCase());
}

function normalizePartyCode(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const first = value.trim().toLowerCase().slice(0, 1);
  return first === '' ? null : first;
}

function normalizeTown(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const cleaned = tokenizeName(value).join(' ');
  return cleaned === '' ? null : cleaned;
}

type IndexedAlias = {
  readonly exact: string;
  readonly titleKey: string;
  readonly personId: string;
  readonly orgId: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly presiding: boolean;
};

type IndexedMember = {
  readonly personId: string;
  fam: string[];
  hasExplicitFamily: boolean;
  readonly full: string[][];
  readonly given: Set<string>;
  readonly all: Set<string>;
  district: string | null;
  party: string | null;
  town: string | null;
};

function addFullForm(member: IndexedMember, tokens: readonly string[]): void {
  if (tokens.length === 0) return;
  if (!member.full.some((existing) => sameTokens(existing, tokens))) {
    member.full.push([...tokens]);
  }
  for (const token of tokens) member.all.add(token);
}

function famMatches(member: IndexedMember, fam: readonly string[]): boolean {
  if (fam.length === 0 || member.fam.length === 0) return false;
  const mf = member.fam.join('');
  const qf = fam.join('');
  if (mf === qf) return true;
  if (member.fam.length > 1) {
    const first = member.fam[0];
    const last = member.fam.at(-1);
    if (fam.length === 1 && (fam[0] === first || fam[0] === last)) return true;
  }
  return false;
}

function givenMatches(member: IndexedMember, giv: readonly string[]): boolean {
  if (giv.length === 0) return true;
  const [g0, ...rest] = giv;
  if (g0 === undefined) return true;
  const famSet = new Set(member.fam);
  const nonFam = [...member.all].filter((token) => !famSet.has(token));
  let firstOk = false;
  if (g0.length === 1) {
    firstOk =
      [...member.given].some((x) => x.startsWith(g0)) || nonFam.some((x) => x.startsWith(g0));
  } else if (giv.length === 1 && g0.length <= 3) {
    firstOk =
      [...member.given].some((x) => x.startsWith(g0)) ||
      member.all.has(g0) ||
      member.full.some((form) =>
        form
          .map((tok) => tok[0] ?? '')
          .join('')
          .startsWith(g0),
      );
  } else {
    firstOk =
      [...member.given].some((x) =>
        x.length >= 3 ? x.slice(0, 3) === g0.slice(0, 3) : x === g0,
      ) || member.all.has(g0);
  }
  if (!firstOk) return false;
  for (const token of rest) {
    const ok =
      token.length === 1
        ? [...member.all].some((x) => x.startsWith(token))
        : [...member.all].some((x) => x.startsWith(token) || token.startsWith(x));
    if (!ok) return false;
  }
  return true;
}

/**
 * Links a name on a chamber's roll call to one person serving on that chamber on the vote date.
 * Checks chamber/date-scoped aliases (including presiding-officer titles), exact dump links, and
 * structured surname + initial/given-name + qualifier matching across known and incoming roster
 * members. One candidate links; none leaves the name unmatched; two or more leave it ambiguous.
 */
export class NameIndex {
  readonly #dump = new Map<string, Set<string>>();
  readonly #aliases: IndexedAlias[] = [];
  readonly #memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly #members = new Map<string, IndexedMember>();

  constructor(input: {
    readonly dumpLinks: readonly DumpNameLink[];
    readonly aliases: readonly AliasEntry[];
    /** Person id (`ocd-person/<uuid>`) to their memberships, as the dump extract gives them. */
    readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
    /** Optional serving and incoming roster profiles providing names, qualifiers, and memberships. */
    readonly roster?: readonly RosterMember[];
  }) {
    const getOrCreate = (personId: string): IndexedMember => {
      let member = this.#members.get(personId);
      if (member === undefined) {
        member = {
          personId,
          fam: [],
          hasExplicitFamily: false,
          full: [],
          given: new Set<string>(),
          all: new Set<string>(),
          district: null,
          party: null,
          town: null,
        };
        this.#members.set(personId, member);
      }
      return member;
    };

    for (const row of input.roster ?? []) {
      const member = getOrCreate(row.personId);
      const nameTokens = tokenizeName(row.name);
      const explicitFam = row.familyName ? tokenizeName(row.familyName) : [];
      if (explicitFam.length > 0) {
        member.fam = explicitFam;
        member.hasExplicitFamily = true;
      } else if (!member.hasExplicitFamily && nameTokens.length > 0) {
        member.fam = [nameTokens[nameTokens.length - 1] ?? ''];
      }
      addFullForm(member, nameTokens);
      if (row.givenName) {
        const [g] = tokenizeName(row.givenName);
        if (g !== undefined) {
          member.given.add(g);
          member.all.add(g);
        }
      }
      if (nameTokens.length > 1 && nameTokens[0] !== undefined) {
        member.given.add(nameTokens[0]);
      }
      for (const nick of extractNicknames(row.name)) {
        member.given.add(nick);
        member.all.add(nick);
      }
      for (const other of row.otherNames ?? []) {
        addFullForm(member, tokenizeName(other));
        for (const nick of extractNicknames(other)) {
          member.given.add(nick);
          member.all.add(nick);
        }
      }
      if (row.district !== undefined && row.district !== null) {
        member.district = normalizeDistrict(row.district);
      }
      if (row.party !== undefined && row.party !== null) {
        member.party = normalizePartyCode(row.party);
      }
      if (row.town !== undefined && row.town !== null) {
        member.town = normalizeTown(row.town);
      }
    }

    for (const link of input.dumpLinks) {
      const key = `${link.orgId}\u0000${compactName(link.name)}`;
      const set = this.#dump.get(key) ?? new Set<string>();
      set.add(link.personId);
      this.#dump.set(key, set);

      const member = getOrCreate(link.personId);
      const base = stripLeadingTitles(
        link.name.replace(/\([^)]*\)/gu, ' ').replace(TOWN_QUALIFIER, ''),
      );
      if (base.includes(',')) {
        const [rawFam = '', rawGiv = ''] = base.split(',', 2);
        const famTokens = tokenizeName(rawFam);
        const givTokens = tokenizeName(rawGiv);
        if (!member.hasExplicitFamily && famTokens.length > 0 && member.fam.length === 0) {
          member.fam = famTokens;
        }
        if (givTokens[0] !== undefined) member.given.add(givTokens[0]);
        addFullForm(member, [...givTokens, ...famTokens]);
      } else {
        const tokens = tokenizeName(base);
        if (!member.hasExplicitFamily && tokens.length > 0 && member.fam.length === 0) {
          member.fam = [tokens[tokens.length - 1] ?? ''];
        }
        if (tokens.length > 1 && tokens[0] !== undefined) {
          member.given.add(tokens[0]);
        }
        addFullForm(member, tokens);
      }
      for (const nick of extractNicknames(link.name)) {
        member.given.add(nick);
        member.all.add(nick);
      }
    }

    for (const entry of input.aliases) {
      if (!entry.person.startsWith('openstates:')) continue;
      const exact = normaliseName(entry.source_name);
      if (exact === '') continue;
      this.#aliases.push({
        exact,
        titleKey: normaliseTitleKey(exact),
        personId: entry.person.slice('openstates:'.length),
        orgId: entry.chamber ?? null,
        from: boundary(entry.from ?? null, false),
        to: boundary(entry.to ?? null, true),
        presiding: entry.presiding === true,
      });
    }
    const mergedMemberships = new Map<string, RawMembership[]>();
    for (const [personId, list] of input.memberships.entries()) {
      mergedMemberships.set(personId, [...list]);
    }
    for (const member of input.roster ?? []) {
      if (member.orgId === undefined || member.orgId === null || member.orgId === '') continue;
      const list = mergedMemberships.get(member.personId) ?? [];
      list.push({ orgId: member.orgId, start: member.start ?? null, end: member.end ?? null });
      mergedMemberships.set(member.personId, list);
    }
    this.#memberships = mergedMemberships;
  }

  resolve(orgId: string, name: string, date: string, hint?: NameResolveHint): NameMatch {
    const clean = normaliseName(name);
    if (clean === '' || ARTEFACT_VOTER_NAMES.has(clean.toLowerCase())) {
      return { miss: 'unmatched' };
    }

    // 1. Exact chamber dump link + date/chamber-scoped aliases (including presiding-officer titles).
    const regularCandidates = new Set(this.#dump.get(`${orgId}\u0000${compactName(clean)}`) ?? []);
    const presidingCandidates = new Set<string>();
    const titleKey = normaliseTitleKey(clean);
    for (const alias of this.#aliases) {
      if (alias.orgId !== null && alias.orgId !== orgId) continue;
      if (alias.from !== null && date < alias.from) continue;
      if (alias.to !== null && date > alias.to) continue;
      const matched = alias.presiding ? alias.titleKey === titleKey : alias.exact === clean;
      if (!matched) continue;
      if (alias.presiding) presidingCandidates.add(alias.personId);
      else regularCandidates.add(alias.personId);
    }

    const exactServing = new Set<string>();
    for (const person of regularCandidates) {
      if (servesOn(this.#memberships.get(person), orgId, date)) exactServing.add(person);
    }
    for (const person of presidingCandidates) {
      exactServing.add(person);
    }
    if (exactServing.size === 1) {
      return { personId: [...exactServing][0] ?? '' };
    }
    if (exactServing.size > 1) {
      return { miss: 'ambiguous' };
    }

    // 2. Structured matching across members serving in this chamber on the vote date.
    const servingMembers: IndexedMember[] = [];
    for (const member of this.#members.values()) {
      if (servesOn(this.#memberships.get(member.personId), orgId, date)) {
        servingMembers.push(member);
      }
    }
    if (servingMembers.length === 0) return { miss: 'unmatched' };

    const districtMatch = DISTRICT_QUALIFIER.exec(clean);
    const district = normalizeDistrict(hint?.district ?? districtMatch?.[1] ?? districtMatch?.[2]);
    const partyMatch = PARTY_QUALIFIER.exec(clean);
    const party = normalizePartyCode(hint?.party ?? partyMatch?.[1] ?? partyMatch?.[2]);
    const townMatch = TOWN_QUALIFIER.exec(clean);
    const town = normalizeTown(hint?.town ?? townMatch?.[1]);
    const initialMatch = TRAILING_INITIAL.exec(clean);
    const parenInitial = initialMatch?.[1]?.toLowerCase() ?? null;

    const base = stripLeadingTitles(clean.replace(/\([^)]*\)/gu, ' ').replace(TOWN_QUALIFIER, ''));
    const tokens = tokenizeName(base);
    if (tokens.length === 0) return { miss: 'unmatched' };

    // Exact normalized full-name match among serving members.
    const exactFull = servingMembers.filter((m) => m.full.some((form) => sameTokens(form, tokens)));
    if (exactFull.length === 1) {
      return { personId: exactFull[0]?.personId ?? '' };
    }

    const forms: [string[], string[]][] = [];
    if (base.includes(',')) {
      const [rawFam = '', rawGiv = ''] = base.split(',', 2);
      forms.push([tokenizeName(rawFam), tokenizeName(rawGiv)]);
    } else {
      forms.push([tokens, []]);
      for (let i = 1; i < tokens.length; i += 1) {
        forms.push([tokens.slice(i), tokens.slice(0, i)]);
        forms.push([tokens.slice(0, i), tokens.slice(i)]);
      }
    }

    let ambiguous = false;
    for (const [fam, giv] of forms) {
      if (fam.length === 0) continue;
      let candidates = servingMembers.filter((m) => famMatches(m, fam) && givenMatches(m, giv));
      if (candidates.length > 1) {
        const exactFam = candidates.filter((m) => m.fam.join('') === fam.join(''));
        if (exactFam.length > 0) candidates = exactFam;
      }
      if (candidates.length > 1 && district !== null) {
        const byDistrict = candidates.filter((m) => m.district === district);
        if (byDistrict.length > 0) candidates = byDistrict;
      }
      if (candidates.length > 1 && party !== null) {
        const byParty = candidates.filter((m) => m.party === party);
        if (byParty.length > 0) candidates = byParty;
      }
      if (candidates.length > 1 && town !== null) {
        const byTown = candidates.filter((m) => m.town === town);
        if (byTown.length > 0) candidates = byTown;
      }
      if (candidates.length > 1 && parenInitial !== null) {
        const byInitial = candidates.filter((m) =>
          [...m.given].some((g) => g.startsWith(parenInitial)),
        );
        if (byInitial.length > 0) candidates = byInitial;
      }
      if (candidates.length === 1) {
        return { personId: candidates[0]?.personId ?? '' };
      }
      if (candidates.length > 1) {
        ambiguous = true;
      }
    }
    if (ambiguous) return { miss: 'ambiguous' };

    if (tokens.length > 1) {
      const lastTok = tokens[tokens.length - 1] ?? '';
      const subset = servingMembers.filter((m) =>
        m.full.some((form) => {
          const formSet = new Set(form);
          return tokens.every((tok) => formSet.has(tok)) && form.join('').includes(lastTok);
        }),
      );
      if (subset.length === 1) {
        return { personId: subset[0]?.personId ?? '' };
      }
      if (subset.length > 1) {
        return { miss: 'ambiguous' };
      }
    }
    return { miss: 'unmatched' };
  }
}

// --- Context and output --------------------------------------------------------------------

/** A session as the dump's `opencivicdata_legislativesession` has it. */
export type OwnSiteSession = {
  /** The dump's `legislative_session_id`. */
  readonly id: string;
  /** The dump's `identifier` (`2025`, `2025E1`, `2025-2026`). */
  readonly identifier: string;
  readonly start: string | null;
  readonly end: string | null;
};

export type OwnSiteContext = {
  /** The URL the body was read from. */
  readonly url: string;
  /** Body key (`wa-house`) to the dump's chamber organization id. */
  readonly chambers: Readonly<Record<string, string>>;
  readonly sessions: readonly OwnSiteSession[];
  /** `billKey(session id, identifier)` to the dump's `ocd-bill/<uuid>`. */
  readonly bills: ReadonlyMap<string, string>;
  readonly names: NameIndex;
  /** Roll calls dated before this day are left out and counted `before_from`. */
  readonly from?: string;
};

/** The key of `OwnSiteContext.bills`: the session id and the identifier upper-cased, spaced once. */
export function billKey(sessionId: string, identifier: string): string {
  return `${sessionId}|${identifier.trim().replace(/\s+/gu, ' ').toUpperCase()}`;
}

/** The dump tables an own-site parser fills, each row in the decoder's shape (DUMP_TABLES). */
export type OwnSiteRows = {
  readonly opencivicdata_voteevent: DumpRow[];
  readonly opencivicdata_votecount: DumpRow[];
  readonly opencivicdata_personvote: DumpRow[];
  readonly opencivicdata_votesource: DumpRow[];
};

/** One roll call written, with what reconciles it with the monthly dump's row. */
export type OwnSiteRollCallSummary = {
  readonly voteEventId: string;
  readonly bodyKey: string;
  readonly voteDate: string;
  readonly billIdentifier: string | null;
  readonly motionText: string;
  readonly sourceUrl: string;
  /** The dump's `dedupe_key` for this roll call where its scraper writes one, else null. */
  readonly dedupeKey: string | null;
  /** Floor vs committee venue when the parser distinguishes them. */
  readonly venue?: 'floor' | 'committee';
  /** Committee name (or parent committee for subcommittees) when `venue === 'committee'`. */
  readonly committeeName?: string | null;
  /** True when the roll call is stored for review/retry but held back from publication. */
  readonly heldBack?: boolean;
  readonly heldBackReason?: 'tally_mismatch' | null;
};

/** A roll call written but reported: a stated tally differs from the names listed under it. */
export type OwnSiteReport = {
  readonly voteEventId: string;
  readonly sourceUrl: string;
  readonly reason: 'tally_mismatch';
  /** Options and numbers only, never a name. */
  readonly detail: string;
};

export type OwnSiteResult = {
  readonly rows: OwnSiteRows;
  readonly rollCalls: readonly OwnSiteRollCallSummary[];
  readonly counts: Counts;
  readonly reports: readonly OwnSiteReport[];
};

/** A roll call as a parser read it, before its names are linked. */
export type ParsedRollCall = {
  /** The roll call's identity at its source; seeds its vote-event id. */
  readonly key: string;
  readonly bodyKey: string;
  readonly sessionId: string;
  readonly motionText: string;
  /** The dump's `motion_classification` array literal for this source (`{passage}`, `{}`). */
  readonly motionClassification: string;
  /** `start_date` as the dump writes it for this source. */
  readonly startDate: string;
  readonly result: 'pass' | 'fail';
  readonly billIdentifier: string | null;
  /** Option to value, in the dump's options and order. */
  readonly counts: readonly (readonly [string, number])[];
  readonly votes: readonly {
    readonly option: string;
    readonly name: string;
    readonly hint?: NameResolveHint;
  }[];
  /** Each stated tally beside the number of names the page lists under it. */
  readonly tallies: readonly {
    readonly option: string;
    readonly stated: number;
    readonly listed: number;
  }[];
  readonly sourceUrl: string;
  readonly dedupeKey: string | null;
  /** Floor vs committee venue when the parser distinguishes them. */
  readonly venue?: 'floor' | 'committee';
  /** Committee name (or parent committee for subcommittees) when `venue === 'committee'`. */
  readonly committeeName?: string | null;
};

/** The namespace of the own-site vote-event ids (RFC 9562 version 5). */
const NAMESPACE = 'a4fcaed9-61bf-49c6-b5e2-0ed9035c5a26';

/** RFC 9562 version 5: the SHA-1 of the namespace and the name, version and variant set. */
export function uuidV5(name: string): string {
  const hash = createHash('sha1')
    .update(Buffer.from(NAMESPACE.replace(/-/gu, ''), 'hex'))
    .update(name, 'utf8')
    .digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The vote-event id of a roll call read from a legislature's own site. */
export function ownSiteVoteId(key: string): string {
  return `ocd-vote/${uuidV5(key)}`;
}

/**
 * The parsed roll calls as dump rows. Each name is linked through `ctx.names`; an unmatched or
 * ambiguous name is counted and never written, and a person listed twice is written once. A roll
 * call whose stated tallies differ from the names listed is written and reported.
 */
export function assembleRows(
  parsed: readonly ParsedRollCall[],
  ctx: OwnSiteContext,
  counts: Counts,
): OwnSiteResult {
  const rows: OwnSiteRows = {
    opencivicdata_voteevent: [],
    opencivicdata_votecount: [],
    opencivicdata_personvote: [],
    opencivicdata_votesource: [],
  };
  const rollCalls: OwnSiteRollCallSummary[] = [];
  const reports: OwnSiteReport[] = [];
  const written = new Set<string>();
  for (const rc of parsed) {
    const voteEventId = ownSiteVoteId(rc.key);
    if (written.has(voteEventId)) {
      bump(counts, 'roll_calls_duplicate');
      continue;
    }
    written.add(voteEventId);
    const orgId = ctx.chambers[rc.bodyKey] ?? '';
    const voteDate = rc.startDate.slice(0, 10);
    let billId: string | null = null;
    if (rc.billIdentifier !== null) {
      billId = ctx.bills.get(billKey(rc.sessionId, rc.billIdentifier)) ?? null;
      if (billId === null) bump(counts, 'bills_unknown');
    }
    rows.opencivicdata_voteevent.push({
      id: voteEventId,
      motion_text: rc.motionText,
      motion_classification: rc.motionClassification,
      start_date: rc.startDate,
      result: rc.result,
      organization_id: orgId,
      legislative_session_id: rc.sessionId,
      bill_id: billId,
    });
    for (const [option, value] of rc.counts) {
      rows.opencivicdata_votecount.push({
        vote_event_id: voteEventId,
        option,
        value: String(value),
      });
    }
    rows.opencivicdata_votesource.push({
      id: uuidV5(`source|${rc.key}`),
      vote_event_id: voteEventId,
      url: rc.sourceUrl,
    });
    const people = new Set<string>();
    for (const vote of rc.votes) {
      const match = ctx.names.resolve(orgId, vote.name, voteDate, vote.hint);
      if ('miss' in match) {
        bump(counts, match.miss === 'unmatched' ? 'members_unmatched' : 'members_ambiguous');
        continue;
      }
      if (people.has(match.personId)) {
        bump(counts, 'members_duplicate');
        continue;
      }
      people.add(match.personId);
      bump(counts, 'members_linked');
      rows.opencivicdata_personvote.push({
        vote_event_id: voteEventId,
        option: vote.option,
        voter_name: null,
        voter_id: match.personId,
      });
    }
    const off = rc.tallies.filter((tally) => tally.stated !== tally.listed);
    const heldBack = off.length > 0;
    if (heldBack) {
      bump(counts, 'tally_mismatch');
      bump(counts, 'roll_calls_held_back');
      reports.push({
        voteEventId,
        sourceUrl: rc.sourceUrl,
        reason: 'tally_mismatch',
        detail: off
          .map((t) => `${t.option} stated ${String(t.stated)} listed ${String(t.listed)}`)
          .join('; '),
      });
    }
    bump(counts, 'roll_calls');
    rollCalls.push({
      voteEventId,
      bodyKey: rc.bodyKey,
      voteDate,
      billIdentifier: rc.billIdentifier,
      motionText: rc.motionText,
      sourceUrl: rc.sourceUrl,
      dedupeKey: rc.dedupeKey,
      ...(rc.venue === undefined ? {} : { venue: rc.venue }),
      ...(rc.committeeName === undefined ? {} : { committeeName: rc.committeeName }),
      ...(heldBack ? { heldBack: true, heldBackReason: 'tally_mismatch' as const } : {}),
    });
  }
  return { rows, rollCalls, counts, reports };
}
