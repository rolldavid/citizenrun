import { SourceOfficialValueSchema } from '@citizenrun/shared/kinds';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';

// Steps 7 to 10 of PIPE-money-loader, inside the load transaction after the upsert: the two
// assertions on the live tables, the race step, the dispute resolutions the bundle carries, the
// split holds a later build settles, and the count of holds whose target is gone.

/** An assertion of step 7 returned rows: the transaction rolls back and the bundle is rejected with `gate`. */
export class MoneyAssertionError extends Error {
  override readonly name = 'MoneyAssertionError';
  readonly gate: 'money_gate_01' | 'money_gate_07';
  readonly rows: number;

  constructor(gate: 'money_gate_01' | 'money_gate_07', rows: number) {
    super(`The live money rows fail ${gate}.`);
    this.gate = gate;
    this.rows = rows;
  }
}

/** Step 7: the money checks of the load transaction, on the live tables; throws MoneyAssertionError on the first that returns a row. */
export async function assertLiveMoney(tx: Tx): Promise<void> {
  // One anti-join for each filer column, so every one is a hash join: an `or` over the three would
  // compare each receipt with every link of its cycle.
  const [linked] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n
        from money_receipts r
        where not exists (select 1 from finance_filer_links f
                          where f.cycle = r.cycle and f.scope = r.scope
                            and f.fec_committee_id = r.recipient_committee_id)
          and not exists (select 1 from finance_filer_links f
                          where f.cycle = r.cycle and f.scope = r.scope
                            and f.filer_kind = 'fec_candidate' and f.fec_candidate_id = r.candidate_id)
          and not exists (select 1 from finance_filer_links f
                          where f.cycle = r.cycle and f.scope = r.scope
                            and f.state_filer_id = r.state_filer_id)`,
    'objects',
  );
  if ((linked?.n ?? 0) > 0) {
    throw new MoneyAssertionError('money_gate_01', linked?.n ?? 0);
  }
  const [small] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n
        from money_receipts r
        where r.small_group
          and r.source_url <> 'https://www.fec.gov/data/committee/' || r.committee_id || '/?cycle=' || r.cycle`,
    'objects',
  );
  if ((small?.n ?? 0) > 0) {
    throw new MoneyAssertionError('money_gate_07', small?.n ?? 0);
  }
}

/**
 * Step 8, the race rule: for each coming federal election with a covered filed candidate and
 * another neither covered, unregistered nor with a known reason for no report, lowers every filed
 * candidate's person cycle of that election's cycle to race_pending; a lowered row keeps no reason
 * for a missing report. It never raises a coverage. Returns the rows lowered.
 */
export async function applyRaceRule(tx: Tx, now: Date): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  // index: money_person_cycles_election, candidacies_election
  const races = await tx.execute<{ election_id: string; cycle: number }>(
    sql`select e.id as election_id, ((extract(year from e.election_date)::int + 1) / 2) * 2 as cycle
        from elections e
        join offices o on o.id = e.office_id and o.office_type_id in ('us-house', 'us-senate')
        join candidacies ca on ca.election_id = e.id and ca.status in ('filed', 'qualified', 'on_ballot', 'advanced')
        left join money_person_cycles p
          on p.person_id = ca.person_id and p.scope = 'federal'
         and p.cycle = ((extract(year from e.election_date)::int + 1) / 2) * 2
        where e.retired_at is null and e.election_date >= ${today}::date
        group by e.id, e.election_date
        having count(*) filter (where p.coverage = 'covered') > 0
           and count(*) filter (where p.coverage is null or p.coverage not in ('covered', 'no_registration', 'no_report')) > 0`,
    'objects',
  );
  let lowered = 0;
  for (const race of races) {
    const [row] = await tx.execute<{ n: number }>(
      sql`with lowered as (
            update money_person_cycles
            set coverage = 'race_pending', no_report_reason = null, no_report_threshold_cents = null,
                no_report_url = null
            where scope = 'federal' and cycle = ${race.cycle} and coverage <> 'race_pending'
              and (election_id = ${race.election_id}::uuid
                   or person_id in (select person_id from candidacies
                                    where election_id = ${race.election_id}::uuid
                                      and status in ('filed', 'qualified', 'on_ballot', 'advanced')))
            returning 1
          )
          select count(*)::int as n from lowered`,
      'objects',
    );
    lowered += row?.n ?? 0;
  }
  return lowered;
}

export type ResolutionCounts = {
  readonly overridesRetired: number;
  readonly reportResolutions: number;
  readonly ignoredOverrides: number;
  readonly ignoredReports: number;
};

/** The removal outcome email of a decided `/support` request, the one job the load core enqueues. */
function removalOutcome(requestId: string): JobPayload<'notify.email'> {
  return { template: 'removal_outcome', requestId } as unknown as JobPayload<'notify.email'>;
}

type StagedReportResolution = {
  line: number;
  report_id: string;
  target_key: string;
  source_check: string;
  official_value: unknown;
  result: 'fixed' | 'not_supported';
  checked_at: string;
};

/**
 * Step 9: retires each active override a `repository` resolution names (a `bucket` one stays
 * active), writes each open report's check, and on a `fixed` result upholds the report, releases
 * its active hold and decides its linked `/support` request with the removal outcome email.
 */
export async function applyResolutions(
  tx: Tx,
  input: { bundleId: string; now: Date; enqueue: Enqueue },
): Promise<ResolutionCounts> {
  const { bundleId } = input;
  const now = input.now.toISOString();
  const [overrides] = await tx.execute<{ retired: number; repository: number }>(
    sql`with r as (
          select (s.data ->> 'override_id')::uuid as override_id,
                 s.data ->> 'target_type' as target_type,
                 s.data ->> 'target_key' as target_key
          from staging.money_records_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = 'override_resolutions' and s.part = ''
            and s.data ->> 'source' = 'repository'
        ),
        retired as (
          update record_overrides o
          set status = 'retired', retired_at = ${now}::timestamptz,
              retire_reason = 'carried_by_bundle', retired_by_bundle_id = ${bundleId}::uuid
          from r
          where o.id = r.override_id and o.status = 'active'
            and o.target_type = r.target_type and o.target_key = r.target_key
          returning o.id
        )
        select (select count(*) from retired)::int as retired, (select count(*) from r)::int as repository`,
    'objects',
  );
  const overridesRetired = overrides?.retired ?? 0;
  const ignoredOverrides = (overrides?.repository ?? 0) - overridesRetired;
  if (overridesRetired > 0) {
    await input.enqueue('record-overrides.export', {}, { tx, singletonKey: 'record-overrides' }); // J-record-overrides.export
  }

  const staged = await tx.execute<StagedReportResolution>(
    sql`select s.line, s.data ->> 'report_id' as report_id, s.data ->> 'target_key' as target_key,
               s.data ->> 'source_check' as source_check, s.data -> 'official_value' as official_value,
               s.data ->> 'result' as result, s.data ->> 'checked_at' as checked_at
        from staging.money_records_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'record_report_resolutions' and s.part = ''
        order by s.line`,
    'objects',
  );
  let reportResolutions = 0;
  let ignoredReports = 0;
  for (const resolution of staged) {
    const [report] = await tx.execute<{
      status: string;
      target_type: string;
      target_key: string;
      removal_request_id: string | null;
    }>(
      sql`select status, target_type, target_key, removal_request_id from record_reports
          where id = ${resolution.report_id}::uuid
          for update`,
      'objects',
    );
    const value = resolution.official_value ?? null;
    const valueOk =
      value === null ||
      (report?.target_type === 'money_row' && SourceOfficialValueSchema.safeParse(value).success);
    if (
      report === undefined ||
      report.status !== 'open' ||
      report.target_key !== resolution.target_key ||
      !valueOk ||
      (resolution.result === 'fixed' && report.target_type !== 'money_row')
    ) {
      ignoredReports += 1;
      continue;
    }
    const fixed = resolution.result === 'fixed';
    const decision = fixed
      ? sql`, status = 'upheld', decided_at = ${now}::timestamptz, decided_by = null`
      : sql``;
    await tx.execute(
      sql`update record_reports
          set source_check = ${resolution.source_check},
              source_official_value = ${value === null ? null : JSON.stringify(value)}::jsonb,
              source_checked_at = ${resolution.checked_at}::timestamptz,
              resolution = ${resolution.result}${decision}
          where id = ${resolution.report_id}::uuid`,
    );
    reportResolutions += 1;
    if (!fixed) {
      continue;
    }
    await tx.execute(
      sql`update record_holds
          set status = 'released', released_at = ${now}::timestamptz, release_reason = 'fixed'
          where report_id = ${resolution.report_id}::uuid and status = 'active'`,
    );
    if (report.removal_request_id !== null) {
      const decided = await tx.execute<{ id: string }>(
        sql`update removal_requests set status = 'upheld', decided_at = ${now}::timestamptz
            where id = ${report.removal_request_id}::uuid and status = 'open'
            returning id`,
        'objects',
      );
      if (decided.length > 0) {
        await input.enqueue('notify.email', removalOutcome(report.removal_request_id), { tx });
      }
    }
  }
  return { overridesRetired, reportResolutions, ignoredOverrides, ignoredReports };
}

/**
 * Step 9 continued: releases the active finance-link holds a split placed before the loaded
 * bundle's build started, once their person has a money_person_cycles row.
 */
export async function releaseSplitHolds(
  tx: Tx,
  input: { now: Date; manifestCreatedAt: string },
): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(
    sql`with released as (
          update record_holds h
          set status = 'released', released_at = ${input.now.toISOString()}::timestamptz,
              release_reason = 'recomputed'
          where h.status = 'active' and h.placed_by = 'split' and h.target_type = 'finance_link'
            and h.person_id is not null and h.created_at < ${input.manifestCreatedAt}::timestamptz
            and exists (select 1 from money_person_cycles p where p.person_id = h.person_id)
          returning 1
        )
        select count(*)::int as n from released`,
    'objects',
  );
  return row?.n ?? 0;
}

/** Step 10: active holds of the money target types whose target row is gone (a topic link by its key); they stay active for the admin. */
export async function countOrphanedHolds(tx: Tx): Promise<number> {
  // index: record_holds_active_entity, record_holds_active_person, entity_topic_links_source_key_key
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from record_holds h
        where h.status = 'active' and (
          (h.target_type = 'money_row' and not exists (select 1 from money_receipts t where t.id = h.target_id))
          or (h.target_type = 'entity_link' and not exists (select 1 from entity_links t where t.id = h.target_id))
          or (h.target_type = 'entity_platform' and not exists (select 1 from donor_entities t where t.id = h.target_id))
          or (h.target_type = 'finance_link'
              and not exists (select 1 from finance_filer_links t where t.id = h.target_id))
          or (h.target_type = 'entity_topic_link'
              and not exists (select 1 from entity_topic_links t where t.source_key = h.target_key)))`,
    'objects',
  );
  return row?.n ?? 0;
}
