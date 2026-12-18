// A green run can leave every export unresolved. Diagnose placement separately from
// certification, publication or loading. Never copy labels, URLs or candidate names.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { StageMeta } from '../../lib/runner.ts';

const count = z.int().nonnegative();
const ExportSchema = z.object({
  source: z.string().regex(/^[a-z][a-z0-9-]{0,99}$/u),
  status: z.enum(['loaded', 'robots', 'none']),
  dates: count,
  contests: count,
  mapped: count,
  unmapped: count,
  skipped: z.object({ too_many_candidates: count, tie: count }),
});
const RouteSchema = z.strictObject({
  source: ExportSchema.shape.source,
  checked: IsoInstantSchema,
  state: z.string().regex(/^[A-Z]{2}$/u),
  dates: count,
  contests: count,
  mapped: count,
  unmapped: count,
  skipped: count,
  next: z.enum([
    'access-review',
    'inspect-read',
    'find-export',
    'inspect-map',
    'inspect-skips',
    'monitor',
  ]),
  movement: z.enum([
    'baseline',
    'changed-input',
    'unchanged-totals',
    'fewer-mapped',
    'more-mapped',
  ]),
});
export type ResultRoute = z.infer<typeof RouteSchema>;
export const ResultReportSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  rows: z.array(RouteSchema),
});
export const RESULT_REPORT = 'reports/collection/v1/results.json';

export function resultRoutes(
  state: string,
  meta: StageMeta | null,
  previous: readonly ResultRoute[],
): ResultRoute[] {
  if (!meta) return [];
  if (meta.state !== state || meta.stage !== 's07-results') throw Error('Wrong results scope');
  const prefix = 'results_export:' + state + ':';
  const seen = new Set<string>();
  const out: ResultRoute[] = [];
  for (const check of meta.checks) {
    if (!check.name.startsWith(prefix)) continue;
    const id = check.name.slice(prefix.length);
    if (/^\d{4}$/u.test(id)) continue;
    const r = ExportSchema.parse(JSON.parse(check.detail));
    const skipped = r.skipped.too_many_candidates + r.skipped.tie;
    if (
      id !== r.source ||
      seen.has(id) ||
      r.contests !== r.mapped + r.unmapped ||
      skipped > r.mapped
    )
      throw Error('Inconsistent export measurements');
    seen.add(id);
    const old = previous.find((row) => row.source === id && row.state === state);
    if (old && old.checked > meta.finished_at) throw Error('Older results input');
    const movement = !old
      ? 'baseline'
      : old.dates !== r.dates || old.contests !== r.contests
        ? 'changed-input'
        : old.mapped > r.mapped
          ? 'fewer-mapped'
          : old.mapped < r.mapped
            ? 'more-mapped'
            : 'unchanged-totals';
    out.push({
      state,
      source: id,
      checked: meta.finished_at,
      dates: r.dates,
      contests: r.contests,
      mapped: r.mapped,
      unmapped: r.unmapped,
      skipped,
      next:
        r.status === 'robots'
          ? 'access-review'
          : !check.passed
            ? 'inspect-read'
            : r.contests === 0
              ? 'find-export'
              : r.unmapped > 0
                ? 'inspect-map'
                : skipped
                  ? 'inspect-skips'
                  : 'monitor',
      movement:
        old && old.checked === meta.finished_at && movement === 'unchanged-totals'
          ? old.movement
          : movement,
    });
  }
  return out;
}

export async function reportResults(
  bucket: DataBucket,
  version: string,
  states: readonly string[],
) {
  const previous = await bucket.getJson(RESULT_REPORT, ResultReportSchema);
  if (previous && previous.version > version) throw Error('Superseded report');
  const rows: ResultRoute[] = [];
  for (const state of states) {
    const meta = await readStageMeta(bucket, 's07-results', state);
    rows.push(...resultRoutes(state, meta, previous?.rows ?? []));
  }
  if (!rows.length) return [];
  rows.sort(
    (a, b) =>
      Number(b.mapped === 0) - Number(a.mapped === 0) ||
      b.unmapped - a.unmapped ||
      a.source.localeCompare(b.source),
  );
  await bucket.putJson(RESULT_REPORT, { version, rows }, ResultReportSchema);
  const total = rows.reduce((n, r) => n + r.unmapped, 0);
  const empty = rows.filter((r) => r.contests > 0 && !r.mapped);
  return [
    '',
    '### Result placement before publication',
    '',
    String(rows.length) +
      ' source checks, ' +
      String(total) +
      ' unmapped contests, ' +
      String(empty.length) +
      ' sources with contests but no matches. Stage checks can precede or follow the full edition. Mapped includes skipped ties and oversized fields. Compare counts only. Inspect office rules, election kind, boundaries and turnout before repeating a download.',
    '',
    '| State | Source | Stage date | Contests | Mapped | Unmapped | Skipped | Next | Change |',
    '|---|---|---|---:|---:|---:|---:|---|---|',
    ...rows
      .filter((r) => r.next !== 'monitor')
      .slice(0, 30)
      .map(
        (r) =>
          '| ' +
          [
            r.state,
            r.source,
            r.checked.slice(0, 10),
            r.contests,
            r.mapped,
            r.unmapped,
            r.skipped,
            r.next,
            r.movement,
          ].join(' | ') +
          ' |',
      ),
  ];
}
