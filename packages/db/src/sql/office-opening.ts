import { LevelSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';

// L-office-list, "The opening order": what the office list shows someone who named no place, no issue
// and no filter, or a level of government alone. By Opportunity alone it opens with the judges of a few
// states, so the first offices are mixed: the strongest that fits next, with few of one state and of one
// kind in any page. First come the offices with a pay and a near closing day (D-1170): whether filing
// has opened is not read here, and each row says it.

/** As many as a visitor reads in all. */
export const OPENING_PLACES = 480;
/** The rows of a page, and the most of one state and of one office type in any page of them. */
const PAGE = 24;
const OF_ONE_STATE = 2;
const OF_ONE_TYPE = 3;
/** The places after an office in which no other of its state and its type stands while another fits. */
const ALIKE_APART = 3;
/** Less than any repeat above a page's most: it chooses among those that fit, and refuses none. */
const TOO_NEAR = 0.5;
/** The first offices, none of which needs a licence that few people hold. */
const OPEN_TO_ALL = 12;
/** The offices of one type in one state that are looked at, as many as fit at two in a page. */
const CANDIDATES = 40;
/** The days from today to the last filing deadline that is near. */
const NEAR_DAYS = 365;

/** A stored requirement that names a licence, a bar admission or a certificate. */
export const LICENCE_WORDS =
  '(licen[sc]|attorney|lawyer|admitted to (the )?(practice|bar)|state bar|certifi)';
/** Kinds of office, and words of a title, of a seat for a lawyer or another licensed profession. */
const LICENSED_TYPES = [
  'attorney-general',
  'district-attorney',
  'state-appellate-judge',
  'trial-judge',
] as const;
const LICENSED_TITLES =
  '\\m(judge|justice|magistrate|chancellor|attorney|solicitor|prosecutor|public defender|counsel|surveyor|engineer|coroner|medical examiner)\\M';

/** The places of an issue's bucket: as many offices as Explore blends at its start. */
const ISSUE_PLACES = 48;
/** The places of the bucket of the most complete records, which also fills what other buckets leave open. */
const COMPLETE_PLACES = 96;
/** The offices of a bucket that are looked at for each of its places, so that it can be mixed. */
const LOOKED_AT = 8;

/** The bucket of the offices with the most complete records. */
export const COMPLETE_BUCKET = 'complete';

/** The bucket of an issue's offices. */
export function issueBucket(issueId: string): string {
  return `issue:${issueId}`;
}

/** An office that may open the list. */
export type OpeningOffice = {
  id: string;
  state: string;
  officeTypeId: string;
  /** It asks for a licence or a profession, or may. */
  licensed: boolean;
};

/** What a page is mixed by. */
type Kind = Pick<OpeningOffice, 'state' | 'officeTypeId'>;

/**
 * How many too many of its state and of its type a page would have with an office after `before`; none
 * where it fits. One state over and over is what a reader notices first, so it counts twice. An office
 * of the state and the type of one just before it answers a half more, so any other that fits goes first.
 */
export function pageRepeats(before: readonly Kind[]): (office: Kind) => number {
  const states = new Map<string, number>();
  const types = new Map<string, number>();
  for (const { state, officeTypeId } of before.slice(-(PAGE - 1))) {
    states.set(state, (states.get(state) ?? 0) + 1);
    types.set(officeTypeId, (types.get(officeTypeId) ?? 0) + 1);
  }
  const near = before.slice(-ALIKE_APART);
  return ({ state, officeTypeId }) =>
    (near.some((other) => other.state === state && other.officeTypeId === officeTypeId)
      ? TOO_NEAR
      : 0) +
    2 * Math.max(0, (states.get(state) ?? 0) + 1 - OF_ONE_STATE) +
    Math.max(0, (types.get(officeTypeId) ?? 0) + 1 - OF_ONE_TYPE);
}

/**
 * The first offices of the list, of `offices` in the order they are preferred: at each place the first
 * that keeps every page it is in mixed, wherever the page starts, and that is not like one of the three
 * before it while there is another. Where none fits, `end` ends the order
 * there, and `least` goes on with the first of those that repeat a state and a type the least: a level
 * may have too few of either to fill a page. [] when the order is within one page.
 */
export function openingOrder(
  offices: readonly OpeningOffice[],
  whenNoneFits: 'end' | 'least' = 'end',
): OpeningOffice[] {
  const order = mixedOrder(offices, whenNoneFits, OPENING_PLACES);
  return order.length < PAGE ? [] : order;
}

/** The order of `openingOrder` with at most `places` offices, however few there are. */
function mixedOrder(
  offices: readonly OpeningOffice[],
  whenNoneFits: 'end' | 'least',
  places: number,
): OpeningOffice[] {
  const order: OpeningOffice[] = [];
  const left = new Set(offices);
  while (order.length < places) {
    const repeats = pageRepeats(order);
    const tooMany = (office: OpeningOffice): number =>
      (office.licensed && order.length < OPEN_TO_ALL ? 3 * PAGE : 0) + repeats(office);
    let next: OpeningOffice | undefined;
    let least = whenNoneFits === 'least' ? Number.POSITIVE_INFINITY : 1;
    for (const office of left) {
      const many = tooMany(office);
      if (many < least) {
        next = office;
        least = many;
        if (many === 0) {
          break;
        }
      }
    }
    if (next === undefined) {
      break;
    }
    order.push(next);
    left.delete(next);
  }
  return order;
}

/** An office of the opening order's candidates, with how many of a pay and a near deadline it shows. */
type Candidate = OpeningOffice & { level: string; shows: number };

/**
 * Rewrites `office_opening_order` and, for each level alone, `office_level_order` from the
 * stored scores. First the offices with a yearly pay above zero and a filing deadline from `today` to
 * NEAR_DAYS ahead, then those with one of the two, then the others (D-1170); a most or a least that a
 * law allows is no pay. In each group by Opportunity as a page shows it, in whole points; at equal
 * points an office whose filing has not closed by `today` comes first. A seat that is only kept or lost
 * by a yes or no vote is left out. The buckets of `office_bucket_order` are made of the same offices.
 * Writes only what changed, each table in one statement, so a list never sees half an order. Returns the
 * rows written.
 */
export async function refreshOfficeOpeningOrder(db: Db | Tx, today: string): Promise<number> {
  // How many of the two an office shows. It is part of the rank within a type and a state too, so that
  // no stronger office keeps one of the first group out of the candidates.
  const shows = sql`((o.pay_annual_cents > 0) is true)::int
    + ((o.next_filing_deadline between ${today}::date and ${today}::date + ${NEAR_DAYS}::int) is true)::int`;
  const rank = sql`(${shows}) desc, round(o.rank_base * 100) desc, (o.next_filing_deadline >= ${today}::date) is true desc, o.rank_base desc, o.id`;
  const offices = await db.execute<Candidate>(
    sql`-- index: none, every live office is read once per scoring run
with ranked as materialized (
  select o.id, row_number() over (partition by o.state, o.office_type_id order by ${rank}) as n
  from offices o
  where o.retired_at is null and not o.placeholder and o.rank_base is not null
    and o.retention_only is not true
)
select o.id, o.state::text as state, o.office_type_id as "officeTypeId", t.level,
       ${shows} as shows,
       o.office_type_id = any(${sql.param([...LICENSED_TYPES])}::text[])
       or o.title ~* ${LICENSED_TITLES}
       or coalesce(o.eligibility::text ~* ${LICENCE_WORDS}, false) as licensed
from ranked join offices o on o.id = ranked.id
join office_types t on t.id = o.office_type_id
where ranked.n <= ${CANDIDATES}
order by ${rank}`,
    'objects',
  );
  const ids = openingOrder(offices).map((office) => office.id);
  const [nation] = await db.execute<{ n: number }>(
    sql`-- index: office_opening_order_pkey
with wanted as materialized (
  select w.id, w.place::int as place from unnest(${sql.param(ids)}::uuid[]) with ordinality as w(id, place)
), gone as (
  delete from office_opening_order p where p.place > ${ids.length}::int returning 1
), put as (
  insert into office_opening_order as p (place, office_id)
  select place, id from wanted order by place
  on conflict (place) do update set office_id = excluded.office_id
  where p.office_id <> excluded.office_id
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
    'objects',
  );
  const byLevel = LevelSchema.options.flatMap((level) =>
    openingOrder(
      offices.filter((office) => office.level === level),
      'least',
    ).map((office, index) => ({ level, place: index + 1, office_id: office.id })),
  );
  const [levels] = await db.execute<{ n: number }>(
    sql`-- index: office_level_order_pkey
with wanted as materialized (
  select * from jsonb_to_recordset(${JSON.stringify(byLevel)}::jsonb) as w(level text, place int, office_id uuid)
), gone as (
  delete from office_level_order p
  where not exists (select from wanted w where w.level = p.level and w.place = p.place)
  returning 1
), put as (
  insert into office_level_order as p (level, place, office_id)
  select level, place, office_id from wanted order by level, place
  on conflict (level, place) do update set office_id = excluded.office_id
  where p.office_id <> excluded.office_id
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
    'objects',
  );
  return (nation?.n ?? 0) + (levels?.n ?? 0) + (await refreshBuckets(db, offices));
}

/**
 * Rewrites `office_bucket_order` from the opening order's candidates, given in its order: for each issue
 * the offices that bear on it, by the same groups and then by Opportunity on that issue alone, and the
 * offices with the most complete records.
 */
async function refreshBuckets(db: Db | Tx, offices: readonly Candidate[]): Promise<number> {
  const byId = new Map(offices.map((office) => [office.id, office]));
  const ids = sql.param(offices.map((office) => office.id));
  const shows = sql.param(offices.map((office) => office.shows));
  const ranked = await db.execute<{ bucket: string; ids: string[] }>(
    sql`-- index: offices_pkey, office_issues_pkey
with candidate as materialized (
  select c.id, c.n, c.shows, o.rank_base, o.completeness
  from unnest(${ids}::uuid[], ${shows}::int[]) with ordinality as c(id, shows, n)
  join offices o on o.id = c.id
), placed as (
  select 'issue:' || oi.issue_id as bucket, c.id, ${ISSUE_PLACES * LOOKED_AT}::int as most,
         row_number() over (partition by oi.issue_id
           order by c.shows desc, round(c.rank_base * oi.relevance / 3 * 100) desc, c.n) as at
  from candidate c join office_issues oi on oi.office_id = c.id
  union all
  select ${COMPLETE_BUCKET}::text, c.id, ${COMPLETE_PLACES * LOOKED_AT}::int,
         row_number() over (order by (c.completeness = 'complete') desc, c.n)
  from candidate c where c.completeness in ('complete', 'partial')
)
select bucket, array_agg(id::text order by at) as ids from placed where at <= most group by bucket`,
    'objects',
  );
  const rows = ranked.flatMap((of) =>
    mixedOrder(
      of.ids.flatMap((id) => byId.get(id) ?? []),
      'least',
      of.bucket === COMPLETE_BUCKET ? COMPLETE_PLACES : ISSUE_PLACES,
    ).map((office, index) => ({ bucket: of.bucket, place: index + 1, office_id: office.id })),
  );
  const [written] = await db.execute<{ n: number }>(
    sql`-- index: office_bucket_order_pkey
with wanted as materialized (
  select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as w(bucket text, place int, office_id uuid)
), gone as (
  delete from office_bucket_order p
  where not exists (select from wanted w where w.bucket = p.bucket and w.place = p.place)
  returning 1
), put as (
  insert into office_bucket_order as p (bucket, place, office_id)
  select bucket, place, office_id from wanted order by bucket, place
  on conflict (bucket, place) do update set office_id = excluded.office_id
  where p.office_id <> excluded.office_id
  returning 1
)
select ((select count(*) from gone) + (select count(*) from put))::int as n`,
    'objects',
  );
  return written?.n ?? 0;
}
