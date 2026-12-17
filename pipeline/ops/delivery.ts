// The daily operations check reads counts and validated publication metadata. A successful
// fetch or publication alone cannot attest to what the application has matched.
import {
  BundlePointerSchema,
  FilingMatchReceiptSchema,
  FRESHNESS_FAMILIES,
  filingMatchReceiptKey,
} from '@citizenrun/shared';
import { KindPointerSchema } from '@citizenrun/shared/kinds';
import type { OpsSnapshot } from '@citizenrun/shared';
import { CoverageStatsSchema } from '../bundle/coverage.ts';
import type { CoverageStats } from '../bundle/coverage.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';

type ReportInputs = Pick<OpsSnapshot, 'sources' | 'coverage' | 'generated_at'>;
const KINDS = ['full', 'filings', 'records', 'money'] as const;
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
          state.conflicts,
        ].join(' | ') +
        ' |',
    );
  }
  lines.push(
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

export async function deliverySummary(
  bucket: DataBucket,
  snapshot: ReportInputs,
): Promise<{ markdown: string; warnings: string[] }> {
  const warnings: string[] = [];
  const lines = [
    '## Data delivery',
    '',
    'Publication ages show when a bundle was written. Only a matching worker receipt confirms a filing match pass.',
    '',
  ];
  for (const kind of KINDS) {
    const pointer =
      kind === 'full' || kind === 'filings'
        ? await bucket.readIndexFile(bucketKeys.pointer(kind), BundlePointerSchema)
        : await bucket.readIndexFile(
            bucketKeys.bundlesIndexPrefix() + kind + '.json',
            KindPointerSchema,
          );
    if (!pointer || pointer.kind !== kind) {
      warnings.push(kind + ' publication missing or invalid');
      continue;
    }
    const { version, published_at: published } = pointer;
    const age = publicationAge(snapshot.generated_at, published);
    lines.push('- ' + kind + ' · ' + version + ' · ' + age);
    if (kind === 'full' && Date.parse(snapshot.generated_at) - Date.parse(published) > 48 * HOUR)
      warnings.push('Full publication is over 48 hours old');
    if (kind === 'full' && snapshot.coverage?.version !== version)
      warnings.push('Full publication and coverage report differ or coverage is missing');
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
      lines.push('', 'Coverage edition · ' + stats.version, '', ...coverageTable(stats));
    } else warnings.push('Coverage edition is missing or inconsistent');
  } else warnings.push('Office coverage is unmeasured');
  if (warnings.length)
    lines.splice(2, 0, '### Needs attention', '', ...warnings.map((w) => '- ' + w), '');
  return { markdown: lines.join('\n') + '\n', warnings };
}
