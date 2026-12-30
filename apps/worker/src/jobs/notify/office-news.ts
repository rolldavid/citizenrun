import {
  loadNicknamePairs,
  namedInResultSql,
  officeTodaySql,
  personTakenDown,
  seatsKnownSql,
} from '@citizenrun/db';
import type { Db, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE, localDateTimeIn } from '@citizenrun/shared';
import type { NicknamePairs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import {
  MAX_MERGE_HOPS,
  NEWS_MAX_AGE_DAYS,
  hasTellableStart,
  newHoldersOf,
  rowsBefore,
} from './new-holders.ts';
import type { Baseline, Contest, HolderRow, PersonRow } from './new-holders.ts';

// The news of a full load (J-notify.event, `office_news`): the election days whose results it
// certified and the offices whose holder it changed, read from what the load recorded
// (T-bundle_changes) against the rows as they stand when the notice goes out. The rows before the
// load are the live ones with every change since its start undone, so a later load that took the
// news back, or a load that is run again, tells nobody anything untrue.
//
// Every rule here errs on the side of no notice: a value that may be a correction, a renamed
// person, or the day of our own read is not news.

/** The offices whose holders are read at once. */
const HOLDER_OFFICES_PER_READ = 2000;

/** One office's certified results of one election day. */
export type CertifiedResult = {
  officeId: string;
  electionDate: string;
  /** Whom the result names, of the people somebody follows; empty while only offices are told of. */
  people: readonly string[];
};

/** The newest holder of one office, their first day, and who more took a seat with them. */
export type NewHolder = {
  officeId: string;
  personId: string;
  since: string;
  others: readonly { personId: string; since: string }[];
};

/** The office has a follower whose account is active. */
function followed(officeId: SQL): SQL {
  return sql`exists (select 1 from follows f join users u on u.id = f.follower_id and u.status = 'active'
                     where f.target_type = 'office' and f.target_id = ${officeId})`;
}

/**
 * Everybody somebody follows and whom they were merged into, as the statement's `followed_people`: nobody
 * while the followers of people are not told.
 */
function followedPeopleSql(tellPeople: boolean): SQL {
  // index: follows_target, people_pkey
  return sql`followed_people as materialized (
          with recursive chain(id, hops) as (
            select f.target_id, 0 from follows f where f.target_type = 'person' and ${tellPeople}::boolean
            union
            select p.merged_into, c.hops + 1 from chain c join people p on p.id = c.id
            where p.merged_into is not null and c.hops < ${MAX_MERGE_HOPS}::int)
          select distinct id from chain)`;
}

/** Whom the certified results of these days name, of the people somebody follows. */
async function namedPeople(
  db: Db | Tx,
  days: readonly { officeId: string; electionDate: string }[],
): Promise<ReadonlyMap<string, string[]>> {
  if (days.length === 0) {
    return new Map();
  }
  // index: elections_contest_key, candidacies_election, results_election
  const rows = await db.execute<{ office_id: string; election_date: string; person_id: string }>(
    sql`with ${followedPeopleSql(true)}
        select distinct e.office_id, e.election_date::text as election_date, c.person_id
        from unnest(${sql.param(days.map((day) => day.officeId))}::uuid[],
                    ${sql.param(days.map((day) => day.electionDate))}::date[]) as d(office_id, held_on)
        join elections e on e.office_id = d.office_id and e.election_date = d.held_on
        join candidacies c on c.election_id = e.id and ${namedInResultSql('c')}
        join followed_people fp on fp.id = c.person_id`,
    'objects',
  );
  return new Map(
    [...groupBy(rows, (row) => `${row.office_id}:${row.election_date}`)].map(([key, some]) => [
      key,
      some.map((row) => row.person_id),
    ]),
  );
}

/** The first change of a result the bundle recorded: what stood before the load is before this one. */
function firstResultChange(bundleId: string): SQL {
  return sql`(select min(id) from bundle_changes
              where bundle_id = ${bundleId}::uuid and table_name = 'results')`;
}

/** The office was not there, or was retired, before the load: nothing about it has changed since. */
function officeIsNew(bundleId: string, officeId: SQL): SQL {
  return sql`exists (select 1 from bundle_changes oc
    where oc.bundle_id = ${bundleId}::uuid and oc.table_name = 'offices'
      and oc.row_key ->> 'id' = (${officeId})::text
      and (oc.op = 'insert' or (oc.op = 'update' and jsonb_typeof(oc.before -> 'retired_at') = 'string')))`;
}

/**
 * When the edition before this one was loaded; null when there is none, and then nothing is news: a
 * first load fills the page and changes nothing on it. The committed sample is no edition. Null as
 * well when the bundle's records were cleared.
 */
export async function editionBefore(db: Db | Tx, bundleId: string): Promise<Date | null> {
  // index: data_bundles_pkey, data_bundles_loaded
  const [row] = await db.execute<{ loaded_at: string | Date | null }>(
    sql`select (select max(e.loaded_at) from data_bundles e
                where e.kind = 'full' and e.loaded_at < b.loaded_at and e.id <> b.id
                  and e.version not like 'sample-%') as loaded_at
        from data_bundles b
        where b.id = ${bundleId}::uuid and b.kind = 'full' and b.changes_purged_at is null`,
    'objects',
  );
  return row === undefined || row.loaded_at === null ? null : new Date(row.loaded_at);
}

/**
 * The offices and election days whose certified results the bundle brought, newest day first: a
 * result that is new and certified, or was there and is certified now. Left out: a day more than
 * NEWS_MAX_AGE_DAYS ago or still to come, a result with no source, an office nobody follows whose
 * result names nobody who is followed (`tellPeople`), one that is retired or new, a state whose
 * offices of that level had no certified result before (a first load), a day of which the office
 * already had certified results, and a contest certified under another day nearby (a corrected
 * date).
 */
export async function readCertifiedResults(
  db: Db | Tx,
  input: HolderNews,
): Promise<CertifiedResult[]> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  // index: bundle_changes_bundle, bundle_changes_pkey, results_pkey, results_contest_key,
  // offices_pkey, office_types_pkey, jurisdictions_pkey, follows_target, users_pkey
  const rows = await db.execute<{ office_id: string; election_date: string }>(
    sql`with ${followedPeopleSql(input.tellPeople)},
        named_days as materialized (
          select distinct e.office_id, e.election_date
          from followed_people fp
          join candidacies c on c.person_id = fp.id and ${namedInResultSql('c')}
          join elections e on e.id = c.election_id
        ),
        recent as materialized (   -- certified by this load or a later one
          select distinct (c.row_key ->> 'id')::uuid as id,
                 bool_or(c.bundle_id = ${input.bundleId}::uuid) as mine
          from bundle_changes c
          where c.table_name = 'results' and c.id >= ${firstResultChange(input.bundleId)}
            and (c.op = 'insert' or (c.op = 'update' and c.before -> 'certified' = 'false'::jsonb))
          group by 1
        ),
        fresh as materialized (
          select r.office_id, r.election_date, r.kind, r.party, r.seat, o.state, ot.level
          from recent
          join results r on r.id = recent.id and r.certified and r.source_url is not null
          join offices o on o.id = r.office_id and o.retired_at is null
          join office_types ot on ot.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id and j.retired_at is null
          where recent.mine
            and r.election_date <= ${today}
            and r.election_date >= ${today} - ${NEWS_MAX_AGE_DAYS}::int
            and (${followed(sql`o.id`)}
                 or (o.id, r.election_date) in (select office_id, election_date from named_days))
            and not ${officeIsNew(input.bundleId, sql`o.id`)}
        ),
        standing as materialized (   -- certified before this load; joined once, never per office
          select e.office_id, e.election_date, e.kind, e.party, e.seat
          from results e left join recent on recent.id = e.id
          where e.certified and recent.id is null
          union all   -- or certified until this load, whose contest has a row for each seat now
          select (c.before ->> 'office_id')::uuid, (c.before ->> 'election_date')::date,
                 c.before ->> 'kind', c.before ->> 'party', c.before ->> 'seat'
          from bundle_changes c
          where c.table_name = 'results' and c.op = 'delete'
            and c.id >= ${firstResultChange(input.bundleId)}
            and c.before -> 'certified' = 'true'::jsonb
            and (c.row_key ->> 'id')::uuid not in (select id from recent)
        ),
        covered as materialized (
          select distinct eo.state, et.level
          from standing s
          join offices eo on eo.id = s.office_id
          join office_types et on et.id = eo.office_type_id
        ),
        settled as materialized (   -- the day was told of, or is a corrected one
          select distinct f.office_id, f.election_date
          from fresh f
          join standing s on s.office_id = f.office_id
          where s.election_date = f.election_date
             or (s.kind = f.kind and s.party is not distinct from f.party
                 and (s.seat is null or f.seat is null or s.seat = f.seat)
                 and abs(f.election_date - s.election_date) <= ${NEWS_MAX_AGE_DAYS}::int)
        )
        select distinct f.office_id, f.election_date::text as election_date
        from fresh f
        join covered on covered.state = f.state and covered.level = f.level
        left join settled on settled.office_id = f.office_id
                         and settled.election_date = f.election_date
        where settled.office_id is null
        order by election_date desc, f.office_id`,
    'objects',
  );
  const results = rows.map((row) => ({
    officeId: row.office_id,
    electionDate: row.election_date,
  }));
  const named = input.tellPeople ? await namedPeople(db, results) : new Map<string, string[]>();
  return results.map((result) => ({
    ...result,
    people: named.get(`${result.officeId}:${result.electionDate}`) ?? [],
  }));
}

/** The news of one load; `tellPeople` adds the news of people somebody follows. */
type HolderNews = { bundleId: string; now: Date; tellPeople: boolean };

type HolderOffice = {
  id: string;
  timezone: string;
  /** Null when no source states them. */
  seats: number | null;
  /** The seats a source calls vacant now. */
  vacant: number | null;
};

/** One change of a holder's row; `before` is whole when the row was deleted. */
type HolderHistory = {
  id: number;
  bundleId: string;
  row_id: string;
  op: string;
  before: Partial<HolderRow> | null;
};

/** A load whose changes are still on file. */
type LoadOnFile = {
  /** Its first change of an office or a holder; null when it changed none. */
  first: number | null;
  /** When the edition before it was loaded; null when it was the first one. */
  previousLoad: Date | null;
};

/** What every office is read with. */
type HolderContext = {
  input: HolderNews;
  loads: ReadonlyMap<string, LoadOnFile>;
  /** The changes of the vacant seats of an office, the oldest first. */
  vacancies: ReadonlyMap<string, { id: number; vacant: number | null }[]>;
  pairs: NicknamePairs;
};

/** The rows by `key`, each list in the order of `rows`. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): ReadonlyMap<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const known = out.get(key(row));
    if (known === undefined) {
      out.set(key(row), [row]);
    } else {
      known.push(row);
    }
  }
  return out;
}

/** The followed offices with a holder whose first day is news by its age, neither retired nor new. */
async function readHolderOffices(db: Db | Tx, input: HolderNews): Promise<HolderOffice[]> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  // index: officeholders_office, offices_pkey, jurisdictions_pkey, bundle_changes_bundle,
  // follows_target, users_pkey
  const rows = await db.execute<Omit<HolderOffice, 'timezone'> & { timezone: string | null }>(
    sql`with ${followedPeopleSql(input.tellPeople)}
        select o.id, j.timezone, case when ${seatsKnownSql('o')} then o.seats end as seats,
               o.vacant_seats_up_next as vacant
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id and j.retired_at is null
        where o.retired_at is null
          and o.id in (select h.office_id from officeholders h
                       where h.until is null and h.since <= ${today}
                         and h.since >= ${today} - ${NEWS_MAX_AGE_DAYS}::int)
          and (${followed(sql`o.id`)}
               or exists (select 1 from officeholders ph
                          where ph.office_id = o.id and ph.until is null
                            and ph.person_id in (select id from followed_people)))
          and not ${officeIsNew(input.bundleId, sql`o.id`)}
        order by o.id`,
    'objects',
  );
  return rows.map((row) => ({ ...row, timezone: row.timezone ?? FALLBACK_TIME_ZONE }));
}

/** The full loads whose changes are on file, by bundle. */
async function readLoads(db: Db | Tx): Promise<ReadonlyMap<string, LoadOnFile>> {
  // index: data_bundles_loaded, bundle_changes_bundle
  const rows = await db.execute<{
    id: string;
    first: string | null;
    previous: string | Date | null;
  }>(
    sql`select b.id, c.first::text as first,
               (select max(e.loaded_at) from data_bundles e
                where e.kind = 'full' and e.loaded_at < b.loaded_at and e.id <> b.id
                  and e.version not like 'sample-%') as previous
        from data_bundles b
        left join lateral (select min(x.id) as first from bundle_changes x
                           where x.bundle_id = b.id
                             and x.table_name in ('offices', 'officeholders')) c on true
        where b.kind = 'full' and b.changes_purged_at is null`,
    'objects',
  );
  return new Map(
    rows.map((row) => [
      row.id,
      {
        first: row.first === null ? null : Number(row.first),
        previousLoad: row.previous === null ? null : new Date(row.previous),
      },
    ]),
  );
}

/** What the loads on file changed in the vacant seats a source states, by office. */
async function readVacancyChanges(
  db: Db | Tx,
  bundleIds: readonly string[],
): Promise<HolderContext['vacancies']> {
  // index: bundle_changes_bundle
  const rows = await db.execute<{ id: string; office_id: string; vacant: number | null }>(
    sql`select c.id::text as id, c.row_key ->> 'id' as office_id,
               (c.before ->> 'vacant_seats_up_next')::int as vacant
        from bundle_changes c
        where c.bundle_id = any(${sql.param([...bundleIds])}::uuid[]) and c.table_name = 'offices'
          and c.op = 'update' and c.before ? 'vacant_seats_up_next'
        order by c.id`,
    'objects',
  );
  return groupBy(
    rows.map((row) => ({ id: Number(row.id), office: row.office_id, vacant: row.vacant })),
    (row) => row.office,
  );
}

/** The holders' rows of these offices as they stand now. */
async function readHolders(db: Db | Tx, officeIds: readonly string[]): Promise<HolderRow[]> {
  // index: officeholders_office
  return db.execute<HolderRow>(
    sql`select h.id, h.office_id, h.person_id, h.seat_label, h.since::text as since,
               h.until::text as until, h.term_end::text as term_end,
               h.term_ended_on::text as term_ended_on, h.field_meta
        from officeholders h where h.office_id = any(${sql.param([...officeIds])}::uuid[])`,
    'objects',
  );
}

/** What the loads on file changed in the holders of these offices, by office, the newest change first. */
async function readHolderChanges(
  db: Db | Tx,
  input: {
    bundleIds: readonly string[];
    officeIds: readonly string[];
    live: readonly HolderRow[];
  },
): Promise<ReadonlyMap<string, HolderHistory[]>> {
  // index: bundle_changes_bundle. A deleted row was recorded whole, so it names its office.
  const rows = await db.execute<{
    id: string;
    bundle_id: string;
    row_id: string;
    op: string;
    before: Partial<HolderRow> | null;
  }>(
    sql`select c.id::text as id, c.bundle_id, c.row_key ->> 'id' as row_id, c.op, c.before
        from bundle_changes c
        where c.bundle_id = any(${sql.param([...input.bundleIds])}::uuid[])
          and c.table_name = 'officeholders'
          and case when c.op = 'delete'
                   then c.before ->> 'office_id' = any(${sql.param([...input.officeIds])}::text[])
                   else c.row_key ->> 'id' = any(${sql.param(input.live.map((row) => row.id))}::text[]) end
        order by c.id desc`,
    'objects',
  );
  const officeOf = new Map(input.live.map((row) => [row.id, row.office_id]));
  return groupBy(
    rows.map(({ bundle_id: bundleId, ...row }) => ({ ...row, id: Number(row.id), bundleId })),
    (row) => row.before?.office_id ?? officeOf.get(row.row_id) ?? '',
  );
}

/** Every person of `ids`, and those they were merged into. */
async function readPeople(
  db: Db | Tx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, PersonRow>> {
  // index: people_pkey, suppressions_target_key, people_source_key_key
  const rows = await db.execute<PersonRow>(
    sql`with recursive chain(id, hops) as (
          select x::uuid, 0 from unnest(${sql.param([...ids])}::text[]) x
          union
          select p.merged_into, c.hops + 1 from chain c join people p on p.id = c.id
          where p.merged_into is not null and c.hops < ${MAX_MERGE_HOPS}::int)
        select p.id, p.merged_into, p.first_name, p.middle_name, p.last_name, p.suffix,
               p.retired_at is null and not p.roster_only and not ${personTakenDown(sql`p.id`)} as shown
        from people p where p.id in (select id from chain)`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/** The election days of these offices with the certified winners of each; a primary seats nobody. */
async function readContests(
  db: Db | Tx,
  officeIds: readonly string[],
): Promise<ReadonlyMap<string, Contest[]>> {
  // index: results_contest_key
  const rows = await db.execute<{ office_id: string; held_on: string; winners: string[] | null }>(
    sql`select r.office_id, r.election_date::text as held_on,
               array_agg(e ->> 'name') filter (where r.certified and e -> 'winner' = 'true'::jsonb) as winners
        from results r
        left join lateral jsonb_array_elements(
          case when jsonb_typeof(r.candidates) = 'array' then r.candidates else '[]'::jsonb end) e on true
        where r.office_id = any(${sql.param([...officeIds])}::uuid[])
          and r.kind in ('general', 'general_runoff', 'special')
        group by r.office_id, r.election_date`,
    'objects',
  );
  return groupBy(
    rows.map((row) => ({ office: row.office_id, heldOn: row.held_on, winners: row.winners })),
    (row) => row.office,
  );
}

/** The rows and the vacant seats of an office before one load; null when that load was the first. */
function baselineOf(
  office: HolderOffice,
  load: LoadOnFile,
  rows: { live: readonly HolderRow[]; history: readonly HolderHistory[] },
  vacancies: readonly { id: number; vacant: number | null }[],
): Baseline | null {
  const { first, previousLoad } = load;
  if (previousLoad === null) {
    return null;
  }
  // A load that changed no office and no holder leaves nothing to undo.
  const undone = first === null ? [] : rows.history.filter((change) => change.id >= first);
  const vacancy = first === null ? undefined : vacancies.find((change) => change.id >= first);
  return {
    rows: rowsBefore(rows.live, undone),
    knownThrough: localDateTimeIn(office.timezone, previousLoad).date,
    vacant: vacancy === undefined ? office.vacant : vacancy.vacant,
  };
}

/** The new holders of some offices; what makes a holder new is `newHoldersOf`. */
async function newHoldersIn(
  db: Db | Tx,
  offices: readonly HolderOffice[],
  { input, loads, vacancies, pairs }: HolderContext,
): Promise<NewHolder[]> {
  const load = loads.get(input.bundleId);
  if (load === undefined) {
    return [];
  }
  const all = groupBy(
    await readHolders(
      db,
      offices.map((office) => office.id),
    ),
    (row) => row.office_id,
  );
  const asked = offices
    .map((office) => ({ office, today: localDateTimeIn(office.timezone, input.now).date }))
    .filter(({ office, today }) =>
      all.get(office.id)?.some((row) => hasTellableStart(row, { ...office, today })),
    );
  if (asked.length === 0) {
    return [];
  }
  const officeIds = asked.map(({ office }) => office.id);
  const live = officeIds.flatMap((id) => all.get(id) ?? []);
  const changes = await readHolderChanges(db, { bundleIds: [...loads.keys()], officeIds, live });
  const contests = await readContests(db, officeIds);
  const people = await readPeople(db, [
    ...new Set(
      [...live, ...[...changes.values()].flat().map((change) => change.before)].flatMap((row) =>
        row?.person_id === undefined ? [] : [row.person_id],
      ),
    ),
  ]);
  return asked.flatMap(({ office, today }) => {
    const rows = { live: all.get(office.id) ?? [], history: changes.get(office.id) ?? [] };
    const seatsVacant = vacancies.get(office.id) ?? [];
    const previous = baselineOf(office, load, rows, seatsVacant);
    if (previous === null) {
      return [];
    }
    const isBefore = (change: HolderHistory): boolean =>
      load.first === null || change.id < load.first;
    const [first, ...others] = newHoldersOf({
      today,
      timezone: office.timezone,
      seats: office.seats,
      live: rows.live,
      previous,
      arrival: (rowId) => {
        const brought = rows.history.find(
          (change) =>
            isBefore(change) &&
            change.row_id === rowId &&
            (change.op === 'insert' || change.before?.since !== undefined),
        );
        const by = brought === undefined ? undefined : loads.get(brought.bundleId);
        return by === undefined ? null : baselineOf(office, by, rows, seatsVacant);
      },
      dropped: rows.history.flatMap((change) =>
        change.op === 'delete' && isBefore(change)
          ? [{ ...(change.before as HolderRow), id: change.row_id }]
          : [],
      ),
      contests: contests.get(office.id) ?? [],
      people,
      pairs,
    });
    return first === undefined ? [] : [{ officeId: office.id, ...first, others }];
  });
}

/**
 * The offices whose holder the bundle changed, newest first day first, with the person to name. A
 * holder an earlier load brought is among them when their first day has come since, or a page has
 * stated it again since it was read on that very day.
 */
export async function readNewHolders(db: Db | Tx, input: HolderNews): Promise<NewHolder[]> {
  const offices = await readHolderOffices(db, input);
  if (offices.length === 0) {
    return [];
  }
  const loads = await readLoads(db);
  const context: HolderContext = {
    input,
    loads,
    vacancies: await readVacancyChanges(db, [...loads.keys()]),
    pairs: await loadNicknamePairs(db),
  };
  const out: NewHolder[] = [];
  for (let start = 0; start < offices.length; start += HOLDER_OFFICES_PER_READ) {
    const some = offices.slice(start, start + HOLDER_OFFICES_PER_READ);
    out.push(...(await newHoldersIn(db, some, context)));
  }
  return out.sort((a, b) => (a.since === b.since ? 0 : a.since < b.since ? 1 : -1));
}
