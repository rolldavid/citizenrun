// The people of a local body (PIPE-records-legistar step 3; DATA-records-aliases): a member's vote
// reaches a person only through the state's alias table, and only for a person the body allows
// (its current holders and the persons of reviewed earlier-office links to it). Every unlinked
// name is proposed for review with its candidates; an unlinked name produces no row.
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files.ts';
import { localOption } from '../sources/legistar-model.ts';
import { printedNameParts } from './minutes-people.ts';
import { cutChars } from './openstates-build.ts';
import { nameTokens } from './prior-office.ts';
import { PersonMatchProposalRowSchema, RecordsMemberVoteRowSchema } from './rows.ts';
import type { LocalSourceVoteRow, PersonMatchProposalRow } from './rows.ts';
import type { z } from 'zod';

export type MemberVoteRow = z.infer<typeof RecordsMemberVoteRowSchema>;

/** A current holder of the local body eligible for unique-surname linking. */
export type LocalVoteHolder = {
  readonly person: string;
  readonly name: string | null;
  readonly lastName?: string | null;
  readonly since?: string | null;
};

const CANDIDATES_MAX = 10;
const SHARED_TOKENS_MAX = 10;
const TOKEN_MAX = 40;
const SOURCE_NAME_MAX = 200;

const HOLDER_TITLE_WORDS: ReadonlySet<string> = new Set([
  'MR',
  'MRS',
  'MS',
  'MISS',
  'DR',
  'HON',
  'HONORABLE',
  'MAYOR',
  'VICE',
  'DEPUTY',
  'PRO',
  'TEM',
  'TEMPORE',
  'CHAIR',
  'CHAIRMAN',
  'CHAIRWOMAN',
  'CHAIRPERSON',
  'PRESIDENT',
  'COUNCILMEMBER',
  'COUNCILMAN',
  'COUNCILWOMAN',
  'COUNCILOR',
  'COUNCILLOR',
  'COUNCIL',
  'MEMBER',
  'MEMBERS',
  'ALDERMAN',
  'ALDERWOMAN',
  'ALDERPERSON',
  'ALDER',
  'COMMISSIONER',
  'SUPERVISOR',
  'TRUSTEE',
  'DIRECTOR',
  'BOARDMEMBER',
  'BOARD',
  'SELECTMAN',
  'SELECTWOMAN',
  'SELECTPERSON',
  'CLERK',
  'TREASURER',
  'SECRETARY',
  'JUDGE',
  'SQUIRE',
  'JR',
  'SR',
  'II',
  'III',
  'IV',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

/** Removes quoted, bracketed, or parenthesised nicknames before comparing names. */
export function stripNicknames(name: string): string {
  return name
    .replace(/"[^"]*"/gu, ' ')
    .replace(/“[^”]*”/gu, ' ')
    .replace(/\[[^\]]*\]/gu, ' ')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/(?<=^|\s)'[^']*'(?=\s|$)/gu, ' ')
    .replace(/(?<=^|\s)‘[^’]*’(?=\s|$)/gu, ' ');
}

function alphaTokens(name: string): string[] {
  return stripNicknames(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z ]/g, ' ')
    .split(' ')
    .filter((token) => token !== '');
}

type ParsedHolder = {
  readonly person: string;
  readonly given: readonly string[];
  readonly family: string;
  readonly since: string | null;
};

function parseHolderParts(holder: LocalVoteHolder): ParsedHolder | null {
  const whole =
    holder.name === null
      ? []
      : alphaTokens(holder.name).filter((token) => !HOLDER_TITLE_WORDS.has(token));
  const lastTokens =
    holder.lastName === null || holder.lastName === undefined ? [] : alphaTokens(holder.lastName);
  const family = lastTokens.at(-1) ?? whole.at(-1);
  if (family === undefined || family.length < 2) return null;
  return {
    person: holder.person,
    given: whole.filter((token) => token !== family),
    family,
    since: holder.since ?? null,
  };
}

/** Every printed given name or initial agrees with one of the holder's given names. */
function givenNameAgrees(printed: readonly string[], holderGiven: readonly string[]): boolean {
  return printed.every((token) =>
    token.length === 1
      ? holderGiven.some((given) => given.startsWith(token))
      : holderGiven.some(
          (given) => given === token || (given.length === 1 && token.startsWith(given)),
        ),
  );
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function holderActiveAt(
  holder: ParsedHolder,
  voteDate: string | null,
  today: string | undefined,
): boolean {
  if (voteDate === null || today === undefined) return true;
  if (holder.since !== null) return holder.since <= voteDate;
  return voteDate >= addDays(today, -365) && voteDate <= today;
}

/**
 * Resolves a voter name against current holders of the body:
 * - `'unique_surname'` (default): accepts when exactly one eligible current holder shares the
 *   family name and every printed given name or initial agrees; when multiple holders share the
 *   family name, requires a full printed given name identifying one agreeing holder.
 * - `'strict_full_first_name'`: requires a full printed given name (`length > 1`) agreeing with
 *   a holder's full given name, holds surname-only or initial-only names, and holds any surname
 *   shared by two or more holders of the council.
 */
function matchCurrentHolder(
  rawName: string,
  holders: readonly ParsedHolder[],
  voteDate: string | null,
  today: string | undefined,
  mode: 'unique_surname' | 'strict_full_first_name' = 'unique_surname',
): string | null {
  if (holders.length === 0) return null;
  const printed = printedNameParts(stripNicknames(rawName));
  if (printed === null) return null;

  if (mode === 'strict_full_first_name') {
    const fullGiven = printed.given.filter((token) => token.length > 1);
    if (fullGiven.length === 0) return null;
    const allWithFamily = new Set<string>();
    const activeWithFamily = new Map<string, ParsedHolder>();
    for (const holder of holders) {
      if (holder.family !== printed.family) continue;
      allWithFamily.add(holder.person);
      if (holderActiveAt(holder, voteDate, today)) {
        activeWithFamily.set(holder.person, holder);
      }
    }
    // Hold any surname shared by two or more people on the council.
    if (allWithFamily.size !== 1 || activeWithFamily.size !== 1) return null;
    const [sole] = [...activeWithFamily.values()];
    if (sole === undefined) return null;
    const fullMatches = fullGiven.every((token) => sole.given.includes(token));
    return fullMatches && givenNameAgrees(printed.given, sole.given) ? sole.person : null;
  }

  const byFamily = new Map<string, ParsedHolder>();
  for (const holder of holders) {
    if (holder.family !== printed.family) continue;
    if (!holderActiveAt(holder, voteDate, today)) continue;
    byFamily.set(holder.person, holder);
  }
  if (byFamily.size === 0) return null;

  if (byFamily.size === 1) {
    const [sole] = [...byFamily.values()];
    if (sole === undefined) return null;
    return givenNameAgrees(printed.given, sole.given) ? sole.person : null;
  }

  // Shared family name: require at least one full given name token and a single agreeing holder.
  if (!printed.given.some((token) => token.length > 1)) return null;
  const agreeing = [...byFamily.values()].filter((holder) =>
    givenNameAgrees(printed.given, holder.given),
  );
  return agreeing.length === 1 ? (agreeing[0]?.person ?? null) : null;
}

/**
 * The member votes of a local body: a vote row links first through the state's alias table (when
 * `source_name` equals `aliasNameKey(vote.person_name)` and that person is in `allowed`; an alias
 * whose person is outside `allowed` is refused as `alias_not_in_body`), or automatically when
 * exactly one eligible current holder of the body has the same family name and an agreeing given
 * name (refusing ambiguous ties). A second row of one person on one roll call is dropped
 * (`duplicate_person_row`). A row whose item is not a kept roll call gives nothing.
 * `linkedNames` maps each linked name (`aliasNameKey`) to its person.
 */
export function linkLocalVotes(input: {
  bodyKey: string;
  votes: readonly LocalSourceVoteRow[];
  rollCallKeyOf: (itemId: string) => string | null;
  aliases: RecordsAliasesFile | null;
  allowed: ReadonlySet<string>;
  holders?: readonly LocalVoteHolder[];
  voteDateOf?: (itemId: string) => string | null;
  today?: string;
  matchMode?: 'unique_surname' | 'strict_full_first_name';
}): {
  memberVotes: MemberVoteRow[];
  linkedNames: ReadonlyMap<string, string>;
  counts: Readonly<Record<string, number>>;
} {
  const counts: Record<string, number> = {};
  const aliasOf = new Map<string, string>();
  for (const entry of input.aliases ?? []) {
    aliasOf.set(aliasNameKey(entry.source_name), entry.person);
  }
  const parsedHolders: ParsedHolder[] = [];
  for (const holder of input.holders ?? []) {
    if (!input.allowed.has(holder.person)) continue;
    const parts = parseHolderParts(holder);
    if (parts !== null) parsedHolders.push(parts);
  }

  const linked = new Map<string, string>();
  const linkedByUniqueSurname = new Set<string>();
  const notInBody = new Set<string>();
  const unlinked = new Set<string>();
  const rows = new Map<string, MemberVoteRow>();
  for (const vote of input.votes) {
    const rollCallKey = input.rollCallKeyOf(vote.item_id);
    const option = localOption(vote.value);
    if (rollCallKey === null || option === null) continue;
    const name = aliasNameKey(vote.person_name);
    const aliasPerson = aliasOf.get(name);
    let person: string | null = null;
    if (aliasPerson !== undefined) {
      if (!input.allowed.has(aliasPerson)) {
        notInBody.add(name);
        continue;
      }
      person = aliasPerson;
    } else {
      const voteDate = input.voteDateOf?.(vote.item_id) ?? null;
      person = matchCurrentHolder(
        vote.person_name,
        parsedHolders,
        voteDate,
        input.today,
        input.matchMode ?? 'unique_surname',
      );
      if (person !== null) {
        linkedByUniqueSurname.add(name);
      }
    }
    if (person === null) {
      unlinked.add(name);
      continue;
    }
    linked.set(name, person);
    unlinked.delete(name);
    const key = `${rollCallKey}|${person}`;
    if (rows.has(key)) {
      bump(counts, 'duplicate_person_row');
      continue;
    }
    rows.set(
      key,
      RecordsMemberVoteRowSchema.parse({
        source_key: key,
        roll_call_key: rollCallKey,
        person_key: person,
        option,
      }),
    );
  }
  bump(counts, 'names_linked', linked.size);
  if (linkedByUniqueSurname.size > 0) {
    bump(counts, 'names_linked_unique_surname', linkedByUniqueSurname.size);
  }
  bump(counts, 'names_unlinked', unlinked.size + notInBody.size);
  bump(counts, 'alias_not_in_body', notInBody.size);
  bump(counts, 'member_votes', rows.size);
  return {
    memberVotes: [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    linkedNames: linked,
    counts,
  };
}

/** Both have two tokens or more, one set holds the other, and the last tokens are equal. */
function tokensAgree(a: readonly string[], b: readonly string[]): boolean {
  if (a.length < 2 || b.length < 2 || a.at(-1) !== b.at(-1)) {
    return false;
  }
  const setA = new Set(a);
  const setB = new Set(b);
  return [...setA].every((token) => setB.has(token)) || [...setB].every((token) => setA.has(token));
}

function sharedTokens(a: readonly string[], b: readonly string[]): string[] {
  const setB = new Set(b);
  return [...new Set(a)]
    .filter((token) => setB.has(token) && token.length <= TOKEN_MAX)
    .sort(byteOrder)
    .slice(0, SHARED_TOKENS_MAX);
}

/**
 * The person-match queue of a local body: each unlinked name with at least one vote row, with
 * the body's current holders whose names meet the earlier-office token rule (`nameTokens`: two
 * tokens or more each, one set holding the other, the last tokens equal), at most 10, sorted by
 * person key. A name with no candidate is still listed. Rows sorted by name.
 */
export function proposeLocalMatches(input: {
  bodyKey: string;
  unlinked: readonly {
    name: string;
    personId: string | null;
    votes: number;
    service: { from: string | null; to: string | null };
  }[];
  holders: readonly { person: string; office: string; name: string | null }[];
}): PersonMatchProposalRow[] {
  const holders = input.holders
    .filter((holder) => holder.name !== null)
    .map((holder) => ({ ...holder, tokens: nameTokens(stripNicknames(holder.name ?? '')) }));
  return input.unlinked
    .filter((entry) => entry.votes > 0)
    .map((entry) => {
      const tokens = nameTokens(stripNicknames(entry.name));
      const seen = new Set<string>();
      const candidates = holders
        .filter((holder) => tokensAgree(tokens, holder.tokens))
        .map((holder) => ({
          person: holder.person,
          office: holder.office,
          shared_tokens: sharedTokens(tokens, holder.tokens),
        }))
        .filter((candidate) => {
          const key = `${candidate.person}\n${candidate.office}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .sort((a, b) => byteOrder(a.person, b.person) || byteOrder(a.office, b.office))
        .slice(0, CANDIDATES_MAX);
      return PersonMatchProposalRowSchema.parse({
        body_key: input.bodyKey,
        source_name: cutChars(entry.name, SOURCE_NAME_MAX),
        source_person_id: entry.personId === null ? null : cutChars(entry.personId, 40),
        service: entry.service,
        votes: entry.votes,
        candidates,
      });
    })
    .sort((a, b) => byteOrder(a.source_name, b.source_name));
}
