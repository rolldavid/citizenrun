import { MemberVoteOfficialValueSchema } from '@citizenrun/shared/kinds';
import type { JobPayload } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { RECORD_TARGET_TYPES } from './load-records-stage.ts';

// Steps 9 and 10 of PIPE-records-loader, inside the load transaction after the assertions: the
// dispute resolutions the bundle carries for record targets (the money loader's statements;
// D-586 item 1), then the count of active record holds whose target a load removed, found by key
// (F11), which stay active for the admin.

export type RecordResolutionCounts = {
  readonly overridesRetired: number;
  readonly reportResolutions: number;
  readonly ignoredOverrides: number;
  readonly ignoredReports: number;
};

/** The removal outcome email of a decided `/support` request. */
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

/** True when a resolution's official value fits its report's target type: none, or a member vote's option. */
function officialValueFits(targetType: string, value: unknown): boolean {
  if (value === null) {
    return true;
  }
  return targetType === 'member_vote' && MemberVoteOfficialValueSchema.safeParse(value).success;
}

/**
 * Step 9: retires each active override a `repository` resolution names (a `bucket` one stays
 * active), enqueueing the override export when one was retired; writes each open report's check;
 * and on a `fixed` member-vote result upholds the report, releases its active hold and decides its
 * linked `/support` request with the removal outcome email. Anything else is ignored and counted.
 */
export async function applyRecordResolutions(
  tx: Tx,
  input: { bundleId: string; now: Date; enqueue: Enqueue },
): Promise<RecordResolutionCounts> {
  const { bundleId } = input;
  const now = input.now.toISOString();
  const [overrides] = await tx.execute<{ retired: number; repository: number }>(
    sql`with r as (
          select (s.data ->> 'override_id')::uuid as override_id,
                 s.data ->> 'target_type' as target_type,
                 s.data ->> 'target_key' as target_key
          from staging.money_records_rows s
          where s.bundle_id = ${bundleId}::uuid and s.file = 'override_resolutions'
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
        where s.bundle_id = ${bundleId}::uuid and s.file = 'record_report_resolutions'
        order by s.part, s.line`,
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
    if (
      report === undefined ||
      report.status !== 'open' ||
      report.target_key !== resolution.target_key ||
      !RECORD_TARGET_TYPES.includes(report.target_type) ||
      !officialValueFits(report.target_type, value) ||
      (resolution.result === 'fixed' && report.target_type !== 'member_vote')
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
 * Step 10: active holds of the record target types whose target no longer exists, by key: a
 * member vote of the key's roll call and the hold's voter, a label of the key's measure, a claim
 * of the key (not a split's `<person key>|*`), a quote, a document or an executive act of the key,
 * and a committee seat of the key's committee and the hold's person. They stay active.
 */
export async function countOrphanedRecordHolds(tx: Tx): Promise<number> {
  // index: record_holds_one_target (target_type, target_key)
  const [row] = await tx.execute<{ n: number }>(
    sql`select count(*)::int as n from record_holds h
        where h.status = 'active' and (
          (h.target_type = 'member_vote'
           and not exists (select 1 from member_votes mv
                           join roll_calls r on r.id = mv.roll_call_id
                           where r.source_key = split_part(h.target_key, '|', 1)
                             and mv.person_id = h.person_id))
          or (h.target_type = 'measure_label'
              and not exists (select 1 from measure_labels l
                              join measures m on m.id = l.measure_id
                              where m.source_key = h.target_key))
          or (h.target_type = 'claim' and h.target_key not like '%|*'
              and not exists (select 1 from position_claims c where c.source_key = h.target_key))
          or (h.target_type = 'person_quote'
              and not exists (select 1 from person_quotes q where q.source_key = h.target_key))
          or (h.target_type = 'person_document'
              and not exists (select 1 from person_documents d where d.source_key = h.target_key))
          or (h.target_type = 'executive_action'
              and not exists (select 1 from executive_actions x where x.source_key = h.target_key))
          or (h.target_type = 'committee_assignment'
              and not exists (select 1 from committee_seats s
                              join record_committees c on c.id = s.committee_id
                              where c.source_key = split_part(h.target_key, '|', 1)
                                and s.person_id = h.person_id)))`,
    'objects',
  );
  return row?.n ?? 0;
}
