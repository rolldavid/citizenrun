import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Tx } from '../client.ts';

// Which offices a full load has to have scored again: those of whose scoring inputs it changed a row
// (PIPE-loader, J-score.offices, D-1140). Read from the load's own bundle_changes, so a load that is
// tried again finds the changes of its first attempt.

/** The singleton key of the job that scores the listed offices; a full pass is sent without it. */
export const SCORE_LIST_KEY = 'score-list';

/**
 * The recorded columns that no score reads. A column missing here only has an office scored that needs
 * not be, so a new one starts out scored. `field_meta` of an office is looked at by its entries.
 */
export const NOT_SCORED_COLUMNS = {
  offices: [
    'source_key',
    'slug',
    'title',
    'party_selection',
    'unnamed_seats',
    'no_date',
    'pay_amount_cents',
    'pay_period',
    'pay_change_note',
    'pay_max_cents',
    'pay_max_period',
    'pay_min_cents',
    'pay_min_period',
    'pay_min_annual_cents',
    'benefits',
    'full_time',
    'meeting_times',
    'fits_day_job',
    'where_to_file',
    'eligibility',
    'body_page_url',
    'contact_url',
    'changed_at',
    'completeness',
    'field_meta',
  ],
  districts: ['source_key', 'jurisdiction_id', 'name', 'level', 'retired_at'],
  jurisdictions: [
    'source_key',
    'kind',
    'name',
    'census_id',
    'parent_id',
    'website',
    'budget_cents',
    'budget_year',
    'budget_basis',
    'government_employees_fte',
    'government_employees_year',
    'census_active',
    'successor_id',
    'field_meta',
    'retired_at',
  ],
  officeholders: ['roles'],
} as const;

/** The proofs of an office that scoring reads; the others change with every reading of their pages. */
export const SCORED_OFFICE_META = [
  'signatures_required',
  'filing_fee_cents',
  'vacant_seats_up_next',
  'pay_amount_cents',
  'pay_annual_cents',
  'pay_max_cents',
] as const;

/** What of a holder's name says whether they won the last vote on their seat (`holderAwaitsChoiceSql`). */
const HOLDER_NAME_COLUMNS = ['first_name', 'last_name', 'suffix'] as const;

const textArray = (names: readonly string[]): SQL => sql`${sql.param([...names])}::text[]`;

/**
 * Adds the offices whose scoring inputs the load changed to offices_to_score and returns how many were
 * not waiting there yet. An office it retired is not scored.
 */
export async function queueChangedOffices(tx: Tx, bundleId: string): Promise<number> {
  const scoredMeta = sql.join(
    SCORED_OFFICE_META.map(
      (name) =>
        sql`c.before -> 'field_meta' -> ${name}::text is distinct from o.field_meta -> ${name}::text`,
    ),
    sql` or `,
  );
  /** The recorded change `c` of `table` moved a column that is not in its list. */
  const moved = (table: keyof typeof NOT_SCORED_COLUMNS): SQL =>
    sql`(c.op <> 'update' or c.before - ${textArray(NOT_SCORED_COLUMNS[table])} <> '{}'::jsonb)`;
  // index: bundle_changes_bundle; offices_pkey; elections_pkey; filing_tracks_pkey; results_pkey;
  // officeholders_pkey; officeholders_person; district_registrations_pkey; offices_district;
  // offices_jurisdiction
  const [row] = await tx.execute<{ n: number }>(
    sql`with c as materialized (
          select table_name, op, row_key, before from bundle_changes
          where bundle_id = ${bundleId}::uuid
            and table_name in ('offices', 'districts', 'district_registrations', 'jurisdictions',
                               'elections', 'filing_tracks', 'results', 'officeholders', 'office_powers',
                               'people')
        ), elections_changed as (
          select (row_key ->> 'id')::uuid as id from c where table_name = 'elections'
          union
          select t.election_id from c join filing_tracks t on t.id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'filing_tracks'
          union
          select (before ->> 'election_id')::uuid from c where table_name = 'filing_tracks'
        ), districts_changed as (
          select (row_key ->> 'id')::uuid as id from c
          where table_name = 'districts' and ${moved('districts')}
          union
          select r.district_id from c join district_registrations r on r.id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'district_registrations'
          union
          select (before ->> 'district_id')::uuid from c where table_name = 'district_registrations'
        ), changed as (
          select o.id from c join offices o on o.id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'offices' and c.op <> 'retire'
            and (${moved('offices')} or (c.before ? 'field_meta' and (${scoredMeta})))
          union
          -- What an office no longer has counts for it too.
          select (before ->> 'office_id')::uuid from c
          where table_name in ('elections', 'results')
             or (table_name = 'officeholders' and ${moved('officeholders')})
          union
          select (row_key ->> 'office_id')::uuid from c where table_name = 'office_powers'
          union
          select e.office_id from elections_changed x join elections e on e.id = x.id
          union
          select r.office_id from c join results r on r.id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'results'
          union
          select h.office_id from c join officeholders h on h.id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'officeholders' and ${moved('officeholders')}
          union
          select h.office_id from c join officeholders h on h.person_id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'people' and c.before ?| ${textArray(HOLDER_NAME_COLUMNS)}
          union
          select o.id from districts_changed x join offices o on o.district_id = x.id
          union
          select o.id from c join offices o on o.jurisdiction_id = (c.row_key ->> 'id')::uuid
          where c.table_name = 'jurisdictions' and ${moved('jurisdictions')}
        ), listed as (
          insert into offices_to_score (office_id)
          select o.id from changed x join offices o on o.id = x.id where o.retired_at is null
          order by o.id
          on conflict (office_id) do nothing
          returning 1
        )
        select count(*)::int as n from listed`,
    'objects',
  );
  return row?.n ?? 0;
}
