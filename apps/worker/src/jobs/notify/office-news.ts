import { loadNicknamePairs, officeTodaySql, personTakenDown } from '@citizenrun/db';
import type { Db, NotificationRowInput, Tx } from '@citizenrun/db';
import { FALLBACK_TIME_ZONE, localDateTimeIn, nameKey, nicknameHit } from '@citizenrun/shared';
import type { NicknamePairs } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The news of a full load (J-notify.event, `office_news`): the election days whose results it
// certified and the offices whose holder it changed, read from what the load recorded
// (T-bundle_changes) against the rows as they stand when the notice goes out. The rows before the
// load are the live ones with every change since its start undone, so a later load that took the
// news back, or a load that is run again, tells nobody anything untrue.
//
// Every rule here errs on the side of no notice: a value that may be a correction, a renamed
// person, or the day of our own read is not news.

/** Older news is not told: the day of the election, or the holder's first day (days). */
export const NEWS_MAX_AGE_DAYS = 60;

/** The offices one load tells of, for each type; the newest first, and the rest are left out. */
export const NEWS_OFFICES_MAX = 500;

/** The notices of one type a person gets from one load, however many offices they follow. */
export const NEWS_PER_PERSON_MAX = 5;

/** The survivor of a merged person is at most this many steps away (PersonSummary). */
const MAX_MERGE_HOPS = 5;

const DAY_MS = 86_400_000;

/** One office's certified results of one election day. */
export type CertifiedResult = { officeId: string; electionDate: string };

/** The newest holder of one office, their first day, and how many more took a seat with them. */
export type NewHolder = { officeId: string; personId: string; since: string; moreCount: number };

export type OfficeNews<T> = { news: T[]; leftOut: number };

function capped<T>(rows: T[]): OfficeNews<T> {
  return {
    news: rows.slice(0, NEWS_OFFICES_MAX),
    leftOut: Math.max(0, rows.length - NEWS_OFFICES_MAX),
  };
}

/** The office has a follower whose account is active. */
function followed(officeId: SQL): SQL {
  return sql`exists (select 1 from follows f join users u on u.id = f.follower_id and u.status = 'active'
                     where f.target_type = 'office' and f.target_id = ${officeId})`;
}

/** The first change the bundle recorded in `table`: what stood before the load is before this one. */
function firstChange(bundleId: string, table: 'offices' | 'officeholders' | 'results'): SQL {
  return sql`(select min(id) from bundle_changes
              where bundle_id = ${bundleId}::uuid and table_name = ${table})`;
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
 * NEWS_MAX_AGE_DAYS ago or still to come, a result with no source, an office nobody follows, one
 * that is retired or new, a state whose offices of that level had no certified result before (a
 * first load), a day of which the office already had certified results, and a contest certified
 * under another day nearby (a corrected date).
 */
export async function readCertifiedResults(
  db: Db | Tx,
  input: { bundleId: string; now: Date },
): Promise<OfficeNews<CertifiedResult>> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  // index: bundle_changes_bundle, bundle_changes_pkey, results_pkey, results_contest_key,
  // offices_pkey, office_types_pkey, jurisdictions_pkey, follows_target, users_pkey
  const rows = await db.execute<{ office_id: string; election_date: string }>(
    sql`with recent as materialized (   -- certified by this load or a later one
          select distinct (c.row_key ->> 'id')::uuid as id,
                 bool_or(c.bundle_id = ${input.bundleId}::uuid) as mine
          from bundle_changes c
          where c.table_name = 'results' and c.id >= ${firstChange(input.bundleId, 'results')}
            and (c.op = 'insert' or (c.op = 'update' and c.before -> 'certified' = 'false'::jsonb))
          group by 1
        ),
        fresh as materialized (
          select r.office_id, r.election_date, r.kind, r.party, o.state, ot.level
          from recent
          join results r on r.id = recent.id and r.certified and r.source_url is not null
          join offices o on o.id = r.office_id and o.retired_at is null
          join office_types ot on ot.id = o.office_type_id
          join jurisdictions j on j.id = o.jurisdiction_id and j.retired_at is null
          where recent.mine
            and r.election_date <= ${today}
            and r.election_date >= ${today} - ${NEWS_MAX_AGE_DAYS}::int
            and ${followed(sql`o.id`)}
            and not ${officeIsNew(input.bundleId, sql`o.id`)}
        ),
        covered as materialized (
          select g.state, g.level
          from (select distinct state, level from fresh) g
          where exists (
            select 1 from offices eo
            join office_types et on et.id = eo.office_type_id and et.level = g.level
            join results e on e.office_id = eo.id and e.certified
            where eo.state = g.state and not exists (select 1 from recent x where x.id = e.id))
        )
        select f.office_id, f.election_date::text as election_date
        from fresh f
        join covered on covered.state = f.state and covered.level = f.level
        group by f.office_id, f.election_date
        having not exists (
          select 1 from results e
          where e.office_id = f.office_id and e.certified
            and not exists (select 1 from recent x where x.id = e.id)
            and (e.election_date = f.election_date
                 or exists (select 1 from fresh g
                            where g.office_id = f.office_id and g.election_date = f.election_date
                              and g.kind = e.kind and g.party is not distinct from e.party
                              and abs(g.election_date - e.election_date) <= ${NEWS_MAX_AGE_DAYS}::int)))
        order by f.election_date desc, f.office_id`,
    'objects',
  );
  return capped(rows.map((row) => ({ officeId: row.office_id, electionDate: row.election_date })));
}

/** A holder's row, live or as it stood before the load. */
type HolderRow = {
  id: string;
  office_id: string;
  person_id: string;
  since: string | null;
  until: string | null;
  term_ended_on: string | null;
  field_meta: unknown;
};

type HolderChange = {
  row_id: string;
  op: string;
  before: Partial<HolderRow> | null;
};

type HolderOffice = { id: string; timezone: string | null };

type PersonRow = {
  id: string;
  merged_into: string | null;
  first_name: string | null;
  last_name: string | null;
  /** The person has a page: not retired, not on a roster only, not taken down. */
  shown: boolean;
};

/** The proof of a holder's first day, read from `field_meta.since`. */
type SinceProof = { checkedAt: Date };

function entryOf(meta: unknown, key: string): Record<string, unknown> | null {
  if (typeof meta !== 'object' || meta === null) {
    return null;
  }
  const entry = (meta as Record<string, unknown>)[key];
  return typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : null;
}

function disputed(entry: Record<string, unknown> | null): boolean {
  return Array.isArray(entry?.['conflict']) && entry['conflict'].length > 0;
}

// A first day counts only when a page states it: worked out, unsure or disputed, it is not news. A
// name the sources differ on is not told either.
function sinceProof(meta: unknown): SinceProof | null {
  const since = entryOf(meta, 'since');
  const checkedAt =
    typeof since?.['checked_at'] === 'string' ? new Date(since['checked_at']) : null;
  if (
    since === null ||
    checkedAt === null ||
    Number.isNaN(checkedAt.getTime()) ||
    typeof since['source_url'] !== 'string' ||
    since['confidence'] === 'low' ||
    since['derived'] !== undefined ||
    disputed(since) ||
    disputed(entryOf(meta, 'person'))
  ) {
    return null;
  }
  return { checkedAt };
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** The rows as they stood before the first of `changes`: each change undone, the newest first. */
export function rowsBefore(
  live: readonly HolderRow[],
  changes: readonly HolderChange[],
): HolderRow[] {
  const rows = new Map<string, HolderRow | null>(live.map((row) => [row.id, row]));
  for (const change of changes) {
    const row = rows.get(change.row_id) ?? null;
    if (change.op === 'insert') {
      rows.set(change.row_id, null);
    } else if (change.op === 'delete') {
      rows.set(change.row_id, { ...(change.before as HolderRow), id: change.row_id });
    } else if (row !== null) {
      rows.set(change.row_id, { ...row, ...change.before });
    }
  }
  return [...rows.values()].filter((row) => row !== null);
}

type Named = Pick<PersonRow, 'first_name' | 'last_name'>;

/**
 * Whether two people of one office may be one person under two spellings: the same last name with
 * the same first name, a nickname or an initial of it. `renamed` also takes the same first name with
 * another last name, as after a marriage.
 */
export function mayBeSamePerson(
  a: Named,
  b: Named,
  pairs: NicknamePairs,
  renamed: boolean,
): boolean {
  const firstA = nameKey(a.first_name, null);
  const firstB = nameKey(b.first_name, null);
  const lastA = nameKey(null, a.last_name);
  const lastB = nameKey(null, b.last_name);
  if (firstA === null || firstB === null || lastA === null || lastB === null) {
    return true; // Names that cannot be compared are never told apart.
  }
  const sameFirst = firstA === firstB;
  if (lastA !== lastB) {
    return sameFirst && renamed;
  }
  const initial =
    (firstA.length === 1 || firstB.length === 1) && firstA.charAt(0) === firstB.charAt(0);
  return sameFirst || initial || nicknameHit(a.first_name, b.first_name, null, null, pairs);
}

/** The new holders of one office, newest first day first; empty when nothing here is surely news. */
export function newHoldersOf(input: {
  today: string;
  /** The office's day when the edition before was loaded: a first day after it had not come. */
  knownThrough: string;
  timezone: string;
  live: readonly HolderRow[];
  before: readonly HolderRow[];
  people: ReadonlyMap<string, PersonRow>;
  pairs: NicknamePairs;
}): { personId: string; since: string }[] {
  const { today, knownThrough, timezone, people, pairs } = input;
  const personOf = (id: string): PersonRow | null => {
    let person = people.get(id) ?? null;
    for (let hop = 0; person !== null && person.merged_into !== null; hop += 1) {
      person = hop < MAX_MERGE_HOPS ? (people.get(person.merged_into) ?? null) : null;
    }
    return person;
  };
  const isCurrent = (row: HolderRow, day: string): boolean =>
    row.until === null &&
    (row.since === null || row.since <= day) &&
    (row.term_ended_on === null || row.term_ended_on >= day);

  // An office with no holder on file before: its first load, not a change.
  const known = input.before.filter((row) => row.since === null || row.since <= knownThrough);
  if (known.length === 0) {
    return [];
  }
  const now = input.live.filter((row) => isCurrent(row, today));
  const nowIds = new Set(now.map((row) => personOf(row.person_id)?.id));
  const found = new Map<string, string>();
  for (const row of now) {
    const { since } = row;
    const person = personOf(row.person_id);
    const proof = sinceProof(row.field_meta);
    if (since === null || person === null || !person.shown || proof === null) {
      continue;
    }
    if (daysBetween(since, today) > NEWS_MAX_AGE_DAYS) {
      continue;
    }
    // A first day that is the day of our own read may be that read, not the day they took office.
    if (
      since === localDateTimeIn(timezone, proof.checkedAt).date ||
      since === proof.checkedAt.toISOString().slice(0, 10)
    ) {
      continue;
    }
    const wasKnown = known.some((old) => {
      const other = personOf(old.person_id);
      if (other === null) {
        return true;
      }
      const left = old.until ?? old.term_ended_on;
      const recent = left === null || daysBetween(left, since) <= NEWS_MAX_AGE_DAYS;
      if (!recent) {
        return false; // Someone who left long ago, and may be back.
      }
      const gone = !nowIds.has(other.id);
      return (
        other.id === person.id ||
        mayBeSamePerson(other, person, pairs, gone) ||
        // A holder who began as late or later and is gone was a mistake, now corrected.
        (gone && old.since !== null && old.since >= since)
      );
    });
    if (!wasKnown && (found.get(person.id) ?? '') < since) {
      found.set(person.id, since);
    }
  }
  return [...found]
    .map(([personId, since]) => ({ personId, since }))
    .sort((a, b) =>
      a.since === b.since ? (a.personId < b.personId ? -1 : 1) : a.since < b.since ? 1 : -1,
    );
}

function rowsByOffice(rows: readonly HolderRow[]): ReadonlyMap<string, HolderRow[]> {
  const out = new Map<string, HolderRow[]>();
  for (const row of rows) {
    const known = out.get(row.office_id);
    if (known === undefined) {
      out.set(row.office_id, [row]);
    } else {
      known.push(row);
    }
  }
  return out;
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
        select p.id, p.merged_into, p.first_name, p.last_name,
               p.retired_at is null and not p.roster_only and not ${personTakenDown(sql`p.id`)} as shown
        from people p where p.id in (select id from chain)`,
    'objects',
  );
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * The offices whose holder the bundle changed, newest first day first, with the person to name. Only
 * offices that somebody follows, that are neither retired nor new, and that had a holder on file
 * before; what makes a holder new is `newHoldersOf`.
 */
export async function readNewHolders(
  db: Db | Tx,
  input: { bundleId: string; now: Date; previousLoad: Date },
): Promise<OfficeNews<NewHolder>> {
  const today = officeTodaySql(sql`j.timezone`, input.now);
  // index: officeholders_office, offices_pkey, jurisdictions_pkey, bundle_changes_bundle,
  // follows_target, users_pkey
  const offices = await db.execute<HolderOffice>(
    sql`select o.id, j.timezone
        from offices o
        join jurisdictions j on j.id = o.jurisdiction_id and j.retired_at is null
        where o.retired_at is null
          and o.id in (select h.office_id from officeholders h
                       where h.until is null and h.since <= ${today}
                         and h.since >= ${today} - ${NEWS_MAX_AGE_DAYS}::int)
          and ${followed(sql`o.id`)}
          and not ${officeIsNew(input.bundleId, sql`o.id`)}
        order by o.id`,
    'objects',
  );
  if (offices.length === 0) {
    return { news: [], leftOut: 0 };
  }
  const officeIds = sql.param(offices.map((office) => office.id));
  // index: officeholders_office
  const live = await db.execute<HolderRow>(
    sql`select h.id, h.office_id, h.person_id, h.since::text as since, h.until::text as until,
               h.term_ended_on::text as term_ended_on, h.field_meta
        from officeholders h where h.office_id = any(${officeIds}::uuid[])`,
    'objects',
  );
  // A load that wrote no holder has no first change, and then nothing is undone.
  // index: bundle_changes_pkey, bundle_changes_bundle
  const changes = await db.execute<HolderChange & { office_id: string | null }>(
    sql`select c.row_key ->> 'id' as row_id, c.op, c.before, c.before ->> 'office_id' as office_id
        from bundle_changes c
        where c.table_name = 'officeholders'
          and c.id >= ${firstChange(input.bundleId, 'officeholders')}
          and (c.row_key ->> 'id' = any(${sql.param(live.map((row) => row.id))}::text[])
               or c.before ->> 'office_id' = any(${officeIds}::text[]))
        order by c.id desc`,
    'objects',
  );
  const before = rowsBefore(live, changes);
  const people = await readPeople(db, [
    ...new Set([...live, ...before].map((row) => row.person_id)),
  ]);
  const pairs = await loadNicknamePairs(db);
  const liveOf = rowsByOffice(live);
  const beforeOf = rowsByOffice(before);
  const out: NewHolder[] = [];
  for (const office of offices) {
    const timezone = office.timezone ?? FALLBACK_TIME_ZONE;
    const [first, ...others] = newHoldersOf({
      today: localDateTimeIn(timezone, input.now).date,
      knownThrough: localDateTimeIn(timezone, input.previousLoad).date,
      timezone,
      live: liveOf.get(office.id) ?? [],
      before: beforeOf.get(office.id) ?? [],
      people,
      pairs,
    });
    if (first !== undefined) {
      out.push({ officeId: office.id, ...first, moreCount: others.length });
    }
  }
  out.sort((a, b) => (a.since === b.since ? 0 : a.since < b.since ? 1 : -1));
  return capped(out);
}

/**
 * Those of `userIds` who are told no more by this row: they have NEWS_PER_PERSON_MAX rows of its type
 * from the same load, or were told of the same office and first day under another person (a holder
 * whose record was replaced since). Read before each batch, so both hold over a retry.
 */
export async function alreadyTold(
  db: Db | Tx,
  input: { row: NotificationRowInput; bundleId: string; userIds: readonly string[] },
): Promise<ReadonlySet<string>> {
  const { target, type } = input.row;
  const since = typeof target['since'] === 'string' ? target['since'] : '';
  // index: notifications_user
  const rows = await db.execute<{ user_id: string }>(
    sql`select n.user_id
        from notifications n
        where n.user_id = any(${sql.param([...input.userIds])}::uuid[]) and n.type = ${type}
        group by n.user_id
        having count(*) filter (where n.target ->> 'bundle_id' = ${input.bundleId}) >= ${NEWS_PER_PERSON_MAX}::int
            or bool_or(n.target ->> 'id' = ${String(target['id'])}
                       and n.target ->> 'since' = ${since})`,
    'objects',
  );
  return new Set(rows.map((row) => row.user_id));
}
