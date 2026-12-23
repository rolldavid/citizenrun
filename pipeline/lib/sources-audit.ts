// Automated anti-regression invariants for data/sources.yaml, workflow schedules, and
// data/funding/links.yaml. Keeps duplicate adapter URLs, cadence/schedule drift, and unverified
// or ambiguous campaign-finance links from entering the repository.
import { CronError, firesEvery, parseCron } from './cron.ts';
import type { SourceEntry } from './data-files.ts';
import { isReadSource } from './data-files.ts';
import type { LinkEntry } from './data-files-funding.ts';
import { scheduleBelowTarget } from './freshness.ts';

/**
 * Primary URLs intentionally shared by distinct `crawl_host` adapter parsers reading different
 * party sections on the same county board page. Any additional source sharing these URLs is
 * still flagged as an accidental duplicate.
 */
export const SHARED_CRAWL_ADAPTER_URLS: Readonly<Record<string, readonly string[]>> = {
  'https://browardvotes.gov/candidates/executive-committee': [
    'fl-broward-democratic-precinct-committee',
    'fl-broward-republican-precinct-committee',
  ],
  'https://unioncountyvotes.com/elected-officials/': [
    'nj-union-democratic-committee',
    'nj-union-republican-committee',
  ],
  'https://www.atlanticcountyclerk.org/atlantic-county-committee-list/': [
    'nj-atlantic-democratic-committee',
    'nj-atlantic-republican-committee',
  ],
  'https://www.lakecountyohio.gov/boe/elected-officials/': [
    'oh-lake-democratic-central-committee',
    'oh-lake-republican-central-committee',
  ],
  'https://www.morriscountyclerk.org/Elections/Elected-Officials-County-Committee': [
    'nj-morris-democratic-committee',
    'nj-morris-republican-committee',
  ],
  'https://www.washtenaw.org/election-results': [
    'mi-washtenaw-democratic-delegates',
    'mi-washtenaw-republican-delegates',
  ],
};

export type DuplicateAdapterUrl = {
  readonly url: string;
  readonly sourceIds: readonly string[];
  readonly unexpectedIds: readonly string[];
};

/**
 * Detects duplicate exact primary URLs across `kind: crawl_host` entries with
 * `fetch_class: adapter` that are not explicitly covered by `allowlist`.
 */
export function findDuplicateAdapterUrls(
  sources: readonly Pick<SourceEntry, 'id' | 'kind' | 'fetch_class' | 'url'>[],
  allowlist: Readonly<Record<string, readonly string[]>> = SHARED_CRAWL_ADAPTER_URLS,
): readonly DuplicateAdapterUrl[] {
  const byUrl = new Map<string, string[]>();
  for (const entry of sources) {
    if (entry.kind !== 'crawl_host' || entry.fetch_class !== 'adapter') continue;
    const list = byUrl.get(entry.url) ?? [];
    list.push(entry.id);
    byUrl.set(entry.url, list);
  }

  const duplicates: DuplicateAdapterUrl[] = [];
  for (const [url, ids] of [...byUrl.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (ids.length <= 1) continue;
    const sortedIds = [...ids].sort();
    const allowed = new Set(allowlist[url] ?? []);
    const unexpectedIds = sortedIds.filter((id) => !allowed.has(id));
    if (unexpectedIds.length > 0) {
      duplicates.push({ url, sourceIds: sortedIds, unexpectedIds });
    }
  }
  return duplicates;
}

export type CadenceScheduleViolation = {
  readonly sourceId: string;
  readonly cadence: string;
  readonly workflow: string;
  readonly job: string;
  readonly cron: string;
  readonly reason:
    | 'hourly_filing_window_not_hourly'
    | 'daily_cadence_below_daily'
    | 'weekly_cadence_below_weekly'
    | 'schedule_below_target'
    | 'invalid_cron';
};

/**
 * Verifies schedule/cadence parity across all active read sources in `data/sources.yaml`:
 * - `hourly_in_filing_window` must be paired with an hourly workflow cron (never daily-only)
 * - `daily` / `nightly` must fire at least once per day
 * - `weekly` must fire at least once per week
 * - Every scheduled read source must satisfy its declared cadence period
 */
export function findCadenceScheduleViolations(
  sources: readonly Pick<
    SourceEntry,
    'id' | 'forbidden' | 'adapter' | 'link_only' | 'cadence' | 'schedule' | 'publication'
  >[],
): readonly CadenceScheduleViolation[] {
  const violations: CadenceScheduleViolation[] = [];

  for (const entry of sources) {
    if (!isReadSource(entry)) continue;
    const { cadence, schedule } = entry;
    if (cadence === undefined || schedule === undefined || !('cron' in schedule)) continue;

    let parsed;
    try {
      parsed = parseCron(schedule.cron);
    } catch (error) {
      if (error instanceof CronError) {
        violations.push({
          sourceId: entry.id,
          cadence,
          workflow: schedule.workflow,
          job: schedule.job,
          cron: schedule.cron,
          reason: 'invalid_cron',
        });
        continue;
      }
      throw error;
    }

    if (cadence === 'hourly_in_filing_window' && !firesEvery(parsed, 'hour')) {
      violations.push({
        sourceId: entry.id,
        cadence,
        workflow: schedule.workflow,
        job: schedule.job,
        cron: schedule.cron,
        reason: 'hourly_filing_window_not_hourly',
      });
      continue;
    }

    if ((cadence === 'daily' || cadence === 'nightly') && !firesEvery(parsed, 'day')) {
      violations.push({
        sourceId: entry.id,
        cadence,
        workflow: schedule.workflow,
        job: schedule.job,
        cron: schedule.cron,
        reason: 'daily_cadence_below_daily',
      });
      continue;
    }

    if (cadence === 'weekly' && !firesEvery(parsed, 'week')) {
      violations.push({
        sourceId: entry.id,
        cadence,
        workflow: schedule.workflow,
        job: schedule.job,
        cron: schedule.cron,
        reason: 'weekly_cadence_below_weekly',
      });
      continue;
    }

    if (scheduleBelowTarget(entry)) {
      violations.push({
        sourceId: entry.id,
        cadence,
        workflow: schedule.workflow,
        job: schedule.job,
        cron: schedule.cron,
        reason: 'schedule_below_target',
      });
    }
  }

  return violations.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
}

export type MoneyLinkIntegrityViolation =
  | {
      readonly kind: 'disallowed_link_marker';
      readonly line: number;
      readonly marker: string;
    }
  | {
      readonly kind: 'ambiguous_shared_filer';
      readonly scope: string;
      readonly cycle: number;
      readonly filerId: string;
      readonly persons: readonly string[];
    };

const DISALLOWED_LINK_MARKERS = [
  'match_tier',
  'full_name',
  'ambiguous',
  'given_name_disagrees',
] as const;

const DISALLOWED_MARKER_RE = new RegExp(`\\b(${DISALLOWED_LINK_MARKERS.join('|')})\\b`, 'u');

/**
 * Guards `data/funding/links.yaml` against unverified name-only, ambiguous, or
 * given-name-disagreeing links:
 * 1. Rejects any raw YAML line carrying disallowed tier/outcome markers (`match_tier`,
 *    `full_name`, `ambiguous`, `given_name_disagrees`).
 * 2. Rejects any active `decision: link` entries that map two distinct people to the same
 *    state filer ID or federal candidate ID within the same scope and cycle.
 */
export function findMoneyLinkIntegrityViolations(
  links: readonly LinkEntry[],
  rawYamlText?: string,
): readonly MoneyLinkIntegrityViolation[] {
  const violations: MoneyLinkIntegrityViolation[] = [];

  if (rawYamlText !== undefined) {
    const lines = rawYamlText.split(/\r?\n/u);
    for (let i = 0; i < lines.length; i += 1) {
      const match = DISALLOWED_MARKER_RE.exec(lines[i] ?? '');
      if (match?.[1]) {
        violations.push({
          kind: 'disallowed_link_marker',
          line: i + 1,
          marker: match[1],
        });
      }
    }
  }

  const byFiler = new Map<
    string,
    { scope: string; cycle: number; filerId: string; persons: Set<string> }
  >();
  for (const entry of links) {
    if (entry.decision !== 'link') continue;
    const filerId = entry.state_filer_id ?? entry.fec_candidate_id;
    if (filerId === null) continue;
    const key = `${entry.scope}|${String(entry.cycle)}|${filerId}`;
    const bucket = byFiler.get(key) ?? {
      scope: entry.scope,
      cycle: entry.cycle,
      filerId,
      persons: new Set<string>(),
    };
    bucket.persons.add(entry.person);
    byFiler.set(key, bucket);
  }

  for (const bucket of byFiler.values()) {
    if (bucket.persons.size > 1) {
      violations.push({
        kind: 'ambiguous_shared_filer',
        scope: bucket.scope,
        cycle: bucket.cycle,
        filerId: bucket.filerId,
        persons: [...bucket.persons].sort(),
      });
    }
  }

  return violations;
}
