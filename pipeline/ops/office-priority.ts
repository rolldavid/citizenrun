// A short-lived hint for the next scheduled crawl. Never a new URL, fetch permission or fact.
import { IsoDateSchema, SourceKeySchema } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import { PIPELINE_STATES } from '../lib/states.ts';

export const PrioritySchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/),
  asOf: IsoDateSchema,
  state: z.string().regex(/^[A-Z]{2}$/),
  units: z.array(SourceKeySchema).max(2000),
});
export function priorityKey(state: string): string {
  if (!PIPELINE_STATES.some((s) => s.code === state)) throw new Error('Unknown priority scope');
  return 'reports/office-priority/' + state + '.json';
}

export async function readPriorities(
  bucket: DataBucket,
  state: string,
  today: string,
): Promise<Map<string, number>> {
  const data = await bucket.readIndexFile(priorityKey(state), PrioritySchema);
  if (
    !data ||
    data.state !== state ||
    data.asOf > today ||
    Date.parse(today) - Date.parse(data.asOf) > 2 * 86400000
  )
    return new Map();
  return new Map(data.units.map((unit, i) => [unit, i]));
}

// Give the first slot of each pair to a priority unit. The other slot keeps the original
// population order, so a repeatedly inaccessible site cannot starve every smaller body.
export function prioritizeBodies<T extends { readonly unit_key: string }>(
  ordered: readonly T[],
  ranks: ReadonlyMap<string, number>,
): readonly T[] {
  if (!ranks.size) return ordered;
  const urgent = ordered
    .filter((x) => ranks.has(x.unit_key))
    .sort((a, b) => (ranks.get(a.unit_key) ?? 0) - (ranks.get(b.unit_key) ?? 0));
  const remaining = ordered.filter((x) => !ranks.has(x.unit_key));
  const out: T[] = [];
  for (let i = 0; i < Math.max(urgent.length, remaining.length); i++) {
    const a = urgent[i],
      b = remaining[i];
    if (a) out.push(a);
    if (b) out.push(b);
  }
  return out;
}
