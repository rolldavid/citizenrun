// Weekly blind audit sampler CLI. Draws a reproducible stratified sample from local NDJSON
// frame files via `sample.ts`, writes a blind review queue (no current field values shown so
// independent reviewers cannot anchor on stored data), and scores any completed review verdicts
// with 95% Wilson confidence intervals. Local files only: no network, database, or bucket I/O.
//
//   tsx pipeline/ops/office-coverage/discovery/sample-cli.ts --frame <file.ndjson> --out <dir>
//     --seed <YYYY-MM|YYYY-Www> [--per-stratum <n>] [--limit <n>] [--regression <file>]
//     [--reviews <file.ndjson>]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { parseNdjson } from './cli.ts';
import { drawSample, precision } from './sample.ts';
import type { FrameUnit, ReviewVerdict, Sample, SamplePick } from './sample.ts';
import { ELECTORATES } from './schema.ts';

export const WEEKLY_SAMPLE_DEFAULT_LIMIT = 100;
export const STATE_PROOF_TARGET_N = 361;
export const STATE_PROOF_MAX_FAILURES = 11;

export const FrameUnitSchema = z.strictObject({
  key: z.string().min(1),
  state: z.string().regex(/^[A-Z]{2}$/u),
  kind: z.string().min(1),
  population: z.number().nonnegative().nullable(),
  areaSqKm: z.number().nonnegative().nullable(),
  electorate: z.enum(ELECTORATES),
  placed: z.boolean(),
});

export const ReviewRowSchema = z.strictObject({
  key: z.string().min(1),
  verdict: z.enum(['confirmed', 'wrong_mapping', 'missed_seat', 'wrong_eligibility']),
});

export type SampleCliArgs = {
  readonly frame: string;
  readonly out: string;
  readonly seed: string;
  readonly perStratum: number;
  readonly limit: number | null;
  readonly regression: string | null;
  readonly reviews: string | null;
};

export class SampleCliError extends Error {
  override readonly name = 'SampleCliError';
}

export function parseSampleCliArgs(argv: readonly string[]): SampleCliArgs {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      frame: { type: 'string' },
      out: { type: 'string' },
      seed: { type: 'string' },
      'per-stratum': { type: 'string' },
      limit: { type: 'string' },
      regression: { type: 'string' },
      reviews: { type: 'string' },
    },
    strict: true,
    allowPositionals: false,
  });

  if (!values.frame) throw new SampleCliError('--frame is required');
  if (!values.out) throw new SampleCliError('--out is required');
  if (!values.seed || !/^[A-Za-z0-9_-]{3,40}$/u.test(values.seed)) {
    throw new SampleCliError('--seed is required (e.g. 2027-W01 or 2027-01)');
  }

  const perStratumRaw = values['per-stratum'] ?? '2';
  const perStratum = Number(perStratumRaw);
  if (!Number.isInteger(perStratum) || perStratum < 1) {
    throw new SampleCliError('--per-stratum must be a positive integer');
  }

  let limit: number | null = null;
  if (values.limit !== undefined) {
    const parsedLimit = Number(values.limit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
      throw new SampleCliError('--limit must be a positive integer');
    }
    limit = parsedLimit;
  }

  return {
    frame: values.frame,
    out: values.out,
    seed: values.seed,
    perStratum,
    limit,
    regression: values.regression ?? null,
    reviews: values.reviews ?? null,
  };
}

export type BlindQueueEntry = {
  readonly key: string;
  readonly stratum: string;
  readonly group: SamplePick['group'];
  readonly reason: SamplePick['reason'];
  readonly reviewersRequired: 2;
};

export type SampleRunOutput = {
  readonly seed: string;
  readonly frameCount: number;
  readonly drawnCount: number;
  readonly queueCount: number;
  readonly strataCount: number;
  readonly reviewsCount: number;
  readonly confirmedRate: number | null;
  readonly confirmedLow95: number | null;
  readonly meetsStateProofTarget: boolean | null;
};

/** Caps random picks to `limit` while keeping every regression key in deterministic order. */
export function selectBlindQueue(sample: Sample, limit: number | null): BlindQueueEntry[] {
  const regression = sample.picks.filter((p) => p.reason === 'regression');
  const random = sample.picks.filter((p) => p.reason === 'random');
  const chosen =
    limit === null
      ? [...regression, ...random]
      : [...regression, ...random.slice(0, Math.max(0, limit - regression.length))];
  return chosen.map((pick) => ({
    key: pick.key,
    stratum: pick.stratum,
    group: pick.group,
    reason: pick.reason,
    reviewersRequired: 2,
  }));
}

function formatRate(value: number | null): string {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

/** Runs the weekly blind audit sampler from local files and writes outputs under `args.out`. */
export async function runWeeklyAuditSample(args: SampleCliArgs): Promise<SampleRunOutput> {
  const frame: FrameUnit[] = parseNdjson(
    await readFile(args.frame, 'utf8'),
    FrameUnitSchema,
    'frame',
  );
  const regression =
    args.regression === null
      ? []
      : (await readFile(args.regression, 'utf8'))
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== '' && !line.startsWith('#'));

  const sample = drawSample(frame, {
    seed: args.seed,
    perStratum: args.perStratum,
    regression,
  });
  const queue = selectBlindQueue(sample, args.limit);

  const reviews: readonly { readonly key: string; readonly verdict: ReviewVerdict }[] =
    args.reviews === null
      ? []
      : parseNdjson(await readFile(args.reviews, 'utf8'), ReviewRowSchema, 'reviews');

  const scores = reviews.length > 0 ? precision(reviews) : null;
  const failures = reviews.length - (scores?.confirmed.count ?? 0);
  const meetsStateProofTarget =
    scores === null
      ? null
      : reviews.length >= STATE_PROOF_TARGET_N && failures <= STATE_PROOF_MAX_FAILURES;

  await mkdir(args.out, { recursive: true });
  await writeFile(join(args.out, 'sample.json'), `${JSON.stringify(sample, null, 2)}\n`, 'utf8');
  await writeFile(
    join(args.out, 'blind-queue.ndjson'),
    queue.map((entry) => JSON.stringify(entry)).join('\n') + (queue.length > 0 ? '\n' : ''),
    'utf8',
  );

  const summaryLines = [
    `# Weekly Blind Audit Sample (${args.seed})`,
    '',
    `- Frame units: ${String(sample.frame)}`,
    `- Stratified picks drawn: ${String(sample.picks.length)} across ${String(sample.strata.length)} strata`,
    `- Blind review queue size: ${String(queue.length)} (two independent reviewers, current values hidden)`,
    `- Missing regression keys: ${String(sample.regressionMissing.length)}`,
  ];
  if (scores !== null) {
    summaryLines.push(
      '',
      '## Review precision (95% Wilson score interval)',
      '',
      '| Verdict | Count | Share | 95% low | 95% high |',
      '|---|---:|---:|---:|---:|',
      ...(['confirmed', 'wrong_mapping', 'missed_seat', 'wrong_eligibility'] as const).map(
        (verdict) => {
          const p = scores[verdict];
          return `| ${verdict} | ${String(p.count)} / ${String(p.n)} | ${formatRate(p.rate)} | ${formatRate(p.low)} | ${formatRate(p.high)} |`;
        },
      ),
      '',
      `State 95%-confidence threshold (>= ${String(STATE_PROOF_TARGET_N)} reviewed, <= ${String(STATE_PROOF_MAX_FAILURES)} failures): ${meetsStateProofTarget ? 'PASSED' : 'NOT YET MET'}.`,
    );
  }
  await writeFile(join(args.out, 'summary.md'), `${summaryLines.join('\n')}\n`, 'utf8');

  return {
    seed: args.seed,
    frameCount: sample.frame,
    drawnCount: sample.picks.length,
    queueCount: queue.length,
    strataCount: sample.strata.length,
    reviewsCount: reviews.length,
    confirmedRate: scores?.confirmed.rate ?? null,
    confirmedLow95: scores?.confirmed.low ?? null,
    meetsStateProofTarget,
  };
}

async function main(): Promise<void> {
  const args = parseSampleCliArgs(process.argv.slice(2));
  const summary = await runWeeklyAuditSample(args);
  process.stdout.write(`${JSON.stringify(summary)}\n`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Weekly audit sampler failed';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  });
}
