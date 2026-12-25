import { contactPlaceKey, contactPointProblem, contactPointSet } from '@citizenrun/shared';
import type { BContactPoint, ContactRules, ContactUnit } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { StageReport } from './stage.ts';

// The contact points a load leaves out and a revert does not bring back (PIPE-loader-contact-points,
// D-1125). The rules are contactPointSet's, which the bundle writer runs too; only the rows and their
// units are read here. A refusal is a line and a reason, never a value.

const PAGE_ROWS = 5000;

/** The UTC day of an instant: the last day a contact point may have been checked on. */
const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

type UnitColumns = {
  unit_key: string | null;
  unit_name: string | null;
  unit_kind: string | null;
  unit_state: string | null;
  unit_website: string | null;
};

function unitOf(row: UnitColumns): ContactUnit | null {
  return row.unit_key === null || row.unit_name === null || row.unit_kind === null
    ? null
    : {
        key: row.unit_key,
        name: row.unit_name,
        kind: row.unit_kind,
        state: row.unit_state,
        website: row.unit_website,
      };
}

/** What the rules read beside the rows: the day, and the towns an address may name. */
async function rulesOf(db: Db | Tx, bundleId: string | null, now: Date): Promise<ContactRules> {
  const places = await db.execute<{ name: string; state: string }>(
    // index: jurisdictions read whole, once a load; bundle_rows_key
    sql`select j.name, j.state from jurisdictions j
        where j.kind in ('city', 'township', 'county') and j.state is not null
        union
        select s.data ->> 'name', s.data ->> 'state' from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'jurisdictions'
          and s.data ->> 'kind' in ('city', 'township', 'county')`,
    'objects',
  );
  return {
    today: dayOf(now),
    places: new Set(places.map(({ name, state }) => contactPlaceKey(name, state))),
  };
}

type StagedPoint = UnitColumns & { line: number; row: BContactPoint; type_known: boolean };

/** One page of the staged contact points after `after`, each with the unit it belongs to. */
async function page(db: Db, bundleId: string, after: number): Promise<StagedPoint[]> {
  const b = sql`${bundleId}::uuid`;
  const owner = sql`r.data ->> 'owner_key'`;
  const of = (column: string): SQL =>
    sql`case when sj.source_key is null then lj.${sql.identifier(column)}::text
             else sj.data ->> ${column} end as ${sql.identifier(`unit_${column}`)}`;
  // An owner is read from the bundle, or from the live table when the bundle does not carry it.
  // index: bundle_rows_key; offices_source_key_key; jurisdictions_pkey; jurisdictions_source_key_key;
  // office_types_pkey
  return db.execute<StagedPoint>(
    sql`select r.line, r.data as row,
               case when sj.source_key is null and lj.id is null then null else u.unit_key end as unit_key,
               ${of('name')}, ${of('kind')}, ${of('state')}, ${of('website')},
               r.data ->> 'owner_kind' <> 'body'
                 or exists (select 1 from office_types t where t.id = split_part(${owner}, '|', 2))
                 as type_known
        from staging.bundle_rows r
        left join staging.bundle_rows so on r.data ->> 'owner_kind' = 'office'
          and so.bundle_id = ${b} and so.file = 'offices' and so.source_key = ${owner}
        left join offices lo on r.data ->> 'owner_kind' = 'office' and lo.source_key = ${owner}
        left join jurisdictions loj on loj.id = lo.jurisdiction_id
        cross join lateral (
          select case when r.data ->> 'owner_kind' = 'office'
                      then coalesce(so.data ->> 'jurisdiction_key', loj.source_key)
                      else split_part(${owner}, '|', 1) end as unit_key) u
        left join staging.bundle_rows sj on sj.bundle_id = ${b} and sj.file = 'jurisdictions'
                                        and sj.source_key = u.unit_key
        left join jurisdictions lj on lj.source_key = u.unit_key
        where r.bundle_id = ${b} and r.file = 'contact_points' and r.line > ${after}
        order by r.line
        limit ${PAGE_ROWS}`,
    'objects',
  );
}

/**
 * Takes every refused contact point out of staging, so that the load reads it as absent from the
 * file: it is not written, and a live row of its key is retired. No row of this file can then fail a
 * gate or a check of the table. Answers how many were refused for each reason, the lines staging
 * could not read as a contact point (`report.contactPoints`) with them.
 */
export async function refuseContactPoints(
  db: Db,
  bundleId: string,
  report: StageReport,
  now: Date,
): Promise<Record<string, number>> {
  const set = contactPointSet<number>(await rulesOf(db, bundleId, now));
  const refused = new Map<number, string>();
  let after = 0;
  for (;;) {
    const rows = await page(db, bundleId, after);
    for (const staged of rows) {
      after = staged.line;
      const unit = unitOf(staged);
      if (unit === null || !staged.type_known) {
        refused.set(staged.line, 'owner_not_found');
      } else {
        set.add(staged.line, staged.row, unit);
      }
    }
    if (rows.length < PAGE_ROWS) {
      break;
    }
  }
  for (const { ref, problem } of set.problems()) {
    refused.set(ref, problem);
  }
  if (refused.size > 0) {
    // index: bundle_rows pkey (bundle_id, file, line)
    await db.execute(
      sql`delete from staging.bundle_rows
          where bundle_id = ${bundleId}::uuid and file = 'contact_points'
            and line = any(${sql.param([...refused.keys()])}::int[])`,
    );
  }
  const reasons: Record<string, number> = {};
  const all = [...refused.values(), ...report.contactPoints.map(({ problem }) => problem)];
  for (const problem of all.sort()) {
    reasons[problem] = (reasons[problem] ?? 0) + 1;
  }
  return reasons;
}

type StoredPoint = UnitColumns & {
  id: string;
  row: Omit<
    BContactPoint,
    'quote' | 'recipient_title' | 'owner_key' | 'source_id' | 'agreeing_sources'
  >;
};

/**
 * Retires the live contact points among `ids` (a query of ids) that the rules refuse now, so that a
 * revert never brings back what an earlier and laxer rule had let in. A row on file has neither its
 * quote nor its recipient, so it is read without them.
 */
export async function retireRefusedContactPoints(tx: Tx, ids: SQL, now: Date): Promise<void> {
  // index: contact_points_pkey; offices_pkey; jurisdictions_pkey
  const rows = await tx.execute<StoredPoint>(
    sql`select c.id, jsonb_build_object(
                 'source_key', c.source_key, 'owner_kind', c.owner_kind, 'kind', c.kind,
                 'official_role', c.official_role, 'value', c.value, 'label', c.label,
                 'source_url', c.source_url, 'checked_at', c.checked_at::text,
                 'confirmation', c.confirmation) as row,
               j.source_key as unit_key, j.name as unit_name, j.kind as unit_kind,
               j.state::text as unit_state, j.website as unit_website
        from contact_points c
        left join offices o on o.id = c.office_id
        join jurisdictions j on j.id = coalesce(c.jurisdiction_id, o.jurisdiction_id)
        where c.id in (${ids}) and c.retired_at is null`,
    'objects',
  );
  if (rows.length === 0) {
    return;
  }
  const rules = await rulesOf(tx, null, now);
  const refused = rows.filter(({ row, ...columns }) => {
    const unit = unitOf(columns);
    const read = { ...row, owner_key: '', source_id: '', agreeing_sources: [] };
    return (
      unit === null ||
      contactPointProblem({ ...read, quote: null, recipient_title: null }, unit, rules) !== null
    );
  });
  if (refused.length > 0) {
    await tx.execute(
      sql`update contact_points set retired_at = ${now.toISOString()}::timestamptz
          where id = any(${sql.param(refused.map(({ id }) => id))}::uuid[])`,
    );
  }
}
