// PIPE-dispute-loop steps 4 to 7 for the money targets: one report resolution per open report on a
// money target, one override resolution per active money override, and the counts the run report
// carries. The record targets are counted and get no row.
import {
  parseFinanceLinkKey,
  parseFundingNoneTargetKey,
  parseMoneyRowKey,
} from '@citizenrun/shared/funding';
import { BOverrideResolutionSchema, BRecordReportResolutionSchema } from '@citizenrun/shared/kinds';
import type { RecordOverrideExportRow, RecordReportExportRow } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import type { RunContext } from '../lib/runner.ts';
import type { AppliedOverride } from '../money/bundle-overrides.ts';
import type { MoneyRows, PreviousBundle } from '../money/bundle-rows.ts';
import type {
  BFinanceFilerLink,
  BOverrideResolution,
  BRecordReportResolution,
} from '../money/types.ts';
import { CheckResultSchema, MONEY_TARGETS, checkReport, isStateTarget } from './check.ts';
import type { CheckResult } from './check.ts';
import { readOverrideExport, readReportExports } from './exports.ts';
import { topicOverrideResolution } from './records-resolutions.ts';
import { TOPIC_TARGETS } from './records-types.ts';
import { checkTopicReport } from './topics-check.ts';
import type { TopicDisputeInput } from './topics-check.ts';

/** `pipeline-state/funding/dispute-checks.json`: one check per report, made once. */
export const DisputeChecksSchema = z.record(z.uuid(), CheckResultSchema);

export type DisputeOutcome = {
  readonly reportResolutions: BRecordReportResolution[];
  readonly overrideResolutions: BOverrideResolution[];
  /** The active money overrides with their resolutions, for the bundle to apply. */
  readonly overrides: AppliedOverride[];
  /** Counts only: checks by target type and result, no report id, key or link. */
  readonly counts: Readonly<Record<string, number>>;
};

/**
 * A report's resolution: `fixed` only for a `money_row` whose check is `source_differs` and whose
 * row in this build now carries the official value; every other case is `not_supported`.
 * `official_value` only for a `money_row`.
 */
export function reportResolution(
  check: CheckResult,
  report: RecordReportExportRow,
  build: MoneyRows,
): BRecordReportResolution {
  const official = report.target_type === 'money_row' ? check.officialValue : null;
  let fixed = false;
  if (
    report.target_type === 'money_row' &&
    check.sourceCheck === 'source_differs' &&
    official !== null
  ) {
    const row = build.money_receipts.find((r) => r.source_key === report.target_key);
    fixed =
      row !== undefined &&
      row.amount_net_cents === official.amount_net_cents &&
      (official.count === null || row.count === official.count);
  }
  return BRecordReportResolutionSchema.parse({
    source_key: report.report_id,
    report_id: report.report_id,
    target_key: report.target_key,
    source_check: check.sourceCheck,
    official_value: official,
    result: fixed ? 'fixed' : 'not_supported',
    checked_at: check.checkedAt,
  });
}

/** The person keys a federal money row belongs to through the build's links. */
function personsOfRow(rowKey: string, links: readonly BFinanceFilerLink[]): Set<string> {
  const parts = parseMoneyRowKey(rowKey);
  const out = new Set<string>();
  if (parts === null || parts.form === 'state') {
    return out;
  }
  for (const link of links) {
    if (link.scope !== 'federal' || link.cycle !== parts.cycle) {
      continue;
    }
    const matches =
      parts.form === 'federal_contribution'
        ? link.filer_kind === 'fec_committee' &&
          link.fec_committee_id === parts.recipientCommitteeId
        : link.filer_kind === 'fec_candidate' && link.fec_candidate_id === parts.candidateId;
    if (matches) {
      out.add(link.person_key);
    }
  }
  return out;
}

/**
 * `repository` when the file PIPE-dispute-loop names holds an entry for the target dated on or after the
 * override's `created_at`: `money_row` in row-corrections.yaml, `entity_link` in groups.yaml's
 * `excluded_facts`, `entity_platform` in platforms.yaml, `finance_link` as a `no_link` entry of
 * links.yaml, `funding_none` in row-corrections.yaml (a row of the person and cycle through
 * `links`, the build's finance links) or links.yaml (an entry of the person and cycle); otherwise
 * `bucket`.
 */
export function overrideResolution(
  override: RecordOverrideExportRow,
  files: FundingFiles,
  links: readonly BFinanceFilerLink[] = [],
): BOverrideResolution {
  const since = override.created_at.slice(0, 10);
  const dated = (decidedOn: string) => decidedOn >= since;
  const target = override.target_key;
  let repository = false;
  switch (override.target_type) {
    case 'money_row':
      repository = files.rowCorrections.some((e) => e.row === target && dated(e.decided_on));
      break;
    case 'entity_link':
      repository = files.groups.some(
        (g) => g.excluded_facts.includes(target) && dated(g.decided_on),
      );
      break;
    case 'entity_platform':
      repository = files.platforms.some((p) => p.entity === target && dated(p.decided_on));
      break;
    case 'finance_link': {
      const parsed = parseFinanceLinkKey(target);
      // A state filer's link (`<ST>:<id>`) through a no_link entry of the same scope and filer.
      const state = parsed === null ? null : /^([A-Z]{2}):(.+)$/.exec(parsed.filerId);
      repository =
        parsed !== null &&
        files.links.some(
          (e) =>
            e.decision === 'no_link' &&
            e.person === parsed.personKey &&
            e.cycle === parsed.cycle &&
            (state === null
              ? e.fec_candidate_id === parsed.filerId || e.fec_committee_id === parsed.filerId
              : e.scope === state[1] && e.state_filer_id === state[2]) &&
            dated(e.decided_on),
        );
      break;
    }
    case 'funding_none': {
      const parsed = parseFundingNoneTargetKey(target);
      repository =
        parsed !== null &&
        (files.rowCorrections.some(
          (e) =>
            dated(e.decided_on) &&
            parseMoneyRowKey(e.row)?.cycle === parsed.cycle &&
            personsOfRow(e.row, links).has(parsed.personKey),
        ) ||
          files.links.some(
            (e) =>
              e.person === parsed.personKey &&
              e.scope === parsed.scope &&
              e.cycle === parsed.cycle &&
              dated(e.decided_on),
          ));
      break;
    }
    case 'member_vote':
    case 'measure_label':
    case 'claim':
    case 'person_quote':
    case 'topic_line':
    case 'entity_topic_link':
    case 'person_document':
    case 'committee_assignment':
    case 'executive_action':
      repository = false; // the record targets get no row from this loop
      break;
  }
  return BOverrideResolutionSchema.parse({
    source_key: override.override_id,
    override_id: override.override_id,
    target_type: override.target_type,
    target_key: target,
    source: repository ? 'repository' : 'bucket',
  });
}

function bump(counts: Record<string, number>, name: string): void {
  counts[name] = (counts[name] ?? 0) + 1;
}

/**
 * The loop inside every money build: read the exports, check each open report on a money target
 * once (a check made before is read from `dispute-checks.json`, never fetched again), resolve every
 * report still exported, and resolve every active money override. The checks file keeps only the
 * reports still exported. `exportsDir` is the workflow's `--exports-dir`, or null. With `topics`,
 * the `entity_topic_link` and `topic_line` reports are checked and resolved (never `fixed`) and
 * their overrides resolved; without it they are counted and get no row.
 */
export async function runDisputeLoop(
  ctx: RunContext,
  build: MoneyRows,
  previous: PreviousBundle | null,
  files: FundingFiles,
  exportsDir: string | null = null,
  topics?: TopicDisputeInput,
): Promise<DisputeOutcome> {
  const counts: Record<string, number> = {};
  const reports = await readReportExports(ctx, exportsDir);
  const overrides = await readOverrideExport(ctx, exportsDir);
  const stateKey = bucketKeys.fundingStateKey('dispute-checks.json');
  const known = (await ctx.bucket.getJson(stateKey, DisputeChecksSchema)) ?? {};
  const kept: Record<string, CheckResult> = {};
  const reportResolutions: BRecordReportResolution[] = [];
  for (const report of reports) {
    const topic = topics !== undefined && TOPIC_TARGETS.has(report.target_type);
    if (!MONEY_TARGETS.has(report.target_type) && !topic) {
      bump(counts, 'record_targets_ignored');
      continue;
    }
    if (isStateTarget(report)) {
      // No check exists for a state target: no resolution row, nothing fetched; the admin keeps it.
      bump(counts, 'state_target_unchecked');
      continue;
    }
    let check = known[report.report_id];
    if (check === undefined) {
      check =
        topics !== undefined && topic
          ? await checkTopicReport(ctx, report, topics)
          : await checkReport(ctx, report, build, previous, files);
      bump(counts, 'checked');
    } else {
      bump(counts, 'carried');
    }
    kept[report.report_id] = check;
    bump(counts, `${report.target_type}:${check.sourceCheck}`);
    const resolution = reportResolution(check, report, build);
    bump(counts, `result:${resolution.result}`);
    reportResolutions.push(resolution);
    if (
      report.target_type === 'money_row' &&
      parseMoneyRowKey(report.target_key)?.channel === 'earmarked_through' &&
      (check.sourceCheck === 'source_differs' || check.sourceCheck === 'unreachable')
    ) {
      // The indiv stream is never run by the loop; the orchestrator runs money-conduits by hand.
      bump(counts, 'needs_conduit_stream');
    }
  }
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(stateKey, kept, DisputeChecksSchema);
  }
  const overrideResolutions: BOverrideResolution[] = [];
  const applied: AppliedOverride[] = [];
  for (const override of overrides) {
    const topicResolution = topics === undefined ? null : topicOverrideResolution(override, topics);
    if (!MONEY_TARGETS.has(override.target_type) && topicResolution === null) {
      bump(counts, 'record_overrides_ignored');
      continue;
    }
    const resolution =
      topicResolution ?? overrideResolution(override, files, build.finance_filer_links);
    bump(counts, `override:${override.target_type}:${resolution.source}`);
    overrideResolutions.push(resolution);
    applied.push({ override, resolution });
  }
  ctx.log.info('money.dispute_loop', { ...counts });
  return { reportResolutions, overrideResolutions, overrides: applied, counts };
}
