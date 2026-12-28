import { newId, pairDoubt } from '@citizenrun/shared';
import type { PairDoubt, PairProof, PairSeat } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { AUTOMATIC_ADMIN_ID, recordSystemAdminAction } from '../admin-actions.ts';
import type { Db, Tx } from '../client.ts';
import { loadNicknamePairs } from './match-person.ts';
import { clearSuppressed } from './suppressions.ts';
import { applyTakedowns } from './takedown.ts';

// The pairs of keys an edition says are one person (T-person_merges, B-person_merges, D-1167). The page
// of the key that goes forwards to the page of the key that stays (people.merged_into), and what hangs
// on it moves there. A pair is taken only with a proof and when nothing speaks against it; every other
// one is counted and leaves both people as they are. A person is part of one join at most. The record
// of a join says what it moved and goes when the join is undone: a record is a join that stands.

/** How many pages one load may join or part before a person looks at it. */
export const JOINED_PEOPLE_MAX = 500;

/**
 * Why a pair is not taken. `chain`: one of the two is joined to somebody already, or stands in another
 * pair. `taken_back`: the two were joined once and parted. `unknown_person`: a key of nobody who stands.
 * `still_listed`: the edition has the first as a person of its own. `gone`: the first went with an
 * earlier edition, and its seats with it, so nothing is left to compare. `decided`: a takedown, a
 * removal, a claim or a correction of either page. `no_page`: the second is on a roster only. `race`:
 * both stand in one contest. The rest are of the two records themselves (pairDoubt).
 */
export type JoinRefusal =
  | PairDoubt
  | 'chain'
  | 'taken_back'
  | 'unknown_person'
  | 'still_listed'
  | 'gone'
  | 'decided'
  | 'no_page'
  | 'race';

export type JoinPlan = {
  /** The people to join, by id. */
  readonly joins: readonly { readonly from: string; readonly to: string }[];
  /** How many pairs were refused, by reason. */
  readonly refused: Readonly<Record<string, number>>;
};

const uuids = (ids: Iterable<string>): SQL => sql`${sql.param([...ids])}::uuid[]`;
const texts = (keys: Iterable<string>): SQL => sql`${sql.param([...keys])}::text[]`;

type Pair = {
  old_key: string;
  new_key: string;
  proof: PairProof | null;
  former_surname: string | null;
};

/** One person of the pairs, as they will stand once the edition is written. */
type Person = {
  id: string;
  key: string;
  name: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: string | null;
  merged_into: string | null;
  /** Somebody else's page forwards to this one. */
  joined: boolean;
  staged: boolean;
  live: boolean;
  /** Live, and not only for as long as an edition has them. */
  stands: boolean;
  roster_only: boolean;
  decided: boolean;
};

/**
 * SQL: true when somebody decided something about the page of the person `p`: a takedown or a removal of
 * the page, a part of it, a seat or a candidacy, a request for one that is open, a claim, or an admin's
 * correction.
 */
const DECIDED = sql`(p.claimed_by is not null or p.overrides <> '{}'::jsonb
  or p.origin ->> 'created_by' = 'admin'
  or exists (select 1 from claims c where c.person_id = p.id and c.status in ('pending', 'approved'))
  or exists (select 1 from candidacies c where c.person_id = p.id and c.overrides <> '{}'::jsonb)
  or exists (select 1 from removal_requests q where q.status <> 'rejected'
               and ((q.target_type = 'person' and q.target_id = p.id)
                    or (q.target_type = 'candidacy'
                        and q.target_id in (select c.id from candidacies c where c.person_id = p.id)))))`;

/** Reads the people of `keys`: from the edition when it has them, else as they are live. */
async function readPeople(
  db: Db | Tx,
  bundleId: string,
  keys: readonly string[],
  peopleStaged: boolean,
): Promise<Map<string, Person>> {
  // A person an edition made goes with the edition that lacks them; any other stands.
  const stands = peopleStaged
    ? sql`p.retired_at is null and coalesce(p.origin ->> 'created_by', '') <> 'bundle'`
    : sql`p.retired_at is null`;
  const column = (name: string): SQL =>
    sql`case when s.id is null then p.${sql.identifier(name)} else s.data ->> ${name}::text end`;
  // index: people_source_key_key; bundle_rows_key; claims_person; candidacies_person_election_key
  // (prefix); suppressions_target_key; no index for people.merged_into and removal_requests: one read
  // of each for a file of pairs
  const rows = await db.execute<Person>(
    sql`with joined as materialized (
          select distinct merged_into as id from people where merged_into is not null)
        select coalesce(p.id, s.id) as id, w.key, coalesce(s.data ->> 'name', p.name) as name,
               ${column('first_name')} as first, ${column('middle_name')} as middle,
               ${column('last_name')} as last, ${column('suffix')} as suffix,
               p.merged_into, exists (select 1 from joined j where j.id = p.id) as joined,
               s.id is not null as staged,
               p.id is not null and p.retired_at is null as live,
               coalesce(${stands}, false) as stands,
               coalesce((s.data ->> 'roster_only')::boolean, p.roster_only) as roster_only,
               coalesce(${DECIDED}, false)
                 or exists (select 1 from suppressions x
                            where (x.target_table = 'people' and x.target_key = w.key)
                               or (x.target_table = 'candidacies' and 'filing:' || x.target_key = w.key)
                               or (x.target_table = 'officeholders'
                                   and strpos(x.target_key, '|' || w.key || '|') > 0)) as decided
        from unnest(${texts(keys)}) as w (key)
        left join people p on p.source_key = w.key
        left join staging.bundle_rows s on s.bundle_id = ${bundleId}::uuid and s.file = 'people'
                                       and s.source_key = w.key
        where p.id is not null or s.id is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.key, row]));
}

type SeatRow = {
  key: string;
  office_key: string;
  seat_label: string | null;
  since: string | null;
  until: string | null;
};

/**
 * The seats of the people of `keys`, by key. Those the edition has are read from its file, everybody
 * else's from the table: the file no longer names the key that goes.
 */
async function readSeats(
  db: Db | Tx,
  bundleId: string,
  keys: readonly string[],
  holdersStaged: boolean,
): Promise<Map<string, PairSeat[]>> {
  const inFile = sql`${holdersStaged}::boolean and exists (
    select 1 from staging.bundle_rows sp
    where sp.bundle_id = ${bundleId}::uuid and sp.file = 'people' and sp.source_key = p.source_key)`;
  // index: people_source_key_key; officeholders_person; offices_pkey; bundle_rows_key
  const rows = await db.execute<SeatRow>(
    sql`select p.source_key as key, o.source_key as office_key, h.seat_label,
               h.since::text as since, h.until::text as until
        from people p
        join officeholders h on h.person_id = p.id
        join offices o on o.id = h.office_id
        where p.source_key = any(${texts(keys)}) and not (${inFile})
        union all
        select s.data ->> 'person_key', s.data ->> 'office_key', s.data ->> 'seat_label',
               s.data ->> 'since', s.data ->> 'until'
        from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'officeholders'
          and s.data ->> 'person_key' = any(${texts(keys)})`,
    'objects',
  );
  const seats = new Map<string, PairSeat[]>();
  for (const row of rows) {
    const list = seats.get(row.key) ?? [];
    list.push({
      officeKey: row.office_key,
      seatLabel: row.seat_label,
      since: row.since,
      until: row.until,
    });
    seats.set(row.key, list);
  }
  return seats;
}

/** The contests each person stands in, and the pairs of people who were parted, in both orders. */
async function readKeptApart(
  db: Db | Tx,
  ids: readonly string[],
): Promise<{ contests: Map<string, string[]>; parted: Set<string> }> {
  // index: candidacies_person_election_key (prefix)
  const contests = await db.execute<{ id: string; elections: string[] }>(
    sql`select person_id as id, array_agg(election_id::text) as elections from candidacies
        where person_id = any(${uuids(ids)}) group by 1`,
    'objects',
  );
  // index: person_merges_from; person_merges_to
  const splits = await db.execute<{ a: string; b: string }>(
    sql`select from_person_id as a, to_person_id as b from person_merges
        where kind = 'split' and from_person_id = any(${uuids(ids)}) and to_person_id = any(${uuids(ids)})`,
    'objects',
  );
  return {
    contests: new Map(contests.map((row) => [row.id, row.elections])),
    parted: new Set(splits.flatMap(({ a, b }) => [`${a}|${b}`, `${b}|${a}`])),
  };
}

/** The joins an earlier edition made, of which this one lists both people on their own. */
export async function contradictedJoins(db: Db | Tx, bundleId: string): Promise<string[]> {
  // no index: one read of the merges, which are few; people_pkey; bundle_rows_key
  const rows = await db.execute<{ id: string }>(
    sql`select m.id
        from person_merges m
        join people f on f.id = m.from_person_id
        join people t on t.id = m.to_person_id
        where m.kind = 'merge' and m.bundle_id is not null
          and (select count(*) from staging.bundle_rows s
               where s.bundle_id = ${bundleId}::uuid and s.file = 'people'
                 and s.source_key in (f.source_key, t.source_key)) = 2
        order by m.id`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/**
 * Judges the staged pairs against the edition and what is live, and writes nothing. A pair that is
 * joined already is no work and no refusal.
 */
export async function planJoins(
  db: Db | Tx,
  bundleId: string,
  files: ReadonlySet<string>,
): Promise<JoinPlan> {
  // index: bundle_rows pkey (bundle_id, file prefix)
  const pairs = await db.execute<Pair>(
    sql`select data ->> 'old_key' as old_key, data ->> 'new_key' as new_key, data ->> 'proof' as proof,
               data ->> 'former_surname' as former_surname
        from staging.bundle_rows where bundle_id = ${bundleId}::uuid and file = 'person_merges'
        order by line`,
    'objects',
  );
  if (pairs.length === 0) {
    return { joins: [], refused: {} };
  }
  const named = pairs.flatMap((pair) => [pair.old_key, pair.new_key]);
  const pairsOf = new Map<string, number>();
  named.forEach((key) => pairsOf.set(key, (pairsOf.get(key) ?? 0) + 1));
  const keys = [...pairsOf.keys()];
  const people = await readPeople(db, bundleId, keys, files.has('people'));
  const seats = await readSeats(db, bundleId, keys, files.has('officeholders'));
  const { contests, parted } = await readKeptApart(
    db,
    [...people.values()].map(({ id }) => id),
  );
  const nicknames = await loadNicknamePairs(db);

  /** Why the pair is refused; else whether it is to be joined, or is joined already. */
  const judge = (pair: Pair, from?: Person, to?: Person): JoinRefusal | 'join' | 'joined' => {
    if (from !== undefined && from.merged_into !== null && from.merged_into === to?.id) {
      return from.staged && to.staged ? 'still_listed' : 'joined';
    }
    const isJoined = (person?: Person): boolean =>
      person !== undefined && (person.joined || person.merged_into !== null);
    if (pairsOf.get(pair.old_key) !== 1 || pairsOf.get(pair.new_key) !== 1) {
      return 'chain';
    }
    if (isJoined(from) || isJoined(to)) {
      return 'chain';
    }
    if (from === undefined || to === undefined || !(to.staged || to.stands)) {
      return 'unknown_person';
    }
    if (parted.has(`${from.id}|${to.id}`)) {
      return 'taken_back';
    }
    if (from.decided || to.decided) {
      return 'decided';
    }
    if (from.staged) {
      return 'still_listed';
    }
    if (!from.live) {
      return 'gone';
    }
    if (to.roster_only) {
      return 'no_page';
    }
    if (contests.get(from.id)?.some((id) => contests.get(to.id)?.includes(id) === true) === true) {
      return 'race';
    }
    const doubt = pairDoubt(
      { ...from, seats: seats.get(from.key) ?? [] },
      { ...to, seats: seats.get(to.key) ?? [] },
      { proof: pair.proof, formerSurname: pair.former_surname, nicknames },
    );
    return doubt ?? 'join';
  };

  const joins: { from: string; to: string }[] = [];
  const refused: Record<string, number> = {};
  for (const pair of pairs) {
    const [from, to] = [people.get(pair.old_key), people.get(pair.new_key)];
    const verdict = judge(pair, from, to);
    if (verdict === 'join' && from !== undefined && to !== undefined) {
      joins.push({ from: from.id, to: to.id });
    } else if (verdict !== 'join' && verdict !== 'joined') {
      refused[verdict] = (refused[verdict] ?? 0) + 1;
    }
  }
  return { joins, refused };
}

/**
 * Locks the people the staged pairs name, in the order of their ids, so that a claim, a merge or a
 * takedown is either seen by the plan or waits for the end of the load.
 */
export async function lockPairs(tx: Tx, bundleId: string): Promise<void> {
  // index: bundle_rows pkey (bundle_id, file prefix); people_source_key_key
  await tx.execute(
    sql`select p.id from people p
        where p.merged_into is null and p.source_key in (
          select k.key from staging.bundle_rows s
          cross join lateral (values (s.data ->> 'old_key'), (s.data ->> 'new_key')) as k (key)
          where s.bundle_id = ${bundleId}::uuid and s.file = 'person_merges')
        order by p.id for update`,
  );
}

/** What is said of a person elsewhere (T-person_facts, T-campaign_links, T-office_past_terms). */
const SAID = [
  { table: 'person_facts', moved: 'fact_ids' },
  { table: 'campaign_links', moved: 'campaign_link_ids' },
  { table: 'office_past_terms', moved: 'past_term_ids' },
] as const;

/** The past terms that editions linked to a page through the key of one that was joined to it. */
const LATER_TERMS = 'later_past_term_ids';

/**
 * Joins the people of a plan: candidacies, seats, facts, campaign links, past terms, other names, follows
 * and tags move to the page that stands, a follower or a post of both keeps one, and the page that goes
 * forwards to it. The offices whose holder or candidate it touches are scored again. Each join gets its
 * record in `person_merges`, with what it moved.
 */
export async function joinPeople(
  tx: Tx,
  joins: JoinPlan['joins'],
  input: { readonly bundleId: string; readonly now: Date },
): Promise<void> {
  if (joins.length === 0) {
    return;
  }
  const at = sql`${input.now.toISOString()}::timestamptz`;
  await tx.execute(
    sql`create temp table load_joins (from_id uuid primary key, to_id uuid not null,
          merge_id uuid not null, moved jsonb not null default '{}') on commit drop`,
  );
  await tx.execute(
    sql`insert into load_joins (from_id, to_id, merge_id)
        select * from unnest(${uuids(joins.map((join) => join.from))},
                             ${uuids(joins.map((join) => join.to))},
                             ${uuids(joins.map(() => newId()))})`,
  );
  await tx.execute(sql`analyze load_joins`);
  /** Runs `moving`, whose rows are (from_id, value), and notes the values of each join under `name`. */
  const move = async (name: string, moving: SQL): Promise<void> => {
    await tx.execute(
      sql`with ${moving}, noted as (
            select from_id, jsonb_agg(value order by value) as list from moving group by from_id)
          update load_joins j
          set moved = j.moved || jsonb_build_object(${name}::text, coalesce(n.list, '[]'::jsonb))
          from load_joins k left join noted n on n.from_id = k.from_id
          where j.from_id = k.from_id`,
    );
  };
  // index: candidacies_person_election_key (prefix)
  await move(
    'candidacy_ids',
    sql`moving as (update candidacies c set person_id = j.to_id from load_joins j
          where c.person_id = j.from_id returning j.from_id, c.id::text as value)`,
  );
  // index: officeholders_person
  await move(
    'officeholder_ids',
    sql`moving as (update officeholders h set person_id = j.to_id from load_joins j
          where h.person_id = j.from_id returning j.from_id, h.id::text as value)`,
  );
  // index: person_facts_person, campaign_links_person, office_past_terms_person; person_facts and
  // campaign_links also have retired rows, which are read whole
  for (const { table, moved } of SAID) {
    await move(
      moved,
      sql`moving as (update ${sql.identifier(table)} t set person_id = j.to_id from load_joins j
            where t.person_id = j.from_id returning j.from_id, t.id::text as value)`,
    );
  }
  // index: person_aliases_pkey; people_pkey
  await move(
    'aliases',
    sql`names as (
          select distinct on (n.to_id, n.alias) n.to_id, n.alias, n.from_id
          from (select j.to_id, a.alias, j.from_id from load_joins j
                join person_aliases a on a.person_id = j.from_id
                union all
                select j.to_id, p.name, j.from_id from load_joins j join people p on p.id = j.from_id) n
          join people t on t.id = n.to_id
          where n.alias <> t.name
          order by n.to_id, n.alias, n.from_id),
        written as (insert into person_aliases (person_id, alias) select to_id, alias from names
          on conflict do nothing returning person_id, alias),
        moving as (select n.from_id, n.alias as value from written w
          join names n on n.to_id = w.person_id and n.alias = w.alias)`,
  );
  for (const { table, who, moved, both } of [
    { table: 'follows', who: 'follower_id', moved: 'follower_ids', both: 'both_follower_ids' },
    { table: 'post_tags', who: 'post_id', moved: 'tag_post_ids', both: 'both_tag_post_ids' },
  ]) {
    const [rows, one] = [sql.identifier(table), sql.identifier(who)];
    // index: follows_target, follows_pkey; post_tags_target, post_tags_pkey
    await move(
      both,
      sql`moving as (select j.from_id, f.${one}::text as value from load_joins j
            join ${rows} f on f.target_type = 'person' and f.target_id = j.from_id
            join ${rows} t on t.target_type = 'person' and t.target_id = j.to_id and t.${one} = f.${one})`,
    );
    await tx.execute(
      sql`insert into ${rows} (${one}, target_type, target_id, created_at)
          select f.${one}, 'person', j.to_id, min(f.created_at) from load_joins j
          join ${rows} f on f.target_type = 'person' and f.target_id = j.from_id
          group by 1, 3
          on conflict do nothing`,
    );
    await move(
      moved,
      sql`moving as (delete from ${rows} f using load_joins j
            where f.target_type = 'person' and f.target_id = j.from_id
            returning j.from_id, f.${one}::text as value)`,
    );
  }
  // index: people_pkey
  await tx.execute(
    sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved, bundle_id, created_at)
        select j.merge_id, 'merge', j.from_id, j.to_id,
               j.moved || jsonb_build_object('claim_id', null, 'was_retired_at', p.retired_at),
               ${input.bundleId}::uuid, ${at}
        from load_joins j join people p on p.id = j.from_id`,
  );
  await tx.execute(
    sql`update people p set merged_into = j.to_id, retired_at = ${at}
        from load_joins j where p.id = j.from_id`,
  );
  await scoreOfficesOf(tx, sql`select to_id from load_joins`);
}

/** Has the offices scored again that the people of `ids`, a query, hold or stand for. */
async function scoreOfficesOf(tx: Tx, ids: SQL): Promise<void> {
  // index: officeholders_person; candidacies_person_election_key (prefix); elections_pkey; offices_pkey
  await tx.execute(
    sql`insert into offices_to_score (office_id)
        select o.id from offices o
        where o.retired_at is null and o.id in (
          select h.office_id from officeholders h where h.person_id in (${ids})
          union
          select e.office_id from candidacies c join elections e on e.id = c.election_id
          where c.person_id in (${ids}))
        order by o.id
        on conflict do nothing`,
  );
}

/** A join that was undone, with what it had moved. */
type Undone = {
  readonly fromPersonId: string;
  readonly toPersonId: string;
  readonly moved: Readonly<Record<string, unknown>>;
};

/**
 * Undoes one join an edition made: what it moved goes back, what was removed from either page meanwhile
 * stays removed from both, and the page stands on its own again. A follow somebody has ended since stays
 * ended, and one that somebody had of both stays on both. A page with neither a seat nor a candidacy is
 * as it was before the join: `restore`, for a load that is undone, or retired. Answers null when there
 * is nothing to undo, or when an admin has since merged the page that stands into a third: that comes
 * first.
 */
async function undoJoin(
  tx: Tx,
  mergeId: string,
  input: { readonly now: Date; readonly restore: boolean; readonly adminId: string | null },
): Promise<Undone | null> {
  // index: person_merges_pkey; people_pkey
  const [undone] = await tx.execute<Undone>(
    sql`select m.from_person_id as "fromPersonId", m.to_person_id as "toPersonId", m.moved
        from person_merges m
        join people f on f.id = m.from_person_id and f.merged_into = m.to_person_id
        join people t on t.id = m.to_person_id and t.merged_into is null
        where m.id = ${mergeId}::uuid and m.kind = 'merge' and m.bundle_id is not null
        for update of f, t`,
    'objects',
  );
  if (undone === undefined) {
    return null;
  }
  const from = sql`${undone.fromPersonId}::uuid`;
  const to = sql`${undone.toPersonId}::uuid`;
  const moved = (name: string): SQL => texts(movedIds(undone.moved, name));
  // index: candidacies_pkey; officeholders_pkey
  for (const [table, name] of [
    ['candidacies', 'candidacy_ids'],
    ['officeholders', 'officeholder_ids'],
  ] as const) {
    await tx.execute(
      sql`update ${sql.identifier(table)} t set person_id = ${from}
          where t.person_id = ${to} and t.id::text = any(${moved(name)})`,
    );
  }
  await returnSaid(tx, undone, input.restore);
  // index: person_aliases_pkey
  await tx.execute(
    sql`delete from person_aliases a where a.person_id = ${to} and a.alias = any(${moved('aliases')})`,
  );
  for (const { table, who, list, both } of [
    { table: 'follows', who: 'follower_id', list: 'follower_ids', both: 'both_follower_ids' },
    { table: 'post_tags', who: 'post_id', list: 'tag_post_ids', both: 'both_tag_post_ids' },
  ]) {
    const [rows, one] = [sql.identifier(table), sql.identifier(who)];
    // index: follows_target, follows_pkey; post_tags_target, post_tags_pkey
    await tx.execute(
      sql`insert into ${rows} (${one}, target_type, target_id, created_at)
          select f.${one}, 'person', ${from}, f.created_at from ${rows} f
          where f.target_type = 'person' and f.target_id = ${to}
            and f.${one}::text = any(${moved(list)})
          on conflict do nothing`,
    );
    await tx.execute(
      sql`delete from ${rows} f
          where f.target_type = 'person' and f.target_id = ${to}
            and f.${one}::text = any(${moved(list)}) and f.${one}::text <> all(${moved(both)})`,
    );
  }
  // index: people_pkey; officeholders_person; candidacies_person_election_key (prefix)
  await tx.execute(
    sql`update people p
        set merged_into = null,
            retired_at = case
              when ${input.restore}::boolean
                then ${undone.moved.was_retired_at ?? null}::timestamptz
              when exists (select 1 from officeholders h where h.person_id = p.id)
                or exists (select 1 from candidacies c where c.person_id = p.id) then null
              else ${input.now.toISOString()}::timestamptz end
        where p.id = ${from}`,
  );
  // index: person_merges_pkey
  await tx.execute(sql`delete from person_merges where id = ${mergeId}::uuid`);
  await keepDownForBoth(tx, undone, input.adminId);
  await scoreOfficesOf(tx, sql`select x.id from (values (${from}), (${to})) as x (id)`);
  return undone;
}

/** The ids a join noted under `name`. */
function movedIds(moved: Undone['moved'], name: string): string[] {
  const ids = moved[name];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/**
 * What was taken down of one page while the two were one is taken down of the other as well: the page,
 * its photo, its website or a seat. No page had any when they were joined (`decided`). The caller, or
 * the load it is part of, then applies the takedowns. An admin finds a line of it in the audit log.
 */
async function keepDownForBoth(
  tx: Tx,
  { fromPersonId, toPersonId }: Undone,
  adminId: string | null,
): Promise<void> {
  const ids = uuids([fromPersonId, toPersonId]);
  const pages = sql`(select a.source_key as key, b.source_key as other from people a, people b
                     where a.id = any(${ids}) and b.id = any(${ids}) and a.id <> b.id)`;
  // index: suppressions_target_key; people_pkey; no index for the key of a person in that of a seat:
  // takedowns are few
  const kept = await tx.execute<{ id: string }>(
    sql`insert into suppressions (id, target_table, target_key, field, reason, request_id, created_by, created_at)
        select gen_random_uuid(), x.target_table,
               case x.target_table when 'people' then g.other
                 else replace(x.target_key, '|' || g.key || '|', '|' || g.other || '|') end,
               x.field, x.reason, x.request_id, x.created_by, x.created_at
        from ${pages} g
        join suppressions x on (x.target_table = 'people' and x.target_key = g.key)
          or (x.target_table = 'officeholders' and strpos(x.target_key, '|' || g.key || '|') > 0)
        on conflict (target_table, target_key, field) do nothing
        returning id`,
    'objects',
  );
  if (kept.length === 0) {
    return;
  }
  // The mark of a removed column, by which lifting it finds the page (liftTakedown).
  // index: people_pkey
  await tx.execute(
    sql`update people p
        set overrides = p.overrides || (
          select coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb)
          from people q cross join lateral jsonb_each(q.overrides) o
          where q.id = any(${ids}) and q.id <> p.id and o.value -> 'suppressed' = 'true'::jsonb)
        where p.id = any(${ids})`,
  );
  await clearSuppressed(tx, 'people', sql`select unnest(${ids})`);
  await recordSystemAdminAction(tx, {
    adminId: adminId ?? AUTOMATIC_ADMIN_ID,
    action: 'person.parted_kept_down',
    target: { type: 'person', id: fromPersonId, other_id: toPersonId },
  });
}

/**
 * Gives a page back what is said of it, from the page that stands: the rows the join moved, and those
 * that came since under its key or under a filing of its own. A past term has no key of a person, so the
 * load notes the ones it links through a joined key (noteLaterTerms); they go with the editions a load
 * is undone with, and are then left alone.
 */
async function returnSaid(tx: Tx, undone: Undone, restore: boolean): Promise<void> {
  const from = sql`${undone.fromPersonId}::uuid`;
  const to = sql`${undone.toPersonId}::uuid`;
  // A fact is <subject>|<kind>|<year>|<hash>, a link <subject>|<kind>|<hash>.
  // index: person_facts_person; campaign_links_person; people_pkey; candidacies_person_election_key
  // (prefix); candidacy_filings_candidacy
  for (const { table, moved, tail } of [
    { table: 'person_facts', moved: 'fact_ids', tail: '([|][^|]*){3}$' },
    { table: 'campaign_links', moved: 'campaign_link_ids', tail: '([|][^|]*){2}$' },
  ]) {
    await tx.execute(
      sql`update ${sql.identifier(table)} t set person_id = ${from}
          where t.person_id = ${to}
            and (t.id::text = any(${texts(movedIds(undone.moved, moved))})
                 or regexp_replace(t.source_key, ${tail}::text, '') in (
                   select source_key from people where id = ${from}
                   union
                   select 'filing:' || f.filing_key from candidacies c
                   join candidacy_filings f on f.candidacy_id = c.id
                   where c.person_id = ${from}))`,
    );
  }
  const terms = [
    ...movedIds(undone.moved, 'past_term_ids'),
    ...(restore ? [] : movedIds(undone.moved, LATER_TERMS)),
  ];
  // index: office_past_terms_person
  await tx.execute(
    sql`update office_past_terms t set person_id = ${from}
        where t.person_id = ${to} and t.id::text = any(${texts(terms)})`,
  );
}

/**
 * Notes on each join the past terms this edition links through the key of the page that went, so that
 * they go back with it. For the step that writes the terms, after them.
 */
export async function noteLaterTerms(tx: Tx, bundleId: string): Promise<void> {
  // index: bundle_rows pkey (bundle_id, file prefix); people_source_key_key; person_merges_from
  await tx.execute(
    sql`with terms as materialized (
          select s.id, s.data ->> 'person_key' as person_key from staging.bundle_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = 'office_past_terms'
            and s.data ->> 'person_key' is not null),
        linked as (
          select m.id as merge_id, s.id::text as term_id
          from terms s
          join people p on p.source_key = s.person_key and p.merged_into is not null
          join person_merges m on m.from_person_id = p.id and m.kind = 'merge' and m.bundle_id is not null
          where not coalesce(m.moved -> ${LATER_TERMS}::text ? s.id::text, false)),
        noted as (select merge_id, jsonb_agg(term_id order by term_id) as list from linked group by 1)
        update person_merges m
        set moved = m.moved || jsonb_build_object(${LATER_TERMS}::text,
              coalesce(m.moved -> ${LATER_TERMS}::text, '[]'::jsonb) || n.list)
        from noted n where m.id = n.merge_id`,
  );
}

/** Undoes a join and keeps the two apart: no pair, filing or load joins them again (`kind` split). */
async function part(
  tx: Tx,
  input: { readonly mergeId: string; readonly adminId: string | null; readonly now: Date },
): Promise<Undone | null> {
  const undone = await undoJoin(tx, input.mergeId, { ...input, restore: false });
  if (undone === null) {
    return null;
  }
  await tx.execute(
    sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved, admin_id, created_at)
        values (${newId()}::uuid, 'split', ${undone.toPersonId}::uuid, ${undone.fromPersonId}::uuid,
                '{"candidacy_ids": [], "officeholder_ids": [], "aliases": [], "follower_ids": [],
                  "tag_post_ids": [], "claim_id": null}'::jsonb,
                ${input.adminId}::uuid, ${input.now.toISOString()}::timestamptz)`,
  );
  return undone;
}

/** Parts the people of the joins an edition contradicts, before it is written; returns how many. */
export async function partPeople(tx: Tx, mergeIds: readonly string[], now: Date): Promise<number> {
  let parted = 0;
  for (const mergeId of mergeIds) {
    parted += (await part(tx, { mergeId, adminId: null, now })) === null ? 0 : 1;
  }
  return parted;
}

/**
 * An admin's word that two records an edition joined are two people (E-ADM-54). Answers the two, or null
 * when no such join stands: an admin's own merge is split by hand.
 */
export async function takeBackPersonMerge(
  tx: Tx,
  input: { readonly mergeId: string; readonly adminId: string | null; readonly now: Date },
): Promise<{ fromPersonId: string; toPersonId: string } | null> {
  const undone = await part(tx, input);
  if (undone === null) {
    return null;
  }
  await applyTakedowns(tx, { now: input.now });
  return { fromPersonId: undone.fromPersonId, toPersonId: undone.toPersonId };
}

/**
 * Undoes every join the bundles made that stands, before their changes are undone: a person an edition
 * made is kept while a candidacy names them, and must not keep the other's. The pair may come again.
 */
export async function undoJoinsOf(tx: Tx, bundles: SQL, now: Date): Promise<Undone[]> {
  // index: person_merges_bundle
  const rows = await tx.execute<{ id: string }>(
    sql`select id from person_merges where bundle_id = any(${bundles}) and kind = 'merge' order by id`,
    'objects',
  );
  const undone: Undone[] = [];
  for (const { id } of rows) {
    const one = await undoJoin(tx, id, { now, restore: true, adminId: null });
    undone.push(...(one === null ? [] : [one]));
  }
  return undone;
}

/**
 * Gives the seats, facts, links and past terms that undoing the bundles' changes wrote again, which were
 * recorded after they had moved, back to the page that had them before the join.
 */
export async function returnMovedOf(tx: Tx, undone: readonly Undone[]): Promise<void> {
  // index: officeholders_pkey; person_facts_pkey; campaign_links_pkey; office_past_terms_pkey
  for (const { fromPersonId, toPersonId, moved } of undone) {
    for (const { table, moved: name } of [
      { table: 'officeholders', moved: 'officeholder_ids' },
      ...SAID,
    ]) {
      await tx.execute(
        sql`update ${sql.identifier(table)} t set person_id = ${fromPersonId}::uuid
            where t.person_id = ${toPersonId}::uuid and t.id = any(${uuids(movedIds(moved, name))})`,
      );
    }
  }
}

/** How many joins of this bundle stand: right also for a load that is tried again. */
export async function countJoinsOf(tx: Tx, bundleId: string): Promise<number> {
  // index: person_merges_bundle
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from person_merges
        where bundle_id = ${bundleId}::uuid and kind = 'merge'`,
    'objects',
  );
  return row?.n ?? 0;
}
