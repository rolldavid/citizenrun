import type { RecordsBundleFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { effectiveRows, stagedFile } from './load-records-effective.ts';
import type { EffectiveInput } from './load-records-effective.ts';
import { RECORDS_FAILURES_KEPT, fileKey } from './load-records-stage.ts';
import type { RecordsGateFailure } from './load-records-stage.ts';
import type { PersonResolution } from './load-money-resolve.ts';

// Step 4 of PIPE-records-loader (F9): person keys resolved by the money loader's resolvePersonKeys,
// rows resting only on a pending `filing:` key skipped and counted, and every other key a staged
// row names checked by an anti-join against the staged rows of this bundle or the live rows of the
// parts this load leaves alone. Evidence keys are records_gate_01's, and a committee seat's or an
// attendance row's keys records_gate_13's, not checked here.

/** The files whose rows name a person by `person_key`. */
export const PERSON_FILES: readonly RecordsBundleFileName[] = [
  'measure_sponsors',
  'member_votes',
  'record_body_members',
  'position_claims',
  'person_quotes',
  'person_documents',
  'committee_seats',
  'member_attendance',
  'position_summaries',
];

/** The distinct person keys of the staged rows that name a person. */
export async function stagedRecordPersonKeys(db: Db, bundleId: string): Promise<string[]> {
  const rows = await db.execute<{ key: string }>(
    sql`select distinct s.data ->> 'person_key' as key from staging.money_records_rows s
        where s.bundle_id = ${bundleId}::uuid
          and s.file = any(${sql.param([...PERSON_FILES])}::text[])
        order by 1`,
    'objects',
  );
  return rows.map((row) => row.key);
}

export type PendingSkip = {
  /** Rows deleted from staging because their person key is a pending `filing:` key. */
  readonly rows: number;
  /** `<file>/<part>` of every file part that lost a row. */
  readonly parts: ReadonlySet<string>;
};

/** Deletes from staging every row whose person key is pending, and counts them. */
export async function skipPendingRecordRows(
  db: Db,
  bundleId: string,
  pending: ReadonlySet<string>,
): Promise<PendingSkip> {
  if (pending.size === 0) {
    return { rows: 0, parts: new Set() };
  }
  const gone = await db.execute<{ file: string; part: string; n: number }>(
    sql`with gone as (
          delete from staging.money_records_rows s
          where s.bundle_id = ${bundleId}::uuid
            and s.file = any(${sql.param([...PERSON_FILES])}::text[])
            and (s.data ->> 'person_key') = any(${sql.param([...pending])}::text[])
          returning s.file, s.part
        )
        select g.file, g.part, count(*)::int as n from gone g group by g.file, g.part`,
    'objects',
  );
  return {
    rows: gone.reduce((total, row) => total + row.n, 0),
    parts: new Set(gone.map((row) => fileKey(row.file, row.part))),
  };
}

/** The first RECORDS_FAILURES_KEPT `(file, part, line)` triples a query yields, in order, and the total. */
export async function firstRecordsFailures(
  db: Db,
  query: SQL,
): Promise<{ failures: RecordsGateFailure[]; total: number }> {
  const rows = await db.execute<{
    file: RecordsBundleFileName;
    part: string;
    line: number;
    total: number;
  }>(
    sql`select f.file, f.part, f.line, count(*) over ()::int as total
        from (select distinct q.file, q.part, q.line from (${query}) q) f
        order by f.file, f.part, f.line
        limit ${RECORDS_FAILURES_KEPT}`,
    'objects',
  );
  return {
    failures: rows.map((row) => ({ file: row.file, part: row.part, line: row.line })),
    total: rows[0]?.total ?? 0,
  };
}

/**
 * The `references` check of step 4: every body, family, issue, jurisdiction, office, measure,
 * version, roll call and replacing quote a staged row names resolves; every person key resolves;
 * and no two staged rows resolve to one person where the table allows one row per person (F9),
 * a position summary's pair included. A summary's cites are records_gate_15's.
 */
export async function checkRecordReferences(
  db: Db,
  input: EffectiveInput,
  persons: PersonResolution,
): Promise<{ failures: RecordsGateFailure[]; total: number }> {
  const b = input.bundleId;
  const rows = (file: RecordsBundleFileName): SQL => stagedFile(b, file);
  const bodyStaged = (column: string): SQL =>
    sql`exists (select 1 from ${rows('record_bodies')} y where y.source_key = x.data ->> ${column})`;
  const familyStaged = sql`exists (select 1 from ${rows('issue_families')} y
                                   where y.source_key = x.data ->> 'family_id')`;
  const issueLive = sql`exists (select 1 from issues i where i.id = x.data ->> 'issue_id')`;
  const officeLive = sql`(x.data ->> 'office_key' is null
                          or exists (select 1 from offices o where o.slug = x.data ->> 'office_key'))`;
  const measureEff = sql`exists (select 1 from eff_measures y where y.key = x.data ->> 'measure_key')`;
  const versionEff = sql`exists (select 1 from eff_versions y where y.key = x.data ->> 'version_key')`;
  const rollCallEff = sql`exists (select 1 from eff_roll_calls y where y.key = x.data ->> 'roll_call_key')`;
  const unknown = sql.param([...persons.unknown]);
  const person = (file: RecordsBundleFileName, partition: SQL): SQL => sql`
    select ${file} as file, d.part, d.line
    from (select x.part, x.line, count(*) over (partition by ${partition}, pm.id) as n
          from ${rows(file)} x
          join pm on pm.key = x.data ->> 'person_key') d
    where d.n > 1`;
  const query = sql`with ${effectiveRows(input)}
    select 'record_bodies' as file, x.part, x.line from ${rows('record_bodies')} x
      where x.data ->> 'jurisdiction_key' is not null
        and not exists (select 1 from jurisdictions j where j.source_key = x.data ->> 'jurisdiction_key')
    union all
    select 'issue_families', x.part, x.line from ${rows('issue_families')} x where not ${issueLive}
    union all
    select 'measures', x.part, x.line from ${rows('measures')} x
      where x.data ->> 'body_key' is not null and not ${bodyStaged('body_key')}
    union all
    select 'measure_versions', x.part, x.line from ${rows('measure_versions')} x where not ${measureEff}
    union all
    select 'measure_labels', x.part, x.line from ${rows('measure_labels')} x
      where not ${issueLive} or not ${measureEff} or not ${versionEff}
         or (x.data ->> 'family_id' is not null and not ${familyStaged})
    union all
    select 'measure_sponsors', x.part, x.line from ${rows('measure_sponsors')} x where not ${measureEff}
    union all
    select 'roll_calls', x.part, x.line from ${rows('roll_calls')} x
      where not ${bodyStaged('body_key')} or not ${measureEff}
         or (x.data ->> 'version_key' is not null and not ${versionEff})
    union all
    select 'member_votes', x.part, x.line from ${rows('member_votes')} x where not ${rollCallEff}
    union all
    select 'record_body_members', x.part, x.line from ${rows('record_body_members')} x
      where not ${bodyStaged('body_key')} or not ${officeLive}
    union all
    select 'position_claims', x.part, x.line from ${rows('position_claims')} x
      where not ${bodyStaged('body_key')} or not ${officeLive} or not ${issueLive} or not ${familyStaged}
    union all
    select 'person_quotes', x.part, x.line from ${rows('person_quotes')} x
      where not ${issueLive}
         or (x.data ->> 'roll_call_key' is not null and not ${rollCallEff})
         or (x.data ->> 'replaced_by_key' is not null
             and not exists (select 1 from ${rows('person_quotes')} y
                             where y.source_key = x.data ->> 'replaced_by_key'))
    union all
    select 'label_changes', x.part, x.line from ${rows('label_changes')} x
      where not ${measureEff} or (x.data ->> 'issue_id' is not null and not ${issueLive})
    union all
    select 'position_summaries', x.part, x.line from ${rows('position_summaries')} x
      where not ${issueLive}
    union all
    select x.file, x.part, x.line from staging.money_records_rows x
      where x.bundle_id = ${b}::uuid and x.file = any(${sql.param([
        'measure_sponsors',
        'member_votes',
        'record_body_members',
        'position_claims',
        'person_quotes',
        'person_documents',
        'position_summaries',
      ])}::text[])
        and (x.data ->> 'person_key') = any(${unknown}::text[])
    union all
    ${person('record_body_members', sql`x.data ->> 'body_key'`)}
    union all
    ${person('position_claims', sql`x.data ->> 'body_key', x.data ->> 'family_id', x.data ->> 'kind'`)}
    union all
    ${person('member_votes', sql`x.data ->> 'roll_call_key'`)}
    union all
    ${person('measure_sponsors', sql`x.data ->> 'measure_key'`)}
    union all
    ${person('position_summaries', sql`x.data ->> 'issue_id'`)}
    union all
    select 'person_quotes' as file, d.part, d.line
    from (select x.part, x.line, count(*) over (partition by x.data ->> 'issue_id', pm.id) as n
          from ${rows('person_quotes')} x
          join pm on pm.key = x.data ->> 'person_key'
          where x.data ->> 'replaced_by_key' is null and x.data ->> 'roll_call_key' is null) d
    where d.n > 1`;
  return firstRecordsFailures(db, query);
}
