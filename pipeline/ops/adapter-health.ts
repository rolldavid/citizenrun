// Adapter drift and failure auto-classifier for daily collection runs.
// Compares current and previous run snapshots across local roster, crawl, money, and results
// lanes to surface silent regressions, access blocks, schema drift, stale editions, and placement
// spikes. Privacy-safe: emits only source keys, state codes, lane/category tokens, and counts.
import { z } from 'zod';
import { readCrawlReports } from '../crawl/report.ts';
import type { CrawlReport } from '../crawl/report.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { StageMeta } from '../lib/runner.ts';
import type { RosterRead, StoredDirectories } from '../stages/local/state.ts';
import { classifyAccess } from '../stages/local/directory-access.ts';
import type { ResultRoute } from './collection/contest-feedback.ts';
import { parseLocalFailureCounts } from './collection/gap-diagnostics.ts';
import type { PayRegisterObservation } from './pay-health.ts';

export type AdapterLane = 'local' | 'crawl' | 'money' | 'results' | 'pay';

export type AdapterDriftCategory =
  | 'row_drop_drift'
  | 'silent_zero_rows'
  | 'failure_streak'
  | 'url_moved_or_gone'
  | 'waf_or_access_change'
  | 'schema_or_column_drift'
  | 'stale_edition'
  | 'unmapped_contest_spike'
  | 'unplaced_row_spike'
  | 'unseated_title_drift';

export type DriftSeverity = 'critical' | 'high' | 'medium' | 'low';

export type RemediationAction =
  | 'investigate-row-drop'
  | 'investigate-failure-streak'
  | 'update-source-url'
  | 'review-access-policy'
  | 'repair-schema-parser'
  | 'verify-source-cadence'
  | 'expand-contest-map'
  | 'repair-seat-placement'
  | 'update-title-map';

export type AdapterSnapshot = {
  readonly sourceKey: string;
  readonly state: string;
  readonly lane: AdapterLane;
  readonly observedOn: string;
  readonly edition?: string | null;
  readonly lastChangedOn?: string | null;
  readonly expectedCadenceDays?: number;
  readonly outcome?: string | null;
  readonly httpStatus?: number | null;
  readonly accessReason?: string | null;
  readonly rowCount?: number | null;
  readonly collectedRows?: number | null;
  readonly placedRows?: number | null;
  readonly unplacedRows?: number | null;
  readonly contestsTotal?: number | null;
  readonly contestsUnmapped?: number | null;
  readonly parseErrors?: number | null;
  readonly consecutiveFailures?: number | null;
  readonly missingHeaders?: readonly string[];
  readonly dropReasons?: Readonly<Record<string, number>>;
  /** Count of rows whose upstream office title failed to match any modeled office or title map. */
  readonly unseatedTitleCount?: number | null;
  /** Sanitized sample of unmodeled upstream office titles (never personal names). */
  readonly unseatedTitles?: readonly string[];
};

export type AdapterComparison = {
  readonly current: AdapterSnapshot;
  readonly previous?: AdapterSnapshot | null;
};

export type AdapterHealthThresholds = {
  /** Minimum relative drop (0..1) vs previous accepted edition to flag row_drop_drift (default 0.25). */
  readonly rowDropRatioThreshold?: number;
  /** Minimum baseline rows required before a relative drop triggers row_drop_drift (default 4). */
  readonly minBaselineRowsForRelativeDrop?: number;
  /** Minimum parse error count to flag schema_or_column_drift (default 5). */
  readonly parseErrorSpikeCount?: number;
  /** Minimum parse error share of collected rows to flag schema_or_column_drift (default 0.1). */
  readonly parseErrorSpikeRatio?: number;
  /** Minimum unmapped contests to flag unmapped_contest_spike (default 3). */
  readonly minUnmappedContests?: number;
  /** Minimum unmapped contest ratio to flag unmapped_contest_spike (default 0.15). */
  readonly minUnmappedContestRatio?: number;
  /** Minimum unplaced rows to flag unplaced_row_spike (default 5). */
  readonly minUnplacedRows?: number;
  /** Minimum unplaced share of collected rows to flag unplaced_row_spike (default 0.2). */
  readonly minUnplacedRowRatio?: number;
  /** Minimum unmodeled office title rows to flag unseated_title_drift (default 3). */
  readonly minUnseatedTitles?: number;
  /** Minimum consecutive failures to flag failure_streak (default 2). */
  readonly minFailureStreak?: number;
  /** Default refresh cadence in days by lane when snapshot omits expectedCadenceDays. */
  readonly defaultCadenceDays?: Readonly<Partial<Record<AdapterLane, number>>>;
};

export type AdapterDriftIssue = {
  readonly sourceKey: string;
  readonly state: string;
  readonly lane: AdapterLane;
  readonly category: AdapterDriftCategory;
  readonly severity: DriftSeverity;
  readonly lostRows: number;
  readonly previousRows: number | null;
  readonly currentRows: number | null;
  readonly dropRatio: number | null;
  readonly remediation: RemediationAction;
  readonly evidence: Readonly<Record<string, string | number>>;
};

export type AdapterHealthSummary = {
  readonly totalSources: number;
  readonly healthySources: number;
  readonly affectedSources: number;
  readonly totalIssues: number;
  readonly totalLostRows: number;
  readonly byCategory: Readonly<Record<AdapterDriftCategory, number>>;
  readonly bySeverity: Readonly<Record<DriftSeverity, number>>;
  readonly byLane: Readonly<Record<AdapterLane, number>>;
};

export type AdapterHealthReport = {
  readonly issues: readonly AdapterDriftIssue[];
  readonly summary: AdapterHealthSummary;
};

const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/u;

const DEFAULT_CADENCE_DAYS: Readonly<Record<AdapterLane, number>> = {
  local: 14,
  crawl: 7,
  money: 14,
  results: 30,
  pay: 30,
};

const SEVERITY_ORDER: Readonly<Record<DriftSeverity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const CATEGORY_REMEDIATION: Readonly<Record<AdapterDriftCategory, RemediationAction>> = {
  row_drop_drift: 'investigate-row-drop',
  silent_zero_rows: 'investigate-row-drop',
  failure_streak: 'investigate-failure-streak',
  url_moved_or_gone: 'update-source-url',
  waf_or_access_change: 'review-access-policy',
  schema_or_column_drift: 'repair-schema-parser',
  stale_edition: 'verify-source-cadence',
  unmapped_contest_spike: 'expand-contest-map',
  unplaced_row_spike: 'repair-seat-placement',
  unseated_title_drift: 'update-title-map',
};

const SILENT_OK_OUTCOMES = new Set(['ok', 'written', 'loaded']);

const WAF_ACCESS_TOKENS = new Set([
  'refused',
  'ok_partly_refused',
  'terms_refused',
  'blocked',
  'blocked_host',
  'forbidden',
  'forbidden_host',
  'challenge',
  'captcha',
  'waf',
  'robots',
  'robots_disallow',
  'robots_unavailable',
  'terms',
  'rate_limited',
  'access_denied',
]);

const GONE_OUTCOME_TOKENS = new Set(['not_found', 'gone', 'moved_permanently', 'url_gone']);

const SCHEMA_OUTCOME_TOKENS = new Set([
  'format',
  'schema_error',
  'column_drift',
  'header_mismatch',
  'parse_error',
  'adapter_contract',
  'row_schema',
  'weball_format',
]);

const PLACEMENT_DROP_TOKENS = new Set([
  'no_unit',
  'unit_unmatched',
  'ambiguous_unit',
  'no_office',
  'no_offices',
  'seat_unknown',
  'seat_ambiguous',
  'holder_conflict',
  'holder_conflict_refused',
  'roster_over_seats',
  'roster_page_ambiguous',
]);

function roundMetric(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function dayDiff(fromDay: string, toDay: string): number | null {
  if (!ISO_DAY.test(fromDay) || !ISO_DAY.test(toDay)) return null;
  const fromMs = Date.parse(`${fromDay}T00:00:00.000Z`);
  const toMs = Date.parse(`${toDay}T00:00:00.000Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
  return Math.floor((toMs - fromMs) / DAY_MS);
}

function cleanToken(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

function sanitizeHeaderToken(header: string): string {
  return header
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]+/gu, '_')
    .slice(0, 48);
}

function sumPlacementDrops(dropReasons: Readonly<Record<string, number>> | undefined): number {
  if (!dropReasons) return 0;
  let total = 0;
  for (const [token, count] of Object.entries(dropReasons)) {
    if (!Number.isFinite(count) || count <= 0) continue;
    const norm = cleanToken(token);
    if (
      PLACEMENT_DROP_TOKENS.has(norm) ||
      norm.endsWith('_no_unit') ||
      norm.endsWith('_unit_unmatched') ||
      norm.endsWith('_no_office') ||
      norm.endsWith('_no_offices') ||
      norm.endsWith('_seat_unknown') ||
      norm.endsWith('_over_seats')
    ) {
      total += Math.floor(count);
    }
  }
  return total;
}

function sumParseErrorDrops(dropReasons: Readonly<Record<string, number>> | undefined): number {
  if (!dropReasons) return 0;
  let total = 0;
  for (const [token, count] of Object.entries(dropReasons)) {
    if (!Number.isFinite(count) || count <= 0) continue;
    const norm = cleanToken(token);
    if (
      norm.includes('parse') ||
      norm.includes('format') ||
      norm.includes('schema') ||
      norm.endsWith('_unreadable_name') ||
      norm.endsWith('_implausible') ||
      norm.endsWith('_pages_unread')
    ) {
      total += Math.floor(count);
    }
  }
  return total;
}

function resolvedCadence(snapshot: AdapterSnapshot, thresholds: AdapterHealthThresholds): number {
  if (
    snapshot.expectedCadenceDays !== undefined &&
    Number.isFinite(snapshot.expectedCadenceDays) &&
    snapshot.expectedCadenceDays > 0
  ) {
    return snapshot.expectedCadenceDays;
  }
  return thresholds.defaultCadenceDays?.[snapshot.lane] ?? DEFAULT_CADENCE_DAYS[snapshot.lane];
}

function classifySingleComparison(
  comparison: AdapterComparison,
  thresholds: AdapterHealthThresholds,
): AdapterDriftIssue[] {
  const { current, previous } = comparison;
  const issues: AdapterDriftIssue[] = [];
  const rowDropRatioThreshold = Math.min(
    1,
    Math.max(0.01, thresholds.rowDropRatioThreshold ?? 0.25),
  );
  const minBaselineRows = Math.max(1, Math.floor(thresholds.minBaselineRowsForRelativeDrop ?? 4));
  const parseErrorSpikeCount = Math.max(1, Math.floor(thresholds.parseErrorSpikeCount ?? 5));
  const parseErrorSpikeRatio = Math.min(1, Math.max(0, thresholds.parseErrorSpikeRatio ?? 0.1));
  const minUnmappedContests = Math.max(1, Math.floor(thresholds.minUnmappedContests ?? 3));
  const minUnmappedContestRatio = Math.min(
    1,
    Math.max(0, thresholds.minUnmappedContestRatio ?? 0.15),
  );
  const minUnplacedRows = Math.max(1, Math.floor(thresholds.minUnplacedRows ?? 5));
  const minUnplacedRowRatio = Math.min(1, Math.max(0, thresholds.minUnplacedRowRatio ?? 0.2));
  const minUnseatedTitles = Math.max(1, Math.floor(thresholds.minUnseatedTitles ?? 3));
  const minFailureStreak = Math.max(2, Math.floor(thresholds.minFailureStreak ?? 2));

  const outcome = cleanToken(current.outcome);
  const accessReason = cleanToken(current.accessReason);
  const httpStatus = current.httpStatus ?? null;
  const prevRows = previous?.rowCount ?? null;
  const currRows = current.rowCount ?? null;
  const baselineLost =
    prevRows !== null && currRows !== null
      ? Math.max(0, prevRows - currRows)
      : Math.max(0, prevRows ?? 0);

  const pushIssue = (
    category: AdapterDriftCategory,
    severity: DriftSeverity,
    lostRows: number,
    dropRatio: number | null,
    evidence: Record<string, string | number>,
  ) => {
    issues.push({
      sourceKey: current.sourceKey,
      state: current.state,
      lane: current.lane,
      category,
      severity,
      lostRows: Math.max(0, Math.floor(lostRows)),
      previousRows: prevRows,
      currentRows: currRows,
      dropRatio: dropRatio === null ? null : roundMetric(dropRatio),
      remediation: CATEGORY_REMEDIATION[category],
      evidence,
    });
  };

  // 1. URL moved or gone (404 / 410 / not_found / crawl gone count).
  const goneDropCount =
    (current.dropReasons?.['gone'] ?? 0) + (current.dropReasons?.['not_found'] ?? 0);
  const prevGoneCount =
    (previous?.dropReasons?.['gone'] ?? 0) + (previous?.dropReasons?.['not_found'] ?? 0);
  const goneSpike = goneDropCount > 0 && goneDropCount > prevGoneCount;
  if (httpStatus === 404 || httpStatus === 410 || GONE_OUTCOME_TOKENS.has(outcome) || goneSpike) {
    const evidence: Record<string, string | number> = {};
    if (httpStatus === 404 || httpStatus === 410) evidence['httpStatus'] = httpStatus;
    if (GONE_OUTCOME_TOKENS.has(outcome)) evidence['outcome'] = outcome;
    if (goneDropCount > 0) evidence['goneCount'] = goneDropCount;
    const severity: DriftSeverity =
      httpStatus === 410 || (prevRows !== null && prevRows > 0 && (currRows ?? 0) === 0)
        ? 'critical'
        : 'high';
    pushIssue(
      'url_moved_or_gone',
      severity,
      Math.max(baselineLost, goneDropCount),
      prevRows && prevRows > 0 && currRows !== null ? (prevRows - currRows) / prevRows : null,
      evidence,
    );
  }

  // 2. WAF / access policy change (403 / 429 / challenge / robots / refused / terms).
  const accessClass = outcome ? classifyAccess(outcome) : null;
  const wafDropCount =
    (current.dropReasons?.['blocked_host'] ?? 0) +
    (current.dropReasons?.['challenge'] ?? 0) +
    (current.dropReasons?.['forbidden_host'] ?? 0) +
    (current.dropReasons?.['robots'] ?? 0) +
    (current.dropReasons?.['terms'] ?? 0);
  const prevWafDropCount =
    (previous?.dropReasons?.['blocked_host'] ?? 0) +
    (previous?.dropReasons?.['challenge'] ?? 0) +
    (previous?.dropReasons?.['forbidden_host'] ?? 0) +
    (previous?.dropReasons?.['robots'] ?? 0) +
    (previous?.dropReasons?.['terms'] ?? 0);
  const isWafOrAccess =
    httpStatus === 403 ||
    httpStatus === 429 ||
    WAF_ACCESS_TOKENS.has(outcome) ||
    WAF_ACCESS_TOKENS.has(accessReason) ||
    accessClass === 'owner-review' ||
    accessClass === 'terms-stop' ||
    (wafDropCount > 0 && wafDropCount > prevWafDropCount);
  if (isWafOrAccess) {
    const evidence: Record<string, string | number> = {};
    if (httpStatus === 403 || httpStatus === 429) evidence['httpStatus'] = httpStatus;
    if (WAF_ACCESS_TOKENS.has(outcome)) evidence['outcome'] = outcome;
    if (accessReason) evidence['accessReason'] = accessReason;
    if (wafDropCount > 0) evidence['refusedCount'] = wafDropCount;
    const severity: DriftSeverity =
      httpStatus === 403 ||
      outcome === 'refused' ||
      outcome === 'terms_refused' ||
      accessReason === 'challenge' ||
      accessReason === 'waf'
        ? 'high'
        : 'medium';
    pushIssue(
      'waf_or_access_change',
      severity,
      Math.max(baselineLost, wafDropCount),
      prevRows && prevRows > 0 && currRows !== null ? (prevRows - currRows) / prevRows : null,
      evidence,
    );
  }

  // 3. Schema or column drift (missing headers, format error, or parse-error spike).
  const missingHeaders = (current.missingHeaders ?? [])
    .map(sanitizeHeaderToken)
    .filter((h) => h.length > 0);
  const currentParseErrors = (current.parseErrors ?? 0) + sumParseErrorDrops(current.dropReasons);
  const prevParseErrors = (previous?.parseErrors ?? 0) + sumParseErrorDrops(previous?.dropReasons);
  const parseDenom = Math.max(current.collectedRows ?? 0, (currRows ?? 0) + currentParseErrors, 1);
  const parseErrorRatio = currentParseErrors / parseDenom;
  const parseSpike =
    currentParseErrors >= parseErrorSpikeCount &&
    parseErrorRatio >= parseErrorSpikeRatio &&
    currentParseErrors > prevParseErrors;
  if (missingHeaders.length > 0 || SCHEMA_OUTCOME_TOKENS.has(outcome) || parseSpike) {
    const evidence: Record<string, string | number> = {};
    if (SCHEMA_OUTCOME_TOKENS.has(outcome)) evidence['outcome'] = outcome;
    if (missingHeaders.length > 0) {
      evidence['missingHeadersCount'] = missingHeaders.length;
      evidence['missingHeaders'] = [...new Set(missingHeaders)].sort().slice(0, 6).join(',');
    }
    if (currentParseErrors > 0) {
      evidence['parseErrors'] = currentParseErrors;
      evidence['parseErrorRatio'] = roundMetric(parseErrorRatio);
    }
    const severity: DriftSeverity =
      missingHeaders.length > 0 || SCHEMA_OUTCOME_TOKENS.has(outcome) ? 'critical' : 'high';
    pushIssue(
      'schema_or_column_drift',
      severity,
      Math.max(baselineLost, currentParseErrors),
      prevRows && prevRows > 0 && currRows !== null ? (prevRows - currRows) / prevRows : null,
      evidence,
    );
  }

  // 4. Row drop drift (>25% drop vs previous accepted edition OR drop to 0 rows).
  if (prevRows !== null && prevRows > 0 && currRows !== null && currRows < prevRows) {
    const lost = prevRows - currRows;
    const dropRatio = lost / prevRows;
    const droppedToZero = currRows === 0;
    const relativeDrop = prevRows >= minBaselineRows && dropRatio > rowDropRatioThreshold;
    if (droppedToZero || relativeDrop) {
      const severity: DriftSeverity =
        droppedToZero || dropRatio >= 0.5 ? 'critical' : dropRatio >= 0.35 ? 'high' : 'medium';
      pushIssue('row_drop_drift', severity, lost, dropRatio, {
        previousRows: prevRows,
        currentRows: currRows,
        lostRows: lost,
        dropRatio: roundMetric(dropRatio),
      });
    }
  } else if (prevRows === null && currRows === 0 && SILENT_OK_OUTCOMES.has(outcome)) {
    // 4b. Silent zero-row run: adapter reported success with zero rows and no prior baseline.
    pushIssue('silent_zero_rows', 'high', 0, null, {
      outcome,
      currentRows: 0,
    });
  }

  // 4c. Failure streak (repeated consecutive failures across runs).
  const streak = Math.max(0, Math.floor(current.consecutiveFailures ?? 0));
  if (streak >= minFailureStreak) {
    const severity: DriftSeverity = streak >= 5 ? 'critical' : streak >= 3 ? 'high' : 'medium';
    const evidence: Record<string, string | number> = { consecutiveFailures: streak };
    if (outcome) evidence['outcome'] = outcome;
    pushIssue('failure_streak', severity, baselineLost, null, evidence);
  }

  // 5. Stale edition (edition unchanged past expected refresh cadence).
  const cadenceDays = resolvedCadence(current, thresholds);
  const referenceDay =
    current.lastChangedOn ?? previous?.lastChangedOn ?? previous?.observedOn ?? null;
  const ageDays = referenceDay ? dayDiff(referenceDay, current.observedOn) : null;
  const editionUnchanged =
    current.edition !== undefined &&
    current.edition !== null &&
    previous?.edition !== undefined &&
    previous.edition !== null &&
    current.edition === previous.edition;
  if (
    ageDays !== null &&
    ageDays > cadenceDays &&
    (editionUnchanged || current.lastChangedOn !== undefined)
  ) {
    const overdueDays = ageDays - cadenceDays;
    const severity: DriftSeverity = overdueDays >= cadenceDays ? 'high' : 'medium';
    const evidence: Record<string, string | number> = {
      ageDays,
      expectedCadenceDays: cadenceDays,
      overdueDays,
    };
    if (current.edition) evidence['edition'] = current.edition.slice(0, 40);
    pushIssue('stale_edition', severity, 0, null, evidence);
  }

  // 6. Unmapped contest spike (results or finance contests collected but unmapped).
  const contestsTotal = current.contestsTotal ?? null;
  const contestsUnmapped = current.contestsUnmapped ?? null;
  if (
    contestsTotal !== null &&
    contestsTotal > 0 &&
    contestsUnmapped !== null &&
    contestsUnmapped > 0
  ) {
    const unmappedRatio = contestsUnmapped / contestsTotal;
    const prevUnmapped = previous?.contestsUnmapped ?? 0;
    const prevTotal = previous?.contestsTotal ?? 0;
    const prevRatio = prevTotal > 0 ? prevUnmapped / prevTotal : 0;
    const regressed =
      previous !== null &&
      previous !== undefined &&
      contestsUnmapped > prevUnmapped &&
      unmappedRatio > prevRatio;
    const highBacklog =
      contestsUnmapped >= minUnmappedContests && unmappedRatio >= minUnmappedContestRatio;
    if (regressed || highBacklog) {
      const severity: DriftSeverity =
        unmappedRatio >= 0.5 ? 'critical' : unmappedRatio >= 0.25 || regressed ? 'high' : 'medium';
      pushIssue('unmapped_contest_spike', severity, contestsUnmapped, unmappedRatio, {
        contestsTotal,
        contestsUnmapped,
        unmappedRatio: roundMetric(unmappedRatio),
        previousUnmapped: prevUnmapped,
      });
    }
  }

  // 7. Unplaced row spike (directory rows collected but failing seat placement).
  const collected = current.collectedRows ?? null;
  const placementDrops = sumPlacementDrops(current.dropReasons);
  const explicitUnplaced =
    current.unplacedRows !== undefined && current.unplacedRows !== null
      ? current.unplacedRows
      : collected !== null && current.placedRows !== undefined && current.placedRows !== null
        ? Math.max(0, collected - current.placedRows)
        : null;
  const unplaced = Math.max(explicitUnplaced ?? 0, placementDrops);
  const placementDenom = Math.max(collected ?? 0, (current.placedRows ?? currRows ?? 0) + unplaced);
  if (unplaced > 0 && placementDenom > 0) {
    const unplacedRatio = unplaced / placementDenom;
    const prevUnplaced = Math.max(
      previous?.unplacedRows ?? 0,
      sumPlacementDrops(previous?.dropReasons),
    );
    const regressed = previous !== null && previous !== undefined && unplaced > prevUnplaced;
    const aboveThreshold = unplaced >= minUnplacedRows && unplacedRatio >= minUnplacedRowRatio;
    if (aboveThreshold || (regressed && unplaced >= minUnplacedRows)) {
      const severity: DriftSeverity =
        unplacedRatio >= 0.5 ? 'critical' : unplacedRatio >= 0.3 || regressed ? 'high' : 'medium';
      pushIssue('unplaced_row_spike', severity, unplaced, unplacedRatio, {
        collectedRows: placementDenom,
        unplacedRows: unplaced,
        unplacedRatio: roundMetric(unplacedRatio),
        previousUnplaced: prevUnplaced,
      });
    }
  }

  // 8. Unseated office-title drift (upstream source emits unmodeled office titles or >50% unseated).
  const unseatedTitles = (current.unseatedTitles ?? [])
    .map(sanitizeHeaderToken)
    .filter((token) => token.length > 0);
  const unseatedTitleCount = Math.max(current.unseatedTitleCount ?? 0, unseatedTitles.length);
  const prevUnseatedTitleCount = Math.max(
    previous?.unseatedTitleCount ?? 0,
    previous?.unseatedTitles?.length ?? 0,
  );
  if (unseatedTitleCount > 0) {
    const titleDenom = Math.max(collected ?? 0, (currRows ?? 0) + unseatedTitleCount, 1);
    const titleDriftRatio = unseatedTitleCount / titleDenom;
    const titleRegressed =
      previous !== null && previous !== undefined && unseatedTitleCount > prevUnseatedTitleCount;
    const lowPlacementWithDrift = titleDriftRatio >= 0.5;
    if (unseatedTitleCount >= minUnseatedTitles || titleRegressed || lowPlacementWithDrift) {
      const severity: DriftSeverity =
        lowPlacementWithDrift || (currRows ?? 0) === 0
          ? 'critical'
          : titleDriftRatio >= 0.2 || titleRegressed
            ? 'high'
            : 'medium';
      const evidence: Record<string, string | number> = {
        unseatedTitleCount,
        titleDriftRatio: roundMetric(titleDriftRatio),
        previousUnseatedTitleCount: prevUnseatedTitleCount,
      };
      if (unseatedTitles.length > 0) {
        evidence['unseatedTitles'] = [...new Set(unseatedTitles)].sort().slice(0, 8).join(',');
      }
      pushIssue('unseated_title_drift', severity, unseatedTitleCount, titleDriftRatio, evidence);
    }
  }

  return issues;
}

/**
 * Classifies and prioritizes adapter drift and silent failures across normalized run comparisons.
 * Deterministic ordering: severity, lost rows descending, drop ratio descending, state, sourceKey, category.
 */
export function classifyAdapterHealth(
  comparisons: readonly AdapterComparison[],
  thresholds: AdapterHealthThresholds = {},
): AdapterHealthReport {
  const allIssues: AdapterDriftIssue[] = [];
  const uniqueSources = new Set<string>();
  const affectedSources = new Set<string>();

  for (const comparison of comparisons) {
    const id = `${comparison.current.lane}|${comparison.current.state}|${comparison.current.sourceKey}`;
    uniqueSources.add(id);
    const found = classifySingleComparison(comparison, thresholds);
    if (found.length > 0) {
      affectedSources.add(id);
      allIssues.push(...found);
    }
  }

  allIssues.sort(
    (a, b) =>
      SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
      b.lostRows - a.lostRows ||
      (b.dropRatio ?? -1) - (a.dropRatio ?? -1) ||
      a.state.localeCompare(b.state) ||
      a.sourceKey.localeCompare(b.sourceKey) ||
      a.category.localeCompare(b.category),
  );

  const byCategory: Record<AdapterDriftCategory, number> = {
    row_drop_drift: 0,
    silent_zero_rows: 0,
    failure_streak: 0,
    url_moved_or_gone: 0,
    waf_or_access_change: 0,
    schema_or_column_drift: 0,
    stale_edition: 0,
    unmapped_contest_spike: 0,
    unplaced_row_spike: 0,
    unseated_title_drift: 0,
  };
  const bySeverity: Record<DriftSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  const byLane: Record<AdapterLane, number> = {
    local: 0,
    crawl: 0,
    money: 0,
    results: 0,
    pay: 0,
  };

  let totalLostRows = 0;
  for (const issue of allIssues) {
    byCategory[issue.category] += 1;
    bySeverity[issue.severity] += 1;
    byLane[issue.lane] += 1;
    totalLostRows += issue.lostRows;
  }

  return {
    issues: allIssues,
    summary: {
      totalSources: uniqueSources.size,
      healthySources: uniqueSources.size - affectedSources.size,
      affectedSources: affectedSources.size,
      totalIssues: allIssues.length,
      totalLostRows,
      byCategory,
      bySeverity,
      byLane,
    },
  };
}

function countRowsByDirectory(read: RosterRead<StoredDirectories> | null): Map<string, number> {
  const counts = new Map<string, number>();
  if (!read) return counts;
  for (const row of read.payload.rows) {
    counts.set(row.directory, (counts.get(row.directory) ?? 0) + 1);
  }
  return counts;
}

/**
 * Builds adapter comparisons for every directory in a state's stored local roster reads,
 * optionally enriched with stage failure counters from `s09-local`.
 */
export function comparisonsFromStoredDirectories(input: {
  readonly state: string;
  readonly current: RosterRead<StoredDirectories>;
  readonly previous?: RosterRead<StoredDirectories> | null;
  readonly today: string;
  readonly cadenceDays?: number;
  readonly stageChecks?: readonly { readonly name: string; readonly detail: string }[];
  readonly previousStageChecks?: readonly { readonly name: string; readonly detail: string }[];
}): AdapterComparison[] {
  const { state, current, previous = null, today, cadenceDays } = input;
  const currCounts = countRowsByDirectory(current);
  const prevCounts = countRowsByDirectory(previous);
  const keys = new Set<string>([
    ...Object.keys(current.payload.outcomes),
    ...currCounts.keys(),
    ...(previous ? Object.keys(previous.payload.outcomes) : []),
    ...prevCounts.keys(),
  ]);

  const out: AdapterComparison[] = [];
  for (const key of [...keys].sort()) {
    const currOutcome = current.payload.outcomes[key] ?? null;
    const prevOutcome = previous?.payload.outcomes[key] ?? null;
    const currAttemptDay = current.payload.attempted_at?.[key]?.slice(0, 10) ?? current.read_on;
    const prevAttemptDay = previous?.payload.attempted_at?.[key]?.slice(0, 10) ?? previous?.read_on;
    const currRows = currCounts.get(key) ?? 0;
    const prevRows = previous ? (prevCounts.get(key) ?? 0) : null;

    out.push({
      current: {
        sourceKey: key,
        state,
        lane: 'local',
        observedOn: today,
        edition: currAttemptDay,
        lastChangedOn: currOutcome === 'ok' ? currAttemptDay : (prevAttemptDay ?? currAttemptDay),
        ...(cadenceDays !== undefined ? { expectedCadenceDays: cadenceDays } : {}),
        outcome: currOutcome,
        rowCount: currRows,
        collectedRows: currRows,
      },
      previous: previous
        ? {
            sourceKey: key,
            state,
            lane: 'local',
            observedOn: prevAttemptDay ?? previous.read_on,
            edition: prevAttemptDay ?? previous.read_on,
            lastChangedOn: prevAttemptDay ?? previous.read_on,
            outcome: prevOutcome,
            rowCount: prevRows,
            collectedRows: prevRows,
          }
        : null,
    });
  }

  // Add a state-level local placement summary if stage checks report placement drop counters.
  if (input.stageChecks && input.stageChecks.length > 0) {
    const dropReasons = parseLocalFailureCounts(input.stageChecks);
    const prevDropReasons = input.previousStageChecks
      ? parseLocalFailureCounts(input.previousStageChecks)
      : undefined;
    const totalCollected = current.payload.rows.length;
    const prevCollected = previous ? previous.payload.rows.length : null;
    if (Object.keys(dropReasons).length > 0) {
      out.push({
        current: {
          sourceKey: `${state.toLowerCase()}-local-placement`,
          state,
          lane: 'local',
          observedOn: today,
          outcome: 'ok',
          rowCount: totalCollected,
          collectedRows: totalCollected,
          dropReasons,
        },
        previous:
          previous || prevDropReasons
            ? {
                sourceKey: `${state.toLowerCase()}-local-placement`,
                state,
                lane: 'local',
                observedOn: previous?.read_on ?? today,
                outcome: 'ok',
                rowCount: prevCollected,
                collectedRows: prevCollected,
                ...(prevDropReasons ? { dropReasons: prevDropReasons } : {}),
              }
            : null,
      });
    }
  }

  return out;
}

/**
 * Builds per-state adapter comparisons from current and previous daily crawl reports.
 */
export function comparisonsFromCrawlReports(
  current: CrawlReport,
  previous?: CrawlReport | null,
  cadenceDays = 7,
): AdapterComparison[] {
  const states = new Set<string>([
    ...Object.keys(current.states),
    ...(previous ? Object.keys(previous.states) : []),
  ]);
  const out: AdapterComparison[] = [];
  for (const state of [...states].sort()) {
    const curr = current.states[state];
    if (!curr) continue;
    const prev = previous?.states[state] ?? null;
    const currOk = curr.results.new + curr.results.changed + curr.results.unchanged;
    const prevOk = prev ? prev.results.new + prev.results.changed + prev.results.unchanged : null;
    const currDropReasons: Record<string, number> = {
      gone: curr.results.gone,
      blocked_host: curr.refused_pages.blocked_host,
      challenge: curr.refused_pages.challenge,
      forbidden_host: curr.refused_pages.forbidden_host,
      robots: curr.refused_pages.robots,
      terms: curr.refused_pages.terms,
    };
    const prevDropReasons: Record<string, number> | undefined = prev
      ? {
          gone: prev.results.gone,
          blocked_host: prev.refused_pages.blocked_host,
          challenge: prev.refused_pages.challenge,
          forbidden_host: prev.refused_pages.forbidden_host,
          robots: prev.refused_pages.robots,
          terms: prev.refused_pages.terms,
        }
      : undefined;

    out.push({
      current: {
        sourceKey: `crawl-${current.shard}-${state.toLowerCase()}`,
        state,
        lane: 'crawl',
        observedOn: current.day,
        edition: current.day,
        lastChangedOn:
          curr.results.new + curr.results.changed > 0
            ? current.day
            : (previous?.day ?? current.day),
        expectedCadenceDays: cadenceDays,
        outcome: curr.pages_checked > 0 ? 'ok' : 'deferred',
        rowCount: currOk,
        collectedRows: curr.pages_checked,
        parseErrors: curr.results.error,
        dropReasons: currDropReasons,
      },
      previous: prev
        ? {
            sourceKey: `crawl-${current.shard}-${state.toLowerCase()}`,
            state,
            lane: 'crawl',
            observedOn: previous?.day ?? current.day,
            edition: previous?.day ?? current.day,
            lastChangedOn: previous?.day ?? current.day,
            outcome: prev.pages_checked > 0 ? 'ok' : 'deferred',
            rowCount: prevOk,
            collectedRows: prev.pages_checked,
            parseErrors: prev.results.error,
            ...(prevDropReasons ? { dropReasons: prevDropReasons } : {}),
          }
        : null,
    });
  }
  return out;
}

/**
 * Builds adapter comparisons from `s07-results` contest-mapping route measurements.
 */
export function comparisonsFromResultRoutes(
  current: readonly ResultRoute[],
  previous: readonly ResultRoute[] = [],
  today?: string,
  cadenceDays = 30,
): AdapterComparison[] {
  const prevByKey = new Map<string, ResultRoute>();
  for (const row of previous) {
    prevByKey.set(`${row.state}|${row.source}`, row);
  }
  return [...current]
    .sort((a, b) => a.state.localeCompare(b.state) || a.source.localeCompare(b.source))
    .map((row) => {
      const prev = prevByKey.get(`${row.state}|${row.source}`) ?? null;
      const observedOn = today ?? row.checked.slice(0, 10);
      return {
        current: {
          sourceKey: row.source,
          state: row.state,
          lane: 'results' as const,
          observedOn,
          edition: `${String(row.dates)}:${String(row.contests)}`,
          lastChangedOn: row.movement === 'changed-input' ? observedOn : row.checked.slice(0, 10),
          expectedCadenceDays: cadenceDays,
          outcome:
            row.next === 'access-review'
              ? 'robots'
              : row.next === 'find-export'
                ? 'not_found'
                : 'loaded',
          rowCount: row.mapped,
          contestsTotal: row.contests,
          contestsUnmapped: row.unmapped,
        },
        previous: prev
          ? {
              sourceKey: prev.source,
              state: prev.state,
              lane: 'results' as const,
              observedOn: prev.checked.slice(0, 10),
              edition: `${String(prev.dates)}:${String(prev.contests)}`,
              lastChangedOn: prev.checked.slice(0, 10),
              outcome:
                prev.next === 'access-review'
                  ? 'robots'
                  : prev.next === 'find-export'
                    ? 'not_found'
                    : 'loaded',
              rowCount: prev.mapped,
              contestsTotal: prev.contests,
              contestsUnmapped: prev.unmapped,
            }
          : null,
      };
    });
}

function moneyRowTotal(meta: Pick<StageMeta, 'files'>): number {
  let total = 0;
  for (const file of meta.files) {
    total += file.rows;
  }
  return total;
}

function moneyOutcomeFromMeta(meta: Pick<StageMeta, 'checks'>): {
  readonly outcome: string;
  readonly parseErrors: number;
} {
  for (const check of meta.checks) {
    if (check.passed) continue;
    if (
      check.name === 'adapter_contract' ||
      check.name === 'row_schema' ||
      check.name === 'weball_format' ||
      check.name === 'profile_invalid'
    ) {
      return { outcome: check.name, parseErrors: 1 };
    }
    if (check.name === 'adapter_error' || check.name === 'finance_edition') {
      const detail = check.detail.toLowerCase();
      if (detail.includes('404') || detail.includes('410') || detail.includes('not_found')) {
        return { outcome: 'not_found', parseErrors: 0 };
      }
      if (
        detail.includes('403') ||
        detail.includes('429') ||
        detail.includes('refused') ||
        detail.includes('robots') ||
        detail.includes('challenge')
      ) {
        return { outcome: 'refused', parseErrors: 0 };
      }
      return { outcome: 'failed', parseErrors: 0 };
    }
  }
  return { outcome: 'written', parseErrors: 0 };
}

/**
 * Builds an adapter comparison from current and previous `s07-money` or `s07-money-state` stage
 * metadata objects.
 */
export function comparisonFromMoneyStageMeta(input: {
  readonly sourceKey: string;
  readonly scope: string;
  readonly current: Pick<StageMeta, 'finished_at' | 'files' | 'checks'>;
  readonly previous?: Pick<StageMeta, 'finished_at' | 'files' | 'checks'> | null;
  readonly today: string;
  readonly edition?: string | null;
  readonly previousEdition?: string | null;
  readonly cadenceDays?: number;
}): AdapterComparison {
  const { sourceKey, scope, current, previous = null, today, cadenceDays } = input;
  const currParsed = moneyOutcomeFromMeta(current);
  const prevParsed = previous ? moneyOutcomeFromMeta(previous) : null;
  const currDay = current.finished_at.slice(0, 10);
  const prevDay = previous?.finished_at.slice(0, 10) ?? null;

  return {
    current: {
      sourceKey,
      state: scope,
      lane: 'money',
      observedOn: today,
      edition: input.edition ?? currDay,
      lastChangedOn: currDay,
      ...(cadenceDays !== undefined ? { expectedCadenceDays: cadenceDays } : {}),
      outcome: currParsed.outcome,
      rowCount: moneyRowTotal(current),
      parseErrors: currParsed.parseErrors,
    },
    previous: previous
      ? {
          sourceKey,
          state: scope,
          lane: 'money',
          observedOn: prevDay ?? today,
          edition: input.previousEdition ?? prevDay ?? today,
          lastChangedOn: prevDay ?? today,
          outcome: prevParsed?.outcome ?? 'written',
          rowCount: moneyRowTotal(previous),
          parseErrors: prevParsed?.parseErrors ?? 0,
        }
      : null,
  };
}

/**
 * Renders a concise, privacy-safe Markdown summary of adapter drift and silent failures.
 */
export function renderAdapterHealthMarkdown(
  report: AdapterHealthReport,
  opts: { readonly maxIssues?: number } = {},
): string {
  const maxIssues = Math.max(1, Math.floor(opts.maxIssues ?? 25));
  const { summary, issues } = report;
  const lines: string[] = [
    '### Adapter drift & failure classification',
    '',
    `Checked ${String(summary.totalSources)} sources: ${String(summary.healthySources)} healthy, ${String(summary.affectedSources)} affected (${String(summary.totalIssues)} issues, ${String(summary.totalLostRows)} impacted rows).`,
    `Severity breakdown: ${String(summary.bySeverity.critical)} critical, ${String(summary.bySeverity.high)} high, ${String(summary.bySeverity.medium)} medium, ${String(summary.bySeverity.low)} low.`,
  ];

  if (issues.length === 0) {
    lines.push('', 'No adapter drift or silent regressions detected.');
    return lines.join('\n') + '\n';
  }

  lines.push(
    '',
    '| Severity | Lane | State | Source | Category | Lost rows | Drop ratio | Remediation |',
    '|---|---|---|---|---|---:|---:|---|',
  );
  for (const issue of issues.slice(0, maxIssues)) {
    const ratio = issue.dropRatio === null ? '—' : `${(issue.dropRatio * 100).toFixed(1)}%`;
    lines.push(
      `| ${issue.severity} | ${issue.lane} | ${issue.state} | ${issue.sourceKey} | ${issue.category} | ${String(issue.lostRows)} | ${ratio} | ${issue.remediation} |`,
    );
  }
  if (issues.length > maxIssues) {
    lines.push('', `Showing top ${String(maxIssues)} of ${String(issues.length)} issues.`);
  }
  return lines.join('\n') + '\n';
}

/**
 * Builds unified adapter-health comparisons from pay register observations so pay register
 * matched-unit drops, unmapped titles, and stale editions report into the daily health ledger.
 */
export function comparisonsFromPayObservations(
  observations: readonly PayRegisterObservation[],
  cadenceDays = 400,
): AdapterComparison[] {
  return [...observations]
    .sort((a, b) => a.state.localeCompare(b.state) || a.register.localeCompare(b.register))
    .map((obs) => {
      const totalAttempted =
        obs.matchedUnits + obs.unmatchedUnits + obs.ambiguousUnits + obs.unmappedPositions;
      const dropReasons: Record<string, number> = {};
      if (obs.unmatchedUnits > 0) dropReasons['unit_unmatched'] = obs.unmatchedUnits;
      if (obs.ambiguousUnits > 0) dropReasons['ambiguous_unit'] = obs.ambiguousUnits;
      return {
        current: {
          sourceKey: obs.register,
          state: obs.state,
          lane: 'pay' as const,
          observedOn: obs.observedOn,
          edition: obs.editionDownloadedOn,
          lastChangedOn: obs.editionDownloadedOn,
          expectedCadenceDays: cadenceDays,
          outcome: obs.failed ? 'failed' : 'ok',
          rowCount: obs.matchedUnits,
          collectedRows: totalAttempted,
          placedRows: obs.matchedUnits,
          unplacedRows: obs.unmatchedUnits + obs.ambiguousUnits,
          unseatedTitleCount: obs.unmappedPositions,
          ...(Object.keys(dropReasons).length > 0 ? { dropReasons } : {}),
        },
        previous:
          obs.previousMatchedUnits !== null
            ? {
                sourceKey: obs.register,
                state: obs.state,
                lane: 'pay' as const,
                observedOn: obs.editionDownloadedOn ?? obs.observedOn,
                edition: obs.editionDownloadedOn,
                lastChangedOn: obs.editionDownloadedOn,
                outcome: 'ok',
                rowCount: obs.previousMatchedUnits,
                collectedRows: obs.previousMatchedUnits,
                placedRows: obs.previousMatchedUnits,
              }
            : null,
      };
    });
}

const AdapterLaneSchema = z.enum(['local', 'crawl', 'money', 'results', 'pay']);

const AdapterSnapshotSchema = z.object({
  sourceKey: z.string().min(1).max(200),
  state: z.string().min(2).max(16),
  lane: AdapterLaneSchema,
  observedOn: z.string().regex(ISO_DAY, 'observedOn must be YYYY-MM-DD'),
  edition: z.string().nullable().optional(),
  lastChangedOn: z.string().nullable().optional(),
  expectedCadenceDays: z.number().positive().optional(),
  outcome: z.string().nullable().optional(),
  httpStatus: z.number().int().min(100).max(599).nullable().optional(),
  accessReason: z.string().nullable().optional(),
  rowCount: z.number().int().min(0).nullable().optional(),
  collectedRows: z.number().int().min(0).nullable().optional(),
  placedRows: z.number().int().min(0).nullable().optional(),
  unplacedRows: z.number().int().min(0).nullable().optional(),
  contestsTotal: z.number().int().min(0).nullable().optional(),
  contestsUnmapped: z.number().int().min(0).nullable().optional(),
  parseErrors: z.number().int().min(0).nullable().optional(),
  consecutiveFailures: z.number().int().min(0).nullable().optional(),
  missingHeaders: z.array(z.string()).optional(),
  dropReasons: z.record(z.string(), z.number()).optional(),
  unseatedTitleCount: z.number().int().min(0).nullable().optional(),
  unseatedTitles: z.array(z.string()).optional(),
});

const AdapterComparisonSchema = z.object({
  current: AdapterSnapshotSchema,
  previous: AdapterSnapshotSchema.nullable().optional(),
});

const AdapterHealthThresholdsSchema = z.object({
  rowDropRatioThreshold: z.number().min(0.01).max(1).optional(),
  minBaselineRowsForRelativeDrop: z.number().int().min(1).optional(),
  parseErrorSpikeCount: z.number().int().min(1).optional(),
  parseErrorSpikeRatio: z.number().min(0).max(1).optional(),
  minUnmappedContests: z.number().int().min(1).optional(),
  minUnmappedContestRatio: z.number().min(0).max(1).optional(),
  minUnplacedRows: z.number().int().min(1).optional(),
  minUnplacedRowRatio: z.number().min(0).max(1).optional(),
  minUnseatedTitles: z.number().int().min(1).optional(),
  minFailureStreak: z.number().int().min(2).optional(),
  defaultCadenceDays: z.partialRecord(AdapterLaneSchema, z.number().positive()).optional(),
});

const AdapterHealthInputSchema = z.union([
  z.array(AdapterComparisonSchema),
  z.object({
    comparisons: z.array(AdapterComparisonSchema),
    thresholds: AdapterHealthThresholdsSchema.optional(),
  }),
  z.object({
    snapshots: z.array(AdapterSnapshotSchema),
    previousSnapshots: z.array(AdapterSnapshotSchema).optional(),
    thresholds: AdapterHealthThresholdsSchema.optional(),
  }),
]);

/**
 * Parses and normalizes JSON metrics input for the `adapter-health` CLI command.
 * Accepts either an array of comparisons, `{ comparisons, thresholds }`, or
 * `{ snapshots, previousSnapshots, thresholds }` (paired by lane, state, and sourceKey).
 */
export function parseAdapterHealthInput(raw: unknown): {
  readonly comparisons: readonly AdapterComparison[];
  readonly thresholds: AdapterHealthThresholds;
} {
  const parsed = AdapterHealthInputSchema.parse(raw);
  if (Array.isArray(parsed)) {
    return { comparisons: parsed as readonly AdapterComparison[], thresholds: {} };
  }
  if ('comparisons' in parsed) {
    return {
      comparisons: parsed.comparisons as readonly AdapterComparison[],
      thresholds: (parsed.thresholds ?? {}) as AdapterHealthThresholds,
    };
  }
  const prevMap = new Map<string, AdapterSnapshot>();
  for (const snap of parsed.previousSnapshots ?? []) {
    const key = `${snap.lane}|${snap.state}|${snap.sourceKey}`;
    prevMap.set(key, snap as AdapterSnapshot);
  }
  const comparisons: AdapterComparison[] = parsed.snapshots.map((snap) => {
    const key = `${snap.lane}|${snap.state}|${snap.sourceKey}`;
    return {
      current: snap as AdapterSnapshot,
      previous: prevMap.get(key) ?? null,
    };
  });
  return {
    comparisons,
    thresholds: (parsed.thresholds ?? {}) as AdapterHealthThresholds,
  };
}

const BUCKET_REPORT_LOOKBACK_DAYS = 8;

function recentUtcDays(today: string, count: number): string[] {
  const start = Date.parse(`${today}T00:00:00.000Z`);
  return Array.from({ length: count }, (_, i) =>
    new Date(start - i * DAY_MS).toISOString().slice(0, 10),
  );
}

/**
 * Builds adapter health comparisons directly from the two newest daily crawl report days stored in
 * the bucket (within the recent lookback window). Never issues external HTTP requests.
 */
export async function collectBucketAdapterComparisons(
  bucket: DataBucket,
  today: string,
  lookbackDays = BUCKET_REPORT_LOOKBACK_DAYS,
): Promise<AdapterComparison[]> {
  const byDay: CrawlReport[] = [];
  for (const day of recentUtcDays(today, lookbackDays)) {
    const dayReports = await readCrawlReports(bucket, day);
    if (dayReports.length === 0) {
      continue;
    }
    const mergedStates: Record<string, CrawlReport['states'][string]> = {};
    for (const report of dayReports) {
      for (const [state, stats] of Object.entries(report.states)) {
        mergedStates[state] = stats;
      }
    }
    const first = dayReports[0];
    if (first !== undefined) {
      byDay.push({ ...first, states: mergedStates });
    }
    if (byDay.length >= 2) {
      break;
    }
  }
  const current = byDay[0];
  if (current === undefined) {
    return [];
  }
  const previous = byDay[1] ?? null;
  return comparisonsFromCrawlReports(current, previous);
}

// ---------------------------------------------------------------------------------------------
// Home-only / CI-status nightly source tracker (rolling 7-night window, 5-of-7 evidence rule)

/** Bucket key storing the nightly rolling CI reachability classification for sources. */
export const SOURCE_CI_STATUS_REPORT_KEY = 'reports/collection/source-ci-status.json';

/** Rolling window length in nights for classifying a source's CI reachability. */
export const CI_STATUS_WINDOW_NIGHTS = 7;

/** Minimum matching nights within the rolling window before classifying a source (never 1 night). */
export const CI_STATUS_MIN_EVIDENCE_NIGHTS = 5;

export const NightlyCiStatusSchema = z.enum([
  'open',
  'refused_in_cloud',
  'needs_browser',
  'needs_person',
  'unknown',
]);
export type NightlyCiStatus = z.infer<typeof NightlyCiStatusSchema>;

export const HomeOnlyNextStepSchema = z.enum([
  'alternate_publisher',
  'office_sent_file',
  'annual_owner_save',
  'home_weekly_fetch',
]);
export type HomeOnlyNextStep = z.infer<typeof HomeOnlyNextStepSchema>;

export type SourceNightlyAnswer = {
  readonly sourceKey: string;
  readonly state: string;
  /** ISO day (`YYYY-MM-DD`) of the run. */
  readonly day: string;
  readonly outcome?: string | null;
  readonly httpStatus?: number | null;
  readonly accessReason?: string | null;
  readonly needsBrowser?: boolean;
  readonly needsPerson?: boolean;
};

export type SourceCiMetadata = {
  readonly sourceKey: string;
  readonly state: string;
  readonly affectedSeats: number;
  readonly cadence?: 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly';
  readonly hasAlternatePublisher?: boolean;
  readonly officeCanSendFile?: boolean;
};

export const SourceCiStatusRowSchema = z.strictObject({
  sourceKey: z.string().min(1),
  state: z.string().min(2).max(16),
  status: NightlyCiStatusSchema,
  affectedSeats: z.int().nonnegative(),
  nightsObserved: z.int().nonnegative(),
  matchingNights: z.int().nonnegative(),
  nextStep: HomeOnlyNextStepSchema.nullable(),
  recheckOn: z.string().regex(ISO_DAY).nullable().optional(),
});
export type SourceCiStatusRow = z.infer<typeof SourceCiStatusRowSchema>;

export const SourceCiStateSummarySchema = z.strictObject({
  state: z.string().min(2).max(16),
  totalSources: z.int().nonnegative(),
  openSources: z.int().nonnegative(),
  unknownSources: z.int().nonnegative(),
  homeOnlySources: z.int().nonnegative(),
  affectedSeats: z.int().nonnegative(),
  refusedInCloud: z.int().nonnegative(),
  needsBrowser: z.int().nonnegative(),
  needsPerson: z.int().nonnegative(),
});
export type SourceCiStateSummary = z.infer<typeof SourceCiStateSummarySchema>;

export const SourceCiStatusReportSchema = z.strictObject({
  day: z.string().regex(ISO_DAY),
  windowNights: z.int().positive(),
  minEvidenceNights: z.int().positive(),
  totals: z.strictObject({
    totalSources: z.int().nonnegative(),
    open: z.int().nonnegative(),
    refused_in_cloud: z.int().nonnegative(),
    needs_browser: z.int().nonnegative(),
    needs_person: z.int().nonnegative(),
    unknown: z.int().nonnegative(),
    homeOnlySources: z.int().nonnegative(),
    homeOnlySeats: z.int().nonnegative(),
  }),
  byState: z.array(SourceCiStateSummarySchema),
  sources: z.array(SourceCiStatusRowSchema),
});
export type SourceCiStatusReport = z.infer<typeof SourceCiStatusReportSchema>;

const NEEDS_PERSON_TOKENS = new Set([
  'captcha',
  'login_required',
  'login',
  'terms',
  'terms_refused',
  'terms_held',
  'needs_person',
  'manual_only',
  'owner_review',
]);

const NEEDS_BROWSER_TOKENS = new Set([
  'needs_browser',
  'browser_required',
  'js_shell',
  'spa_shell',
  'empty_shell',
]);

const CLOUD_REFUSED_TOKENS = new Set([
  'refused',
  'refused_in_cloud',
  'blocked',
  'blocked_host',
  'forbidden',
  'forbidden_host',
  'challenge',
  'waf',
  'rate_limited',
  'access_denied',
  'empty_202',
  'robots',
  'robots_disallow',
  'disallowed',
  'local_only',
]);

const OPEN_ANSWER_TOKENS = new Set(['ok', 'written', 'loaded', 'not_modified', 'open', 'cached']);

/** Classifies a single night's fetch answer into one of the four CI reachability buckets. */
export function classifyNightlyAnswer(
  answer: SourceNightlyAnswer,
): Exclude<NightlyCiStatus, 'unknown'> | 'other' {
  const outcome = cleanToken(answer.outcome);
  const accessReason = cleanToken(answer.accessReason);
  const httpStatus = answer.httpStatus ?? null;

  if (
    answer.needsPerson === true ||
    NEEDS_PERSON_TOKENS.has(outcome) ||
    NEEDS_PERSON_TOKENS.has(accessReason)
  ) {
    return 'needs_person';
  }
  if (
    answer.needsBrowser === true ||
    NEEDS_BROWSER_TOKENS.has(outcome) ||
    NEEDS_BROWSER_TOKENS.has(accessReason)
  ) {
    return 'needs_browser';
  }
  if (
    httpStatus === 403 ||
    httpStatus === 429 ||
    httpStatus === 202 ||
    CLOUD_REFUSED_TOKENS.has(outcome) ||
    CLOUD_REFUSED_TOKENS.has(accessReason)
  ) {
    return 'refused_in_cloud';
  }
  if (httpStatus === 200 || httpStatus === 304 || OPEN_ANSWER_TOKENS.has(outcome)) {
    return 'open';
  }
  return 'other';
}

function addCalendarDays(day: string, deltaDays: number): string {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Recommends a concrete, compliant next step for every home-only source so none is left without
 * an action plan. Never suggests bypassing a refusal.
 */
export function recommendHomeOnlyNextStep(
  status: NightlyCiStatus,
  meta: Pick<SourceCiMetadata, 'cadence' | 'hasAlternatePublisher' | 'officeCanSendFile'>,
  day: string,
): { readonly nextStep: HomeOnlyNextStep | null; readonly recheckOn: string | null } {
  if (status === 'open' || status === 'unknown') {
    return { nextStep: null, recheckOn: null };
  }
  if (meta.hasAlternatePublisher === true) {
    return { nextStep: 'alternate_publisher', recheckOn: null };
  }
  if (meta.officeCanSendFile === true) {
    return { nextStep: 'office_sent_file', recheckOn: null };
  }
  if (meta.cadence === 'yearly' || status === 'needs_person') {
    return {
      nextStep:
        status === 'needs_person' && meta.cadence !== 'yearly'
          ? 'office_sent_file'
          : 'annual_owner_save',
      recheckOn: addCalendarDays(day, 365),
    };
  }
  return { nextStep: 'home_weekly_fetch', recheckOn: null };
}

/**
 * Classifies sources each night from their rolling 7-night run answers:
 * - Requires at least `minEvidenceNights` (default 5 of 7 nights) before assigning `open`,
 *   `refused_in_cloud`, `needs_browser`, or `needs_person`; a single night's refusal stays
 *   `unknown` until confirmed.
 * - Reports affected seat counts by state and guarantees every home-only source has a next step.
 */
export function classifySourcesCiStatus(input: {
  readonly day: string;
  readonly answers: readonly SourceNightlyAnswer[];
  readonly metadata?: readonly SourceCiMetadata[];
  readonly windowNights?: number;
  readonly minEvidenceNights?: number;
}): SourceCiStatusReport {
  if (!ISO_DAY.test(input.day)) {
    throw new RangeError(`Expected YYYY-MM-DD day, got ${input.day}`);
  }
  const windowNights = Math.max(1, Math.floor(input.windowNights ?? CI_STATUS_WINDOW_NIGHTS));
  const minEvidenceNights = Math.max(
    1,
    Math.min(windowNights, Math.floor(input.minEvidenceNights ?? CI_STATUS_MIN_EVIDENCE_NIGHTS)),
  );
  const windowStart = addCalendarDays(input.day, -(windowNights - 1));

  const metaByKey = new Map<string, SourceCiMetadata>();
  for (const meta of input.metadata ?? []) {
    metaByKey.set(meta.sourceKey, meta);
  }

  // Deduplicate to one answer per (sourceKey, day) inside [windowStart, input.day].
  const perSourceDays = new Map<string, Map<string, SourceNightlyAnswer>>();
  const stateByKey = new Map<string, string>();
  for (const meta of input.metadata ?? []) {
    stateByKey.set(meta.sourceKey, meta.state);
  }
  for (const ans of input.answers) {
    if (!ISO_DAY.test(ans.day)) continue;
    if (ans.day < windowStart || ans.day > input.day) continue;
    stateByKey.set(ans.sourceKey, ans.state);
    const byDay = perSourceDays.get(ans.sourceKey) ?? new Map<string, SourceNightlyAnswer>();
    byDay.set(ans.day, ans);
    perSourceDays.set(ans.sourceKey, byDay);
  }

  const allKeys = [...new Set([...metaByKey.keys(), ...perSourceDays.keys()])].sort((a, b) =>
    a.localeCompare(b),
  );

  const rows: SourceCiStatusRow[] = [];
  const stateAcc = new Map<
    string,
    {
      totalSources: number;
      openSources: number;
      unknownSources: number;
      homeOnlySources: number;
      affectedSeats: number;
      refusedInCloud: number;
      needsBrowser: number;
      needsPerson: number;
    }
  >();

  const totals = {
    totalSources: 0,
    open: 0,
    refused_in_cloud: 0,
    needs_browser: 0,
    needs_person: 0,
    unknown: 0,
    homeOnlySources: 0,
    homeOnlySeats: 0,
  };

  for (const sourceKey of allKeys) {
    const meta = metaByKey.get(sourceKey);
    const state = meta?.state ?? stateByKey.get(sourceKey) ?? 'US';
    const affectedSeats = Math.max(0, Math.floor(meta?.affectedSeats ?? 0));
    const dayMap = perSourceDays.get(sourceKey);
    const nightsObserved = dayMap?.size ?? 0;

    const bucketCounts: Record<Exclude<NightlyCiStatus, 'unknown'>, number> = {
      open: 0,
      refused_in_cloud: 0,
      needs_browser: 0,
      needs_person: 0,
    };
    for (const ans of dayMap?.values() ?? []) {
      const cls = classifyNightlyAnswer(ans);
      if (cls !== 'other') bucketCounts[cls] += 1;
    }

    // Precedence among confirmed (>= minEvidenceNights) classes:
    // needs_person -> needs_browser -> refused_in_cloud -> open -> unknown.
    let status: NightlyCiStatus = 'unknown';
    let matchingNights = 0;
    for (const candidate of [
      'needs_person',
      'needs_browser',
      'refused_in_cloud',
      'open',
    ] as const) {
      if (bucketCounts[candidate] >= minEvidenceNights) {
        status = candidate;
        matchingNights = bucketCounts[candidate];
        break;
      }
    }

    const { nextStep, recheckOn } = recommendHomeOnlyNextStep(status, meta ?? {}, input.day);
    const isHomeOnly =
      status === 'refused_in_cloud' || status === 'needs_browser' || status === 'needs_person';

    rows.push({
      sourceKey,
      state,
      status,
      affectedSeats,
      nightsObserved,
      matchingNights,
      nextStep,
      ...(recheckOn !== null ? { recheckOn } : {}),
    });

    totals.totalSources += 1;
    totals[status] += 1;
    if (isHomeOnly) {
      totals.homeOnlySources += 1;
      totals.homeOnlySeats += affectedSeats;
    }

    const st = stateAcc.get(state) ?? {
      totalSources: 0,
      openSources: 0,
      unknownSources: 0,
      homeOnlySources: 0,
      affectedSeats: 0,
      refusedInCloud: 0,
      needsBrowser: 0,
      needsPerson: 0,
    };
    st.totalSources += 1;
    if (status === 'open') st.openSources += 1;
    else if (status === 'unknown') st.unknownSources += 1;
    else {
      st.homeOnlySources += 1;
      st.affectedSeats += affectedSeats;
      if (status === 'refused_in_cloud') st.refusedInCloud += 1;
      else if (status === 'needs_browser') st.needsBrowser += 1;
      else st.needsPerson += 1;
    }
    stateAcc.set(state, st);
  }

  rows.sort(
    (a, b) =>
      a.state.localeCompare(b.state) ||
      b.affectedSeats - a.affectedSeats ||
      a.sourceKey.localeCompare(b.sourceKey),
  );

  const byState: SourceCiStateSummary[] = [...stateAcc.entries()]
    .map(([state, counts]) => ({ state, ...counts }))
    .sort(
      (a, b) =>
        b.homeOnlySources - a.homeOnlySources ||
        b.affectedSeats - a.affectedSeats ||
        a.state.localeCompare(b.state),
    );

  return SourceCiStatusReportSchema.parse({
    day: input.day,
    windowNights,
    minEvidenceNights,
    totals,
    byState,
    sources: rows,
  });
}

/** Renders the home-only / CI-status source tracker report as concise Markdown lines. */
export function renderSourceCiStatusMarkdown(report: SourceCiStatusReport): string {
  const { totals } = report;
  const lines = [
    '### Home-only & CI reachability sources',
    '',
    `Rolling ${String(report.windowNights)}-night classification (${String(report.minEvidenceNights)}-of-${String(report.windowNights)} rule as of ${report.day}): ${String(totals.homeOnlySources)} home-only sources affecting ${String(totals.homeOnlySeats)} seats (refused_in_cloud=${String(totals.refused_in_cloud)}, needs_browser=${String(totals.needs_browser)}, needs_person=${String(totals.needs_person)}; open=${String(totals.open)}, unknown=${String(totals.unknown)}).`,
  ];

  const homeOnlyStates = report.byState.filter((s) => s.homeOnlySources > 0);
  if (homeOnlyStates.length > 0) {
    lines.push(
      '',
      '| State | Home-only sources | Affected seats | Refused in cloud | Needs browser | Needs person |',
      '|---|---:|---:|---:|---:|---:|',
      ...homeOnlyStates.map(
        (s) =>
          `| ${s.state} | ${String(s.homeOnlySources)} | ${String(s.affectedSeats)} | ${String(s.refusedInCloud)} | ${String(s.needsBrowser)} | ${String(s.needsPerson)} |`,
      ),
    );
  }

  const homeOnlySources = report.sources.filter(
    (row) =>
      row.status === 'refused_in_cloud' ||
      row.status === 'needs_browser' ||
      row.status === 'needs_person',
  );
  if (homeOnlySources.length > 0) {
    lines.push(
      '',
      '| State | Source | Status | Affected seats | Nights | Next step |',
      '|---|---|---|---:|---:|---|',
      ...homeOnlySources.map(
        (row) =>
          `| ${row.state} | ${row.sourceKey} | ${row.status} | ${String(row.affectedSeats)} | ${String(row.matchingNights)}/${String(row.nightsObserved)} | ${row.nextStep ?? 'home_weekly_fetch'} |`,
      ),
    );
  }
  return lines.join('\n') + '\n';
}
