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
  'https://bistateonline.org/documents/administration/5149-public-officials-directory-april-2026/file':
    [
      'ia-muscatine-bistate-directory',
      'ia-scott-bistate-directory',
      'il-quad-cities-regional-directory',
    ],
  'https://www.nebraska.gov/auditor/reports/index.cgi': ['ne-auditor-reports', 'ne-budget-minutes'],
  'https://browardvotes.gov/candidates/executive-committee': [
    'fl-broward-democratic-precinct-committee',
    'fl-broward-republican-precinct-committee',
  ],
  'https://unioncountyvotes.com/elected-officials/': [
    'nj-union-democratic-committee',
    'nj-union-local-directory',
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
  'https://elections.oaklandcountymi.gov/government/clerk-register-of-deeds/elections-voting': [
    'mi-oakland-democratic-delegates',
    'mi-oakland-republican-delegates',
  ],
  'https://milivcounty.gov/elections/election-results/': [
    'mi-livingston-democratic-delegates',
    'mi-livingston-republican-delegates',
  ],
  'https://www.saginawcountymi.gov/departments/county-clerk/elections/political-party-chairpersons-official-2026-precinct-delegates/':
    ['mi-saginaw-democratic-delegates', 'mi-saginaw-republican-delegates'],
  'https://lookup.boe.ohio.gov/vtrapp/hardin/cnm.aspx': [
    'oh-hardin-democratic-central-committee',
    'oh-hardin-republican-central-committee',
  ],
  'https://www.waynecountymi.gov/Government/Elected-Officials/Clerk/Elections/Election-Results-Candidates/August-4th-2026-Primary-Election':
    ['mi-wayne-democratic-delegates', 'mi-wayne-republican-delegates'],
  'https://stclaircountyclerk.org/Page/Elections_2026_Election_Information': [
    'mi-st-clair-democratic-delegates',
    'mi-st-clair-republican-delegates',
  ],
  'https://www.montcalm.us/955/August-4-2026-Election-Results': [
    'mi-montcalm-democratic-delegates',
    'mi-montcalm-republican-delegates',
  ],
  'https://www.mijackson.org/1798/Election-Results-Archive': [
    'mi-jackson-democratic-delegates',
    'mi-jackson-republican-delegates',
  ],
  'https://co.muskegon.mi.us/523/Election-Results-Archive': [
    'mi-muskegon-democratic-delegates',
    'mi-muskegon-republican-delegates',
  ],
  'https://www.electionlenawee.com/past-election-results/2026/': [
    'mi-lenawee-democratic-delegates',
    'mi-lenawee-republican-delegates',
  ],
  'https://www.co.hunterdon.nj.us/2953/County-CommitteeBy-Laws': [
    'nj-hunterdon-democratic-committee',
    'nj-hunterdon-republican-committee',
  ],
  'https://www.bergencountyclerk.gov/Services/34': [
    'nj-bergen-democratic-committee',
    'nj-bergen-republican-committee',
  ],
  'https://salemcountyclerk.org/election-services/': [
    'nj-salem-democratic-committee',
    'nj-salem-republican-committee',
  ],
  'https://results.enr.clarityelections.com/MI/Macomb/126774/': [
    'mi-macomb-democratic-delegates',
    'mi-macomb-republican-delegates',
  ],
  'https://results.enr.clarityelections.com/MI/Ottawa/126772/': [
    'mi-ottawa-democratic-delegates',
    'mi-ottawa-republican-delegates',
  ],
  'https://results.enr.clarityelections.com/IL/DuPage/125941/': [
    'il-dupage-democratic-committeepersons',
    'il-dupage-republican-committeepersons',
  ],
  'https://results.enr.clarityelections.com/IL/Madison/126058/': [
    'il-madison-democratic-committeepersons',
    'il-madison-republican-committeepersons',
  ],
  'https://results.enr.clarityelections.com/IL/Kankakee/126066/': [
    'il-kankakee-democratic-committeepersons',
    'il-kankakee-republican-committeepersons',
  ],
  'https://results.enr.clarityelections.com/IL/Bloomington/126005/': [
    'il-bloomington-democratic-committeepersons',
    'il-bloomington-republican-committeepersons',
  ],
  'https://results.enr.clarityelections.com/PA/Erie/126273/': [
    'pa-erie-democratic-committee',
    'pa-erie-republican-committee',
  ],
  'https://www.berkspa.gov/getmedia/3b6ee6f8-7498-47d9-bf3c-ab7203d0517e/Summary-Report-5-19-2026.pdf':
    ['pa-berks-democratic-committee', 'pa-berks-republican-committee'],
  'https://www.chesco.org/DocumentCenter/View/85012/CHESTER_2026-PRIMARY_OFFICIAL-SUMMARY-RESULTS':
    ['pa-chester-democratic-committee', 'pa-chester-republican-committee'],
  'https://www.norcopa.gov/corecode/uploads/document6/uploaded_pdfs/corecode/PE26%20Summary%20Results_2320.pdf':
    ['pa-northampton-democratic-committee', 'pa-northampton-republican-committee'],
  'https://www.baycountymi.gov/Documents/Departments/Clerk/Elections/Election%20Results/August%204,%202026%20Primary%20Summary%20Official.pdf':
    ['mi-bay-democratic-delegates', 'mi-bay-republican-delegates'],
  'https://www.williamsoncountyil.gov/wp-content/uploads/2026/11/NUMBER-KEY-CANVASS-002.txt': [
    'il-williamson-democratic-committeepersons',
    'il-williamson-republican-committeepersons',
  ],
  'https://costshare.iowaagriculture.gov/districts': [
    'ia-idals-swcd-commissioners',
    'ia-idals-swcd-websites',
  ],
  'https://emr.sos.texas.gov/cpc-filings/cpc-contact-report.aspx': [
    'tx-sos-precinct-chairs',
    'tx-sos-republican-county-chairs',
  ],
  'https://sdpublicnotices.com/': ['sd-public-notice-minutes', 'sd-vacancy-notices'],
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
