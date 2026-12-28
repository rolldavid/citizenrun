import { bodyOfOffice, mayBeOneHolder, roleIsOpen, roleStands } from '@citizenrun/shared';
import type { BHolderRole } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { recordLeftOut, refuseRow } from './stage.ts';
import type { StageReport } from './stage.ts';

// The rows and items about people over time that a load leaves out: facts, past terms, pairs of keys
// and roles (T-person_facts, T-office_past_terms, T-person_merges, T-officeholders). A wrong one costs
// itself and is counted by its reason; the edition is taken.

const PAGE_ROWS = 1000;

/** The files whose wrong rows this module leaves out. */
const FILES = ['person_facts', 'office_past_terms', 'person_merges'] as const;

/** Runs a statement that deletes or updates rows and answers how many. */
async function written(db: Db | Tx, statement: SQL): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`with done as (${statement} returning 1) select count(*)::int as n from done`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Takes the staged rows a query of lines names out of `file` and counts them. */
async function refuseWhere(
  db: Db | Tx,
  bundleId: string,
  report: StageReport,
  input: { readonly file: string; readonly reason: string; readonly where: SQL },
): Promise<void> {
  // index: bundle_rows pkey (bundle_id, file, line); bundle_rows_key
  const count = await written(
    db,
    sql`delete from staging.bundle_rows r
        where r.bundle_id = ${bundleId}::uuid and r.file = ${input.file} and (${input.where})`,
  );
  if (count > 0) {
    refuseRow(report, input.file, input.reason, count);
  }
}

/** Neither the edition nor the table has a row of `file` with this key. */
function nowhere(bundleId: string, file: 'people' | 'offices', key: SQL): SQL {
  return sql`(not exists (select 1 from staging.bundle_rows k
                          where k.bundle_id = ${bundleId}::uuid and k.file = ${file} and k.source_key = ${key})
              and not exists (select 1 from ${sql.identifier(file)} k where k.source_key = ${key}))`;
}

/**
 * Leaves out every row of the three files that repeats a key, or names somebody or an office that is
 * not on file. The link of a past term to somebody unknown goes alone: the name stands without a page.
 * An office of the edition alone counts where it has the file, since the others are retired by it.
 */
export async function refusePeopleRows(
  db: Db | Tx,
  bundleId: string,
  files: ReadonlySet<string>,
  report: StageReport,
  today: string,
): Promise<void> {
  for (const file of FILES) {
    if (files.has(file)) {
      await refuseWhere(db, bundleId, report, {
        file,
        reason: 'repeated',
        where: sql`exists (select 1 from staging.bundle_rows a
                           where a.bundle_id = r.bundle_id and a.file = r.file
                             and a.source_key = r.source_key and a.line < r.line)`,
      });
    }
  }
  if (files.has('person_facts')) {
    const subject = sql`(r.data ->> 'subject_key')`;
    await refuseWhere(db, bundleId, report, {
      file: 'person_facts',
      reason: 'unknown_person',
      where: sql`not starts_with(${subject}, 'filing:') and ${nowhere(bundleId, 'people', subject)}`,
    });
    // index: candidacy_filings_pkey
    await refuseWhere(db, bundleId, report, {
      file: 'person_facts',
      reason: 'unknown_filing',
      where: sql`starts_with(${subject}, 'filing:')
        and not exists (select 1 from candidacy_filings f where f.filing_key = substr(${subject}, 8))`,
    });
  }
  if (files.has('office_past_terms')) {
    const office = sql`(r.data ->> 'office_key')`;
    await refuseWhere(db, bundleId, report, {
      file: 'office_past_terms',
      reason: 'unknown_office',
      where: files.has('offices')
        ? sql`not exists (select 1 from staging.bundle_rows k where k.bundle_id = r.bundle_id
                            and k.file = 'offices' and k.source_key = ${office})`
        : sql`not exists (select 1 from offices k where k.source_key = ${office})`,
    });
    await refuseTakenDown(db, bundleId, report);
    // index: bundle_rows pkey (bundle_id, file prefix); bundle_rows_key; people_source_key_key
    const unlinked = await written(
      db,
      sql`update staging.bundle_rows r set data = r.data || '{"person_key": null}'::jsonb
          where r.bundle_id = ${bundleId}::uuid and r.file = 'office_past_terms'
            and r.data ->> 'person_key' is not null
            and ${nowhere(bundleId, 'people', sql`(r.data ->> 'person_key')`)}`,
    );
    if (unlinked > 0) {
      recordLeftOut(report, 'office_past_terms', { unknown_person: unlinked });
    }
    await refusePresentHolders(db, bundleId, files.has('officeholders'), report, today);
  }
}

/**
 * Leaves out the past terms that name, by key, somebody a takedown keeps out: the person, the page they
 * were joined to, or their seat in the office. The name alone would show them again.
 */
async function refuseTakenDown(db: Db | Tx, bundleId: string, report: StageReport): Promise<void> {
  // index: suppressions_target_key; people_source_key_key; no index for people.merged_into: one read
  // for each step of a chain
  await refuseWhere(db, bundleId, report, {
    file: 'office_past_terms',
    reason: 'taken_down',
    where: sql`(r.data ->> 'person_key') in (
        with recursive gone (id, key) as (
          select p.id, x.target_key from suppressions x left join people p on p.source_key = x.target_key
          where x.target_table = 'people' and x.field = '*' and p.claimed_by is null
          union
          select p.id, p.source_key from gone g join people p on p.merged_into = g.id)
        select key from gone)
      or ((r.data ->> 'office_key') || '|' || (r.data ->> 'person_key')) in (
        select regexp_replace(x.target_key, '[|][^|]*$', '') from suppressions x
        where x.target_table = 'officeholders' and x.field = '*')`,
  });
}

type TermRow = {
  line: number;
  name: string;
  person_key: string | null;
  holders: { name: string | null; key: string }[];
};

/** Leaves out the past terms of whoever holds the office today, by their key or by their name. */
async function refusePresentHolders(
  db: Db | Tx,
  bundleId: string,
  holdersStaged: boolean,
  report: StageReport,
  today: string,
): Promise<void> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows_office; bundle_rows_key; people_source_key_key; offices_source_key_key;
  // officeholders_office; people_pkey
  const holders = holdersStaged
    ? sql`select h.data ->> 'person_key' as key, coalesce(sp.data ->> 'name', p.name) as name
          from staging.bundle_rows h
          left join staging.bundle_rows sp on sp.bundle_id = ${b} and sp.file = 'people'
            and sp.source_key = h.data ->> 'person_key'
          left join people p on p.source_key = h.data ->> 'person_key'
          where h.bundle_id = ${b} and h.file = 'officeholders'
            and h.data ->> 'office_key' = a.office_key
            and coalesce((h.data ->> 'until')::date >= ${today}::date, true)`
    : sql`select p.source_key as key, p.name
          from offices o join officeholders h on h.office_id = o.id join people p on p.id = h.person_id
          where o.source_key = a.office_key and coalesce(h.until >= ${today}::date, true)`;
  let after = 0;
  for (;;) {
    // index: bundle_rows pkey (bundle_id, file, line)
    const rows = await db.execute<TermRow>(
      sql`with asked as materialized (
            select r.line, r.data ->> 'name' as name, r.data ->> 'person_key' as person_key,
                   r.data ->> 'office_key' as office_key
            from staging.bundle_rows r
            where r.bundle_id = ${b} and r.file = 'office_past_terms' and r.line > ${after}
            order by r.line limit ${PAGE_ROWS})
          select a.line, a.name, a.person_key,
                 (select coalesce(jsonb_agg(jsonb_build_object('name', h.name, 'key', h.key)), '[]'::jsonb)
                  from (${holders}) h) as holders
          from asked a order by a.line`,
      'objects',
    );
    after = rows.at(-1)?.line ?? after;
    const lines = rows
      .filter((row) =>
        row.holders.some(
          (h) => h.key === row.person_key || (h.name !== null && mayBeOneHolder(h.name, row.name)),
        ),
      )
      .map((row) => row.line);
    if (lines.length > 0) {
      await refuseWhere(db, bundleId, report, {
        file: 'office_past_terms',
        reason: 'holds_the_office',
        where: sql`r.line = any(${sql.param(lines)}::int[])`,
      });
    }
    if (rows.length < PAGE_ROWS) {
      return;
    }
  }
}

type RolesRow = {
  line: number;
  person_key: string;
  office_type_id: string;
  jurisdiction_key: string;
  roles: BHolderRole[];
};

/**
 * Leaves out the open roles of Congress that ended with an earlier Congress, and every open presiding
 * role of a body in which two people have one: only one of them can preside, and nothing says who.
 */
export async function fitRoles(
  db: Db | Tx,
  bundleId: string,
  report: StageReport,
  today: string,
): Promise<void> {
  const b = sql`${bundleId}::uuid`;
  // index: bundle_rows pkey (bundle_id, file prefix); bundle_rows_key; offices_source_key_key;
  // jurisdictions_pkey
  const rows = await db.execute<RolesRow>(
    sql`select h.line, h.data ->> 'person_key' as person_key, h.data -> 'roles' as roles,
               coalesce(so.data ->> 'office_type_id', o.office_type_id) as office_type_id,
               coalesce(so.data ->> 'jurisdiction_key', j.source_key) as jurisdiction_key
        from staging.bundle_rows h
        left join staging.bundle_rows so on so.bundle_id = ${b} and so.file = 'offices'
          and so.source_key = h.data ->> 'office_key'
        left join offices o on o.source_key = h.data ->> 'office_key'
        left join jurisdictions j on j.id = o.jurisdiction_id
        where h.bundle_id = ${b} and h.file = 'officeholders'
          and jsonb_typeof(h.data -> 'roles') = 'array'`,
    'objects',
  );
  const presiding = new Map<string, Set<string>>();
  for (const row of rows) {
    const body = bodyOfOffice(row.office_type_id, row.jurisdiction_key);
    if (
      row.roles.some(
        (role) => role.role === 'presiding' && roleStands(role, row.office_type_id, today),
      )
    ) {
      presiding.set(body, (presiding.get(body) ?? new Set()).add(row.person_key));
    }
  }
  const settled: { line: number; roles: BHolderRole[] | null }[] = [];
  for (const row of rows) {
    const contested =
      (presiding.get(bodyOfOffice(row.office_type_id, row.jurisdiction_key))?.size ?? 0) > 1;
    let [outlived, two] = [0, 0];
    const kept = row.roles.filter((role) => {
      if (!roleIsOpen(role, today)) {
        return true; // over, or not begun
      }
      if (!roleStands(role, row.office_type_id, today)) {
        outlived += 1;
        return false;
      }
      if (role.role === 'presiding' && contested) {
        two += 1;
        return false;
      }
      return true;
    });
    if (kept.length < row.roles.length) {
      recordLeftOut(report, 'officeholders', {
        ...(outlived === 0 ? {} : { outlived }),
        ...(two === 0 ? {} : { two_presiding: two }),
      });
      settled.push({ line: row.line, roles: kept.length === 0 ? null : kept });
    }
  }
  for (let from = 0; from < settled.length; from += PAGE_ROWS) {
    // index: bundle_rows pkey (bundle_id, file, line)
    await db.execute(
      sql`update staging.bundle_rows r set data = r.data || jsonb_build_object('roles', v.roles)
          from jsonb_to_recordset(${JSON.stringify(settled.slice(from, from + PAGE_ROWS))}::jsonb)
            as v (line int, roles jsonb)
          where r.bundle_id = ${b} and r.file = 'officeholders' and r.line = v.line`,
    );
  }
}
