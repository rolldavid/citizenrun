// A short-lived order for existing governing-body candidates. No sites or permissions.
import { BundlePointerSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BodyUnitKeySchema } from '../../crawl/registry-schema.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { PrioritySchema } from '../office-priority.ts';
import { bit } from './engine.ts';
import type { Observation } from './feedback.ts';

// Only member offices targeted by bodyOfficeTypeIds can receive the two page facts.
const types = new Set([
  'county-commission',
  'city-council',
  'township-board',
  'school-board',
  'community-college-board',
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'soil-water-conservation-board',
  'special-district-other',
]);
const limit = 2000;
const DiscoverySchema = PrioritySchema.extend({
  units: z
    .array(BodyUnitKeySchema)
    .max(limit)
    .refine((keys) => new Set(keys).size === keys.length),
});

export function isBodyTarget({
  unit,
  type,
  hits,
}: Pick<Observation, 'unit' | 'type' | 'hits'>): boolean {
  return (
    Boolean(hits & bit('nonPlaceholder')) &&
    types.has(type) &&
    BodyUnitKeySchema.safeParse(unit).success
  );
}

export function discoveryUnits(
  offices: ReadonlyMap<string, Observation>,
  scores: ReadonlyMap<string, number>,
  oldest: ReadonlyMap<string, string> = new Map(),
  cooledUnits: ReadonlySet<string> = new Set(),
): string[] {
  const gaps = new Map<string, { due: string; missing: number; score: number }>();
  for (const { unit, type, due, hits } of offices.values()) {
    const missing = Number(!(hits & bit('bodyPage'))) + Number(!(hits & bit('contact')));
    if (!missing || !isBodyTarget({ unit, type, hits })) continue;
    const gap = gaps.get(unit) ?? {
      due: '9999-12-31',
      missing: 0,
      score: Math.max(0, scores.get(unit) ?? 0),
    };
    if (due && due < gap.due) gap.due = due;
    gap.missing += missing;
    gaps.set(unit, gap);
  }
  return [...gaps]
    .sort(
      ([a, x], [b, y]) =>
        x.due.localeCompare(y.due) ||
        Number(cooledUnits.has(a)) - Number(cooledUnits.has(b)) ||
        (oldest.get(a) ?? '9999-12-31').localeCompare(oldest.get(b) ?? '9999-12-31') ||
        y.score - x.score ||
        y.missing - x.missing ||
        a.localeCompare(b),
    )
    .slice(0, limit)
    .map(([unit]) => unit);
}

function discoveryKey(state: string): string {
  if (!PIPELINE_STATES.some((s) => s.code === state)) throw Error('Unknown discovery state');
  return 'reports/collection/v1/discovery/' + state + '.json';
}

export async function publishDiscovery(
  bucket: DataBucket,
  state: string,
  version: string,
  day: string,
  units: string[],
): Promise<void> {
  await bucket.putJson(discoveryKey(state), { version, asOf: day, state, units }, DiscoverySchema);
}

export async function readDiscovery(
  bucket: DataBucket,
  state: string,
  today: string,
): Promise<Map<string, number>> {
  try {
    const data = await bucket.readIndexFile(discoveryKey(state), DiscoverySchema);
    if (
      !data ||
      data.state !== state ||
      data.asOf > today ||
      Date.parse(today) - Date.parse(data.asOf) > 2 * 86400000
    )
      return new Map();
    const pointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
    if (pointer?.version === data.version) return new Map(data.units.map((unit, i) => [unit, i]));
  } catch {
    // Discovery can proceed in its original order when a report is unavailable.
  }
  return new Map();
}
