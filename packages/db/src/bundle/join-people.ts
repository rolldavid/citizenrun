import { newId, pairDoubt } from '@citizenrun/shared';
import type { PairDoubt, PairProof, PairSeat, PairSide } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { rowSuppressed } from './suppressions.ts';

// The pairs of keys an edition says are one person (T-person_merges, B-person_merges). The page of the
// key that goes forwards to the page of the key that stays (people.merged_into), and what hangs on it
// moves there. A pair is taken only when nothing speaks against it; every other one is counted and
// leaves both people as they are. What a pair did is written down whole, so that it can be undone.

/** The most steps a reader follows from a page that is gone to the one that stands (PersonSummary). */
const MERGE_HOPS_MAX = 5;

/** How many pages one load may join or part before a person looks at it. */
export const JOINED_PEOPLE_MAX = 500;

/**
 * Why a pair is not taken. `unknown_person`: a key of nobody, or one that leads to nobody who stands.
 * `two_answers`: the edition sends one key to two. `circle`: the pairs lead back to where they began.
 * `still_listed`: the edition has both as people of their own. `joined_elsewhere`: the first is one with
 * somebody else already. `taken_back`: an admin said that the two are not one person. `taken_down`: one
 * of the two is under a takedown. `no_page`: the second is on a roster only. `claimed`: the first page is
 * claimed, or a claim on it waits. `race`: both stand in one contest. `chain`: a page would be too many
 * steps from the one that stands. The rest are of the two records themselves (pairDoubt).
 */
export type JoinRefusal =
  | PairDoubt
  | 'unknown_person'
  | 'two_answers'
  | 'circle'
  | 'still_listed'
  | 'joined_elsewhere'
  | 'taken_back'
  | 'taken_down'
  | 'no_page'
  | 'claimed'
  | 'race'
  | 'chain';

export type JoinPlan = {
  /** The people to join, by id; `to` is always the page that stands at the end. */
  readonly joins: readonly { readonly from: string; readonly to: string }[];
  /** How many pairs were refused, by reason. */
  readonly refused: Readonly<Record<string, number>>;
};

const uuids = (ids: Iterable<string>): SQL => sql`${sql.param([...ids])}::uuid[]`;
const texts = (keys: Iterable<string>): SQL => sql`${sql.param([...keys])}::text[]`;

type Pair = { line: number; old_key: string; new_key: string; proof: PairProof | null };

type Name = PairSide['names'][number];

/** One person of the pairs, as they will stand once the edition is written. */
type Person = {
  id: string;
  key: string;
  name: Name;
  party: string | null;
  staged: boolean;
  live: boolean;
  /** Live, and not only for as long as an edition has them. */
  stands: boolean;
  rosterOnly: boolean;
  claimed: boolean;
  takenDown: boolean;
};

type PersonRow = {
  id: string;
  key: string;
  name: string;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
  party: string | null;
  staged: boolean;
  live: boolean;
  stands: boolean;
  roster_only: boolean;
  claimed: boolean;
  taken_down: boolean;
};

/** Reads the people of `keys` and `ids`: from the edition when it has them, else as they are live. */
async function readPeople(
  db: Db | Tx,
  bundleId: string,
  keys: readonly string[],
  ids: readonly string[],
  peopleStaged: boolean,
): Promise<Person[]> {
  // A person an edition made goes with the edition that lacks them; any other stands.
  const stands = peopleStaged
    ? sql`p.retired_at is null and coalesce(p.origin ->> 'created_by', '') <> 'bundle'`
    : sql`p.retired_at is null`;
  // index: people_source_key_key; people_pkey; bundle_rows_key; claims_person; suppressions_target_key
  const rows = await db.execute<PersonRow>(
    sql`with wanted as (
          select k.key from unnest(${texts(keys)}) as k (key)
          union
          select p.source_key from people p where p.id = any(${uuids(ids)}))
        select coalesce(p.id, s.id) as id, w.key,
               coalesce(s.data ->> 'name', p.name) as name,
               case when s.id is null then p.first_name else s.data ->> 'first_name' end as first_name,
               case when s.id is null then p.middle_name else s.data ->> 'middle_name' end as middle_name,
               case when s.id is null then p.last_name else s.data ->> 'last_name' end as last_name,
               case when s.id is null then p.suffix else s.data ->> 'suffix' end as suffix,
               case when s.id is null then p.party else s.data ->> 'party' end as party,
               s.id is not null as staged,
               p.id is not null and p.retired_at is null as live,
               coalesce(${stands}, false) as stands,
               coalesce((s.data ->> 'roster_only')::boolean, p.roster_only) as roster_only,
               p.claimed_by is not null
                 or exists (select 1 from claims c where c.person_id = p.id and c.status = 'pending')
                 as claimed,
               ${rowSuppressed('people', sql`w.key`)} as taken_down
        from wanted w
        left join people p on p.source_key = w.key
        left join staging.bundle_rows s on s.bundle_id = ${bundleId}::uuid and s.file = 'people'
                                       and s.source_key = w.key
        where p.id is not null or s.id is not null`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    name: {
      name: row.name,
      first: row.first_name,
      middle: row.middle_name,
      last: row.last_name,
      suffix: row.suffix,
    },
    party: row.party,
    staged: row.staged,
    live: row.live,
    stands: row.stands,
    rosterOnly: row.roster_only,
    claimed: row.claimed,
    takenDown: row.taken_down,
  }));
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

/** Everyone who is one with somebody already, as id to id. */
async function readMerged(db: Db | Tx): Promise<Map<string, string>> {
  // no index: one read of people for a file of pairs, and few rows
  const rows = await db.execute<{ id: string; to: string }>(
    sql`select id, merged_into as "to" from people where merged_into is not null`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row.to]));
}

/** Two people of one contest, and two an admin parted, as `<id>|<id>` in both orders. */
async function readKeptApart(
  db: Db | Tx,
  ids: readonly string[],
): Promise<{ contests: Map<string, Set<string>>; split: Set<string> }> {
  // index: candidacies_person_election_key (prefix)
  const candidacies = await db.execute<{ person_id: string; election_id: string }>(
    sql`select distinct person_id, election_id from candidacies where person_id = any(${uuids(ids)})`,
    'objects',
  );
  const contests = new Map<string, Set<string>>();
  for (const row of candidacies) {
    contests.set(row.person_id, (contests.get(row.person_id) ?? new Set()).add(row.election_id));
  }
  // index: person_merges_from; person_merges_to
  const splits = await db.execute<{ a: string; b: string }>(
    sql`select from_person_id as a, to_person_id as b from person_merges
        where kind = 'split'
          and (from_person_id = any(${uuids(ids)}) or to_person_id = any(${uuids(ids)}))`,
    'objects',
  );
  return { contests, split: new Set(splits.flatMap(({ a, b }) => [`${a}|${b}`, `${b}|${a}`])) };
}

/** The records of joins an earlier edition made, of which this one lists both people on their own. */
export async function contradictedJoins(db: Db | Tx, bundleId: string): Promise<string[]> {
  // no index: one read of the merges, which are few; people_pkey; bundle_rows_key
  const rows = await db.execute<{ id: string }>(
    sql`select distinct on (f.id) m.id
        from person_merges m
        join people f on f.id = m.from_person_id and f.merged_into is not null
        join people t on t.id = m.to_person_id
        where m.kind = 'merge' and m.bundle_id is not null
          and exists (select 1 from staging.bundle_rows s where s.bundle_id = ${bundleId}::uuid
                        and s.file = 'people' and s.source_key = f.source_key)
          and exists (select 1 from staging.bundle_rows s where s.bundle_id = ${bundleId}::uuid
                        and s.file = 'people' and s.source_key = t.source_key)
        order by f.id, m.created_at desc, m.id desc`,
    'objects',
  );
  return rows.map((row) => row.id);
}

/** The people who are one, whoever they were first joined to: the page that stands and all before it. */
class Groups {
  readonly #to: Map<string, string>;
  readonly #from = new Map<string, string[]>();

  constructor(merged: ReadonlyMap<string, string>) {
    this.#to = new Map(merged);
    for (const [from, to] of merged) {
      this.#from.set(to, [...(this.#from.get(to) ?? []), from]);
    }
  }

  isJoined(id: string): boolean {
    return this.#to.has(id);
  }

  /** The page that stands for `id`; null when its steps lead in a circle. */
  end(id: string): string | null {
    const seen = new Set<string>();
    let at = id;
    for (let next = this.#to.get(at); next !== undefined; next = this.#to.get(at)) {
      if (seen.has(at)) {
        return null;
      }
      seen.add(at);
      at = next;
    }
    return at;
  }

  /** `id` and everyone whose page leads to it. */
  members(id: string): string[] {
    const found = new Set([id]);
    for (const at of found) {
      for (const from of this.#from.get(at) ?? []) {
        found.add(from);
      }
    }
    return [...found];
  }

  /** The most steps that lead to `id`. */
  depth(id: string): number {
    let depth = -1;
    const seen = new Set<string>();
    for (let level = [id]; level.length > 0; depth += 1) {
      level.forEach((at) => seen.add(at));
      level = level.flatMap((at) => (this.#from.get(at) ?? []).filter((from) => !seen.has(from)));
    }
    return depth;
  }

  join(from: string, to: string): void {
    this.#to.set(from, to);
    this.#from.set(to, [...(this.#from.get(to) ?? []), from]);
  }
}

/** The old keys of the pairs that lead back to themselves. */
function inCircles(next: ReadonlyMap<string, string>): Set<string> {
  const circles = new Set<string>();
  for (const start of next.keys()) {
    const seen = new Set<string>();
    let at: string | undefined = start;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      at = next.get(at);
    }
    if (at === start) {
      circles.add(start);
    }
  }
  return circles;
}

/** The pairs in the order in which every page a pair leads to has been moved before it. */
function lastPageFirst(pairs: readonly Pair[]): Pair[] {
  const byOld = new Map(pairs.map((pair) => [pair.old_key, pair]));
  const ordered = new Set<Pair>();
  for (const pair of [...pairs].sort((a, b) => (a.old_key < b.old_key ? -1 : 1))) {
    const way: Pair[] = [];
    for (let at: Pair | undefined = pair; at !== undefined && !ordered.has(at);) {
      way.push(at);
      at = byOld.get(at.new_key);
    }
    way.reverse().forEach((step) => ordered.add(step));
  }
  return [...ordered];
}

/**
 * Judges the staged pairs against the edition and what is live, and writes nothing. A pair joined
 * already is no work and no refusal. Every new one is compared with everybody who is one with either
 * of its two, those of pairs taken just before it with them.
 */
export async function planJoins(
  db: Db | Tx,
  bundleId: string,
  files: ReadonlySet<string>,
): Promise<JoinPlan> {
  // index: bundle_rows pkey (bundle_id, file prefix)
  const all = await db.execute<Pair>(
    sql`select line, data ->> 'old_key' as old_key, data ->> 'new_key' as new_key,
               data ->> 'proof' as proof
        from staging.bundle_rows where bundle_id = ${bundleId}::uuid and file = 'person_merges'
        order by line`,
    'objects',
  );
  const refused: Record<string, number> = {};
  const refuse = (reason: JoinRefusal): void => {
    refused[reason] = (refused[reason] ?? 0) + 1;
  };

  const answers = new Map<string, number>();
  for (const { old_key: key } of all) {
    answers.set(key, (answers.get(key) ?? 0) + 1);
  }
  const single = all.filter(({ old_key: key }) => {
    const alone = answers.get(key) === 1;
    if (!alone) {
      refuse('two_answers');
    }
    return alone;
  });
  const circles = inCircles(new Map(single.map((pair) => [pair.old_key, pair.new_key])));
  const pairs = single.filter(({ old_key: key }) => {
    const straight = !circles.has(key);
    if (!straight) {
      refuse('circle');
    }
    return straight;
  });
  if (pairs.length === 0) {
    return { joins: [], refused };
  }

  const groups = new Groups(await readMerged(db));
  const peopleStaged = files.has('people');
  const named = await readPeople(
    db,
    bundleId,
    [...new Set(pairs.flatMap((pair) => [pair.old_key, pair.new_key]))],
    [],
    peopleStaged,
  );
  const byKey = new Map(named.map((person) => [person.key, person]));
  const fresh = lastPageFirst(pairs).filter((pair) => {
    const from = byKey.get(pair.old_key);
    if (from === undefined || !groups.isJoined(from.id)) {
      return true;
    }
    const to = byKey.get(pair.new_key);
    if (from.staged && to?.staged === true) {
      refuse('still_listed'); // their join is undone (contradictedJoins)
    } else if (to === undefined) {
      refuse('unknown_person');
    } else if (groups.end(from.id) !== groups.end(to.id)) {
      refuse('joined_elsewhere');
    }
    return false;
  });
  if (fresh.length === 0) {
    return { joins: [], refused };
  }

  // Everyone who is one with somebody the new pairs name.
  const involved = new Set<string>();
  for (const pair of fresh) {
    for (const key of [pair.old_key, pair.new_key]) {
      const person = byKey.get(key);
      const end = person === undefined ? null : groups.end(person.id);
      (end === null ? [] : groups.members(end)).forEach((id) => involved.add(id));
    }
  }
  const byId = new Map(named.map((person) => [person.id, person]));
  const others = [...involved].filter((id) => !byId.has(id));
  for (const person of await readPeople(db, bundleId, [], others, peopleStaged)) {
    byId.set(person.id, person);
  }
  const seats = await readSeats(
    db,
    bundleId,
    [...involved].flatMap((id) => byId.get(id)?.key ?? []),
    files.has('officeholders'),
  );
  const { contests, split } = await readKeptApart(db, [...involved]);

  const people = (id: string): Person[] => groups.members(id).flatMap((one) => byId.get(one) ?? []);
  const side = (members: readonly Person[]): PairSide => ({
    names: members.map((one) => one.name),
    parties: members.flatMap((one) => one.party ?? []),
    seats: members.flatMap((one) => seats.get(one.key) ?? []),
  });
  const judge = (pair: Pair): JoinRefusal | { from: string; to: string } => {
    const from = byKey.get(pair.old_key);
    const next = byKey.get(pair.new_key);
    if (from === undefined || next === undefined) {
      return 'unknown_person';
    }
    const to = byId.get(groups.end(next.id) ?? '');
    if (to === undefined || to.id === from.id) {
      return 'circle';
    }
    const [mine, theirs] = [people(from.id), people(to.id)];
    if ([...mine, ...theirs].some((one) => one.takenDown)) {
      return 'taken_down';
    }
    if (!to.staged && !to.stands && !(to.live && theirs.some((one) => one.staged))) {
      return 'unknown_person';
    }
    if (from.staged) {
      return 'still_listed';
    }
    if (to.rosterOnly) {
      return 'no_page';
    }
    if (mine.some((one) => theirs.some((other) => split.has(`${one.id}|${other.id}`)))) {
      return 'taken_back';
    }
    if (from.claimed) {
      return 'claimed';
    }
    const races = new Set(mine.flatMap((one) => [...(contests.get(one.id) ?? [])]));
    if (theirs.some((one) => [...(contests.get(one.id) ?? [])].some((id) => races.has(id)))) {
      return 'race';
    }
    if (groups.depth(from.id) + 1 > MERGE_HOPS_MAX) {
      return 'chain';
    }
    return pairDoubt(side(mine), side(theirs), pair.proof) ?? { from: from.id, to: to.id };
  };

  const joins: { from: string; to: string }[] = [];
  for (const pair of fresh) {
    const verdict = judge(pair);
    if (typeof verdict === 'string') {
      refuse(verdict);
    } else {
      groups.join(verdict.from, verdict.to);
      joins.push(verdict);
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

type Undone = { readonly fromPersonId: string; readonly toPersonId: string };

/**
 * Undoes one join an edition made: what it moved goes back, wherever later joins took it, and the page
 * stands on its own again. A follow somebody has ended since stays ended, and one that somebody had of
 * both, or has by another record that is joined still, stays on both. A page with neither a seat nor a
 * candidacy is as it was before the join: `restore`, for a load that is undone, or retired. Answers null
 * when there is nothing to undo.
 */
async function undoJoin(
  tx: Tx,
  mergeId: string,
  input: { readonly now: Date; readonly restore: boolean },
): Promise<Undone | null> {
  // index: person_merges_pkey; people_pkey
  const [merge] = await tx.execute<{ from: string; to: string }>(
    sql`select m.from_person_id as "from", m.to_person_id as "to"
        from person_merges m join people f on f.id = m.from_person_id
        where m.id = ${mergeId}::uuid and m.kind = 'merge' and m.bundle_id is not null
          and f.merged_into is not null
          and not exists (select 1 from person_merges later
                          where later.kind = 'merge' and later.from_person_id = m.from_person_id
                            and (later.created_at, later.id) > (m.created_at, m.id))
        for update of f`,
    'objects',
  );
  if (merge === undefined) {
    return null;
  }
  const from = sql`${merge.from}::uuid`;
  // The page that stands for the second one now: a later join may have taken it further.
  // index: people_pkey
  const [last] = await tx.execute<{ id: string }>(
    sql`with recursive way (id, hops) as (
          select ${merge.to}::uuid, 0
          union all
          select p.merged_into, w.hops + 1 from way w join people p on p.id = w.id
          where p.merged_into is not null and w.hops < 20)
        select id from way order by hops desc limit 1`,
    'objects',
  );
  const to = sql`${last?.id ?? merge.to}::uuid`;
  const moved = (name: string): SQL =>
    sql`(select jsonb_array_elements_text(coalesce(m.moved -> ${name}::text, '[]'::jsonb))
         from person_merges m where m.id = ${mergeId}::uuid)`;
  // index: candidacies_pkey; officeholders_pkey
  for (const [table, name] of [
    ['candidacies', 'candidacy_ids'],
    ['officeholders', 'officeholder_ids'],
  ] as const) {
    await tx.execute(
      sql`update ${sql.identifier(table)} t set person_id = ${from}
          where t.person_id = ${to} and t.id::text in ${moved(name)}`,
    );
  }
  await returnSaid(tx, mergeId, { from, to, restore: input.restore });
  /** Another record that is joined still has it too. */
  const elsewhere = (value: SQL, ...names: string[]): SQL =>
    sql`exists (select 1 from person_merges o join people g on g.id = o.from_person_id
                where o.kind = 'merge' and o.id <> ${mergeId}::uuid and g.merged_into is not null
                  and o.to_person_id in (${merge.to}::uuid, ${to})
                  and (${sql.join(
                    names.map((name) => sql`o.moved -> ${name}::text ? ${value}`),
                    sql` or `,
                  )}))`;
  // index: person_aliases_pkey; person_merges_to
  await tx.execute(
    sql`delete from person_aliases a
        where a.person_id = ${to} and a.alias in ${moved('aliases')}
          and not exists (select 1 from people f left join person_aliases b on b.person_id = f.id
                          where f.merged_into = ${to} and f.id <> ${from}
                            and a.alias in (f.name, b.alias))`,
  );
  for (const { table, who, list, both } of [
    { table: 'follows', who: 'follower_id', list: 'follower_ids', both: 'both_follower_ids' },
    { table: 'post_tags', who: 'post_id', list: 'tag_post_ids', both: 'both_tag_post_ids' },
  ]) {
    const [rows, one] = [sql.identifier(table), sql.identifier(who)];
    // index: follows_target, follows_pkey; post_tags_target, post_tags_pkey; person_merges_to
    await tx.execute(
      sql`insert into ${rows} (${one}, target_type, target_id, created_at)
          select f.${one}, 'person', ${from}, f.created_at from ${rows} f
          where f.target_type = 'person' and f.target_id = ${to} and f.${one}::text in ${moved(list)}
          on conflict do nothing`,
    );
    await tx.execute(
      sql`delete from ${rows} f
          where f.target_type = 'person' and f.target_id = ${to} and f.${one}::text in ${moved(list)}
            and f.${one}::text not in ${moved(both)}
            and not ${elsewhere(sql`f.${one}::text`, list)}`,
    );
  }
  // index: people_pkey; officeholders_person; candidacies_person_election_key (prefix)
  const now = sql`${input.now.toISOString()}::timestamptz`;
  await tx.execute(
    sql`update people p
        set merged_into = null,
            retired_at = case
              when ${input.restore}::boolean
                then (select (m.moved ->> 'was_retired_at')::timestamptz from person_merges m
                      where m.id = ${mergeId}::uuid)
              when exists (select 1 from officeholders h where h.person_id = p.id)
                or exists (select 1 from candidacies c where c.person_id = p.id) then null
              else ${now} end
        where p.id = ${from}`,
  );
  await scoreOfficesOf(tx, sql`select x.id from (values (${from}), (${to})) as x (id)`);
  return { fromPersonId: merge.from, toPersonId: merge.to };
}

/**
 * Gives a page back what is said of it, from the page that stands: the rows the join moved, and those
 * that came since under its key, under the key of a page joined to it, or under a filing of its own. A
 * past term has no key of a person, so the load notes the ones it links through a joined key.
 */
async function returnSaid(
  tx: Tx,
  mergeId: string,
  page: { readonly from: SQL; readonly to: SQL; readonly restore: boolean },
): Promise<void> {
  const own = sql`own as (
    with recursive before(id, source_key, hops) as (
      select p.id, p.source_key, 0 from people p where p.id = ${page.from}
      union all
      select p.id, p.source_key, b.hops + 1 from before b join people p on p.merged_into = b.id
      where b.hops < 20)
    select id, source_key from before)`;
  // A fact is <subject>|<kind>|<year>|<hash>, a link <subject>|<kind>|<hash>.
  // index: person_facts_person; campaign_links_person; people_pkey; candidacies_person_election_key
  // (prefix); candidacy_filings_candidacy; no index for people.merged_into: one read of the people
  for (const { table, moved, tail } of [
    { table: 'person_facts', moved: 'fact_ids', tail: '([|][^|]*){3}$' },
    { table: 'campaign_links', moved: 'campaign_link_ids', tail: '([|][^|]*){2}$' },
  ]) {
    await tx.execute(
      sql`with ${own},
            subjects as (
              select source_key as key from own
              union
              select 'filing:' || f.filing_key from candidacies c
              join candidacy_filings f on f.candidacy_id = c.id
              where c.person_id = ${page.from})
          update ${sql.identifier(table)} t set person_id = ${page.from}
          where t.person_id = ${page.to}
            and (t.id::text in (select jsonb_array_elements_text(coalesce(m.moved -> ${moved}::text, '[]'::jsonb))
                                from person_merges m where m.id = ${mergeId}::uuid)
                 or regexp_replace(t.source_key, ${tail}::text, '') in (select key from subjects))`,
    );
  }
  // What came since goes with the editions a load is undone with, so it is then left alone.
  // index: office_past_terms_person; person_merges_pkey; person_merges_from
  await tx.execute(
    sql`with ${own}
        update office_past_terms t set person_id = ${page.from}
        where t.person_id = ${page.to}
          and (t.id::text in (select jsonb_array_elements_text(coalesce(m.moved -> 'past_term_ids', '[]'::jsonb))
                              from person_merges m where m.id = ${mergeId}::uuid)
               or (not ${page.restore}::boolean and t.id::text in (
                 select jsonb_array_elements_text(coalesce(m.moved -> ${LATER_TERMS}::text, '[]'::jsonb))
                 from person_merges m join own on own.id = m.from_person_id
                 where m.kind = 'merge' and m.bundle_id is not null)))`,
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
          from terms s join people p on p.source_key = s.person_key and p.merged_into is not null
          join lateral (select x.id, x.moved, x.bundle_id from person_merges x
                        where x.from_person_id = p.id and x.kind = 'merge'
                        order by x.created_at desc, x.id desc limit 1) m on m.bundle_id is not null
          where not coalesce(m.moved -> ${LATER_TERMS}::text ? s.id::text, false)),
        noted as (select merge_id, jsonb_agg(term_id order by term_id) as list from linked group by 1)
        update person_merges m
        set moved = m.moved || jsonb_build_object(${LATER_TERMS}::text,
              coalesce(m.moved -> ${LATER_TERMS}::text, '[]'::jsonb) || n.list)
        from noted n where m.id = n.merge_id`,
  );
}

/** Undoes the joins a plan finds contradicted, before the edition is written; returns how many. */
export async function partPeople(tx: Tx, mergeIds: readonly string[], now: Date): Promise<number> {
  let parted = 0;
  for (const id of mergeIds) {
    parted += (await undoJoin(tx, id, { now, restore: false })) === null ? 0 : 1;
  }
  return parted;
}

/**
 * Undoes every join the bundles made that stands, the last one first, before their changes are undone:
 * a person an edition made is kept while a candidacy names them, and must not keep the other's.
 */
export async function undoJoinsOf(tx: Tx, bundles: SQL, now: Date): Promise<void> {
  // index: person_merges_bundle
  const rows = await tx.execute<{ id: string }>(
    sql`select id from person_merges where bundle_id = any(${bundles}) and kind = 'merge'
        order by created_at desc, id desc`,
    'objects',
  );
  for (const { id } of rows) {
    await undoJoin(tx, id, { now, restore: true });
  }
}

/**
 * Gives the seats, facts, links and past terms that undoing the bundles' changes wrote again, which were
 * recorded after they had moved, back to the page that had them before the join.
 */
export async function returnMovedOf(tx: Tx, bundles: SQL): Promise<void> {
  // index: person_merges_bundle; officeholders_person; person_facts_person; campaign_links_person;
  // office_past_terms_person; people_pkey
  for (const { table, moved } of [{ table: 'officeholders', moved: 'officeholder_ids' }, ...SAID]) {
    await tx.execute(
      sql`update ${sql.identifier(table)} t set person_id = m.from_person_id
          from person_merges m join people f on f.id = m.from_person_id
          where m.bundle_id = any(${bundles}) and m.kind = 'merge' and f.merged_into is null
            and t.person_id = m.to_person_id and m.moved -> ${moved}::text ? t.id::text`,
    );
  }
}

/** How many joins of this bundle stand: right also for a load that is tried again. */
export async function countJoinsOf(tx: Tx, bundleId: string): Promise<number> {
  // index: person_merges_bundle; people_pkey
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from person_merges m join people f on f.id = m.from_person_id
        where m.bundle_id = ${bundleId}::uuid and m.kind = 'merge' and f.merged_into is not null`,
    'objects',
  );
  return row?.n ?? 0;
}

/**
 * An admin's word that two records an edition joined are two people (E-ADM-54): the join is undone and
 * the two are never joined again, by a pair, a filing or an admin (`kind` split). Answers the two, or
 * null when no such join stands: an admin's own merge is split by hand.
 */
export async function takeBackPersonMerge(
  tx: Tx,
  input: { readonly mergeId: string; readonly adminId: string | null; readonly now: Date },
): Promise<Undone | null> {
  const undone = await undoJoin(tx, input.mergeId, { now: input.now, restore: false });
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
