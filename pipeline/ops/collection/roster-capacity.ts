// The extraction can find several names on an office with one placeholder seat.
// This file carries the size of the mismatch and its original dates, never the names,
// contacts, page locations or an inferred number of seats.
import { IsoInstantSchema, RefIdSchema, SlugSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { HolderRow } from '../../extract/stage6-files.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import type { Observation } from './feedback.ts';
import type { Scope } from './learning.ts';
import { playbook } from './playbook.ts';

export const CAPACITY_FILE = 'roster_capacity';
export const CapacitySchema = z
  .strictObject({
    office: SlugSchema,
    type: RefIdSchema,
    unit: SourceKeySchema,
    district: SourceKeySchema,
    seats: z.int().min(1).max(1000),
    listed: z.int().min(2),
    pages: z.int().positive(),
    labels: z.int().nonnegative(),
    oldest: IsoInstantSchema,
    newest: IsoInstantSchema,
  })
  .refine(
    (r) =>
      r.listed > r.seats &&
      r.pages <= r.listed &&
      r.labels <= r.listed &&
      Date.parse(r.oldest) <= Date.parse(r.newest),
    'Invalid roster discrepancy',
  );
export type CapacityCheck = z.infer<typeof CapacitySchema>;

export function capacityCheck(
  ref: OfficeRefRow,
  byName: ReadonlyMap<string, HolderRow>,
): CapacityCheck {
  const urls = new Set<string>(),
    labels = new Set<string>();
  let oldest = Infinity,
    newest = -Infinity;
  for (const row of byName.values()) {
    urls.add(row.url);
    if (row.seat_label) labels.add(row.seat_label);
    const when = Date.parse(row.checked_at);
    oldest = Math.min(oldest, when);
    newest = Math.max(newest, when);
  }
  return CapacitySchema.parse({
    office: ref.slug,
    type: ref.office_type_id,
    unit: ref.jurisdiction_key,
    district: ref.district_key,
    seats: ref.seats,
    listed: byName.size,
    pages: urls.size,
    labels: labels.size,
    oldest: new Date(oldest).toISOString(),
    newest: new Date(newest).toISOString(),
  });
}

// A rerun, renamed office, new district or changed seat model cannot renew an old
// discrepancy. Require every contributing date to fall within the receipt window.
export function pendingCapacity(
  rows: readonly CapacityCheck[],
  inventory: ReadonlyMap<string, Observation>,
  day: string,
  fullRoster: number,
) {
  const pending = new Map<string, CapacityCheck>(),
    seen = new Set<string>();
  const first = Date.parse(day) - 90 * 86400000;
  for (const r of rows) {
    if (seen.has(r.office)) {
      pending.delete(r.office);
      continue;
    }
    seen.add(r.office);
    const o = inventory.get(r.office);
    if (
      !o ||
      o.hits & fullRoster ||
      o.type !== r.type ||
      o.unit !== r.unit ||
      o.district !== r.district ||
      o.seats !== r.seats ||
      Date.parse(r.oldest) < first ||
      Date.parse(r.newest) >= Date.parse(day) + 86400000
    )
      continue;
    pending.set(r.office, r);
  }
  return pending;
}

// Verify the legal composition and electoral geography before retrying names.
// Never let learning from a neighboring office move the failed page ahead of these checks.
export function capacityRoute(scope: Scope, check: CapacityCheck | undefined) {
  if (
    !check ||
    scope.office !== check.office ||
    scope.unit !== check.unit ||
    scope.district !== check.district ||
    scope.seats !== check.seats ||
    scope.type !== check.type ||
    !['sourcedRoster', 'sized', 'headcountAgrees', 'nonPlaceholder'].includes(scope.field)
  )
    return null;
  const inventory = playbook({ ...scope, field: 'sized' });
  const roster = playbook({ ...scope, field: 'sourcedRoster' });
  const hasLabels = check.labels > 1;
  const first = hasLabels
    ? ['district-map', 'seat-register']
    : ['contest-inventory', 'seat-register', 'charter'];
  return {
    rule: hasLabels
      ? 'review-district-seats'
      : check.pages > 1
        ? 'reconcile-roster-pages'
        : 'verify-body-composition',
    methods: [...new Set([...first, ...inventory.methods, ...roster.methods])],
    refreshDays: 1,
  };
}
