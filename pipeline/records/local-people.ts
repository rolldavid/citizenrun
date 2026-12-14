// The people of a local body (PIPE-records-legistar step 3; DATA-records-aliases): a member's vote
// reaches a person only through the state's alias table, and only for a person the body allows
// (its current holders and the persons of reviewed earlier-office links to it). Every unlinked
// name is proposed for review with its candidates; an unlinked name produces no row.
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { RecordsAliasesFile } from '../lib/data-files.ts';
import { localOption } from '../sources/legistar-model.ts';
import { cutChars } from './openstates-build.ts';
import { nameTokens } from './prior-office.ts';
import { PersonMatchProposalRowSchema, RecordsMemberVoteRowSchema } from './rows.ts';
import type { LocalSourceVoteRow, PersonMatchProposalRow } from './rows.ts';
import type { z } from 'zod';

export type MemberVoteRow = z.infer<typeof RecordsMemberVoteRowSchema>;

const CANDIDATES_MAX = 10;
const SHARED_TOKENS_MAX = 10;
const TOKEN_MAX = 40;
const SOURCE_NAME_MAX = 200;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

/**
 * The member votes of a local body: a vote row links when the alias table has an entry whose
 * `source_name` equals the row's name after trimming and collapsing spaces only (case and accents
 * kept; `aliasNameKey`) and that entry's person is in `allowed`; an alias whose person is not is
 * not used (`alias_not_in_body`, per name). A second row of one person on one roll call is
 * dropped (`duplicate_person_row`). A row whose item is not a kept roll call gives nothing.
 * `linkedNames` maps each linked name (`aliasNameKey`) to its person.
 */
export function linkLocalVotes(input: {
  bodyKey: string;
  votes: readonly LocalSourceVoteRow[];
  rollCallKeyOf: (itemId: string) => string | null;
  aliases: RecordsAliasesFile | null;
  allowed: ReadonlySet<string>;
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
  const linked = new Map<string, string>();
  const notInBody = new Set<string>();
  const unlinked = new Set<string>();
  const rows = new Map<string, MemberVoteRow>();
  for (const vote of input.votes) {
    const rollCallKey = input.rollCallKeyOf(vote.item_id);
    const option = localOption(vote.value);
    if (rollCallKey === null || option === null) continue;
    const name = aliasNameKey(vote.person_name);
    const person = aliasOf.get(name);
    if (person === undefined) {
      unlinked.add(name);
      continue;
    }
    if (!input.allowed.has(person)) {
      notInBody.add(name);
      continue;
    }
    linked.set(name, person);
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
    .map((holder) => ({ ...holder, tokens: nameTokens(holder.name ?? '') }));
  return input.unlinked
    .filter((entry) => entry.votes > 0)
    .map((entry) => {
      const tokens = nameTokens(entry.name);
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
