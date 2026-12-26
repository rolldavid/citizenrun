// The daily operations check reads counts and validated publication metadata. A successful
// fetch or publication alone cannot attest to what the application has matched.
import {
  BundleManifestSchema,
  BundlePointerSchema,
  FilingMatchReceiptSchema,
  FRESHNESS_FAMILIES,
  LOAD_KINDS,
  filingMatchReceiptKey,
  lanesOf,
} from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { BundleLoadStatus, OpsSnapshot } from '@citizenrun/shared';
import { CoverageStatsSchema } from '../bundle/coverage.ts';
import type { CoverageStats } from '../bundle/coverage.ts';
import { currentLoads } from '../bundle/load-status.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { activeBundleWithholds, loadBundleWithholds } from '../lib/data-files.ts';
import type { BundleWithhold } from '../lib/data-files.ts';
import { formatFullEditionAgeAlarm } from './edition-watch.ts';
import type { FullEditionAgeStatus } from './edition-watch.ts';
import { formatJobAlarm } from './job-alarms.ts';
import type { WorkflowJobHealth } from './job-alarms.ts';
import type { DailySubmitAlarm } from './schedules.ts';

type ReportInputs = Pick<OpsSnapshot, 'sources' | 'coverage' | 'generated_at'>;
const HOUR = 3_600_000;
function publicationAge(now: string, at: string) {
  const hours = Math.floor((Date.parse(now) - Date.parse(at)) / HOUR);
  return hours < 0 ? 'future timestamp' : String(hours) + ' h';
}

function coverageTable(stats: CoverageStats): string[] {
  const rows = Object.entries(stats.states).sort(([a], [b]) => a.localeCompare(b));
  const lines = [
    '### Office coverage',
    '',
    'Counts reflect the full publication. A dash means the source was not measured.',
    '',
    '| Scope | Offices | Placeholders | Deadlines | Where to file | Fees | Signatures | Pay | Unmapped legislators | Unmapped results | Conflicts |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const [code, state] of rows) {
    const types = Object.values(state.by_office_type);
    const sum = (
      key: 'deadline_known' | 'where_known' | 'fee_known' | 'signatures_known' | 'pay_known',
    ) => types.reduce((n, t) => n + t[key], 0);
    lines.push(
      '| ' +
        [
          code,
          state.offices.total,
          state.offices.placeholder,
          sum('deadline_known'),
          sum('where_known'),
          sum('fee_known'),
          sum('signatures_known'),
          sum('pay_known'),
          state.reported['legislator_unmapped'] ?? '—',
          state.results_export?.status === 'loaded' ? state.results_export.unmapped : '—',
          state.reported['conflicts_measured'] === 1 || state.conflicts > 0 ? state.conflicts : '—',
        ].join(' | ') +
        ' |',
    );
  }
  lines.push(
    '',
    '<details><summary>Source availability and records dates</summary>',
    '',
    'List counts are per scope. Open gaps count local or state sources in an open filing window without a complete snapshot. The oldest record date is the earliest last vote among dated bodies.',
    '',
    '| Scope | Local budgets | Validated websites | Registration districts | Lists | Open gaps | Dated bodies | Oldest record date |',
    '|---|---:|---:|---:|---:|---:|---:|---|',
  );
  for (const [code, state] of rows) {
    const lists = state.filing_adapters;
    const dates = state.records?.flatMap((row) => (row.as_of === null ? [] : [row.as_of])).sort();
    const local = lists.filter((entry) => entry.scope !== 'federal');
    const known =
      local.length > 0 &&
      local.every((entry) => entry.window_open != null && entry.last_full_at !== undefined);
    lines.push(
      '| ' +
        [
          code,
          state.budgets
            ? String(state.budgets.with_budget) + ' / ' + String(state.budgets.units)
            : '—',
          state.units_website_valid,
          state.registration?.districts ?? '—',
          lists.length || '—',
          known
            ? local.filter((entry) => entry.window_open === true && entry.last_full_at === null)
                .length
            : '—',
          dates && state.records?.length
            ? String(dates.length) + ' / ' + String(state.records.length)
            : '—',
          dates?.[0] ?? '—',
        ].join(' | ') +
        ' |',
    );
  }
  lines.push(
    '',
    '</details>',
    '',
    '### Freshness by field family',
    '',
    'These freshness counts describe fields in the full bundle only. Separate records and funding publications can contain additional data.',
    '',
    '| Family | Fields | Past target |',
    '|---|---:|---:|',
  );
  for (const family of FRESHNESS_FAMILIES) {
    const counts = rows.map(([, s]) => s.freshness[family]);
    lines.push(
      '| ' +
        [
          family,
          counts.reduce((n, c) => n + c.fields, 0),
          counts.reduce((n, c) => n + c.past_target, 0),
        ].join(' | ') +
        ' |',
    );
  }
  return lines;
}

type LoadAttempt = BundleLoadStatus['loads'][number];

async function lanesOfEdition(
  bucket: DataBucket,
  kind: LoadAttempt['kind'],
  version: string,
): Promise<ReturnType<typeof lanesOf> | null> {
  const key = bucketKeys.bundleFile(version, 'manifest.json');
  const manifest =
    kind === 'full' || kind === 'filings'
      ? await bucket.readIndexFile(key, BundleManifestSchema)
      : await bucket.readIndexFile(key, KindManifestSchema);
  return manifest === null ? null : lanesOf(manifest);
}

/**
 * One line for each lane a publication brings: its oldest source, when it was published, and whether
 * the app has it or what refused it (D-1135). When its load began is in the app's database alone.
 */
async function laneLines(
  bucket: DataBucket,
  kind: LoadAttempt['kind'],
  pointer: { readonly version: string; readonly published_at: string },
  attempt: LoadAttempt | undefined,
): Promise<string[]> {
  const published = await lanesOfEdition(bucket, kind, pointer.version);
  if (published === null) return ['  - Lanes unmeasured · manifest missing or invalid'];
  const active = attempt?.active ?? null;
  const isActive = active?.version === pointer.version;
  const live = active && !isActive ? await lanesOfEdition(bucket, kind, active.version) : null;
  const refusal =
    attempt?.latest === pointer.version
      ? attempt.status + (attempt.failed_gate ? ' by ' + attempt.failed_gate : '')
      : 'load unconfirmed';
  return [...published].map(([lane, content]) => {
    const state =
      active && (isActive || live?.get(lane)?.files === content.files)
        ? (isActive ? 'loaded ' : 'unchanged since the edition loaded ') + active.loaded_at
        : 'not live · ' + refusal;
    return (
      '  - Lane ' +
      lane +
      ' · oldest source ' +
      (content.oldestSource ?? 'unknown') +
      ' · published ' +
      pointer.published_at +
      ' · ' +
      state
    );
  });
}

export async function deliverySummary(
  bucket: DataBucket,
  snapshot: ReportInputs,
  opts: {
    readonly clock?: () => Date;
    readonly withholds?: readonly BundleWithhold[];
    readonly jobAlarms?: readonly WorkflowJobHealth[];
    readonly jobAlarmsNotChecked?: boolean;
    readonly aiSubmitAlarm?: DailySubmitAlarm | null;
    readonly fullEditionAlarm?: FullEditionAgeStatus | null;
  } = {},
): Promise<{ markdown: string; warnings: string[] }> {
  const warnings: string[] = [];
  const lines = [
    '## Data delivery',
    '',
    'Publication ages show when a bundle was written. Only a matching worker receipt confirms a filing match pass.',
    '',
  ];
  const loadStatus = await currentLoads(bucket, opts.clock);
  const loads = loadStatus.status === 'ok' ? loadStatus.report : null;
  if (loadStatus.status !== 'ok')
    warnings.push(`Database load report ${loadStatus.status}. App editions are unconfirmed.`);
  else lines.push('Database checked · ' + loadStatus.report.checked_at, '');
  const today = snapshot.generated_at.slice(0, 10);
  const configuredWithholds = opts.withholds ?? (await loadBundleWithholds());
  const activeWithholds = activeBundleWithholds(configuredWithholds, today);
  for (const entry of activeWithholds) {
    warnings.push(`Bundle file ${entry.file} withheld until ${entry.expires_on}`);
    lines.push(
      `Withheld bundle file · ${entry.file} · expires ${entry.expires_on} · ${entry.reason}`,
    );
  }
  if (activeWithholds.length > 0) lines.push('');
  for (const kind of LOAD_KINDS) {
    const attempt = loads?.loads.find((row) => row.kind === kind);
    const pointer =
      kind === 'full' || kind === 'filings'
        ? await bucket.readIndexFile(bucketKeys.pointer(kind), BundlePointerSchema)
        : await bucket.readIndexFile(
            bucketKeys.bundlesIndexPrefix() + kind + '.json',
            KindPointerSchema,
          );
    if (!pointer || pointer.kind !== kind) {
      warnings.push(kind + ' publication missing or invalid');
      if (attempt?.active) lines.push('- ' + kind + ' · active ' + attempt.active.version);
      continue;
    }
    const { version, published_at: published } = pointer;
    const age = publicationAge(snapshot.generated_at, published);
    lines.push('- ' + kind + ' · ' + version + ' · ' + age);
    if (!attempt) {
      lines.push('  - Database acceptance unconfirmed');
      if (loads) warnings.push(kind + ' has no database load record');
    } else {
      const failed = attempt.failed_gate ? ' · ' + attempt.failed_gate : '';
      lines.push(
        '  - Last attempt · ' + attempt.latest + ' · ' + attempt.status + failed,
        '  - Active in app · ' +
          (attempt.active
            ? attempt.active.version + ' · ' + attempt.active.loaded_at
            : 'none confirmed'),
      );
      if (attempt.active?.version !== version) {
        const reason =
          attempt.latest === version ? attempt.status + failed : 'awaiting database confirmation';
        warnings.push(
          kind +
            ' publication ' +
            version +
            ' · ' +
            reason +
            ' · active ' +
            (attempt.active?.version ?? 'none confirmed'),
        );
      }
    }
    lines.push(...(await laneLines(bucket, kind, pointer, attempt)));
    if (kind === 'full' && Date.parse(snapshot.generated_at) - Date.parse(published) > 48 * HOUR)
      warnings.push('Full publication is over 48 hours old');
    if (kind === 'full' && snapshot.coverage?.version !== version)
      warnings.push('Full publication and coverage report differ or coverage is missing');
    if (kind === 'full') {
      const manifest = await bucket.readIndexFile(pointer.manifest, BundleManifestSchema);
      const withheldChecks = (manifest?.checks ?? []).filter((c) => c.name.startsWith('withheld:'));
      for (const check of withheldChecks) {
        lines.push(`  - Withheld file · ${check.name.slice('withheld:'.length)} · ${check.detail}`);
      }
    }
    if (kind !== 'filings' && kind !== 'full') continue;
    const receipt = await bucket.readIndexFile(
      filingMatchReceiptKey(version),
      FilingMatchReceiptSchema,
    );
    if (!receipt || receipt.version !== version) {
      warnings.push(kind + ' bundle lacks a matching worker receipt');
      continue;
    }
    const { inventory: i, outcome: o } = receipt;
    lines.push(
      '  - Match pass · ' + receipt.status + ' · ' + receipt.checked_at,
      '  - Known ' +
        String(o.known) +
        ' · matched ' +
        String(o.matched) +
        ' · created ' +
        String(o.created) +
        ' · queued ' +
        String(o.queued) +
        ' · gone ' +
        String(o.gone) +
        ' · results closed ' +
        String(o.results_closed),
      '  - All sources at that time · active filings ' +
        String(i.active) +
        ' · pending filings ' +
        String(i.pending) +
        ' · unresolved result entries ' +
        String(i.unresolved_results),
      '  - Pending by cause · jurisdiction ' +
        String(i.no_jurisdiction) +
        ' · office ' +
        String(i.no_office) +
        ' · election ' +
        String(i.no_election) +
        ' · ambiguous office ' +
        String(i.ambiguous_office) +
        ' · manual review ' +
        String(i.review),
    );
    if (receipt.recheck === undefined) {
      lines.push('  - Open placement recheck unavailable');
    } else {
      const totals = receipt.recheck.reduce(
        (sum, r) => ({
          checked: sum.checked + r.checked,
          offices: sum.offices + r.offices,
          contests: sum.contests + r.contests,
        }),
        { checked: 0, offices: 0, contests: 0 },
      );
      const leads = receipt.recheck
        .filter((r) => r.contests > 0)
        .sort((a, b) => b.contests - a.contests || a.state.localeCompare(b.state));
      lines.push(
        '  - Before matching · unchanged open placement failures ' +
          String(totals.checked) +
          ' · live office hints ' +
          String(totals.offices) +
          ' · compatible contests ' +
          String(totals.contests) +
          ' · review only',
      );
      if (leads.length)
        lines.push(
          '  - Compatible contests by state · ' +
            leads.map((r) => r.state + ' ' + String(r.contests)).join(' · '),
        );
    }
    if (receipt.status === 'held') warnings.push(kind + ' filing match was held');
    if (o.queued > 0 && o.matched + o.created === 0)
      warnings.push(kind + ' queued filings without a new match or creation');
  }
  const sources = snapshot.sources;
  if (sources === null) warnings.push('Source freshness is unmeasured');
  else {
    const n = (status: string) => sources.filter((s) => s.status === status).length;
    lines.push(
      '',
      'Sources · stale ' +
        String(n('stale')) +
        ' · never fetched ' +
        String(n('never_fetched')) +
        ' · schedule below target ' +
        String(n('schedule_below_target')),
    );
  }
  const coverage = snapshot.coverage;
  if (coverage) {
    const stats = await bucket.readIndexFile(
      bucketKeys.coverage(coverage.version),
      CoverageStatsSchema,
    );
    if (stats?.version === coverage.version) {
      if (stats.missing_states.length)
        warnings.push('Missing coverage scopes · ' + stats.missing_states.join(', '));
      if (!Object.keys(stats.states).length) warnings.push('No coverage scopes measured');
      const scopes = Object.values(stats.states);
      if (scopes.length && !scopes.some((s) => s.filing_adapters.length))
        warnings.push('Filing source inventory is unmeasured');
      if (scopes.length && !scopes.some((s) => s.records?.length))
        warnings.push('No record body dates available to check');
      if (scopes.some((s) => s.reported['conflicts_measured'] !== 1))
        warnings.push('Conflict checks are incomplete');
      lines.push('', 'Coverage edition · ' + stats.version, '', ...coverageTable(stats));
    } else warnings.push('Coverage edition is missing or inconsistent');
  } else warnings.push('Office coverage is unmeasured');
  const jobAlarms = opts.jobAlarms ?? [];
  if (opts.jobAlarmsNotChecked === true) {
    warnings.push('Job alarms · not checked');
    lines.push('', '### Job alarms', '', '- not checked');
  } else if (jobAlarms.length > 0) {
    lines.push('', '### Job alarms', '');
    for (const alarm of jobAlarms) {
      const text = formatJobAlarm(alarm);
      warnings.push(`Job alarm · ${text}`);
      lines.push(`- ${text}`);
    }
  }
  const submitAlarm = opts.aiSubmitAlarm;
  if (
    submitAlarm != null &&
    !submitAlarm.ok &&
    submitAlarm.reason === 'stale' &&
    !jobAlarms.some(
      (alarm) => alarm.workflow === 'pipeline-ai-submit.yml' && alarm.jobName === 'ai-submit',
    )
  ) {
    const age =
      submitAlarm.ageHours === null ? 'unknown age' : `${submitAlarm.ageHours.toFixed(1)}h`;
    warnings.push(
      `Daily ai-submit is stale (${age} since last non-urgent success; threshold ${String(submitAlarm.thresholdHours)}h)`,
    );
  }
  const fullAlarm = opts.fullEditionAlarm;
  if (fullAlarm != null && !fullAlarm.ok) {
    const text = formatFullEditionAgeAlarm(fullAlarm);
    warnings.push(`Full edition age alarm · ${text}`);
    lines.push('', '### Full edition watch', '', `- ${text}`);
  }
  if (warnings.length)
    lines.splice(2, 0, '### Needs attention', '', ...warnings.map((w) => '- ' + w), '');
  return { markdown: lines.join('\n') + '\n', warnings };
}
