import {
  contactPlaceKeys,
  contactPointSet,
  isRefusedContactPoint,
  mayLinkContact,
} from '@citizenrun/shared';
import type {
  BContactPoint,
  ContactPointProblem,
  ContactRules,
  ContactUnit,
  StoredContactPoint,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import type { StageReport } from './stage.ts';

// The contact points a load leaves out and a revert does not bring back (PIPE-loader-contact-points,
// D-1125). The rules are contactPointSet's, which the bundle writer runs too; only the rows, their
// units and the units' people are read here. A refusal is a line and a reason, never a value.

const PAGE_ROWS = 5000;

/** The staged file of the rows left out, by which the write finds the live rows they are about. */
export const REFUSED_FILE = 'contact_points_refused';

/** The UTC day of an instant: the last day a contact point may have been checked on. */
const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

type UnitColumns = {
  unit_key: string | null;
  unit_name: string | null;
  unit_kind: string | null;
  unit_state: string | null;
  unit_website: string | null;
  county_website: string | null;
  county_gov_site: string | null;
};

function unitOf(row: UnitColumns, people: ReadonlyMap<string, string[]>): ContactUnit | null {
  return row.unit_key === null || row.unit_name === null || row.unit_kind === null
    ? null
    : {
        key: row.unit_key,
        name: row.unit_name,
        kind: row.unit_kind,
        state: row.unit_state,
        website: row.unit_website,
        countyWebsite: row.county_website,
        countyGovSite: row.county_gov_site,
        people: people.get(row.unit_key) ?? [],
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
          and s.data ->> 'kind' in ('city', 'township', 'county') and s.data ->> 'state' is not null`,
    'objects',
  );
  return {
    today: dayOf(now),
    places: new Set(places.flatMap(({ name, state }) => contactPlaceKeys(name, state))),
  };
}

/**
 * The holders and candidates the bundle names for the offices of each unit that has a staged contact
 * point, so that no quote that names one is taken. They are compared with and never written. The
 * offices are the live ones when the load leaves the office file out (D-1135). The candidates of the
 * live results count too: a load takes a file that is short of results (`shrink:results`).
 */
async function peopleOf(
  db: Db,
  bundleId: string,
  officesLeftOut: boolean,
): Promise<Map<string, string[]>> {
  const b = sql`${bundleId}::uuid`;
  const offices = officesLeftOut
    ? sql`select o.source_key as office_key, j.source_key as unit
          from offices o join jurisdictions j on j.id = o.jurisdiction_id`
    : sql`select o.source_key as office_key, o.data ->> 'jurisdiction_key' as unit
          from staging.bundle_rows o where o.bundle_id = ${b} and o.file = 'offices'`;
  const candidates = (list: SQL): SQL => sql`jsonb_array_elements(
            case when jsonb_typeof(${list}) = 'array' then ${list} else '[]'::jsonb end) as c (candidate)`;
  // index: bundle_rows_key; offices_source_key_key; offices_pkey; jurisdictions_pkey;
  // jurisdictions_source_key_key; results_contest_key
  const rows = await db.execute<{ unit: string; names: string[] }>(
    sql`with units as (
          select distinct case when r.data ->> 'owner_kind' = 'office'
                               then coalesce(so.data ->> 'jurisdiction_key', j.source_key)
                               else split_part(r.data ->> 'owner_key', '|', 1) end as unit
          from staging.bundle_rows r
          left join staging.bundle_rows so on r.data ->> 'owner_kind' = 'office'
            and so.bundle_id = ${b} and so.file = 'offices' and so.source_key = r.data ->> 'owner_key'
          left join offices lo on r.data ->> 'owner_kind' = 'office'
            and lo.source_key = r.data ->> 'owner_key'
          left join jurisdictions j on j.id = lo.jurisdiction_id
          where r.bundle_id = ${b} and r.file = 'contact_points'),
        named as (
          select h.data ->> 'office_key' as office_key, p.data ->> 'name' as name
          from staging.bundle_rows h
          join staging.bundle_rows p on p.bundle_id = ${b} and p.file = 'people'
            and p.source_key = h.data ->> 'person_key'
          where h.bundle_id = ${b} and h.file = 'officeholders'
          union all
          select r.data ->> 'office_key', c.candidate ->> 'name'
          from staging.bundle_rows r
          cross join lateral ${candidates(sql`r.data -> 'candidates'`)}
          where r.bundle_id = ${b} and r.file in ('results', 'elector_contests'))
        select n.unit, array_agg(distinct n.name) as names
        from (select u.unit, named.name
              from named
              join (${offices}) o on o.office_key = named.office_key
              join units u on u.unit = o.unit
              union all
              select u.unit, c.candidate ->> 'name'
              from units u
              join jurisdictions j on j.source_key = u.unit
              join offices lo on lo.jurisdiction_id = j.id
              join results l on l.office_id = lo.id
              cross join lateral ${candidates(sql`l.candidates`)}) n
        where n.name is not null
        group by n.unit`,
    'objects',
  );
  return new Map(rows.map(({ unit, names }) => [unit, names]));
}

type StagedPoint = UnitColumns & {
  line: number;
  row: BContactPoint;
  type_known: boolean;
  type_id: string | null;
  office_title: string | null;
};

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
               case when sj.source_key is null then lj.county_gov_site
                    else sj.data ->> 'county_gov_site' end as county_gov_site,
               case when sj.source_key is null
                    then case when lp.kind = 'county' then lp.website end
                    when sp.source_key is null
                    then case when lsp.kind = 'county' then lsp.website end
                    when sp.data ->> 'kind' = 'county' then sp.data ->> 'website' end as county_website,
               r.data ->> 'owner_kind' <> 'body'
                 or exists (select 1 from office_types t where t.id = split_part(${owner}, '|', 2))
                 as type_known,
               case r.data ->> 'owner_kind'
                 when 'office' then coalesce(so.data ->> 'office_type_id', lo.office_type_id)
                 when 'body' then split_part(${owner}, '|', 2) end as type_id,
               coalesce(so.data ->> 'title', lo.title) as office_title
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
        left join staging.bundle_rows sp on sp.bundle_id = ${b} and sp.file = 'jurisdictions'
                                        and sp.source_key = sj.data ->> 'parent_key'
        left join jurisdictions lsp on lsp.source_key = sj.data ->> 'parent_key'
        left join jurisdictions lj on lj.source_key = u.unit_key
        left join jurisdictions lp on lp.id = lj.parent_id
        where r.bundle_id = ${b} and r.file = 'contact_points' and r.line > ${after}
        order by r.line
        limit ${PAGE_ROWS}`,
    'objects',
  );
}

/** What a page of staged rows becomes: its new data, or the file of the refused rows. */
type Settled = { line: number; file: string; data: Record<string, unknown> };

async function settle(db: Db, bundleId: string, rows: readonly Settled[]): Promise<void> {
  for (let from = 0; from < rows.length; from += PAGE_ROWS) {
    const part = JSON.stringify(rows.slice(from, from + PAGE_ROWS));
    // index: bundle_rows pkey (bundle_id, file, line)
    await db.execute(
      sql`update staging.bundle_rows r set file = v.file, data = r.data || v.data
          from jsonb_to_recordset(${part}::jsonb) as v (line int, file text, data jsonb)
          where r.bundle_id = ${bundleId}::uuid and r.file = 'contact_points' and r.line = v.line`,
    );
  }
}

/**
 * Judges the staged contact points. One that is taken gets what is stored of it: its desk, its value
 * written again and the keys of its value. One that is refused leaves the file, so that no row of it
 * can fail a gate or a check of the table, and is kept apart for the write (markRefusedContactPoints).
 * Answers how many were refused for each reason, the lines staging could not read as a contact point
 * (`report.contactPoints`) with them.
 */
export async function refuseContactPoints(
  db: Db,
  bundleId: string,
  report: StageReport,
  now: Date,
  officesLeftOut = false,
): Promise<Record<string, number>> {
  const people = await peopleOf(db, bundleId, officesLeftOut);
  const set = contactPointSet<number>(await rulesOf(db, bundleId, now));
  const refused = new Map<number, ContactPointProblem>();
  const units = new Map<number, string>();
  let after = 0;
  for (;;) {
    const rows = await page(db, bundleId, after);
    for (const staged of rows) {
      after = staged.line;
      const unit = unitOf(staged, people);
      if (unit === null || !staged.type_known) {
        refused.set(staged.line, 'owner_not_found');
        continue;
      }
      units.set(staged.line, unit.key);
      const isWithheld =
        staged.type_id !== null &&
        !mayLinkContact({
          officeTypeId: staged.type_id,
          title: staged.office_title ?? '',
          jurisdictionName: unit.name,
        });
      if (isWithheld) {
        refused.set(staged.line, 'office_withheld');
      } else {
        set.add(staged.line, staged.row, unit);
      }
    }
    if (rows.length < PAGE_ROWS) {
      break;
    }
  }
  const settled: Settled[] = set
    .points()
    .map(({ ref, point }) => ({ line: ref, file: 'contact_points', data: { ...point } }));
  const privateKeys = new Map<number, string[]>();
  for (const { ref, problem, private_keys } of set.problems()) {
    refused.set(ref, problem);
    privateKeys.set(ref, private_keys);
  }
  for (const [line, problem] of refused) {
    settled.push({
      line,
      file: REFUSED_FILE,
      data: {
        problem,
        unit_key: units.get(line) ?? null,
        private_keys: privateKeys.get(line) ?? [],
      },
    });
  }
  await settle(db, bundleId, settled);

  const reasons: Record<string, number> = {};
  const all = [...refused.values(), ...report.contactPoints.map(({ problem }) => problem)];
  for (const problem of all.sort()) {
    reasons[problem] = (reasons[problem] ?? 0) + 1;
  }
  return reasons;
}

/**
 * Marks the contact points on file that this bundle's rules refused: by their own key, and every one
 * of the unit with a value a refused row shows to be private. The step after it retires those the
 * file no longer has; the mark keeps any revert from bringing one back, until a file proves it again.
 */
export async function markRefusedContactPoints(tx: Tx, bundleId: string, now: Date): Promise<void> {
  // index: bundle_rows_key; contact_points_source_key_key; jurisdictions_source_key_key;
  // offices_jurisdiction; contact_points_jurisdiction; contact_points_office
  await tx.execute(
    sql`with refused as (
          select s.source_key, s.data ->> 'kind' as kind, s.data ->> 'problem' as problem,
                 s.data ->> 'unit_key' as unit_key,
                 array(select jsonb_array_elements_text(s.data -> 'private_keys')) as private_keys
          from staging.bundle_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = ${REFUSED_FILE}),
        found as (
          select c.id from refused r join contact_points c on c.source_key = r.source_key
          where r.problem <> 'repeated'
          union
          select c.id from refused r
          join jurisdictions j on j.source_key = r.unit_key
          join contact_points c on c.kind = r.kind and c.value_keys && r.private_keys
            and (c.jurisdiction_id = j.id
                 or c.office_id in (select o.id from offices o where o.jurisdiction_id = j.id))
          where cardinality(r.private_keys) > 0)
        update contact_points c set refused_at = ${now.toISOString()}::timestamptz
        from found f where c.id = f.id`,
  );
}

type StoredRow = UnitColumns & StoredContactPoint & { id: string; refused: boolean };

/**
 * Retires the live contact points among `ids` (a query of ids) that a load refused, or that the rules
 * of today refuse for their value or their source, so that a revert never brings one back.
 */
export async function retireRefusedContactPoints(tx: Tx, ids: SQL, now: Date): Promise<void> {
  // index: contact_points_pkey; offices_pkey; jurisdictions_pkey
  const rows = await tx.execute<StoredRow>(
    sql`select c.id, c.kind, c.value, c.desk, c.source_url, c.refused_at is not null as refused,
               j.source_key as unit_key, j.name as unit_name, j.kind as unit_kind,
               j.state::text as unit_state, j.website as unit_website,
               case when p.kind = 'county' then p.website end as county_website, j.county_gov_site
        from contact_points c
        left join offices o on o.id = c.office_id
        join jurisdictions j on j.id = coalesce(c.jurisdiction_id, o.jurisdiction_id)
        left join jurisdictions p on p.id = j.parent_id
        where c.id in (${ids}) and c.retired_at is null`,
    'objects',
  );
  if (rows.length === 0) {
    return;
  }
  const rules = await rulesOf(tx, null, now);
  const gone = rows.filter((row) => {
    const unit = unitOf(row, new Map());
    return row.refused || unit === null || isRefusedContactPoint(row, unit, rules);
  });
  if (gone.length > 0) {
    await tx.execute(
      sql`update contact_points set retired_at = ${now.toISOString()}::timestamptz
          where id = any(${sql.param(gone.map(({ id }) => id))}::uuid[])`,
    );
  }
}
