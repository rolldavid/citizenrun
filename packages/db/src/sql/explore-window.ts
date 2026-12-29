import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { NATION_STATE, stillOpensSql } from './civic.ts';
import { opportunitySql, personalImpactSql } from './impact.ts';

// What the first offices of Explore are drawn from when no issue filters it. For the whole country they
// are stored by the scoring job; for a person's own districts or one state they are the strongest offices
// there. Both reads are bounded and take their rows from an index.

/** The strongest offices of a scope that are looked at: read from the index alone. */
const POOL = 600;
/** Those of them whose record is looked at, which needs a read of the office itself. */
const POOL_RECORDS = 240;

/** An office the first page may take, with what the page is mixed by. */
export type WindowOffice = { id: string; state: string; officeTypeId: string };

/** The first `places` offices of the given buckets of `office_bucket_order`, each bucket in its order. */
export async function bucketOffices(
  db: Db | Tx,
  input: { buckets: readonly { bucket: string; places: number }[]; todayPagoPago: string },
): Promise<Map<string, WindowOffice[]>> {
  // index: office_bucket_order_pkey, offices_pkey
  const rows = await db.execute<WindowOffice & { bucket: string }>(
    sql`select b.bucket, o.id, o.state::text as state, o.office_type_id as "officeTypeId"
        from unnest(${sql.param(input.buckets.map((of) => of.bucket))}::text[],
                    ${sql.param(input.buckets.map((of) => of.places))}::int[]) as w(bucket, places)
        join office_bucket_order b on b.bucket = w.bucket and b.place <= w.places
        join offices o on o.id = b.office_id
        where o.retired_at is null and not o.placeholder and ${stillOpensSql(input.todayPagoPago)}
        order by b.bucket, b.place`,
    'objects',
  );
  const buckets = new Map<string, WindowOffice[]>();
  for (const { bucket, ...office } of rows) {
    buckets.set(bucket, [...(buckets.get(bucket) ?? []), office]);
  }
  return buckets;
}

/** The first `limit` offices of the opening order of the whole country. */
export async function openingHead(
  db: Db | Tx,
  input: { limit: number; todayPagoPago: string },
): Promise<WindowOffice[]> {
  // index: office_opening_order_pkey, offices_pkey
  return db.execute<WindowOffice>(
    sql`select o.id, o.state::text as state, o.office_type_id as "officeTypeId"
        from office_opening_order w
        join offices o on o.id = w.office_id
        where o.retired_at is null and not o.placeholder and ${stillOpensSql(input.todayPagoPago)}
        order by w.place
        limit ${input.limit}`,
    'objects',
  );
}

/** Where a pool is read: a person's stored districts, the districts of a ZIP code, or one state. */
export type PoolScope = { userId: string } | { districtIds: readonly string[] } | { state: string };

/** An office of a pool: how complete its record is, where that was looked at, and its issues. */
export type PoolOffice = WindowOffice & {
  completeness: 'complete' | 'partial' | 'minimal' | null;
  issueIds: string[];
};

function poolParts(scope: PoolScope): SQL[] {
  if ('state' in scope) {
    // One branch for each, so each reads its part of the index in order (D-943).
    return [sql`o.state = ${scope.state}::char(2)`, sql`o.state = ${NATION_STATE}::char(2)`];
  }
  return 'userId' in scope
    ? [
        sql`o.district_id in (select ud.district_id from user_districts ud
                              where ud.user_id = ${scope.userId}::uuid)`,
      ]
    : [sql`o.district_id = any(${sql.param([...scope.districtIds])}::uuid[])`];
}

/**
 * The strongest offices of a scope in the order its list has: by the viewer's own Opportunity, or by the
 * stored one when `viewerId` is null, which is a viewer with no issue.
 */
export async function poolOffices(
  db: Db | Tx,
  input: { scope: PoolScope; viewerId: string | null },
): Promise<PoolOffice[]> {
  const key =
    input.viewerId === null
      ? sql`o.rank_base`
      : opportunitySql(personalImpactSql(input.viewerId, 'o'), 'o');
  const first = sql`o.rank_base desc nulls last, o.id`;
  const branches = poolParts(input.scope).map(
    (
      part,
    ) => sql`(select o.id, o.state, o.office_type_id, o.rank_base, o.scale, o.pivot, o.term_factor, o.ease
                   from offices o
                   where ${part} and o.retired_at is null and not o.placeholder
                   order by ${first}
                   limit ${POOL})`,
  );
  // index: offices_state_rank, offices_district, user_districts_pkey, offices_pkey, office_issues_pkey,
  // user_issues_pkey
  return db.execute<PoolOffice>(
    sql`select o.id, o.state::text as state, o.office_type_id as "officeTypeId",
               case when o.n <= ${POOL_RECORDS}
                 then (select c.completeness from offices c where c.id = o.id) end as completeness,
               array(select oi.issue_id from office_issues oi where oi.office_id = o.id) as "issueIds"
        from (select o.*, row_number() over (order by ${first}) as n
              from (${sql.join(branches, sql` union all `)}) o) o
        where o.n <= ${POOL}
        order by (${key})::float8 desc nulls last, o.id`,
    'objects',
  );
}
