// The P8-23 crosswalk is stage-internal. A district number alone is never
// evidence that an earlier map covers the same seat (in either direction).
import { Hex64Schema } from '@citizenrun/shared';
import { z } from 'zod';
import { readStageMeta, type RunContext } from '../../lib/runner.ts';
import { readEditionRecord } from '../../sources/dataset.ts';
import { pastDataset, planChangeFor, type PastLayer } from '../../sources/tiger-past.ts';
import { loadStageRows } from './stage-io.ts';

export const DISTRICT_HISTORY = 'district_history';
const DistrictHistorySchema = z.strictObject({
  stateFips: z.string().regex(/^\d{2}$/),
  year: z.int().min(2016).max(2100).multipleOf(2),
  layer: z.enum(['cd', 'sldl', 'sldu']),
  geometrySha256: Hex64Schema,
  dataset: z.enum(['tiger-cd-past', 'tiger-sld-past', 'ncleg-district-plans']),
  file: z.string().regex(/^[\w.-]+\.zip$/),
  pastSha256: Hex64Schema,
  matches: z.array(z.tuple([z.string(), z.string()])).max(1000),
});
export type DistrictHistory = z.infer<typeof DistrictHistorySchema>;
type Layer = { year: number; layer: PastLayer; file: string; pastSha256: string };
const slot = (r: Layer) => String(r.year) + '|' + r.layer;
function checked(rows: readonly DistrictHistory[]): void {
  const seen = new Set<string>();
  for (const row of rows) {
    const id = slot(row);
    if (seen.has(id)) throw new Error('Repeated district history layer');
    seen.add(id);
    const old = new Set<string>(),
      current = new Set<string>();
    const valid = new RegExp(
      '^' + row.stateFips + '[A-Z0-9-]{' + (row.layer === 'cd' ? '2' : '3') + '}$',
      'u',
    );
    const prefix = 'tiger:' + row.layer + ':';
    for (const [from, to] of row.matches) {
      if (
        !valid.test(from) ||
        !to.startsWith(prefix) ||
        !valid.test(to.slice(prefix.length)) ||
        old.has(from) ||
        current.has(to)
      )
        throw new Error('Ambiguous district history match');
      old.add(from);
      current.add(to);
    }
  }
}

export async function geometryDigest(ctx: RunContext, state: string): Promise<string> {
  const digest = (await readStageMeta(ctx.bucket, 's01-base', state))?.files.find(
    (f) => f.name === 'geometry',
  )?.sha256;
  if (!digest) throw new Error('Missing geometry receipt for district history');
  return digest;
}

/** Preserve a verified layer across state-only runs and partial MEDSL runs.
 * A successful computation of zero matches supersedes an older positive one.
 * A missing input receipt is a read failure, never a reason to overwrite it. */
export async function districtHistory(
  ctx: RunContext,
  state: string,
  fresh?: {
    stateFips: string;
    geometrySha256: string;
    layers: readonly Layer[];
    overlap: ReadonlyMap<string, string>;
  },
): Promise<DistrictHistory[]> {
  const previous =
    (await loadStageRows(ctx, 's07-results', state, DISTRICT_HISTORY, DistrictHistorySchema)) ?? [];
  if (!previous.length && !fresh?.layers.length) return [];
  checked(previous);
  const digest = await geometryDigest(ctx, state);
  if (fresh && fresh.geometrySha256 !== digest)
    throw new Error('Geometry changed while computing district history');
  const rows = new Map(previous.map((r) => [slot(r), r]));
  const reads = new Map<string, ReturnType<typeof readEditionRecord>>();
  const out: DistrictHistory[] = [];
  const layers = new Map<string, Layer>(rows);
  for (const layer of fresh?.layers ?? []) layers.set(slot(layer), layer);
  for (const [id, item] of layers) {
    const { year, layer, file } = item,
      old = rows.get(id);
    const update = old !== item;
    const stateFips = update ? fresh?.stateFips : old.stateFips;
    if (!stateFips || (!update && old.geometrySha256 !== digest)) continue;
    const change = planChangeFor(year, layer, stateFips);
    if (change && (!change.plan || change.plan.file !== file)) continue;
    const dataset = change?.plan?.dataset ?? pastDataset(layer);
    if (!update && old.dataset !== dataset) continue;
    const edition = String(year),
      key = dataset + ':' + edition;
    let read = reads.get(key);
    if (!read) {
      read = readEditionRecord(ctx, dataset, edition);
      reads.set(key, read);
    }
    const record = await read;
    const entries = record?.files.filter((f) => f.name === file) ?? [];
    const sha = entries[0]?.sha256;
    if (record?.dataset !== dataset || record.edition !== edition || entries.length !== 1 || !sha)
      throw new Error('Missing past geometry receipt');
    if (!update) {
      if (sha === old.pastSha256) out.push(old);
      continue;
    }
    if (sha !== item.pastSha256)
      throw new Error('Past geometry changed while computing district history');
    const prefix = id + '|';
    const matches = [...(fresh?.overlap ?? [])]
      .filter(([k]) => k.startsWith(prefix))
      .map(([k, v]) => [k.slice(prefix.length), v]);
    out.push(
      DistrictHistorySchema.parse({
        stateFips,
        year,
        layer,
        file,
        dataset,
        geometrySha256: digest,
        pastSha256: sha,
        matches,
      }),
    );
  }
  checked(out);
  return out.sort((a, b) => (slot(a) < slot(b) ? -1 : 1));
}

export function districtMatches(rows: readonly DistrictHistory[], stateFips: string) {
  checked(rows);
  const overlap = new Map<string, string>(),
    years = new Set<number>();
  for (const r of rows) {
    if (r.stateFips !== stateFips) throw new Error('District history state mismatch');
    years.add(r.year);
    for (const [from, key] of r.matches) overlap.set(slot(r) + '|' + from, key);
  }
  return { overlap, overlapYears: [...years].sort((a, b) => a - b) };
}
