// Alias candidates for the unlinked member-vote names of one chamber (DATA-records-aliases). Each
// distinct name, as the alias step matches it, gets an outcome and its candidates: a member the
// source itself links under the same spelling, or a member whose name tokens match. Only a name
// with exactly one candidate who served on every date of its rows, and no other member of the same
// family name serving then, is proposed; every other doubt is left unresolved. Pure.
import { normaliseVoterName } from './openstates.ts';

export type NameTokens = {
  readonly family: string | null;
  readonly given: string | null;
  readonly initials: readonly string[];
};

export type AliasCandidate = {
  readonly person: string;
  readonly basis: readonly ('source_linked' | 'name_match')[];
  readonly sourceLinkedRows: number;
};

export type AliasRow = {
  readonly body: string;
  readonly sourceName: string;
  readonly rows: number;
  readonly firstDate: string;
  readonly lastDate: string;
  readonly outcome: 'proposed' | 'ambiguous' | 'no_candidate' | 'outside_service';
  readonly candidates: readonly AliasCandidate[];
  /** The name's first three rows by date, for the checks against the chamber's own record. */
  readonly examples: readonly {
    readonly voteId: string;
    readonly date: string;
    readonly sourceUrl: string | null;
  }[];
};

export type AliasMember = {
  readonly person: string;
  readonly name: string | null;
  readonly givenName: string | null;
  readonly familyName: string | null;
  readonly service: readonly { readonly from: string | null; readonly to: string | null }[];
};

const SUFFIXES: ReadonlySet<string> = new Set(['jr', 'sr', 'ii', 'iii', 'iv']);
const EXAMPLES = 3;

/** For comparison only: NFKD, combining marks removed, lower case, whitespace collapsed. */
function fold(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/gu, ' ').trim();
}

/** Tokens split at whitespace and `.`, suffixes dropped. */
function tokens(value: string): string[] {
  return value.split(/[\s.,]+/u).filter((token) => token !== '' && !SUFFIXES.has(token));
}

const isInitial = (token: string): boolean => Array.from(token).length === 1;

/**
 * A name's family name, given name and initials, folded. With a comma: the family is every token
 * before the first comma; after it a one-letter token is an initial and the first longer token the
 * given name. Without: one token is the family; a last token of one letter is an initial after the
 * family; otherwise the last token is the family and the first the given name.
 */
export function nameTokens(name: string): NameTokens {
  const folded = fold(name);
  const comma = folded.indexOf(',');
  if (comma !== -1) {
    const family = tokens(folded.slice(0, comma)).join(' ');
    const after = tokens(folded.slice(comma + 1));
    return {
      family: family === '' ? null : family,
      given: after.find((token) => !isInitial(token)) ?? null,
      initials: after.filter(isInitial),
    };
  }
  const all = tokens(folded);
  const last = all.at(-1);
  if (last === undefined) return { family: null, given: null, initials: [] };
  if (all.length === 1) return { family: last, given: null, initials: [] };
  if (isInitial(last)) {
    return { family: all.slice(0, -1).join(' '), given: null, initials: [last] };
  }
  return { family: last, given: all[0] ?? null, initials: [] };
}

/** A member's tokens: the dump's family and given names when it has them, else their name's. */
function memberTokens(member: AliasMember): NameTokens {
  const family = member.familyName === null ? '' : tokens(fold(member.familyName)).join(' ');
  if (family !== '') {
    const given = member.givenName === null ? null : (tokens(fold(member.givenName)).at(0) ?? null);
    return { family, given, initials: [] };
  }
  return nameTokens(member.name ?? '');
}

// In "Family, Given M." the trailing letter is not the first initial. Compare the full
// given name for proposals only. Keep the original spelling for grouping and alias review.
function comparisonTokens(source: string): NameTokens {
  const name = nameTokens(source);
  if (name.given === null || name.initials.length !== 1) return name;
  const after = tokens(fold(source.slice(source.indexOf(',') + 1)));
  return after.length === 2 && after[0] === name.given && /^\p{L}$/u.test(after[1] ?? '')
    ? { ...name, initials: [] }
    : name;
}

function nameMatch(name: NameTokens, member: NameTokens): boolean {
  if (name.family === null || member.family !== name.family) return false;
  if (name.given !== null && member.given !== name.given) return false;
  const initial = name.initials[0];
  return initial === undefined || (member.given?.startsWith(initial) ?? false);
}

function contains(
  service: { readonly from: string | null; readonly to: string | null },
  date: string,
): boolean {
  return (
    (service.from === null || service.from <= date) && (service.to === null || date <= service.to)
  );
}

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type Unlinked = {
  readonly voterName: string;
  readonly date: string;
  readonly voteId: string;
  readonly sourceUrl: string | null;
};

/**
 * One row per distinct `normaliseVoterName` value of the chamber's unlinked rows, sorted by rows
 * descending, then the source name by byte order.
 */
export function aliasCandidates(input: {
  body: string;
  /** The chamber's unlinked, non-artefact rows in the window, with each vote's first vote-source URL. */
  unlinked: readonly Unlinked[];
  /** The chamber's id-linked rows in the window, with their names. */
  linked: readonly { voterName: string; person: string; date: string }[];
  /** Chamber memberships in the dump. */
  members: readonly AliasMember[];
}): AliasRow[] {
  const groups = new Map<string, Unlinked[]>();
  for (const row of input.unlinked) {
    const key = normaliseVoterName(row.voterName);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const linkedBy = new Map<string, Map<string, number>>();
  for (const row of input.linked) {
    const key = normaliseVoterName(row.voterName);
    const people = linkedBy.get(key) ?? new Map<string, number>();
    people.set(row.person, (people.get(row.person) ?? 0) + 1);
    linkedBy.set(key, people);
  }
  const members = input.members.map((member) => ({ member, tokens: memberTokens(member) }));

  const out: AliasRow[] = [];
  for (const [key, list] of groups) {
    const rows = [...list].sort(
      (a, b) => byteOrder(a.date, b.date) || byteOrder(a.voteId, b.voteId),
    );
    const dates = rows.map((row) => row.date);
    const name = comparisonTokens(key);
    const found = new Map<string, { sourceLinked: number; nameMatch: boolean }>();
    for (const [person, count] of linkedBy.get(key) ?? []) {
      found.set(person, { sourceLinked: count, nameMatch: false });
    }
    for (const { member, tokens: memberName } of members) {
      if (!nameMatch(name, memberName)) continue;
      const entry = found.get(member.person) ?? { sourceLinked: 0, nameMatch: false };
      found.set(member.person, { ...entry, nameMatch: true });
    }
    const candidates: AliasCandidate[] = [...found]
      .sort((a, b) => byteOrder(a[0], b[0]))
      .map(([person, entry]) => ({
        person,
        basis: [
          ...(entry.sourceLinked > 0 ? (['source_linked'] as const) : []),
          ...(entry.nameMatch ? (['name_match'] as const) : []),
        ],
        sourceLinkedRows: entry.sourceLinked,
      }));

    let outcome: AliasRow['outcome'];
    const [only] = candidates;
    if (only === undefined) {
      outcome = 'no_candidate';
    } else if (candidates.length > 1) {
      outcome = 'ambiguous';
    } else {
      const own = members.find(({ member }) => member.person === only.person);
      const families = new Set(
        [name.family, own?.tokens.family ?? null].filter((f): f is string => f !== null),
      );
      const otherServing = members.some(
        ({ member, tokens: memberName }) =>
          member.person !== only.person &&
          memberName.family !== null &&
          families.has(memberName.family) &&
          member.service.some((window) => dates.some((date) => contains(window, date))),
      );
      if (otherServing) {
        outcome = 'ambiguous';
      } else if (
        own === undefined ||
        !own.member.service.some((window) => dates.every((date) => contains(window, date)))
      ) {
        outcome = 'outside_service';
      } else {
        outcome = 'proposed';
      }
    }
    out.push({
      body: input.body,
      sourceName: rows[0]?.voterName ?? key,
      rows: rows.length,
      firstDate: dates[0] ?? '',
      lastDate: dates.at(-1) ?? '',
      outcome,
      candidates,
      examples: rows
        .slice(0, EXAMPLES)
        .map((row) => ({ voteId: row.voteId, date: row.date, sourceUrl: row.sourceUrl })),
    });
  }
  return out.sort((a, b) => b.rows - a.rows || byteOrder(a.sourceName, b.sourceName));
}
