import { monthPeriod } from '@citizenrun/db';
import { AiMonthTotalSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes, listKeys, putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { isMissingObject } from '../bundle/io.ts';
import { INDEX_FILE_MAX_BYTES } from '../bundle/poll.ts';
import type { JobDefinition } from '../types.ts';
import { checkLabelsSpend } from './labels-spend.ts';

// J-ai.ledger-sync (D-283, D-460): the worker's month-to-date AI spend goes to the `data` bucket
// hourly, so one number covers both consumers, and the pipeline's settled month total goes into
// the `ai.pipeline.month` counter, set rather than added, for admin metrics.

/** The largest pipeline run file read; one run's entries are far smaller. */
const RUN_FILE_MAX_BYTES = 4 * 1024 * 1024;

// A pipeline run file: only the entry kinds and amounts are read (PIPE-ai-ledger).
const RunFileSchema = z
  .object({
    entries: z.array(
      z.object({ kind: z.enum(['reserve', 'settle']), micro_usd: z.number().int().min(0) }).loose(),
    ),
  })
  .loose();

/** `ai-ledger/<yyyy-mm>/`, the month's folder of the ledger in the `data` bucket. */
export function ledgerPrefix(now: Date): string {
  return `ai-ledger/${now.toISOString().slice(0, 7)}/`;
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

// The bytes of `key`, or null when it does not exist; an object past `maxBytes` reads as empty.
async function readObject(
  ctx: JobContext,
  key: string,
  maxBytes: number,
): Promise<Uint8Array | null> {
  try {
    return await getObjectBytes(ctx.storage.data, key, maxBytes, ctx.signal);
  } catch (error) {
    if (isMissingObject(error)) {
      return null;
    }
    if (error instanceof ObjectTooLargeError) {
      return new Uint8Array(0);
    }
    throw error;
  }
}

// Step 1: this month's settled cost and open reservations. index: ai_spend_month
async function writeWorkerTotal(ctx: JobContext, now: Date): Promise<void> {
  const [sums] = await ctx.db.execute<{ settled: string | number; reserved: string | number }>(
    sql`select
          coalesce(sum(cost_micro_usd) filter (where settled_at is not null), 0)::bigint as settled,
          coalesce(sum(reserved_micro_usd) filter (where settled_at is null), 0)::bigint as reserved
        from ai_spend where month = ${monthPeriod(now)}::date`,
    'objects',
  );
  const total = AiMonthTotalSchema.parse({
    month: now.toISOString().slice(0, 7),
    settled_micro_usd: Number(sums?.settled ?? 0),
    reserved_micro_usd: Number(sums?.reserved ?? 0),
    updated_at: now.toISOString(),
  });
  await putObject(
    ctx.storage.data,
    `${ledgerPrefix(now)}worker.json`,
    new TextEncoder().encode(JSON.stringify(total)),
    { contentType: 'application/json' },
    ctx.signal,
  );
}

// Step 2: the pipeline's settled month total, from its total file when that parses, else the sum
// of the `settle` entries of the month's run files.
async function pipelineTotal(
  ctx: JobContext,
  now: Date,
): Promise<{ total: number; source: 'total' | 'runs'; skipped: number }> {
  const prefix = ledgerPrefix(now);
  const totalKey = `${prefix}pipeline-total.json`;
  const bytes = await readObject(ctx, totalKey, INDEX_FILE_MAX_BYTES);
  if (bytes !== null) {
    const parsed = AiMonthTotalSchema.safeParse(parseJson(bytes));
    if (parsed.success) {
      return { total: parsed.data.settled_micro_usd, source: 'total', skipped: 0 };
    }
    ctx.log.warn('index_file.invalid', { objectKey: totalKey });
  }
  let total = 0;
  let skipped = 0;
  for await (const item of listKeys(ctx.storage.data, `${prefix}pipeline/`, ctx.signal)) {
    const run = await readObject(ctx, item.key, RUN_FILE_MAX_BYTES);
    const parsed = run === null ? null : RunFileSchema.safeParse(parseJson(run));
    if (parsed?.success !== true) {
      skipped += 1;
      continue;
    }
    for (const entry of parsed.data.entries) {
      if (entry.kind === 'settle') {
        total += entry.micro_usd;
      }
    }
  }
  return { total, source: 'runs', skipped };
}

/**
 * J-ai.ledger-sync: step 1 overwrites `ai-ledger/<yyyy-mm>/worker.json`; step 2 sets the
 * `ai.pipeline.month` counter of the month to the pipeline's settled total; step 3 checks the
 * labels line against its cap. Logs amounts and counts only.
 */
export const aiLedgerSyncJob: JobDefinition<'ai.ledger-sync'> = {
  name: 'ai.ledger-sync',
  queue: QUEUE_OPTIONS['ai.ledger-sync'].queue,
  work: QUEUE_OPTIONS['ai.ledger-sync'].work,
  async handle(_payload, ctx) {
    const now = ctx.now();
    await writeWorkerTotal(ctx, now);
    const pipeline = await pipelineTotal(ctx, now);
    await ctx.db.execute(
      sql`insert into usage_counters (name, period, count)
          values ('ai.pipeline.month', ${monthPeriod(now)}::date, ${pipeline.total})
          on conflict (name, period) do update set count = excluded.count`,
    );
    const labels = await checkLabelsSpend(ctx);
    ctx.log.info('ai.ledger_sync.done', {
      pipelineMicroUsd: pipeline.total,
      source: pipeline.source,
      skippedRunFiles: pipeline.skipped,
      labels,
    });
  },
};
