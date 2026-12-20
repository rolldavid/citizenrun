// The month's Corpus Law calls (D-1005, D-981): the API grants the key a monthly quota that the
// other clients of the same key share, so the pipeline stops at CORPUS_LAW_MONTHLY_CAP. A call is counted
// before it is sent, so a run that ends mid-call never undercounts. Corpus Law's host belongs to
// one collect shard, so one process at a time writes the month's file.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../bucket.ts';
import type { DataBucket } from '../../bucket.ts';

export const CorpusLawLedgerSchema = z.strictObject({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  calls: z.number().int().min(0),
  updated_at: IsoInstantSchema,
});
export type CorpusLawLedger = z.infer<typeof CorpusLawLedgerSchema>;

/** The UTC month of an instant, `YYYY-MM`. */
export function ledgerMonth(at: Date): string {
  return at.toISOString().slice(0, 7);
}

/** The month's ledger; a month with no file has made no call. */
export async function readCorpusLawLedger(
  bucket: DataBucket,
  month: string,
): Promise<CorpusLawLedger | null> {
  return bucket.getJson(bucketKeys.corpusLawLedger(month), CorpusLawLedgerSchema);
}

// A shared provider quota can run out before this project's internal cap. Keep this
// observation separate from the billing ledger and expire it after a day or UTC month end.
const PauseSchema = z.strictObject({ exhausted_at: IsoInstantSchema });
const PAUSE_MS = 24 * 60 * 60 * 1000;

export async function noteCorpusExhaustion(bucket: DataBucket, at: Date): Promise<void> {
  await bucket.putJson(
    bucketKeys.corpusLawPause(ledgerMonth(at)),
    { exhausted_at: at.toISOString() },
    PauseSchema,
  );
}

export async function corpusPaused(bucket: DataBucket, at: Date): Promise<boolean> {
  const pause = await bucket.getJson(bucketKeys.corpusLawPause(ledgerMonth(at)), PauseSchema);
  if (!pause) return false;
  const elapsed = at.getTime() - Date.parse(pause.exhausted_at);
  return elapsed >= 0 && elapsed < PAUSE_MS;
}

export async function corpusUnavailable(
  bucket: DataBucket,
  at: Date,
  cap: number,
): Promise<boolean> {
  const ledger = await readCorpusLawLedger(bucket, ledgerMonth(at));
  return (ledger?.calls ?? 0) >= cap || corpusPaused(bucket, at);
}

export type Reservation =
  | { readonly allowed: true; readonly month: string; readonly calls: number }
  | {
      readonly allowed: false;
      readonly month: string;
      readonly calls: number;
      readonly cap: number;
    };

/**
 * Counts one call in the month of `at`, or refuses it when the month has reached `cap`. The count
 * includes the call it allows.
 */
export async function reserveCorpusLawCall(
  bucket: DataBucket,
  opts: { readonly at: Date; readonly cap: number },
): Promise<Reservation> {
  const month = ledgerMonth(opts.at);
  const ledger = await readCorpusLawLedger(bucket, month);
  const calls = ledger?.calls ?? 0;
  if (calls >= opts.cap) {
    return { allowed: false, month, calls, cap: opts.cap };
  }
  const next: CorpusLawLedger = {
    month,
    calls: calls + 1,
    updated_at: opts.at.toISOString(),
  };
  await bucket.putJson(bucketKeys.corpusLawLedger(month), next, CorpusLawLedgerSchema);
  return { allowed: true, month, calls: next.calls };
}
