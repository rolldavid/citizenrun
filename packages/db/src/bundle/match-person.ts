import {
  middleConflict,
  nameKey,
  nicknameHit,
  normaliseRawName,
  parseName,
  suffixConflict,
} from '@citizenrun/shared';
import type { MatchCandidate, NicknamePairs, Suffix } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { personTakenDown } from '../sql/taken-down.ts';
import type { StagedFiling } from './match-staged.ts';

// L-filing-match-pool and the candidates of L-filing-match-decision: who in the filing office's
// jurisdiction the filing's name may be, with the database's similarities (L-trigram).

export type FilingName = {
  key: string;
  lastKey: string;
  firstKey: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: Suffix | null;
  nickname: string | null;
  rawName: string;
  party: string | null;
};

const SUFFIXES: ReadonlySet<string> = new Set<Suffix>(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi']);

/** A stored suffix as a Suffix of L-name-parse, or null when it is none of them. */
export function asSuffix(value: string | null): Suffix | null {
  return value !== null && SUFFIXES.has(value) ? (value as Suffix) : null;
}

/** The allow-listed name and party fields an unmatched_filings row keeps in `raw`. */
export type FilingNameRaw = {
  name: string;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  party: string | null;
};

/** The filing's name keys from the database (L-name-key-mirror: its key is canonical) and its parts. */
export async function filingName(db: Db | Tx, row: StagedFiling): Promise<FilingName> {
  return filingNameFromRaw(db, row.raw);
}

/** The same FilingName as filingName, from the allow-listed row an unmatched_filings record keeps. */
export async function filingNameFromRaw(db: Db | Tx, raw: FilingNameRaw): Promise<FilingName> {
  const first = raw.first_name;
  const last = raw.last_name;
  const [keys] = await db.execute<{
    key: string | null;
    last_key: string | null;
    first_key: string | null;
  }>(
    sql`select os_name_key(${first}::text, ${last}::text) as key,
               os_name_key(null, ${last}::text) as last_key,
               os_name_key(${first}::text, null) as first_key`,
    'objects',
  );
  return {
    // A missing part compares as the empty key, which is similar to nothing.
    key: keys?.key ?? '',
    lastKey: keys?.last_key ?? '',
    firstKey: keys?.first_key ?? '',
    first,
    middle: raw.middle_name,
    last,
    suffix: asSuffix(raw.suffix),
    nickname: parseName(raw.name).nickname,
    rawName: raw.name,
    party: raw.party,
  };
}

/** Every given_name_aliases pair as 'canonical|alias', admin pairs included. */
export async function loadNicknamePairs(db: Db | Tx): Promise<NicknamePairs> {
  const rows = await db.execute<{ canonical: string; alias: string }>(
    sql`select canonical, alias from given_name_aliases`,
    'objects',
  );
  return new Set(rows.map((r) => `${r.canonical}|${r.alias}`));
}

type PoolRow = {
  id: string;
  same_office: boolean;
  same_jurisdiction: boolean;
  name_sim: number | null;
  last_sim: number | null;
  first_sim: number | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  party: string | null;
};

function initialOf(key: string | null): string | null {
  return key === null ? null : key.charAt(0);
}

/** SQL: the office text in a filing key, also with its `filing:` prefix (L-filing-key); null for another key. */
function officeTextOf(key: SQL): SQL {
  return sql`substring(${key} from '^(?:filing:)?[^|]*[|][^|]*[|][^|]*[|](.*)[|][^|]*$')`;
}

/**
 * The pool of L-filing-match-pool as MatchCandidates, with aliases and split pairs read in one batch
 * each. `extraPersonIds` adds people outside the pool (E-ADM-56, D-493): each one not already
 * in it joins with its own seats and candidacies on the office and in the office's jurisdiction.
 */
export async function poolCandidates(
  db: Db | Tx,
  input: {
    officeId: string;
    name: FilingName;
    pairs: NicknamePairs;
    /** The filing's own key, whose office text tells whether someone kept out ran for the same office. */
    filingKey?: string;
    extraPersonIds?: readonly string[];
  },
): Promise<readonly MatchCandidate[]> {
  const { officeId, name, pairs } = input;
  const ownKey = input.filingKey ?? null;
  const poolRows = await db.execute<Omit<PoolRow, 'same_jurisdiction'>>(
    // Someone a takedown keeps out is still known here, so that a filing of theirs makes nobody new.
    // A revert may have deleted the candidacies that say where they ran: `kept_out` then knows them by
    // the state and the office of the filings that made them, or those merged into them, or else by
    // the whole name.
    sql`-- L-filing-match-pool
        with recursive j as (select jurisdiction_id, state from offices where id = ${officeId}::uuid),
        theirs (id, key, person_id) as (
          select p.id, p.source_key, p.id
          from suppressions x
          join people p on p.source_key = x.target_key
          where x.target_table = 'people' and x.field = '*' and p.merged_into is null
          union
          select m.id, m.source_key, t.person_id
          from theirs t
          join person_merges g on g.to_person_id = t.id and g.kind = 'merge'
          join people m on m.id = g.from_person_id
          where m.merged_into is not null
        ),
        kept_out as (
          select t.person_id,
                 coalesce(bool_or(t.of_state and ${officeTextOf(sql`t.key`)}
                         = ${officeTextOf(sql`${ownKey}::text`)}), false) as same_office
          from (select person_id, key,
                       starts_with(key, 'filing:' || (select state from j) || '|') as of_state
                from theirs) t
          join people p on p.id = t.person_id
          group by t.person_id, p.name_key
          having bool_or(t.of_state) or p.name_key = ${name.key}::text
        ),
        pool as (
          select c.person_id, (e.office_id = ${officeId}::uuid) as same_office
          from candidacies c
          join elections e on e.id = c.election_id
          join offices o on o.id = e.office_id
          where o.jurisdiction_id = (select jurisdiction_id from j)
          union all
          select oh.person_id, (oh.office_id = ${officeId}::uuid)
          from officeholders oh
          join offices o on o.id = oh.office_id
          where o.jurisdiction_id = (select jurisdiction_id from j)
          union all
          select person_id, same_office from kept_out
        )
        select p.id, bool_or(pool.same_office) as same_office,
               similarity(p.name_key, ${name.key}::text) as name_sim,
               similarity(os_name_key(null, p.last_name), ${name.lastKey}::text) as last_sim,
               similarity(os_name_key(p.first_name, null), ${name.firstKey}::text) as first_sim,
               p.first_name, p.middle_name, p.last_name, p.suffix, p.party
        from pool
        join people p on p.id = pool.person_id
        where p.merged_into is null
          and (p.retired_at is null or ${personTakenDown(sql`p.id`)})
        group by p.id
        order by p.id
        -- index: offices_jurisdiction, elections_contest_key, candidacies_election, officeholders_office,
        -- suppressions_target_key, people_source_key_key, person_merges_to`,
    'objects',
  );
  const pool: PoolRow[] = poolRows.map((p) => ({ ...p, same_jurisdiction: true }));
  const inPool = new Set(pool.map((p) => p.id));
  const extraIds = [...new Set(input.extraPersonIds ?? [])].filter((id) => !inPool.has(id));
  if (extraIds.length > 0) {
    pool.push(...(await extraRows(db, { officeId, name, ids: extraIds })));
    pool.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }
  if (pool.length === 0) {
    return [];
  }
  const ids = pool.map((p) => p.id);
  // index: person_aliases primary key (person_id, alias)
  const aliases = await db.execute<{ person_id: string; alias: string }>(
    sql`select person_id, alias from person_aliases where person_id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  // index: person_merges_from
  const splits = await db.execute<{ from_person_id: string; aliases: unknown }>(
    sql`select from_person_id, moved -> 'aliases' as aliases from person_merges
        where kind = 'split' and from_person_id = any(${sql.param(ids)}::uuid[])`,
    'objects',
  );
  const filingKey = nameKey(name.first, name.last);
  const aliasHits = new Set<string>();
  for (const a of aliases) {
    const parts = parseName(a.alias);
    const key = nameKey(parts.first, parts.last);
    if (key !== null && key === filingKey) {
      aliasHits.add(a.person_id);
    }
  }
  const rawName = normaliseRawName(name.rawName).toLowerCase();
  const splitAway = new Set<string>();
  for (const s of splits) {
    const moved = Array.isArray(s.aliases) ? (s.aliases as unknown[]) : [];
    if (
      moved.some(
        (alias) => typeof alias === 'string' && normaliseRawName(alias).toLowerCase() === rawName,
      )
    ) {
      splitAway.add(s.from_person_id);
    }
  }
  const filingLast = nameKey(null, name.last);
  const filingFirstInitial = initialOf(nameKey(name.first, null));
  return pool.map((p): MatchCandidate => {
    const personLast = nameKey(null, p.last_name);
    const personFirstInitial = initialOf(nameKey(p.first_name, null));
    return {
      personId: p.id,
      sameOffice: p.same_office,
      sameJurisdiction: p.same_jurisdiction,
      nameSim: p.name_sim ?? 0,
      lastSim: p.last_sim ?? 0,
      firstSim: p.first_sim ?? 0,
      sameLast: filingLast !== null && filingLast === personLast,
      sameFirstInitial: filingFirstInitial !== null && filingFirstInitial === personFirstInitial,
      nicknameHit: nicknameHit(name.first, p.first_name, name.nickname, null, pairs),
      suffixConflict: suffixConflict(name.suffix, asSuffix(p.suffix)),
      middleConflict: middleConflict(name.middle, p.middle_name),
      aliasHit: aliasHits.has(p.id),
      partyMatch: name.party !== null && p.party !== null ? name.party === p.party : null,
      notSamePerson: splitAway.has(p.id),
    };
  });
}

/** People outside the pool, with L-filing-match-pool's columns read for each one alone. */
async function extraRows(
  db: Db | Tx,
  input: { officeId: string; name: FilingName; ids: readonly string[] },
): Promise<PoolRow[]> {
  const { officeId, name, ids } = input;
  return db.execute<PoolRow>(
    sql`with j as (select jurisdiction_id from offices where id = ${officeId}::uuid)
        select p.id,
               (exists (select 1 from candidacies c
                        join elections e on e.id = c.election_id
                        where c.person_id = p.id and e.office_id = ${officeId}::uuid)
                or exists (select 1 from officeholders oh
                           where oh.person_id = p.id and oh.office_id = ${officeId}::uuid))
                 as same_office,
               (exists (select 1 from candidacies c
                        join elections e on e.id = c.election_id
                        join offices o on o.id = e.office_id
                        where c.person_id = p.id
                          and o.jurisdiction_id = (select jurisdiction_id from j))
                or exists (select 1 from officeholders oh
                           join offices o on o.id = oh.office_id
                           where oh.person_id = p.id
                             and o.jurisdiction_id = (select jurisdiction_id from j)))
                 as same_jurisdiction,
               similarity(p.name_key, ${name.key}::text) as name_sim,
               similarity(os_name_key(null, p.last_name), ${name.lastKey}::text) as last_sim,
               similarity(os_name_key(p.first_name, null), ${name.firstKey}::text) as first_sim,
               p.first_name, p.middle_name, p.last_name, p.suffix, p.party
        from people p
        where p.id = any(${sql.param(ids)}::uuid[])
        order by p.id
        -- index: people primary key, candidacies_person_election_key, elections primary key, officeholders_person`,
    'objects',
  );
}
