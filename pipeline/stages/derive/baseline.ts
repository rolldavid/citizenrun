// Pre-turnover holder baseline snapshots: persists per-state office-slug to normalized holder
// name-reading maps under `pipeline-state/holder-baselines/<YYYY-MM-DD>/<ST>.json` from the
// year-end full edition (or stage outputs), outside `bundles/` so bundle retention never removes
// them. Stage 10 loads the prior year-end baseline as `baselineHolderNames` so certified winners
// replace retired incumbents even when no earlier election result is on file.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Readable } from 'node:stream';
import {
  BOfficeholderSchema,
  BPersonSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  IsoDateSchema,
  IsoInstantSchema,
  SourceKeySchema,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BundleManifest } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../../lib/bucket.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext, StageId } from '../../lib/runner.ts';
import { loadStageRows } from '../shared/stage-io.ts';
import { personReadings } from './holders.ts';
import { byteOrder } from './output.ts';

const StateKeySchema = z.string().regex(/^[A-Z]{2}$/u);
const PeriodSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u);

export const HolderBaselineSnapshotSchema = z.strictObject({
  period: IsoDateSchema,
  state: StateKeySchema,
  created_at: IsoInstantSchema,
  source: z.enum(['bundle', 'stages']),
  bundle_version: z.string().min(1).max(60).nullable(),
  /** Office slug to sorted unique normalized name readings of current holders on `period`. */
  holders: z.record(z.string().min(1), z.array(z.string().min(1))),
});
export type HolderBaselineSnapshot = z.infer<typeof HolderBaselineSnapshotSchema>;

const BaselinePersonRowSchema = z.looseObject({
  source_key: SourceKeySchema,
  name: z.string().min(1),
  first_name: z.string().nullable().optional(),
  middle_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
  suffix: z.string().nullable().optional(),
});
type BaselinePersonRow = z.infer<typeof BaselinePersonRowSchema>;

const BaselineOfficeholderRowSchema = z.looseObject({
  office_key: z.string().min(1),
  person_key: SourceKeySchema,
  until: IsoDateSchema.nullable(),
});
type BaselineOfficeholderRow = z.infer<typeof BaselineOfficeholderRowSchema>;

/** Stages whose outputs carry current officeholders and people when no full bundle is available. */
const HOLDER_STAGES: readonly StageId[] = [
  's02-known',
  's02-coops',
  's09-people',
  's09-local',
  's10-derive',
];

function assertPeriod(period: string): void {
  if (!PeriodSchema.safeParse(period).success) {
    throw new RangeError(`invalid holder baseline period: ${period}`);
  }
  const parsed = new Date(`${period}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== period) {
    throw new RangeError(`invalid holder baseline period: ${period}`);
  }
}

function assertState(state: string): void {
  if (!StateKeySchema.safeParse(state).success) {
    throw new RangeError(`invalid holder baseline state: ${state}`);
  }
}

/** `pipeline-state/holder-baselines/<YYYY-MM-DD>/<ST>.json`. */
export function holderBaselineKey(period: string, state: string): string {
  assertPeriod(period);
  assertState(state);
  return `pipeline-state/holder-baselines/${period}/${state}.json`;
}

/** The Dec 31 snapshot period of the year before `today` (`<year - 1>-12-31`). */
export function priorYearEndPeriod(today: string): string {
  assertPeriod(today);
  const year = Number(today.slice(0, 4)) - 1;
  return `${String(year).padStart(4, '0')}-12-31`;
}

function statePrefixOfOffice(officeSlug: string): string | null {
  const match = /^([a-z]{2})-/u.exec(officeSlug);
  return match?.[1] === undefined ? null : match[1].toUpperCase();
}

function readingsForBaselinePerson(
  person: BaselinePersonRow | BPerson | undefined,
): readonly string[] {
  if (person === undefined) return [];
  if (
    'first_name' in person &&
    'last_name' in person &&
    (person.first_name !== undefined || person.last_name !== undefined)
  ) {
    return personReadings({
      ...(person as BPerson),
      first_name: person.first_name ?? null,
      middle_name: person.middle_name ?? null,
      last_name: person.last_name ?? null,
      suffix: person.suffix ?? null,
    });
  }
  return nameKeyReadings(parseName(person.name, 'auto'));
}

/**
 * Extracts per-state `office_key -> sorted unique name readings` from current (`until === null`)
 * officeholder rows and people rows. Covers all office levels (federal, state, legislative, local).
 */
export function extractBaselineHoldersByState(input: {
  readonly officeholders: readonly (BaselineOfficeholderRow | BOfficeholder)[];
  readonly people: ReadonlyMap<string, BaselinePersonRow | BPerson>;
  readonly states?: ReadonlySet<string>;
}): Map<string, Record<string, string[]>> {
  const byState = new Map<string, Map<string, Set<string>>>();
  for (const holder of input.officeholders) {
    if (holder.until !== null) continue;
    const state = statePrefixOfOffice(holder.office_key);
    if (state === null) continue;
    if (input.states !== undefined && !input.states.has(state)) continue;
    const readings = readingsForBaselinePerson(input.people.get(holder.person_key));
    if (readings.length === 0) continue;
    let offices = byState.get(state);
    if (offices === undefined) {
      offices = new Map();
      byState.set(state, offices);
    }
    let names = offices.get(holder.office_key);
    if (names === undefined) {
      names = new Set();
      offices.set(holder.office_key, names);
    }
    for (const reading of readings) names.add(reading);
  }
  const out = new Map<string, Record<string, string[]>>();
  for (const [state, offices] of byState) {
    const sorted: Record<string, string[]> = {};
    for (const slug of [...offices.keys()].sort(byteOrder)) {
      const readings = [...(offices.get(slug) ?? [])].sort(byteOrder);
      if (readings.length > 0) sorted[slug] = readings;
    }
    if (Object.keys(sorted).length > 0) out.set(state, sorted);
  }
  return out;
}

/**
 * Persists a state's holder baseline snapshot for `period`. Immutable by default (skips when an
 * object already exists unless `overwrite: true`).
 */
export async function writeHolderBaseline(
  ctx: Pick<RunContext, 'bucket' | 'now'> & Partial<Pick<RunContext, 'log'>>,
  input: {
    readonly period: string;
    readonly state: string;
    readonly holders: Readonly<Record<string, readonly string[]>>;
    readonly source: 'bundle' | 'stages';
    readonly bundleVersion: string | null;
    readonly overwrite?: boolean;
  },
): Promise<'written' | 'skipped'> {
  const key = holderBaselineKey(input.period, input.state);
  if (input.overwrite !== true && (await ctx.bucket.head(key)) !== null) {
    return 'skipped';
  }
  const normalized: Record<string, string[]> = {};
  for (const slug of Object.keys(input.holders).sort(byteOrder)) {
    const readings = [...new Set(input.holders[slug] ?? [])].sort(byteOrder);
    if (readings.length > 0) normalized[slug] = readings;
  }
  const payload: HolderBaselineSnapshot = {
    period: input.period,
    state: input.state,
    created_at: ctx.now.toISOString(),
    source: input.source,
    bundle_version: input.bundleVersion,
    holders: normalized,
  };
  await ctx.bucket.putJson(key, payload, HolderBaselineSnapshotSchema);
  ctx.log?.info('derive.holder_baseline_saved', {
    state: input.state,
    period: input.period,
    source: input.source,
    offices: Object.keys(normalized).length,
  });
  return 'written';
}

/**
 * Loads a state's holder baseline snapshot for `period` as `office_slug -> Set<name reading>`.
 * Returns `null` when absent or unreadable.
 */
export async function readHolderBaseline(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  period: string,
  state: string,
): Promise<ReadonlyMap<string, ReadonlySet<string>> | null> {
  const key = holderBaselineKey(period, state);
  try {
    const snap = await ctx.bucket.getJson(key, HolderBaselineSnapshotSchema);
    if (snap === null) return null;
    const out = new Map<string, ReadonlySet<string>>();
    for (const [slug, readings] of Object.entries(snap.holders)) {
      if (readings.length > 0) out.set(slug, new Set(readings));
    }
    return out;
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('derive.holder_baseline_unreadable', { state, period });
      return null;
    }
    throw error;
  }
}

function bundleFileKey(version: string, path: string): string | null {
  const key = posix.normalize(posix.join(`bundles/${version}`, path));
  if (!key.startsWith(`bundles/${version}/`) || key.split('/').includes('..')) return null;
  return key;
}

async function readBundleTable<T>(
  ctx: Pick<RunContext, 'bucket'>,
  manifest: BundleManifest,
  name: 'people' | 'officeholders',
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const parts = manifest.files.filter((file) => file.name === name);
  if (parts.length === 0) return null;
  const rows: T[] = [];
  for (const entry of parts) {
    const key = bundleFileKey(manifest.version, entry.path);
    if (key === null) return null;
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) return null;
    if (
      bytes.byteLength !== entry.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== entry.sha256
    ) {
      return null;
    }
    for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
      rows.push(row);
    }
  }
  return rows;
}

async function readFullBundleHolders(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  period: string,
  wantedStates: ReadonlySet<string>,
): Promise<{
  readonly bundleVersion: string;
  readonly byState: Map<string, Record<string, string[]>>;
} | null> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null || pointer.kind !== 'full') return null;
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null || manifest.kind !== 'full' || manifest.version !== pointer.version) {
    return null;
  }
  // Never snapshot a post-period bundle (e.g. a January edition) into a Dec 31 baseline.
  if (manifest.created_at.slice(0, 10) > period) {
    ctx.log.warn('derive.holder_baseline_bundle_after_period', {
      period,
      bundleVersion: manifest.version,
      bundleDate: manifest.created_at.slice(0, 10),
    });
    return null;
  }
  const [peopleRows, holderRows] = await Promise.all([
    readBundleTable(ctx, manifest, 'people', BaselinePersonRowSchema),
    readBundleTable(ctx, manifest, 'officeholders', BaselineOfficeholderRowSchema),
  ]);
  if (peopleRows === null || holderRows === null) return null;
  const people = new Map<string, BaselinePersonRow>(peopleRows.map((row) => [row.source_key, row]));
  return {
    bundleVersion: manifest.version,
    byState: extractBaselineHoldersByState({
      officeholders: holderRows,
      people,
      states: wantedStates,
    }),
  };
}

async function readStageHoldersForState(
  ctx: RunContext,
  period: string,
  state: string,
): Promise<Record<string, string[]> | null> {
  const holders: BOfficeholder[] = [];
  const people = new Map<string, BPerson>();
  for (const stage of HOLDER_STAGES) {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null || meta.finished_at.slice(0, 10) > period) continue;
    const stageHolders =
      (await loadStageRows(ctx, stage, state, 'officeholders', BOfficeholderSchema)) ?? [];
    const stagePeople = (await loadStageRows(ctx, stage, state, 'people', BPersonSchema)) ?? [];
    for (const row of stageHolders) holders.push(row);
    for (const row of stagePeople) people.set(row.source_key, row);
  }
  if (holders.length === 0) return null;
  return (
    extractBaselineHoldersByState({
      officeholders: holders,
      people,
      states: new Set([state]),
    }).get(state) ?? null
  );
}

export type HolderBaselineSnapshotCounts = {
  readonly saved: number;
  readonly skipped: number;
  readonly empty: number;
};

/**
 * Snapshots holder baselines for `states` at `period`, skipping any state already snapshotted.
 * Prefers the newest published full bundle dated on or before `period` (covering Congress,
 * governors, statewide officers, legislators, and local officials) and falls back to stage outputs
 * dated on or before `period` when no eligible full bundle is present.
 */
export async function snapshotHolderBaselines(
  ctx: RunContext,
  states: readonly string[],
  period: string,
): Promise<HolderBaselineSnapshotCounts> {
  assertPeriod(period);
  const uniqueStates = [...new Set(states)];
  for (const state of uniqueStates) assertState(state);

  const pending: string[] = [];
  let skipped = 0;
  for (const state of uniqueStates) {
    if ((await ctx.bucket.head(holderBaselineKey(period, state))) !== null) {
      skipped += 1;
    } else {
      pending.push(state);
    }
  }
  if (pending.length === 0) return { saved: 0, skipped, empty: 0 };

  let saved = 0;
  let empty = 0;
  const remaining = new Set(pending);

  const fromBundle = await readFullBundleHolders(ctx, period, remaining);
  if (fromBundle !== null) {
    for (const state of [...remaining]) {
      const holders = fromBundle.byState.get(state);
      if (holders === undefined) continue;
      await writeHolderBaseline(ctx, {
        period,
        state,
        holders,
        source: 'bundle',
        bundleVersion: fromBundle.bundleVersion,
      });
      remaining.delete(state);
      saved += 1;
    }
  }

  for (const state of [...remaining]) {
    const holders = await readStageHoldersForState(ctx, period, state);
    if (holders === null) {
      empty += 1;
      continue;
    }
    await writeHolderBaseline(ctx, {
      period,
      state,
      holders,
      source: 'stages',
      bundleVersion: null,
    });
    saved += 1;
  }

  return { saved, skipped, empty };
}
