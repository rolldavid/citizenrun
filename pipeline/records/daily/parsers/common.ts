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

/** An entry of DATA-records-aliases. */
export type AliasEntry = { readonly source_name: string; readonly person: string };

/**
 * A legislator roster member (e.g. an incoming January member from Open States people or a
 * legislature's own member list before their first dump roll call) used by `NameIndex` to link
 * roll-call votes without dropping first-term members.
 */
export type RosterMember = {
  /** `ocd-person/<uuid>`. */
  readonly personId: string;
  readonly orgId: string;
  readonly name: string;
  readonly givenName?: string | null;
  readonly familyName?: string | null;
  readonly otherNames?: readonly string[];
  readonly district?: string | null;
  readonly party?: string | null;
  readonly start?: string | null;
  readonly end?: string | null;
};

/** Optional disambiguation hints carried by a roll-call row (district code or party initial). */
export type NameResolveHint = {
  readonly district?: string | null;
  readonly party?: string | null;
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

const ROSTER_SUFFIXES: ReadonlySet<string> = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
const ROSTER_TITLE_PREFIX =
  /^(?:Rep(?:resentative)?|Sen(?:ator)?|Speaker|Mr|Mrs|Ms|Miss|Dr|Del(?:egate)?|President|Assemblym\w+|Assemblyw\w+|HON|Hon)\.?\s+(?=\S)/u;

function rosterTokens(raw: string | null | undefined): string[] {
  const folded = (raw ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/['’‘]/gu, '')
    .replace(/"[^"]*"|“[^”]*”/gu, ' ');
  return folded
    .replace(/[^a-z]+/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter((t) => t !== '' && !ROSTER_SUFFIXES.has(t));
}

function nicknameTokens(raw: string): string[] {
  const out: string[] = [];
  for (const match of raw.matchAll(/["“]([^"”]+)["”]/gu)) {
    const first = rosterTokens(match[1])[0];
    if (first !== undefined) out.push(first);
  }
  return out;
}

type IndexedRosterMember = {
  readonly personId: string;
  readonly orgId: string;
  readonly start: string | null;
  readonly end: string | null;
  readonly district: string | null;
  readonly partyInitial: string | null;
  readonly family: readonly string[];
  readonly fullForms: readonly (readonly string[])[];
  readonly given: ReadonlySet<string>;
  readonly allTokens: ReadonlySet<string>;
};

function indexRosterMember(member: RosterMember): IndexedRosterMember {
  const nameTokens = rosterTokens(member.name);
  const familyTokens = rosterTokens(member.familyName);
  const family = familyTokens.length > 0 ? familyTokens : nameTokens.slice(-1);
  const fullForms: string[][] = [nameTokens];
  for (const other of member.otherNames ?? []) {
    const tokens = rosterTokens(other);
    if (tokens.length > 0) fullForms.push(tokens);
  }
  const given = new Set<string>();
  const givenFirst = rosterTokens(member.givenName)[0];
  if (givenFirst !== undefined) given.add(givenFirst);
  const nameFirst = nameTokens[0];
  if (nameFirst !== undefined) given.add(nameFirst);
  for (const nick of nicknameTokens([member.name, ...(member.otherNames ?? [])].join(' '))) {
    given.add(nick);
  }
  const allTokens = new Set<string>();
  for (const form of fullForms) {
    for (const token of form) allTokens.add(token);
  }
  const partyNorm = (member.party ?? '').trim().toLowerCase();
  return {
    personId: member.personId,
    orgId: member.orgId,
    start: member.start ?? null,
    end: member.end ?? null,
    district: member.district?.trim() || null,
    partyInitial: partyNorm === '' ? null : partyNorm.slice(0, 1),
    family,
    fullForms,
    given,
    allTokens,
  };
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function familyMatches(member: IndexedRosterMember, candidate: readonly string[]): boolean {
  if (candidate.length === 0 || member.family.length === 0) return false;
  if (member.family.join('') === candidate.join('')) return true;
  if (member.family.length > 1) {
    return (
      sameTokens(member.family.slice(-1), candidate) ||
      sameTokens(member.family.slice(0, 1), candidate)
    );
  }
  return false;
}

function givenMatches(member: IndexedRosterMember, candidate: readonly string[]): boolean {
  if (candidate.length === 0) return true;
  const first = candidate[0] ?? '';
  if (first.length === 1) {
    for (const g of member.given) {
      if (g.startsWith(first)) return true;
    }
    const familySet = new Set(member.family);
    for (const token of member.allTokens) {
      if (!familySet.has(token) && token.startsWith(first)) return true;
    }
    return false;
  }
  if (
    candidate.length === 1 &&
    first.length <= 3 &&
    member.fullForms.some((form) => form.join('').startsWith(first))
  ) {
    return true;
  }
  for (const g of member.given) {
    if (g.slice(0, 3) === first.slice(0, 3)) return true;
  }
  return member.allTokens.has(first);
}

function rosterServesOn(member: IndexedRosterMember, date: string): boolean {
  const start = boundary(member.start, false);
  const end = boundary(member.end, true);
  return (start === null || start <= date) && (end === null || date <= end);
}

/**
 * Links a name on a chamber's roll call to one person. The candidates are the people the dump
 * links that name to on that chamber, the state's alias entries, and (when provided) serving
 * roster members including newly sworn-in incoming legislators; only a candidate with a membership
 * of the chamber holding the vote date counts. One candidate links; none leaves the name
 * unmatched; two or more leave it ambiguous. No new person is made, and an option word is never a
 * name.
 */
export class NameIndex {
  readonly #dump = new Map<string, Set<string>>();
  readonly #alias = new Map<string, string>();
  readonly #memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly #rosterByOrg = new Map<string, IndexedRosterMember[]>();

  constructor(input: {
    readonly dumpLinks: readonly DumpNameLink[];
    readonly aliases: readonly AliasEntry[];
    /** Person id (`ocd-person/<uuid>`) to their memberships, as the dump extract gives them. */
    readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
    /** Serving and incoming roster members (e.g. January first-term legislators). */
    readonly roster?: readonly RosterMember[];
  }) {
    for (const link of input.dumpLinks) {
      const key = `${link.orgId}\u0000${compactName(link.name)}`;
      const set = this.#dump.get(key) ?? new Set<string>();
      set.add(link.personId);
      this.#dump.set(key, set);
    }
    for (const entry of input.aliases) {
      if (!entry.person.startsWith('openstates:')) continue;
      this.#alias.set(normaliseName(entry.source_name), entry.person.slice('openstates:'.length));
    }
    const mergedMemberships = new Map<string, RawMembership[]>();
    for (const [personId, list] of input.memberships.entries()) {
      mergedMemberships.set(personId, [...list]);
    }
    for (const member of input.roster ?? []) {
      const indexed = indexRosterMember(member);
      const byOrg = this.#rosterByOrg.get(member.orgId) ?? [];
      byOrg.push(indexed);
      this.#rosterByOrg.set(member.orgId, byOrg);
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
    const candidates = new Set(this.#dump.get(`${orgId}\u0000${compactName(clean)}`) ?? []);
    const alias = this.#alias.get(clean);
    if (alias !== undefined) candidates.add(alias);
    const serving = [...candidates].filter((person) =>
      servesOn(this.#memberships.get(person), orgId, date),
    );
    if (serving.length === 1) return { personId: serving[0] ?? '' };
    if (serving.length > 1) return { miss: 'ambiguous' };
    return this.#resolveRoster(orgId, clean, date, hint);
  }

  #resolveRoster(orgId: string, clean: string, date: string, hint?: NameResolveHint): NameMatch {
    const pool = (this.#rosterByOrg.get(orgId) ?? []).filter((m) => rosterServesOn(m, date));
    if (pool.length === 0) return { miss: 'unmatched' };

    const districtHint = hint?.district?.trim() || null;
    if (districtHint !== null) {
      const byDist = pool.filter((m) => m.district === districtHint);
      if (byDist.length === 1) return { personId: byDist[0]?.personId ?? '' };
    }

    const districtInName = /\((\d+)(?:st|nd|rd|th)?\)|\bDistrict (\d+)/u.exec(clean);
    const initialInName = /\(([A-Z])\)$/u.exec(clean);
    let base = clean.replace(/\([^)]*\)/gu, ' ').replace(/\s+of (?:the )?[A-Z].*$/u, '');
    while (ROSTER_TITLE_PREFIX.test(base)) {
      base = base.replace(ROSTER_TITLE_PREFIX, '');
    }
    const comma = base.indexOf(',');
    const commaParts =
      comma >= 0
        ? ([rosterTokens(base.slice(0, comma)), rosterTokens(base.slice(comma + 1))] as const)
        : null;
    const tokens = rosterTokens(base);
    if (tokens.length === 0) return { miss: 'unmatched' };

    const exactFull = pool.filter((m) => m.fullForms.some((form) => sameTokens(form, tokens)));
    if (exactFull.length === 1) return { personId: exactFull[0]?.personId ?? '' };

    const forms: [readonly string[], readonly string[]][] = [];
    if (commaParts !== null) {
      forms.push([commaParts[0], commaParts[1]]);
    } else {
      forms.push([tokens, []]);
      for (let i = 1; i < tokens.length; i += 1) {
        forms.push([tokens.slice(i), tokens.slice(0, i)]);
        forms.push([tokens.slice(0, i), tokens.slice(i)]);
      }
    }

    const partyHint = (hint?.party ?? '').trim().toLowerCase().slice(0, 1) || null;
    const districtDigits = districtInName?.[1] ?? districtInName?.[2] ?? null;
    const parenInitial = initialInName?.[1]?.toLowerCase() ?? null;
    let sawAmbiguous = false;

    for (const [fam, giv] of forms) {
      if (fam.length === 0) continue;
      let matched = pool.filter((m) => familyMatches(m, fam) && givenMatches(m, giv));
      if (matched.length > 1) {
        const exactFam = matched.filter((m) => m.family.join('') === fam.join(''));
        if (exactFam.length > 0) matched = exactFam;
      }
      if (matched.length > 1 && partyHint !== null) {
        const byParty = matched.filter((m) => m.partyInitial === partyHint);
        if (byParty.length > 0) matched = byParty;
      }
      if (matched.length > 1 && districtDigits !== null) {
        const byDist = matched.filter(
          (m) => (m.district ?? '').replace(/[A-Z]$/u, '') === districtDigits,
        );
        if (byDist.length > 0) matched = byDist;
      }
      if (matched.length > 1 && parenInitial !== null) {
        const byInit = matched.filter((m) => [...m.given].some((g) => g.startsWith(parenInitial)));
        if (byInit.length > 0) matched = byInit;
      }
      if (matched.length === 1) return { personId: matched[0]?.personId ?? '' };
      if (matched.length > 1) sawAmbiguous = true;
    }

    if (sawAmbiguous) return { miss: 'ambiguous' };

    if (tokens.length > 1) {
      const lastToken = tokens[tokens.length - 1] ?? '';
      const subset = pool.filter((m) =>
        m.fullForms.some((form) => {
          const formSet = new Set(form);
          return tokens.every((t) => formSet.has(t)) && form.join('').includes(lastToken);
        }),
      );
      if (subset.length === 1) return { personId: subset[0]?.personId ?? '' };
      if (subset.length > 1) return { miss: 'ambiguous' };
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
    if (off.length > 0) {
      bump(counts, 'tally_mismatch');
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
    });
  }
  return { rows, rollCalls, counts, reports };
}
