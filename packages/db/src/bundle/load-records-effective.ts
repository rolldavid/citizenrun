import type { RecordsBundleFileName } from '@citizenrun/shared/kinds';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// The effective rows of a records load (PIPE-records-loader step 5): for each parted file, the
// staged rows of this bundle and the live rows whose part is not staged for that file, because a
// skipped part's live rows stand unchanged. Each is a common table expression for a `with` clause,
// never a temporary table, because the gates run on pooled connections. A person is the resolved
// id, through the person map `pm`.

export type EffectiveInput = {
  readonly bundleId: string;
  /** Person key to resolved person id. */
  readonly persons: ReadonlyMap<string, string>;
  /** `<file>/<part>` of every staged file. */
  readonly stagedParts: ReadonlySet<string>;
};

/** The parts of `file` that are staged in this load. */
export function partsOf(stagedParts: ReadonlySet<string>, file: RecordsBundleFileName): string[] {
  const prefix = `${file}/`;
  return [...stagedParts]
    .filter((key) => key.startsWith(prefix))
    .map((key) => key.slice(prefix.length))
    .sort();
}

/** The measure part of a live measure row aliased `alias`: its scope, or `legistar:<client>` for a local matter. */
export function measurePartOf(alias: string): SQL {
  const m = sql.identifier(alias);
  return sql`(case when ${m}.source_key like 'legistar:%'
                   then 'legistar:' || split_part(${m}.source_key, ':', 2)
                   else ${m}.scope end)`;
}

/** The staged rows of one file of this bundle, as a subquery aliased by the caller. */
export function stagedFile(bundleId: string, file: RecordsBundleFileName): SQL {
  return sql`(select s.part, s.line, s.source_key, s.id, s.data from staging.money_records_rows s
              where s.bundle_id = ${bundleId}::uuid and s.file = ${file})`;
}

/** The person map as a CTE body: `pm(key, id)`. */
export function personMapCte(persons: ReadonlyMap<string, string>): SQL {
  const entries = [...persons.entries()];
  return sql`pm as (select * from unnest(${sql.param(entries.map(([key]) => key))}::text[],
                                         ${sql.param(entries.map(([, id]) => id))}::uuid[]) as pm(key, id))`;
}

const parts = (input: EffectiveInput, file: RecordsBundleFileName): SQL =>
  sql`${sql.param(partsOf(input.stagedParts, file))}::text[]`;

/**
 * The CTEs `pm`, `eff_measures`, `eff_versions`, `eff_labels`, `eff_roll_calls`,
 * `eff_member_votes` and `eff_members`, for `with ${effectiveRows(input)} select ...`. A measure
 * is retired, never deleted, so every live measure stands beside the staged ones.
 */
export function effectiveRows(input: EffectiveInput): SQL {
  const b = input.bundleId;
  return sql`${personMapCte(input.persons)},
    eff_measures as not materialized (
      select s.source_key as key, s.data ->> 'scope' as scope
      from ${stagedFile(b, 'measures')} s
      union all
      select m.source_key, m.scope from measures m
      where not exists (select 1 from staging.money_records_rows s
                        where s.bundle_id = ${b}::uuid and s.file = 'measures'
                          and s.source_key = m.source_key)
    ),
    eff_versions as not materialized (
      select s.source_key as key, s.data ->> 'measure_key' as measure_key,
             s.data ->> 'text_basis' as text_basis
      from ${stagedFile(b, 'measure_versions')} s
      union all
      select v.source_key, m.source_key, v.text_basis
      from measure_versions v
      join measures m on m.id = v.measure_id
      where not (${measurePartOf('m')} = any(${parts(input, 'measure_versions')}))
    ),
    eff_labels as not materialized (
      select s.source_key as key, s.data ->> 'version_key' as version_key,
             s.data ->> 'measure_key' as measure_key, s.data ->> 'issue_id' as issue_id,
             s.data ->> 'family_id' as family_id, s.data ->> 'country' as country,
             s.data ->> 'yes_means' as yes_means, s.data ->> 'clean' as clean,
             (s.data ->> 'binding')::boolean as binding, s.data ->> 'method' as method,
             s.data ->> 'status' as status
      from ${stagedFile(b, 'measure_labels')} s
      union all
      select l.source_key, v.source_key, m.source_key, l.issue_id, f.source_key, l.country::text,
             l.yes_means, l.clean, l.binding, l.method, l.status
      from measure_labels l
      join measure_versions v on v.id = l.measure_version_id
      join measures m on m.id = l.measure_id
      left join issue_families f on f.id = l.family_id
      where not (${measurePartOf('m')} = any(${parts(input, 'measure_labels')}))
    ),
    eff_roll_calls as not materialized (
      select s.source_key as key, s.data ->> 'measure_key' as measure_key,
             s.data ->> 'version_key' as version_key, s.data ->> 'kind' as kind,
             s.data ->> 'not_counted_reason' as not_counted_reason,
             (s.data ->> 'passed')::boolean as passed, (s.data ->> 'vote_date')::date as vote_date,
             s.data ->> 'body_key' as body_key, s.data ->> 'vote_basis' as vote_basis
      from ${stagedFile(b, 'roll_calls')} s
      union all
      select r.source_key, m.source_key, v.source_key, r.kind, r.not_counted_reason, r.passed,
             r.vote_date, rb.source_key, r.vote_basis
      from roll_calls r
      join record_bodies rb on rb.id = r.body_id
      join measures m on m.id = r.measure_id
      left join measure_versions v on v.id = r.measure_version_id
      where not (rb.source_key = any(${parts(input, 'roll_calls')}))
    ),
    eff_member_votes as not materialized (
      select s.data ->> 'roll_call_key' as roll_call_key, pm.id as person_id,
             s.data ->> 'option' as option, s.data ->> 'vote_basis' as vote_basis
      from ${stagedFile(b, 'member_votes')} s
      join pm on pm.key = s.data ->> 'person_key'
      union all
      select r.source_key, mv.person_id, mv.option, mv.vote_basis
      from member_votes mv
      join roll_calls r on r.id = mv.roll_call_id
      join record_bodies rb on rb.id = r.body_id
      where not (rb.source_key = any(${parts(input, 'member_votes')}))
    ),
    eff_members as not materialized (
      select s.data ->> 'body_key' as body_key, pm.id as person_id,
             (s.data ->> 'complete')::boolean as complete
      from ${stagedFile(b, 'record_body_members')} s
      join pm on pm.key = s.data ->> 'person_key'
      union all
      select rb.source_key, bm.person_id, bm.complete
      from record_body_members bm
      join record_bodies rb on rb.id = bm.body_id
      where not (rb.source_key = any(${parts(input, 'record_body_members')}))
    )`;
}

/** The CTE `ev`: every evidence entry of every staged claim, with its claim's line and ordinal. */
export function evidenceCte(bundleId: string): SQL {
  return sql`ev as (
    select c.part, c.line, c.data ->> 'person_key' as person_key,
           c.data ->> 'family_id' as family_id, e.v as entry, e.i as ordinal
    from staging.money_records_rows c
    cross join lateral jsonb_array_elements(c.data -> 'evidence') with ordinality as e(v, i)
    where c.bundle_id = ${bundleId}::uuid and c.file = 'position_claims'
  )`;
}
