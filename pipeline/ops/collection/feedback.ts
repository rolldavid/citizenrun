// A successful fetch is not a successful attribution. Only credit the publisher's identical
// office, person and source observation, with a complete supported roster in the full edition.
import { IsoDateSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../../lib/runner.ts';
import {
  ATTEMPTS_FILE,
  AttemptFieldSchema,
  AttemptMethodSchema,
  AttemptOutcomeSchema,
  AttemptSchema,
} from './attempts.ts';
import type { Attempt } from './attempts.ts';
import { parseLocalFailureCounts } from './gap-diagnostics.ts';
import type { Outcome } from './learning.ts';
import { CAPACITY_FILE, CapacitySchema } from './roster-capacity.ts';
import type { CapacityCheck } from './roster-capacity.ts';

import type { Evidence } from './refresh.ts';

export type Observation = {
  /** Current publication digests only. Absent unless the entire field is supported. */
  evidence?: Evidence;
  /** Missing direct proof on unambiguous seats, for ordering only. */
  missingEvidence?: number;
  seats?: number;
  unit: string;
  district: string | null;
  type: string;
  hits: number;
  due: string | null;
  page: boolean;
};

export const observationSchema = z
  .strictObject({
    office: SlugSchema.optional(),
    seats: z.int().min(1).max(1000).optional(),
    unit: SourceKeySchema,
    district: SourceKeySchema.nullable(),
    type: RefIdSchema,
    method: AttemptMethodSchema,
    field: AttemptFieldSchema.optional(),
    date: IsoDateSchema,
    digest: z.string().regex(/^[0-9a-f]{64}$/),
    rejected: z.boolean(),
    outcome: AttemptOutcomeSchema.optional(),
    cost: z.number().min(0).optional(),
  })
  .refine((r) => r.seats === undefined || r.office !== undefined, 'Seat count requires an office')
  .refine(
    (r) => r.outcome === undefined || (r.outcome === 'rejected') === r.rejected,
    'Receipt outcome must agree with rejected flag',
  );
export type Receipt = z.infer<typeof observationSchema>;

// These four receipt methods originate in the roster readers, independently of the
// Wikidata listing. Keep its failure visible. Require the entire independent path and
// reject duplicate or additional failed checks, including on the second metadata read.
export function attemptChecks(checks: readonly { name: string; passed: boolean }[]) {
  const failed = checks.filter((c) => !c.passed);
  if (!failed.length && checks.length) return 'complete';
  if (
    failed.length === 1 &&
    (failed[0]?.name === 'wikidata' ||
      (failed[0]?.name === 'wikidata_history' &&
        checks.some((c) => c.name === 'wikidata' && c.passed))) &&
    new Set(checks.map((c) => c.name)).size === checks.length &&
    ['local', 'judges', 'directories', 'rosters', 'photos', 'member_types'].every((name) =>
      checks.some((c) => c.name === name && c.passed),
    )
  )
    return failed[0].name === 'wikidata' ? 'without-wikidata' : 'without-history';
  throw Error('Incomplete local checks');
}

export async function collectAttempts(bucket: DataBucket, state: string) {
  const meta = await readStageMeta(bucket, 's09-local', state);
  const localDiagnostics = meta ? parseLocalFailureCounts(meta.checks) : {};
  const part = meta?.files.find((f) => f.name === ATTEMPTS_FILE);
  const capacity: CapacityCheck[] = [];
  if (!meta || !part) return { rows: [], withoutWikidata: false, capacity, localDiagnostics };
  const source = attemptChecks(meta.checks);
  const rows: Attempt[] = [];
  for await (const row of readStageRows(bucket, 's09-local', state, ATTEMPTS_FILE, AttemptSchema))
    rows.push(row);
  const review = meta.files.find((f) => f.name === CAPACITY_FILE);
  if (review)
    for await (const r of readStageRows(bucket, 's09-local', state, CAPACITY_FILE, CapacitySchema))
      capacity.push(r);
  const next = await readStageMeta(bucket, 's09-local', state);
  if (
    next?.run_id !== meta.run_id ||
    attemptChecks(next.checks) !== source ||
    rows.length !== part.rows ||
    capacity.length !== (review?.rows ?? 0) ||
    next.files.find((f) => f.name === CAPACITY_FILE)?.sha256 !== review?.sha256 ||
    next.files.find((f) => f.name === ATTEMPTS_FILE)?.sha256 !== part.sha256
  )
    throw Error('Collection observations changed');
  return { rows, withoutWikidata: source === 'without-wikidata', capacity, localDiagnostics };
}

// A digest can appear in several exports. Preserve its original scope, including
// legacy receipts which cannot establish an exact office or the seat count then in force.
function effectiveOutcome(r: Pick<Receipt, 'rejected' | 'outcome'>) {
  return r.outcome ?? (r.rejected ? 'rejected' : 'verified');
}

function remember(rows: Map<string, Receipt>, r: Receipt) {
  const old = rows.get(r.digest);
  if (!old) {
    rows.set(r.digest, r);
    return;
  }
  if (
    old.rejected !== r.rejected ||
    effectiveOutcome(old) !== effectiveOutcome(r) ||
    (old.cost ?? 0) !== (r.cost ?? 0) ||
    old.method !== r.method ||
    old.field !== r.field ||
    old.unit !== r.unit ||
    old.district !== r.district ||
    old.type !== r.type ||
    old.date !== r.date ||
    (old.office !== undefined &&
      r.office !== undefined &&
      (old.office !== r.office || old.seats !== r.seats))
  )
    throw Error('Conflicting method evidence');
  if (r.office === undefined) rows.set(r.digest, r);
}

// A local capacity rejection and a publication can arrive in either order. Exclude
// both sides of a disputed placement from learning until the inputs agree. The raw
// stage and full publication remain unchanged. Malformed field receipts still fail.
export function quarantinePlacements(
  previous: readonly Receipt[],
  attempts: readonly Attempt[],
  proofs: ReadonlySet<string>,
) {
  const disputed = new Set<string>();
  const verdicts = new Map<string, boolean>();
  for (const items of [previous, attempts]) {
    for (const entry of items) {
      if (entry.field) continue;
      const old = verdicts.get(entry.digest);
      if (
        (entry.rejected && proofs.has(entry.digest)) ||
        (old !== undefined && old !== entry.rejected)
      )
        disputed.add(entry.digest);
      verdicts.set(entry.digest, entry.rejected);
    }
  }
  const keep = (item: Receipt | Attempt) => !disputed.has(item.digest) || item.field !== undefined;
  return {
    previous: previous.filter(keep),
    attempts: attempts.filter(keep),
    disputed: disputed.size,
  };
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
    remember(rows, r);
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
      attempt.outcome,
      attempt.cost,
    ]);
    const earlier = seen.get(attempt.digest);
    const prior = rows.get(attempt.digest);
    if (
      (earlier && earlier !== signature) ||
      (prior &&
        ((prior.office !== undefined && prior.office !== attempt.office) ||
          prior.date !== date ||
          prior.method !== attempt.method ||
          prior.field !== attempt.field ||
          prior.rejected !== attempt.rejected ||
          effectiveOutcome(prior) !== effectiveOutcome(attempt) ||
          (prior.cost ?? 0) !== (attempt.cost ?? 0)))
    )
      throw Error('Conflicting method evidence');
    seen.set(attempt.digest, signature);
    if (attempt.rejected && (attempt.field || proofs.has(attempt.digest)))
      throw Error('Conflicting publication evidence');
    const isZeroYield = attempt.outcome === 'zero_yield';
    if (isZeroYield && proofs.has(attempt.digest)) throw Error('Conflicting publication evidence');
    if (
      !attempt.rejected &&
      !isZeroYield &&
      ((!attempt.field && !(office.hits & rosterBit)) || !proofs.has(attempt.digest))
    ) {
      if (!rows.has(attempt.digest)) pending.add(attempt.digest);
      continue;
    }
    // Re-observing a digest after a capacity change cannot date it to the new office.
    const seats = prior ? prior.seats : office.seats;
    insert({
      office: attempt.office,
      ...(seats !== undefined ? { seats } : {}),
      date,
      digest: attempt.digest,
      rejected: attempt.rejected,
      ...(attempt.outcome !== undefined ? { outcome: attempt.outcome } : {}),
      ...(attempt.cost !== undefined ? { cost: attempt.cost } : {}),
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
  const unique = new Map<string, Receipt>();
  for (const r of receipts) remember(unique, r);
  for (const {
    office,
    seats,
    date,
    method,
    type,
    unit,
    district,
    rejected,
    outcome,
    cost = 0,
    field = 'sourcedRoster',
  } of unique.values()) {
    const key = JSON.stringify([date, method, type, unit, district, field, office, seats]);
    const row = map.get(key) ?? {
      edition: date,
      ...(office !== undefined ? { office } : {}),
      ...(seats !== undefined ? { seats } : {}),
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
    const resolved = outcome ?? (rejected ? 'rejected' : 'verified');
    if (resolved === 'rejected') row.rejected++;
    else if (resolved === 'verified') row.verified++;
    row.cost += cost;
    map.set(key, row);
  }
  return [...map.values()];
}
