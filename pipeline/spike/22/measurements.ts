// What the label run measured (PIPE-spike-labels step 6 `measures.json`, "What the measurements
// set"). Pure: it reads the findings, manifests and counts it is given. A measurement not made is
// null and the run reads `pending` (00 section 4.5).
import { z } from 'zod';
import type { LabelManifest } from '../../extract/manifest.ts';
import type { LabelFindingsFile } from '../../records/label-collect.ts';
import { versionAgrees } from '../../records/label-collect.ts';
import { byKey } from './random.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';

export const LABEL_CACHE_MIN_HIT_BP = 5300; // D-414 (L-27)
export const SCREEN_KEEP_MIN_REMOVED_BP = 2500; // D-414

const Count = z.int().min(0);
const Bp = z.int().min(0).max(10_000);
const DistSchema = z.strictObject({ n: Count, median: Count, p95: Count, max: Count });
export type Dist = z.infer<typeof DistSchema>;

const CallsSchema = z.strictObject({
  calls: Count,
  input_tokens: DistSchema.nullable(),
  output_tokens: DistSchema.nullable(),
  // The API bills thinking inside output tokens and reports no separate count.
  thinking_tokens: z.null(),
  max_tokens_share_bp: Bp.nullable(),
  refusals: Count,
  truncated: Count,
});

const CountedSchema = z.strictObject({ chars: Count, estimated: Count, counted: Count });

export const TokenCountsSchema = z.strictObject({
  fixed_block: CountedSchema,
  texts: z.array(CountedSchema.extend({ version_key: z.string() })),
});
export type TokenCounts = z.infer<typeof TokenCountsSchema>;

export const MeasuresJsonSchema = z.strictObject({
  run_id: z.string(),
  draw: z.int().min(1),
  computed_at: z.string(),
  label_run: z.enum(['made', 'pending']),
  calls: z.strictObject({ label_a: CallsSchema, label_b: CallsSchema, issue_screen: CallsSchema }),
  batches: z.array(
    z.strictObject({
      batch_id: z.string(),
      kind: z.enum(['label_a', 'label_b', 'issue_screen']),
      half: z.enum(['one', 'two']).nullable(),
      cache: z.boolean(),
      requests: Count,
      cache_write_tokens: Count,
      cache_read_tokens: Count,
    }),
  ),
  cache_hit_rate_bp: Bp.nullable(),
  label_cache: z.boolean().nullable(),
  label_p95: z.strictObject({ input: Count.nullable(), output: Count.nullable() }),
  grounding: z.strictObject({
    quotes_returned: Count,
    quotes_grounded: Count,
    rate_bp: Bp.nullable(),
  }),
  two_pass_agreement: z.strictObject({
    measures_with_direction: Count,
    agreeing: Count,
    rate_bp: Bp.nullable(),
  }),
  screen: z.strictObject({
    measures_in: Count,
    keyword_hits: Count,
    model_additions: Count.nullable(),
    dropped: Count.nullable(),
    removed_bp: Bp.nullable(),
    decision: z.enum(['on', 'off']).nullable(),
  }),
  token_counts: z.strictObject({
    fixed_block: CountedSchema.nullable(),
    texts: z
      .strictObject({
        n: Count,
        median_counted: Count,
        p95_counted: Count,
        median_ratio_bp: Count,
      })
      .nullable(),
  }),
});
export type MeasuresJson = z.infer<typeof MeasuresJsonSchema>;

/** The nearest-rank value of an ascending list: sorted[ceil(p × n) − 1]. */
function nearestRank(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

/** n, median, 95th percentile and maximum by nearest rank; null for no value. */
export function dist(values: readonly number[]): Dist | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return {
    n: sorted.length,
    median: nearestRank(sorted, 0.5),
    p95: nearestRank(sorted, 0.95),
    max: sorted[sorted.length - 1] ?? 0,
  };
}

function bp(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.floor((part * 10_000) / whole);
}

/** Input tokens of a call as the calibration counts them: input, cache read and cache write. */
function inputOf(f: LabelFindingsFile): number {
  return f.usage.input_tokens + f.usage.cache_read_tokens + f.usage.cache_write_tokens;
}

function callsOf(files: readonly LabelFindingsFile[]): z.infer<typeof CallsSchema> {
  // An attempt-2 file is a request that was cut off once at max_tokens and sent again.
  const retried = files.filter((f) => f.attempt === 2).length;
  const cutFirst = files.filter((f) => f.attempt === 1 && f.status === 'truncated').length;
  return {
    calls: files.length,
    input_tokens: dist(files.map(inputOf)),
    output_tokens: dist(files.map((f) => f.usage.output_tokens)),
    thinking_tokens: null,
    max_tokens_share_bp: bp(retried + cutFirst, files.length + retried),
    refusals: files.filter((f) => f.status === 'no_label').length,
    truncated: files.filter((f) => f.status === 'truncated').length,
  };
}

/** LABEL_CACHE from a measured hit rate: on at 53% or more (L-27); null when not measured. */
export function labelCacheFor(hitRateBp: number | null): boolean | null {
  return hitRateBp === null ? null : hitRateBp >= LABEL_CACHE_MIN_HIT_BP;
}

/** The screen's decision: off when it removes less than a quarter of the measures given. */
export function screenDecisionFor(removedBp: number | null): 'on' | 'off' | null {
  return removedBp === null ? null : removedBp < SCREEN_KEEP_MIN_REMOVED_BP ? 'off' : 'on';
}

export function computeMeasurements(input: {
  plan: SpikePlan;
  draw: number;
  computedAt: string;
  versions: readonly VersionRow[];
  /** The LA and LB findings of the plan's texts, by text hash. */
  findings: ReadonlyMap<string, { la: LabelFindingsFile | null; lb: LabelFindingsFile | null }>;
  /** The S findings of the plan's screen requests. */
  screenFindings: readonly LabelFindingsFile[];
  manifests: readonly LabelManifest[];
  tokenCounts: TokenCounts | null;
}): MeasuresJson {
  const la: LabelFindingsFile[] = [];
  const lb: LabelFindingsFile[] = [];
  for (const { la: a, lb: b } of input.findings.values()) {
    if (a !== null) la.push(a);
    if (b !== null) lb.push(b);
  }
  const labelRun = la.length > 0 ? 'made' : 'pending';

  // Per batch and kind: requests, and the cache tokens of their findings.
  const byCustomId = new Map<string, LabelFindingsFile>();
  for (const f of [...la, ...lb, ...input.screenFindings])
    byCustomId.set(`${f.batch_id}|${f.custom_id}`, f);
  const halfOf = new Map<string, 'one' | 'two'>();
  for (const key of input.plan.halves.one) halfOf.set(key, 'one');
  for (const key of input.plan.halves.two) halfOf.set(key, 'two');
  const batches: MeasuresJson['batches'] = [];
  for (const m of [...input.manifests].sort((a, b) => byKey(a.batch_id ?? '', b.batch_id ?? ''))) {
    if (m.batch_id === null) continue;
    for (const kind of ['label_a', 'label_b', 'issue_screen'] as const) {
      const items = m.items.filter((item) => item.kind === kind);
      if (items.length === 0) continue;
      const found = items.flatMap((item) => {
        const f = byCustomId.get(`${m.batch_id ?? ''}|${item.custom_id}`);
        return f === undefined ? [] : [f];
      });
      const half =
        kind === 'issue_screen' ? null : (halfOf.get(items[0]?.version_key ?? '') ?? null);
      batches.push({
        batch_id: m.batch_id,
        kind,
        half,
        cache: m.cache,
        requests: items.length,
        cache_write_tokens: found.reduce((n, f) => n + f.usage.cache_write_tokens, 0),
        cache_read_tokens: found.reduce((n, f) => n + f.usage.cache_read_tokens, 0),
      });
    }
  }
  const halfOne = batches.filter((b) => b.half === 'one' && b.kind !== 'issue_screen');
  const read = halfOne.reduce((n, b) => n + b.cache_read_tokens, 0);
  const write = halfOne.reduce((n, b) => n + b.cache_write_tokens, 0);
  const hitRate = read === 0 || write === 0 ? null : bp(read, read + write);
  const labelCalls = [...la, ...lb];

  // Grounding: every quote the model returned against those that grounded in the text sent.
  const grounded =
    la.reduce((n, f) => n + f.labels.length, 0) + lb.reduce((n, f) => n + f.lines.length, 0);
  const dropped = [...la, ...lb].reduce(
    (n, f) =>
      n +
      (f.dropped['not_grounded'] ?? 0) +
      (f.dropped['quote_too_long'] ?? 0) +
      (f.dropped['no_citation'] ?? 0),
    0,
  );

  // Agreement per version: every part with a pass A direction agrees on all five fields.
  let withDirection = 0;
  let agreeing = 0;
  for (const v of input.versions) {
    const results = v.parts.flatMap((part) => {
      const found = input.findings.get(part.text_sha256);
      if (found?.la == null || found.la.status !== 'ok') return [];
      const agrees = versionAgrees(found.la, found.lb, v.code_mixed);
      return agrees === null ? [] : [agrees];
    });
    if (results.length === 0) continue;
    withDirection += 1;
    if (results.every(Boolean)) agreeing += 1;
  }

  // The screen: the Washington measures, the keyword hits, and what the model flagged of the rest.
  const washington = input.versions.filter((v) => v.group === 'washington');
  const keywordHits = washington.filter((v) => (v.keyword_issues ?? []).length > 0).length;
  const screened = input.screenFindings.filter((f) => f.status === 'ok');
  const flagged = new Set(
    screened.flatMap((f) => f.items.filter((i) => i.issues.length > 0).map((i) => i.measure_key)),
  );
  const screenMeasured = screened.length > 0;
  const modelAdditions = screenMeasured ? flagged.size : null;
  const screenDropped =
    modelAdditions === null ? null : washington.length - keywordHits - modelAdditions;
  const removed = screenDropped === null ? null : bp(screenDropped, washington.length);

  const texts = input.tokenCounts?.texts ?? [];
  const ratios = texts
    .filter((t) => t.estimated > 0)
    .map((t) => Math.floor((t.counted * 10_000) / t.estimated));
  const counted = dist(texts.map((t) => t.counted));
  const ratio = dist(ratios);

  return MeasuresJsonSchema.parse({
    run_id: input.plan.run_id,
    draw: input.draw,
    computed_at: input.computedAt,
    label_run: labelRun,
    calls: {
      label_a: callsOf(la),
      label_b: callsOf(lb),
      issue_screen: callsOf(input.screenFindings),
    },
    batches,
    cache_hit_rate_bp: hitRate,
    label_cache: labelCacheFor(hitRate),
    label_p95: {
      input: dist(labelCalls.map(inputOf))?.p95 ?? null,
      output: dist(labelCalls.map((f) => f.usage.output_tokens))?.p95 ?? null,
    },
    grounding: {
      quotes_returned: grounded + dropped,
      quotes_grounded: grounded,
      rate_bp: bp(grounded, grounded + dropped),
    },
    two_pass_agreement: {
      measures_with_direction: withDirection,
      agreeing,
      rate_bp: bp(agreeing, withDirection),
    },
    screen: {
      measures_in: washington.length,
      keyword_hits: keywordHits,
      model_additions: modelAdditions,
      dropped: screenDropped,
      removed_bp: removed,
      decision: screenDecisionFor(removed),
    },
    token_counts: {
      fixed_block: input.tokenCounts?.fixed_block ?? null,
      texts:
        counted === null || ratio === null
          ? null
          : {
              n: counted.n,
              median_counted: counted.median,
              p95_counted: counted.p95,
              median_ratio_bp: ratio.median,
            },
    },
  });
}
