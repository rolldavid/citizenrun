import { AiLabelsTotalSchema } from '@citizenrun/shared';
import type { JobContext } from '../../context.ts';
import { ObjectTooLargeError, getObjectBytes } from '../../lib/bucket-ops.ts';
import { isMissingObject } from '../bundle/io.ts';
import { INDEX_FILE_MAX_BYTES } from '../bundle/poll.ts';

// J-ai.ledger-sync step 3 (OPS-alert-labels-spend; D-590 item 3): the labels line's month to date
// against its cap, from the file the pipeline writes beside its month total. It writes no counter.

// Once in 30 days (D-590 item 3).
const LABELS_ALERT_SECONDS = 2_592_000; // J-ops.alert throttle: cost:labels

/** `ai-ledger/<yyyy-mm>/labels-total.json` for the UTC month of `now`. */
export function labelsTotalKey(now: Date): string {
  return `ai-ledger/${now.toISOString().slice(0, 7)}/labels-total.json`;
}

/** What step 3 found: no file, a file that did not parse, under 80% of the cap, or an alert sent. */
export type LabelsSpendOutcome = 'missing' | 'invalid' | 'under' | 'alerted';

/**
 * Step 3 of J-ai.ledger-sync: when this UTC month's labels-total.json parses and its settled amount
 * is at least 80% of its cap (compared in integers), enqueues `ops.alert` `cost_projection` with
 * the line `labels` under the throttle key `cost:labels`. A missing file does nothing; one that
 * does not parse is logged as `index_file.invalid` with its key only.
 */
export async function checkLabelsSpend(ctx: JobContext): Promise<LabelsSpendOutcome> {
  const key = labelsTotalKey(ctx.now());
  let bytes: Uint8Array;
  try {
    bytes = await getObjectBytes(ctx.storage.data, key, INDEX_FILE_MAX_BYTES, ctx.signal);
  } catch (error) {
    if (isMissingObject(error)) {
      return 'missing';
    }
    if (!(error instanceof ObjectTooLargeError)) {
      throw error;
    }
    bytes = new Uint8Array(0);
  }
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    parsed = null;
  }
  const total = AiLabelsTotalSchema.safeParse(parsed);
  if (!total.success) {
    ctx.log.warn('index_file.invalid', { objectKey: key });
    return 'invalid';
  }
  const settled = total.data.settled_micro_usd;
  const cap = total.data.cap_micro_usd;
  if (settled * 10 < cap * 8) {
    return 'under';
  }
  // A throttled send returns null; that is success.
  await ctx.enqueue(
    'ops.alert',
    {
      kind: 'cost_projection',
      values: { line: 'labels', value: settled, projected: settled, threshold: cap },
    },
    { throttle: { seconds: LABELS_ALERT_SECONDS, key: 'cost:labels' } },
  );
  return 'alerted';
}
