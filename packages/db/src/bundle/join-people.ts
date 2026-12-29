import { civicId, newId, pairDoubt } from '@citizenrun/shared';
import type { BPersonMerge, PairDoubt, PairSeat } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { AUTOMATIC_ADMIN_ID, recordSystemAdminAction } from '../admin-actions.ts';
import type { Db, Tx } from '../client.ts';
import { standingPerson } from '../sql/taken-down.ts';
import { loadNicknamePairs } from './match-person.ts';
import { seatsOverridden } from './holds.ts';
import { readEverythingNext } from './read-everything.ts';
import { ANY_FIRST_DAY, clearSuppressed } from './suppressions.ts';
import { applyTakedowns, seatPerson } from './takedown.ts';

// The pairs of keys an edition says are one person (T-person_merges, B-person_merges, D-1167). The page
// of the key that goes forwards to the page of the key that stays (people.merged_into), and what hangs
// on it moves there. A pair is taken only with a proof and when nothing speaks against it; every other
// one is counted and leaves both people as they are. A person is part of one join at most. The record
// of a join says what it moved and goes when the join is undone: a record is a join that stands. What
// a join does to rows an edition writes is among the changes of that edition, so that a revert finds
// every row as it was, also when the two were parted before.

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

/**
 * What an edition says of a pair: what shows the two to be one person, and where. For admins alone, never
 * for a log line or an answer of the public service.
 */
type Shown = Pick<BPersonMerge, 'proof' | 'source_url' | 'quote'>;

type Join = { readonly from: string; readonly to: string; readonly shown?: Shown };

export type JoinPlan = {
  /** The people to join, by id, and what shows each two to be one. */
  readonly joins: readonly Join[];
  /** How many pairs were refused, by reason. */
  readonly refused: Readonly<Record<string, number>>;
};

const uuids = (ids: Iterable<string>): SQL => sql`${sql.param([...ids])}::uuid[]`;
const texts = (keys: Iterable<string>): SQL => sql`${sql.param([...keys])}::text[]`;

type Pair = Omit<BPersonMerge, 'source_key'>;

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

/** The two tables of what an admin decided about an item of money or record (T-record_holds, T-record_overrides). */
const CORRECTIONS = [
  { table: 'record_holds', stands: sql`x.status = 'active'` },
  // One a bundle carries is retired here and stands in the files, under the key it was made for.
  {
    table: 'record_overrides',
    stands: sql`(x.status = 'active' or x.retire_reason = 'carried_by_bundle')`,
  },
] as const;

/** SQL: true when `key`, parts between bars, has the person key `person` among them. */
const namesPerson = (key: SQL, person: SQL): SQL =>
  sql`(strpos('|' || ${key} || '|', '|' || ${person} || '|') > 0)`;

/**
 * SQL: true when somebody decided something about the page of the person `p`, whose key is `key`: a
 * takedown or a removal of the page, a part of it, a seat or a candidacy, a request for one that is
 * open, a claim, or an admin's correction, one of money or record included. With `since`, only what was
 * decided after that moment.
 */
function decidedSql(key: SQL, since: SQL | null = null): SQL {
  const after = (...columns: readonly string[]): SQL =>
    since === null
      ? sql``
      : sql` and greatest(${sql.join(
          columns.map((column) => sql`x.${sql.identifier(column)}`),
          sql`, `,
        )}) > ${since}`;
  // An account has the page through a claim, which has its days.
  const owned =
    since === null
      ? sql`p.claimed_by is not null or p.origin ->> 'created_by' = 'admin' or p.overrides <> '{}'::jsonb
            or exists (select 1 from candidacies x where x.person_id = p.id and x.overrides <> '{}'::jsonb)`
      : sql`exists (select 1 from jsonb_each(p.overrides) e
                    where e.value -> 'suppressed' is distinct from 'true'::jsonb
                      and coalesce((e.value ->> 'at')::timestamptz > ${since}, true))`;
  const corrected = CORRECTIONS.map(
    ({ table, stands }) => sql`exists (select 1 from ${sql.identifier(table)} x where ${stands}
      and (x.person_id = p.id or ${namesPerson(sql`x.target_key`, key)})${after('created_at')})`,
  );
  // index: claims_person; candidacies_person_election_key (prefix); suppressions_target_key; no index for
  // removal_requests, corrections and the key of a person in another: they are few
  return sql`(coalesce(${owned}, false)
    or exists (select 1 from claims x where x.person_id = p.id
                 and x.status in ('pending', 'approved')${after('created_at', 'decided_at')})
    or exists (select 1 from removal_requests x where x.status <> 'rejected'
                 and ((x.target_type = 'person' and x.target_id = p.id)
                      or (x.target_type = 'candidacy'
                          and x.target_id in (select c.id from candidacies c where c.person_id = p.id)))
                 ${after('created_at', 'decided_at')})
    or exists (select 1 from suppressions x
               where ((x.target_table = 'people' and x.target_key = ${key})
                      or (x.target_table = 'candidacies' and 'filing:' || x.target_key = ${key})
                      or (x.target_table = 'officeholders' and ${namesPerson(sql`x.target_key`, key)}))
                 ${after('created_at')})
    or ${sql.join(corrected, sql` or `)})`;
}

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
  // index: people_source_key_key; bundle_rows_key; no index for people.merged_into: one read of them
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
               ${decidedSql(sql`w.key`)} as decided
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
  open: boolean;
  /** Of an office that has one seat for sure, everybody in it by the table or by the file; else null. */
  holders: string[] | null;
  /** Of these, who is in it by the table: before the edition. */
  before: string[] | null;
};

/** A seat, with everybody who holds the office it is the one seat of. */
type Seat = Omit<PairSeat, 'onlySeat'> & Pick<SeatRow, 'holders' | 'before'>;

/** What the reading of an edition's pairs needs beside them. */
type Reading = {
  readonly files: ReadonlySet<string>;
  /** The day of the load. */
  readonly today: string;
  /** The offices of the edition are in the table already, and not only staged. */
  readonly officesWritten: boolean;
};

/**
 * The seats of the people of `keys`, by key. Those the edition has are read from its file, everybody
 * else's from the table: the file no longer names the key that goes. How many seats an office has is
 * what the edition says, but for a number an admin has stated. A placeholder stands for a board nobody
 * has counted, and is stored with one seat (D-1111).
 */
async function readSeats(
  db: Db | Tx,
  bundleId: string,
  keys: readonly string[],
  { files, officesWritten, ...input }: Reading,
): Promise<Map<string, Seat[]>> {
  const holdersStaged = files.has('officeholders');
  const today = sql`${input.today}::date`;
  const inFile = sql`${holdersStaged}::boolean and exists (
    select 1 from staging.bundle_rows sp
    where sp.bundle_id = ${bundleId}::uuid and sp.file = 'people' and sp.source_key = p.source_key)`;
  // index: people_source_key_key; officeholders_person; officeholders_office; offices_pkey,
  // offices_source_key_key; bundle_rows_key
  const rows = await db.execute<SeatRow>(
    sql`with seats as materialized (
          select p.source_key as key, o.source_key as office_key, h.seat_label, h.since, h.until,
                 h.term_end, h.term_ended_on
          from people p
          join officeholders h on h.person_id = p.id
          join offices o on o.id = h.office_id
          where p.source_key = any(${texts(keys)}) and not (${inFile})
          union all
          select s.data ->> 'person_key', s.data ->> 'office_key', s.data ->> 'seat_label',
                 (s.data ->> 'since')::date, (s.data ->> 'until')::date,
                 (s.data ->> 'term_end')::date, (s.data ->> 'term_ended_on')::date
          from staging.bundle_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = 'officeholders'
            and s.data ->> 'person_key' = any(${texts(keys)})),
        single as materialized (
          select o.id, o.source_key as office_key
          from offices o
          left join staging.bundle_rows s on not ${officesWritten}::boolean
            and s.bundle_id = ${bundleId}::uuid and s.file = 'offices' and s.source_key = o.source_key
          cross join lateral (values (s.id is null or ${seatsOverridden('o')})) as stored (seats)
          where o.source_key in (select office_key from seats)
            and case when stored.seats then o.seats else (s.data ->> 'seats')::int end = 1
            and case when stored.seats then o.seats_known
                     else coalesce((s.data ->> 'seats_known')::boolean, true) end
            and not case when s.id is null then o.placeholder
                         else coalesce((s.data ->> 'placeholder')::boolean, false) end
            and coalesce(case when s.id is null then o.body_size
                              else (s.data ->> 'body_size')::int end, 1) = 1),
        before as materialized (
          select n.office_key, p.source_key as key
          from single n
          join officeholders h on h.office_id = n.id and (h.until is null or h.until >= ${today})
          join people p on p.id = h.person_id),
        inside as (
          select office_key, key from before
          union
          select n.office_key, s.data ->> 'person_key'
          from staging.bundle_rows s
          join single n on n.office_key = s.data ->> 'office_key'
          where s.bundle_id = ${bundleId}::uuid and s.file = 'officeholders'
            and (s.data ->> 'until' is null or (s.data ->> 'until')::date >= ${today}))
        select s.key, s.office_key, s.seat_label, s.since::text as since, s.until::text as until,
               s.until is null and s.term_ended_on is null and coalesce(s.term_end >= ${today}, true) as open,
               (select array_agg(i.key) from inside i where i.office_key = s.office_key) as holders,
               (select array_agg(i.key) from before i where i.office_key = s.office_key) as before
        from seats s`,
    'objects',
  );
  const seats = new Map<string, Seat[]>();
  for (const row of rows) {
    const list = seats.get(row.key) ?? [];
    list.push({
      officeKey: row.office_key,
      seatLabel: row.seat_label,
      since: row.since,
      until: row.until,
      open: row.open,
      holders: row.holders,
      before: row.before,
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
  reading: Reading,
): Promise<JoinPlan> {
  // index: bundle_rows pkey (bundle_id, file prefix)
  const pairs = await db.execute<Pair>(
    sql`select data ->> 'old_key' as old_key, data ->> 'new_key' as new_key, data ->> 'proof' as proof,
               data ->> 'source_url' as source_url, data ->> 'quote' as quote,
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
  const people = await readPeople(db, bundleId, keys, reading.files.has('people'));
  const seats = await readSeats(db, bundleId, keys, reading);
  const { contests, parted } = await readKeptApart(
    db,
    [...people.values()].map(({ id }) => id),
  );
  const nicknames = await loadNicknamePairs(db);

  /** The seats of `key`, as the pair of the two keys sees them. */
  const seatsIn = ({ old_key, new_key }: Pair, key: string): PairSeat[] =>
    (seats.get(key) ?? []).map(({ holders, before, ...seat }) => ({
      ...seat,
      // Who is new in the seat with this edition has followed the other one.
      onlySeat:
        holders?.every((holder) => holder === old_key || holder === new_key) === true &&
        [old_key, new_key].every((one) => before?.includes(one) === true),
    }));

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
      { ...from, seats: seatsIn(pair, from.key) },
      { ...to, seats: seatsIn(pair, to.key) },
      { proof: pair.proof, formerSurname: pair.former_surname, nicknames },
    );
    return doubt ?? 'join';
  };

  const joins: Join[] = [];
  const refused: Record<string, number> = {};
  for (const pair of pairs) {
    const [from, to] = [people.get(pair.old_key), people.get(pair.new_key)];
    const verdict = judge(pair, from, to);
    if (verdict === 'join' && from !== undefined && to !== undefined) {
      const { proof, source_url, quote } = pair;
      joins.push({ from: from.id, to: to.id, shown: { proof, source_url, quote } });
    } else if (verdict !== 'join' && verdict !== 'joined') {
      refused[verdict] = (refused[verdict] ?? 0) + 1;
    }
  }
  return { joins, refused };
}

/**
 * The plan of the load that writes: whoever it joins is locked, in the order of the ids, and judged
 * again, so that a claim, a merge or a takedown is either seen by the plan or waits for the end of the
 * load. The people of a refused pair stay free.
 */
export async function planJoinsLocked(
  tx: Tx,
  bundleId: string,
  reading: Reading,
): Promise<JoinPlan> {
  const locked = new Set<string>();
  for (;;) {
    const plan = await planJoins(tx, bundleId, reading);
    const free = plan.joins.flatMap(({ from, to }) => [from, to]).filter((id) => !locked.has(id));
    if (free.length === 0) {
      return plan;
    }
    // index: people_pkey
    await tx.execute(
      sql`select id from people where id = any(${uuids(free)}) order by id for update`,
    );
    free.forEach((id) => locked.add(id));
  }
}

/** What is said of a person elsewhere (T-person_facts, T-campaign_links, T-office_past_terms). */
const SAID = [
  { table: 'person_facts', moved: 'fact_ids' },
  { table: 'campaign_links', moved: 'campaign_link_ids' },
  { table: 'office_past_terms', moved: 'past_term_ids' },
] as const;

/** The past terms that editions linked to a page through the key of one that was joined to it. */
const LATER_TERMS = 'later_past_term_ids';

/** What a parted join keeps of itself, so that a revert of the parting finds it (`moved` of a split). */
type Parted = {
  readonly bundle_id: string;
  readonly created_at: string;
  readonly was_retired_at: string | null;
  readonly past_term_ids: string[];
  readonly later_past_term_ids: string[];
  /** Not on the record of a join made before joins kept it. */
  readonly shown?: Shown;
};

/** Records what joining changes in rows an edition writes, as of `rows`: (id, before). */
const recordedAs = (bundleId: string, table: string, op: 'update' | 'retire', rows: SQL): SQL =>
  sql`insert into bundle_changes (bundle_id, table_name, row_key, op, before)
      select ${bundleId}::uuid, ${table}, jsonb_build_object('id', r.id), ${op}, r.before from ${rows} r`;

/**
 * Joins the people of a plan: candidacies, seats, facts, campaign links, past terms, other names, follows
 * and tags move to the page that stands, a follower or a post of both keeps one, and the page that goes
 * forwards to it. The offices whose holder or candidate it touches are scored again. Each join gets its
 * record in `person_merges`, with what it moved and what shows the two to be one. The seats, facts, links
 * and past terms that move and the page that goes are changes of the edition too, but for a join that
 * stands `again`: its edition has recorded them.
 */
export async function joinPeople(
  tx: Tx,
  joins: JoinPlan['joins'],
  input: { readonly bundleId: string; readonly now: Date; readonly again?: true },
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
    sql`insert into load_joins (from_id, to_id, merge_id, moved)
        select * from unnest(${uuids(joins.map((join) => join.from))},
                             ${uuids(joins.map((join) => join.to))},
                             ${uuids(joins.map(() => newId()))},
                             ${texts(joins.map(({ shown }) => JSON.stringify({ shown })))}::jsonb[])`,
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
  // index: officeholders_person, person_facts_person, campaign_links_person, office_past_terms_person;
  // person_facts and campaign_links also have retired rows, which are read whole
  for (const { table, moved } of [{ table: 'officeholders', moved: 'officeholder_ids' }, ...SAID]) {
    await move(
      moved,
      sql`moving as (update ${sql.identifier(table)} t set person_id = j.to_id from load_joins j
            where t.person_id = j.from_id returning j.from_id, t.id::text as value)`,
    );
    if (input.again === undefined) {
      await tx.execute(
        recordedAs(
          input.bundleId,
          table,
          'update',
          sql`(select v.id, jsonb_build_object('person_id', j.from_id) as before
               from load_joins j cross join lateral jsonb_array_elements_text(j.moved -> ${moved}::text) v (id))`,
        ),
      );
    }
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
  if (input.again === undefined) {
    await tx.execute(
      recordedAs(
        input.bundleId,
        'people',
        'retire',
        sql`(select p.id::text as id, jsonb_build_object('retired_at', p.retired_at) as before
             from load_joins j join people p on p.id = j.from_id)`,
      ),
    );
  }
  // index: people_pkey
  await tx.execute(
    sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved, bundle_id, created_at)
        select j.merge_id, 'merge', j.from_id, j.to_id,
               j.moved || jsonb_build_object('follower_ids', '[]'::jsonb, 'both_follower_ids', '[]'::jsonb,
                                             'tag_post_ids', '[]'::jsonb, 'both_tag_post_ids', '[]'::jsonb,
                                             'claim_id', null, 'was_retired_at', p.retired_at),
               ${input.bundleId}::uuid, ${at}
        from load_joins j join people p on p.id = j.from_id`,
  );
  await tx.execute(
    sql`update people p set merged_into = j.to_id, retired_at = ${at}
        from load_joins j where p.id = j.from_id`,
  );
  await gatherLatecomers(tx);
  await scoreOfficesOf(tx, sql`select to_id from load_joins`);
}

/** The rows that point at the page of a person: who made them, and where a join notes them. */
const POINTERS = [
  { table: 'follows', who: 'follower_id', list: 'follower_ids', both: 'both_follower_ids' },
  { table: 'post_tags', who: 'post_id', list: 'tag_post_ids', both: 'both_tag_post_ids' },
] as const;

/**
 * Sends the follows and tags of every page an edition joined to another on to the page that stands, and
 * notes them on the join.
 */
async function moveFollowers(tx: Tx): Promise<void> {
  for (const { table, who, list, both } of POINTERS) {
    const [rows, one] = [sql.identifier(table), sql.identifier(who)];
    // no index: one read of the merges, which are few; follows_target, follows_pkey; post_tags_target,
    // post_tags_pkey
    await tx.execute(
      sql`with moving as (
            delete from ${rows} f using person_merges m, people p
            where m.kind = 'merge' and m.bundle_id is not null
              and p.id = m.from_person_id and p.merged_into = m.to_person_id
              and f.target_type = 'person' and f.target_id = m.from_person_id
            returning m.id as merge_id, m.to_person_id as to_id, f.${one} as value, f.created_at),
          written as (
            insert into ${rows} (${one}, target_type, target_id, created_at)
            select value, 'person', to_id, created_at from moving on conflict do nothing
            returning target_id, ${one} as value),
          noted as (
            select v.merge_id, jsonb_agg(v.value order by v.value) as list,
                   coalesce(jsonb_agg(v.value order by v.value) filter (where w.value is null), '[]'::jsonb) as both
            from moving v left join written w on w.target_id = v.to_id and w.value = v.value
            group by v.merge_id)
          update person_merges m
          set moved = m.moved || jsonb_build_object(
                ${list}::text, coalesce(m.moved -> ${list}::text, '[]'::jsonb) || n.list,
                ${both}::text, coalesce(m.moved -> ${both}::text, '[]'::jsonb) || n.both)
          from noted n where m.id = n.merge_id`,
    );
  }
}

/** The requests for a removal that waited on the page that went, by id. */
const REQUESTS = 'request_ids';

/**
 * Sends on what is at a page that went, and notes it on the join: follows, tags and requests for a
 * removal that wait. In the join itself, and once more after the load has committed, for what came
 * while it was being written; a claim waits for the load by itself.
 */
export async function gatherLatecomers(tx: Tx): Promise<void> {
  await moveFollowers(tx);
  // no index: open requests and merges are few; people_pkey
  await tx.execute(
    sql`with moving as (
          update removal_requests q set target_id = m.to_person_id
          from person_merges m
          join people p on p.id = m.from_person_id and p.merged_into = m.to_person_id
          where m.kind = 'merge' and m.bundle_id is not null
            and q.target_type = 'person' and q.target_id = m.from_person_id and q.status = 'open'
          returning m.id as merge_id, q.id as value),
        noted as (select merge_id, jsonb_agg(value order by value) as list from moving group by 1)
        update person_merges m
        set moved = m.moved || jsonb_build_object(
              ${REQUESTS}::text, coalesce(m.moved -> ${REQUESTS}::text, '[]'::jsonb) || n.list)
        from noted n where m.id = n.merge_id`,
  );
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
  readonly bundleId: string;
  readonly createdAt: string;
  readonly moved: Readonly<Record<string, unknown>> & { readonly shown?: Shown };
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
    sql`select m.from_person_id as "fromPersonId", m.to_person_id as "toPersonId", m.moved,
               m.bundle_id as "bundleId", m.created_at::text as "createdAt"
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
  for (const { table, who, list, both } of POINTERS) {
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
  // index: removal_requests_pkey
  await tx.execute(
    sql`update removal_requests q set target_id = ${from}
        where q.target_type = 'person' and q.target_id = ${to} and q.status = 'open'
          and q.id::text = any(${moved(REQUESTS)})`,
  );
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
 * its photo, its website or a seat, that one whatever first day the other record gives it. So is a hold
 * on, or a correction of, an item of money or record. No page had any when they were joined
 * (`decided`). The caller, or the load it is part of, then applies the takedowns. An admin finds a line
 * of it in the audit log.
 */
async function keepDownForBoth(
  tx: Tx,
  { fromPersonId, toPersonId }: Undone,
  adminId: string | null,
): Promise<void> {
  const ids = uuids([fromPersonId, toPersonId]);
  const pages = sql`(select a.source_key as key, b.source_key as other, b.id as other_id from people a, people b
                     where a.id = any(${ids}) and b.id = any(${ids}) and a.id <> b.id)`;
  // index: suppressions_target_key; people_pkey; no index for the key of a person in that of a seat:
  // takedowns are few
  const kept = await tx.execute<{ id: string }>(
    sql`insert into suppressions (id, target_table, target_key, field, reason, request_id, created_by, created_at)
        select distinct on (k.target_table, k.key, k.field)
               gen_random_uuid(), k.target_table, k.key, k.field, k.reason, k.request_id, k.created_by,
               k.created_at
        from (select x.*, case x.target_table when 'people' then g.other
                            else split_part(x.target_key, '|', 1) || '|' || g.other || ${ANY_FIRST_DAY}::text end as key
              from ${pages} g
              join suppressions x on (x.target_table = 'people' and x.target_key = g.key)
                or (x.target_table = 'officeholders' and ${namesPerson(sql`x.target_key`, sql`g.key`)})) k
        order by k.target_table, k.key, k.field, k.created_at, k.id
        on conflict (target_table, target_key, field) do nothing
        returning id`,
    'objects',
  );
  const corrected = await keepCorrectionsForBoth(tx, pages);
  if (kept.length + corrected === 0) {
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

/** The table of a corrected item whose row takes its id from its key. */
const ITEM_TABLES: Readonly<
  Record<string, 'finance_filer_links' | 'position_claims' | 'person_quotes'>
> = {
  finance_link: 'finance_filer_links',
  claim: 'position_claims',
  person_quote: 'person_quotes',
};

/**
 * Writes each hold and correction that names one of the two people in its key for the other as well; one
 * a bundle carries is written as one in force, since the files have it under the first key alone.
 * Returns how many it wrote.
 */
async function keepCorrectionsForBoth(tx: Tx, pages: SQL): Promise<number> {
  let written = 0;
  for (const { table, stands } of CORRECTIONS) {
    const rows = sql.identifier(table);
    // no index for the key of a person in another: corrections are few
    const found = await tx.execute<{ id: string; type: string; key: string; person_id: string }>(
      sql`select x.id, x.target_type as type, substr(k.key, 2, length(k.key) - 2) as key, g.other_id as person_id
          from ${rows} x
          join ${pages} g on ${namesPerson(sql`x.target_key`, sql`g.key`)}
          cross join lateral (
            select replace('|' || x.target_key || '|', '|' || g.key || '|', '|' || g.other || '|') as key) k
          where ${stands} order by x.created_at, x.id`,
      'objects',
    );
    for (const { id, type, key, person_id } of found) {
      const item = key.endsWith('|*') ? undefined : ITEM_TABLES[type];
      const over = {
        id: newId(),
        target_key: key,
        person_id,
        ...(item === undefined ? {} : { target_id: civicId(item, key) }),
        status: 'active',
        exported_at: null,
        retired_at: null,
        retire_reason: null,
        retired_by_bundle_id: null,
      };
      // index: record_holds_pkey, record_overrides_pkey; <table>_one_target
      const inserted = await tx.execute<{ id: string }>(
        sql`insert into ${rows} select r.* from ${rows} x
              cross join lateral jsonb_populate_record(x, ${JSON.stringify(over)}::jsonb) r
              where x.id = ${id}::uuid
            on conflict do nothing returning id`,
        'objects',
      );
      written += inserted.length;
    }
  }
  return written;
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

/**
 * Undoes a join and keeps the two apart: no pair, filing or load joins them again (`kind` split). The
 * record names the edition that parted them, where one did, and what is needed to join them again.
 */
async function part(
  tx: Tx,
  input: {
    readonly mergeId: string;
    readonly bundleId: string | null;
    readonly adminId: string | null;
    readonly now: Date;
  },
): Promise<Undone | null> {
  const undone = await undoJoin(tx, input.mergeId, { ...input, restore: false });
  if (undone === null) {
    return null;
  }
  const wasRetiredAt = undone.moved.was_retired_at;
  const join: Parted = {
    bundle_id: undone.bundleId,
    created_at: undone.createdAt,
    was_retired_at: typeof wasRetiredAt === 'string' ? wasRetiredAt : null,
    past_term_ids: movedIds(undone.moved, 'past_term_ids'),
    later_past_term_ids: movedIds(undone.moved, LATER_TERMS),
    ...(undone.moved.shown === undefined ? {} : { shown: undone.moved.shown }),
  };
  await tx.execute(
    sql`insert into person_merges (id, kind, from_person_id, to_person_id, moved, admin_id, bundle_id, created_at)
        values (${newId()}::uuid, 'split', ${undone.toPersonId}::uuid, ${undone.fromPersonId}::uuid,
                '{"candidacy_ids": [], "officeholder_ids": [], "aliases": [], "follower_ids": [],
                  "tag_post_ids": [], "claim_id": null}'::jsonb
                || jsonb_build_object('join', ${JSON.stringify(join)}::jsonb),
                ${input.adminId}::uuid, ${input.bundleId}::uuid, ${input.now.toISOString()}::timestamptz)`,
  );
  return undone;
}

/** Parts the people of the joins an edition contradicts, before it is written; returns how many. */
export async function partPeople(
  tx: Tx,
  mergeIds: readonly string[],
  input: { readonly bundleId: string; readonly now: Date },
): Promise<number> {
  let parted = 0;
  for (const mergeId of mergeIds) {
    parted += (await part(tx, { mergeId, ...input, adminId: null })) === null ? 0 : 1;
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
  const undone = await part(tx, { ...input, bundleId: null });
  if (undone === null) {
    return null;
  }
  await applyTakedowns(tx, { now: input.now });
  return { fromPersonId: undone.fromPersonId, toPersonId: undone.toPersonId };
}

/** A record of a parting, by the people of the join it undid. */
type Parting = {
  readonly from_id: string;
  readonly to_id: string;
  readonly parted_at: string;
  /** An admin parted the two, not an edition. */
  readonly by_admin: boolean;
  readonly join: Parted;
};

/** SQL: what a deleted record of a parting `m` answers. */
const PARTING = sql`m.to_person_id as from_id, m.from_person_id as to_id,
                    m.created_at::text as parted_at, m.bundle_id is null as by_admin,
                    m.moved -> 'join' as join`;

/**
 * Joins two people again as they were before they were parted, unless something speaks against it since:
 * a decision about either page, a contest both stand in, another join, or the undoing of the edition
 * whose join it was. `undoing` are the editions being undone now. Returns whether they are joined.
 */
async function joinAgain(
  tx: Tx,
  { from_id, to_id, parted_at, join }: Parting,
  input: { readonly now: Date; readonly undoing: SQL },
): Promise<boolean> {
  const ids = uuids([from_id, to_id]);
  // index: people_pkey
  await tx.execute(sql`select id from people where id = any(${ids}) order by id for update`);
  const since = sql`${parted_at}::timestamptz`;
  // index: people_pkey; data_bundles_pkey; candidacies_person_election_key (prefix); no index for
  // people.merged_into: one read
  const [free] = await tx.execute<{ id: string }>(
    sql`select f.id from people f
        join people t on t.id = ${to_id}::uuid and t.merged_into is null
                      and (t.retired_at is null or f.retired_at is not null)
        join data_bundles b on b.id = ${join.bundle_id}::uuid and b.status <> 'reverted'
                            and b.id <> all(${input.undoing})
        where f.id = ${from_id}::uuid and f.merged_into is null
          and not exists (select 1 from people o where o.merged_into in (f.id, t.id))
          and not exists (select 1 from candidacies c join candidacies d on d.election_id = c.election_id
                          where c.person_id = f.id and d.person_id = t.id)
          and not exists (select 1 from people p where p.id in (f.id, t.id)
                          and ${decidedSql(sql`p.source_key`, since)})`,
    'objects',
  );
  if (free === undefined) {
    return false;
  }
  const shown = join.shown === undefined ? {} : { shown: join.shown };
  await joinPeople(tx, [{ from: from_id, to: to_id, ...shown }], {
    bundleId: join.bundle_id,
    now: input.now,
    again: true,
  });
  await tx.execute(sql`drop table load_joins`);
  // The record is that of the first join again, with the terms that have come since on their own list.
  // index: person_merges_from
  await tx.execute(
    sql`update person_merges m
        set created_at = ${join.created_at}::timestamptz,
            moved = m.moved || jsonb_build_object(
              'was_retired_at', ${join.was_retired_at}::text,
              ${LATER_TERMS}::text, ${JSON.stringify(join.later_past_term_ids)}::jsonb,
              'past_term_ids', (
                select coalesce(jsonb_agg(distinct v.id), '[]'::jsonb)
                from jsonb_array_elements_text(m.moved -> 'past_term_ids'
                                               || ${JSON.stringify(join.past_term_ids)}::jsonb) v (id)
                where v.id <> all(${texts(join.later_past_term_ids)})))
        where m.kind = 'merge' and m.from_person_id = ${from_id}::uuid and m.to_person_id = ${to_id}::uuid`,
  );
  return true;
}

/**
 * An admin's word that two records which were joined and parted again are one person after all. An edition
 * may join them from now on. Where an admin had parted them, which this takes back, or where the page that
 * went has nothing of its own left, so that no edition could show who it was, the join they had stands
 * again at once, if nothing speaks against it since. Answers the two, or null when no parted join of them
 * is on record: people an admin split by hand stay two.
 */
export async function allowPersonPair(
  tx: Tx,
  input: {
    readonly personIds: readonly [string, string];
    readonly adminId: string;
    readonly now: Date;
  },
): Promise<{ fromPersonId: string; toPersonId: string; joined: boolean } | null> {
  const ids = uuids(input.personIds);
  // index: person_merges_from
  const partings = await tx.execute<Parting>(
    sql`delete from person_merges m
        where m.kind = 'split' and m.moved ? 'join'
          and m.from_person_id = any(${ids}) and m.to_person_id = any(${ids})
        returning ${PARTING}`,
    'objects',
  );
  const last = partings.reduce<Parting | null>(
    (a, b) => (a === null || Date.parse(b.parted_at) > Date.parse(a.parted_at) ? b : a),
    null,
  );
  if (last === null) {
    return null;
  }
  // index: people_pkey
  const [gone] = await tx.execute<{ id: string }>(
    sql`select id from people where id = ${last.from_id}::uuid and retired_at is not null`,
    'objects',
  );
  const joined =
    (last.by_admin || gone !== undefined) &&
    (await joinAgain(tx, last, { now: input.now, undoing: uuids([]) }));
  await recordSystemAdminAction(tx, {
    adminId: input.adminId,
    action: 'person.pair_allowed',
    target: { type: 'person', id: last.from_id, other_id: last.to_id, joined },
  });
  // The next load reads the pairs also where their file is the one it read last.
  await readEverythingNext(tx);
  return { fromPersonId: last.from_id, toPersonId: last.to_id, joined };
}

/**
 * Undoes every join the bundles made that stands, before their changes are undone: a person an edition
 * made is kept while a candidacy names them, and must not keep the other's. The pair may come again.
 */
export async function undoJoinsOf(tx: Tx, bundles: SQL, now: Date): Promise<void> {
  // index: person_merges_bundle
  const rows = await tx.execute<{ id: string }>(
    sql`select id from person_merges where bundle_id = any(${bundles}) and kind = 'merge' order by id`,
    'objects',
  );
  for (const { id } of rows) {
    await undoJoin(tx, id, { now, restore: true, adminId: null });
  }
}

/**
 * After the bundles' changes are undone: whom the edition of a join parted from it stands joined again,
 * since a parting of an edition that is undone is no decision (joinAgain).
 */
export async function undoPartingsOf(tx: Tx, bundles: SQL, now: Date): Promise<void> {
  // index: person_merges_bundle
  const partings = await tx.execute<Parting>(
    sql`delete from person_merges m where m.kind = 'split' and m.bundle_id = any(${bundles})
        returning ${PARTING}`,
    'objects',
  );
  for (const parting of partings) {
    await joinAgain(tx, parting, { now, undoing: bundles });
  }
}

/**
 * Gives the seats and past terms that undoing the bundles' changes wrote again to whom they are of. A
 * change names the person who had the row when it was made, and since then two may have been parted, or
 * that person's page may have gone on to another: a seat is of the person in its own key, and a past
 * term, which has no such key, of the one it was taken from (`join`).
 */
export async function returnRestored(tx: Tx, bundles: SQL): Promise<void> {
  const restored = (table: string): SQL =>
    sql`(select (c.row_key ->> 'id')::uuid from bundle_changes c
         where c.bundle_id = any(${bundles}) and c.table_name = ${table} and c.op in ('update', 'delete'))`;
  // index: bundle_changes_bundle; officeholders_pkey; people_pkey, people_source_key_key; person_merges_from
  await tx.execute(
    sql`update officeholders h set person_id = s.person_id
        from (select x.id, ${standingPerson(sql`k.id`)} as person_id
              from officeholders x
              join people w on w.id = x.person_id
              join people k on k.source_key = ${seatPerson(sql`x.source_key`)}
              where x.id in ${restored('officeholders')}
                and (w.merged_into is not null
                     or exists (select 1 from person_merges m
                                where m.kind = 'split' and m.from_person_id = w.id and m.to_person_id = k.id))) s
        where h.id = s.id and s.person_id is not null and s.person_id <> h.person_id`,
  );
  // index: office_past_terms_pkey; people_pkey; no index: partings are few
  await tx.execute(
    sql`update office_past_terms t set person_id = m.to_person_id
        from person_merges m join people p on p.id = m.to_person_id and p.merged_into is null
        where m.kind = 'split' and t.person_id = m.from_person_id
          and t.id in ${restored('office_past_terms')}
          and (m.moved #> '{join,past_term_ids}' ? t.id::text
               or m.moved #> '{join,later_past_term_ids}' ? t.id::text)`,
  );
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
