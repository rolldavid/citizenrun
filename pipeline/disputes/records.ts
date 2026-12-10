// PIPE-dispute-loop inside every records build: read the worker's exports, check each open report
// on a record target once (a check made before is read from `dispute-checks.json` and never fetched
// again), and, once the corrections are applied, resolve every report still exported and every
// active record override. Logs carry counts only: no report id, target key, cited link or page text.
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { readOverrideExportCounted, readReportExportsCounted } from './exports.ts';
import type { AppliedCorrections, VoteFix } from './records-apply.ts';
import { RecordCheckResultSchema, checkRecordReport } from './records-check.ts';
import type { RecordCheckResult, RecordsCheckContext } from './records-check.ts';
import { recordOverrideResolution, recordReportResolution } from './records-resolutions.ts';
import { RECORD_OVERRIDE_TARGETS, RECORD_REPORT_TARGETS, byKey } from './records-types.ts';
import type {
  OverrideExportRow,
  OverrideResolutionRow,
  RecordCorrectionFiles,
  ReportExportRow,
  ReportResolutionRow,
} from './records-types.ts';

/** `pipeline-state/records/dispute-checks.json`: one check per report still exported, made once. */
export const RecordDisputeChecksSchema = z.record(z.uuid(), RecordCheckResultSchema);

export function recordDisputeChecksKey(): string {
  return `${RECORDS_PREFIXES.state}dispute-checks.json`;
}

export type RecordsDisputeOutcome = {
  /** Record target types only. */
  reports: ReportExportRow[];
  checks: Map<string, RecordCheckResult>;
  /** Active overrides of measure_label, member_vote and person_quote. */
  overrides: OverrideExportRow[];
  voteFixes: VoteFix[];
  goneQuotes: Set<string>;
  /** By target type and source check, and the skipped lines. */
  counts: Record<string, number>;
};

function bump(counts: Record<string, number>, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/** A stored or new check of a `member_vote` read from a structured official record that differs. */
function voteFixOf(report: ReportExportRow, check: RecordCheckResult): VoteFix | null {
  if (
    report.target_type !== 'member_vote' ||
    check.sourceCheck !== 'source_differs' ||
    check.officialValue === null ||
    (check.via !== 'clerk_xml' && check.via !== 'senate_xml')
  ) {
    return null;
  }
  return {
    memberVoteKey: report.target_key,
    option: check.officialValue.option,
    reportId: report.report_id,
  };
}

/**
 * Reads the exports (`exportsDir` is the workflow's `--exports-dir`, or null) and checks each open
 * report on a record target once. The checks file keeps only the reports still exported.
 */
export async function runRecordsDisputeLoop(
  ctx: RunContext,
  c: RecordsCheckContext,
  exportsDir: string | null,
): Promise<RecordsDisputeOutcome> {
  const counts: Record<string, number> = {};
  const exported = await readReportExportsCounted(ctx, exportsDir);
  const overrideExport = await readOverrideExportCounted(ctx, exportsDir);
  bump(counts, 'skipped_lines', exported.skipped + overrideExport.skipped);
  const reports = exported.rows.filter((r) => RECORD_REPORT_TARGETS.has(r.target_type));
  bump(counts, 'other_targets', exported.rows.length - reports.length);
  const stateKey = recordDisputeChecksKey();
  const known = (await ctx.bucket.getJson(stateKey, RecordDisputeChecksSchema)) ?? {};
  const checks = new Map<string, RecordCheckResult>();
  const kept: Record<string, RecordCheckResult> = {};
  const voteFixes: VoteFix[] = [];
  const goneQuotes = new Set<string>();
  for (const report of reports) {
    let check = known[report.report_id];
    if (check === undefined) {
      check = await checkRecordReport(ctx, report, c);
      bump(counts, 'checked');
    } else {
      bump(counts, 'carried');
    }
    kept[report.report_id] = check;
    checks.set(report.report_id, check);
    bump(counts, `${report.target_type}:${check.sourceCheck}`);
    const fix = voteFixOf(report, check);
    if (fix !== null) {
      voteFixes.push(fix);
    }
    if (check.goneQuoteKey !== null) {
      goneQuotes.add(check.goneQuoteKey);
    }
  }
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(stateKey, kept, RecordDisputeChecksSchema);
  }
  const overrides = overrideExport.rows.filter((o) => RECORD_OVERRIDE_TARGETS.has(o.target_type));
  bump(counts, 'overrides', overrides.length);
  bump(counts, 'vote_fixes', voteFixes.length);
  bump(counts, 'gone_quotes', goneQuotes.size);
  ctx.log.info('records.dispute_loop', { ...counts });
  return { reports, checks, overrides, voteFixes, goneQuotes, counts };
}

/**
 * The resolutions a `records` bundle carries, after `applyRecordCorrections`, so `fixed` reads the
 * final rows: one per report checked and one per active record override, each sorted by key.
 */
export function recordResolutions(
  outcome: RecordsDisputeOutcome,
  applied: AppliedCorrections,
  files: RecordCorrectionFiles,
): { reportResolutions: ReportResolutionRow[]; overrideResolutions: OverrideResolutionRow[] } {
  const finalVotes = new Map(applied.memberVotes.map((vote) => [vote.source_key, vote]));
  const reportResolutions: ReportResolutionRow[] = [];
  for (const report of outcome.reports) {
    const check = outcome.checks.get(report.report_id);
    if (check !== undefined) {
      reportResolutions.push(recordReportResolution(check, report, finalVotes));
    }
  }
  const overrideResolutions: OverrideResolutionRow[] = [];
  for (const override of outcome.overrides) {
    const resolution = recordOverrideResolution(override, files);
    if (resolution !== null) {
      overrideResolutions.push(resolution);
    }
  }
  return {
    reportResolutions: reportResolutions.sort(byKey),
    overrideResolutions: overrideResolutions.sort(byKey),
  };
}
