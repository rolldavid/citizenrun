// A successful fetch is not a successful attribution. Only credit the publisher's identical
// office, person and source observation, with a complete supported roster in the full edition.
import { IsoDateSchema, RefIdSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../../lib/runner.ts';
import { ATTEMPTS_FILE, AttemptSchema } from './attempts.ts';
import type { Attempt } from './attempts.ts';
import type { Outcome } from './learning.ts';

export type Observation = {
  seats?: number;
  unit: string;
  district: string | null;
  type: string;
  hits: number;
  due: string | null;
  page: boolean;
};

export const observationSchema = z.strictObject({
  unit: SourceKeySchema,
  district: SourceKeySchema.nullable(),
  type: RefIdSchema,
  method: z.enum(['state-directory', 'district-roster', 'body-page', 'roster-page']),
  field: z.enum(['bodyPage', 'contact']).optional(),
  date: IsoDateSchema,
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  rejected: z.boolean(),
});
export type Receipt = z.infer<typeof observationSchema>;

export async function collectAttempts(bucket: DataBucket, state: string) {
  const meta = await readStageMeta(bucket, 's09-local', state);
  const part = meta?.files.find((f) => f.name === ATTEMPTS_FILE);
  if (!meta || !part) return [];
  if (!meta.checks.every((c) => c.passed)) throw Error('Incomplete local checks');
  const rows: Attempt[] = [];
  for await (const row of readStageRows(bucket, 's09-local', state, ATTEMPTS_FILE, AttemptSchema))
    rows.push(row);
  const next = await readStageMeta(bucket, 's09-local', state);
  if (
    next?.run_id !== meta.run_id ||
    rows.length !== part.rows ||
    next.files.find((f) => f.name === ATTEMPTS_FILE)?.sha256 !== part.sha256
  )
    throw Error('Collection observations changed');
  return rows;
}

export function reconcile(
  previous: readonly Receipt[],
  attempts: readonly Attempt[],
  offices: ReadonlyMap<string, Observation>,
  proofs: ReadonlySet<string>,
  day: string,
  rosterBit: number,
) {
  const rows = new Map<string, Receipt>();
  const cutoff = new Date(Date.parse(day) - 90 * 86400000).toISOString().slice(0, 10);
  const insert = (r: Receipt) => {
    if (r.date < cutoff || r.date > day) return;
    const old = rows.get(r.digest);
    // A replay cannot manufacture a second attempt. A conflicting disposition needs review.
    if (
      old &&
      (old.rejected !== r.rejected ||
        old.method !== r.method ||
        old.field !== r.field ||
        old.unit !== r.unit ||
        old.district !== r.district ||
        old.type !== r.type ||
        old.date !== r.date)
    )
      throw Error('Conflicting method evidence');
    rows.set(r.digest, r);
  };
  for (const r of previous) insert(r);
  const pending = new Set<string>();
  const seen = new Map<string, string>();
  for (const attempt of attempts) {
    const office = offices.get(attempt.office);
    const date = attempt.checked.slice(0, 10);
    if (!office || date < cutoff || date > day) continue;
    const signature = JSON.stringify([
      attempt.office,
      attempt.checked,
      attempt.field,
      attempt.method,
      attempt.rejected,
    ]);
    const earlier = seen.get(attempt.digest);
    const prior = rows.get(attempt.digest);
    if (
      (earlier && earlier !== signature) ||
      (prior &&
        (prior.method !== attempt.method ||
          prior.field !== attempt.field ||
          prior.rejected !== attempt.rejected))
    )
      throw Error('Conflicting method evidence');
    seen.set(attempt.digest, signature);
    if (attempt.rejected && (attempt.field || proofs.has(attempt.digest)))
      throw Error('Conflicting publication evidence');
    if (
      !attempt.rejected &&
      ((!attempt.field && !(office.hits & rosterBit)) || !proofs.has(attempt.digest))
    ) {
      if (!rows.has(attempt.digest)) pending.add(attempt.digest);
      continue;
    }
    insert({
      date,
      digest: attempt.digest,
      rejected: attempt.rejected,
      method: attempt.method,
      ...(attempt.field ? { field: attempt.field } : {}),
      unit: office.unit,
      type: office.type,
      district: office.district,
    });
  }
  return {
    receipts: [...rows.values()].sort((a, b) => a.digest.localeCompare(b.digest)),
    pending: pending.size,
  };
}

// Collapse the same day's observations at their exact scope before ranking. A stage rejection
// is evidence about placement, not about whether a real person holds a public office.
export function outcomes(state: string, receipts: readonly Receipt[]): Outcome[] {
  const map = new Map<string, Outcome>();
  for (const {
    date,
    method,
    type,
    unit,
    district,
    rejected,
    field = 'sourcedRoster',
  } of receipts) {
    const key = JSON.stringify([date, method, type, unit, district, field]);
    const row = map.get(key) ?? {
      edition: date,
      state,
      type,
      unit,
      district,
      field,
      method,
      attempted: 0,
      rejected: 0,
      verified: 0,
      cost: 0,
    };
    row.attempted++;
    if (rejected) row.rejected++;
    else row.verified++;
    map.set(key, row);
  }
  return [...map.values()];
}
