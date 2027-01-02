// Per-state SHA-256 hash detector for `data/unit-overrides.yaml` and `data/precinct-maps.yaml`.
// Drives automated changed-only Stage 1 (`base --only-changed --plan-out`) runs so newly added
// unit overrides or precinct maps trigger `base` for only the affected states instead of waiting
// for the yearly October 20 full run.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { loadPrecinctMaps, loadUnitOverrides } from '../../lib/data-files.ts';
import type { PrecinctMapEntry, UnitOverride } from '../../lib/data-files.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { LISTING_DATASET, LISTING_EDITION, readParsedListing } from '../../sources/census-gus.ts';

export const BASE_CONFIG_HASH_SCHEMA_VERSION = 1 as const;

export const BaseConfigHashRecordSchema = z.strictObject({
  schema_version: z.literal(BASE_CONFIG_HASH_SCHEMA_VERSION),
  state: z.string().regex(/^[A-Z]{2}$/u),
  hash: z.string().regex(/^[0-9a-f]{64}$/u),
  unit_overrides: z.int().min(0),
  precinct_maps: z.int().min(0),
  recorded_at: z.string().min(10).max(40),
});
export type BaseConfigHashRecord = z.infer<typeof BaseConfigHashRecordSchema>;

export type StateBaseConfigDigest = {
  readonly state: string;
  readonly hash: string;
  readonly unitOverrides: number;
  readonly precinctMaps: number;
};

/** Bucket key storing the last-applied base config hash for one state. */
export function baseConfigHashKey(state: string): string {
  return `stages/s01-base/${state}/config-hash.json`;
}

const FIPS_TO_STATE = new Map<string, string>(PIPELINE_STATES.map((row) => [row.fips, row.code]));
const STATE_CODES = new Set<string>(PIPELINE_STATES.map((row) => row.code));
const STATE_NAMES: readonly (readonly [string, string])[] = PIPELINE_STATES.map(
  (row): readonly [string, string] => [row.name.toLowerCase(), row.code],
).sort((a, b) => b[0].length - a[0].length);

/** Deterministic JSON serialization with sorted object keys so hashes never drift on key order. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/**
 * Fallback state inference for PID6-only overrides when a Census listing map is unavailable:
 * checks explicit 7-digit place GEOIDs (`GEOID <FF><PPPPP>`), parenthetical/comma state codes
 * (`, TX)` / `, IN `), or full state names in `reason`.
 */
export function inferOverrideStateFromReason(reason: string): string | null {
  const geoid = /\bGEOID\s+(\d{2})\d{5}\b/u.exec(reason)?.[1];
  if (geoid !== undefined) {
    const byFips = FIPS_TO_STATE.get(geoid);
    if (byFips !== undefined) return byFips;
  }
  const commaCode = /,\s*([A-Z]{2})(?:\b|[)])/u.exec(reason)?.[1];
  if (commaCode !== undefined && STATE_CODES.has(commaCode)) {
    return commaCode;
  }
  const lowered = reason.toLowerCase();
  for (const [name, code] of STATE_NAMES) {
    if (lowered.includes(name)) return code;
  }
  return null;
}

/** Resolves all affected state codes for a `data/unit-overrides.yaml` row. */
export function statesForUnitOverride(
  override: UnitOverride,
  pid6ToState?: ReadonlyMap<string, string>,
): readonly string[] {
  const states = new Set<string>();
  if (override.fips_state !== undefined) {
    const target = FIPS_TO_STATE.get(override.fips_state);
    if (target !== undefined) states.add(target);
  }
  const listed = pid6ToState?.get(override.pid6);
  if (listed !== undefined && STATE_CODES.has(listed)) {
    states.add(listed);
  }
  if (states.size === 0) {
    const inferred = inferOverrideStateFromReason(override.reason);
    if (inferred !== null) states.add(inferred);
  }
  return [...states].sort();
}

/**
 * Computes deterministic per-state SHA-256 hashes over each state's slice of
 * `data/unit-overrides.yaml` and `data/precinct-maps.yaml`.
 */
export function computeStateBaseConfigHashes(input: {
  readonly overrides: readonly UnitOverride[];
  readonly precinctMaps: readonly PrecinctMapEntry[];
  readonly pid6ToState?: ReadonlyMap<string, string>;
  readonly states?: readonly string[];
}): ReadonlyMap<string, StateBaseConfigDigest> {
  const targetStates = input.states ?? PIPELINE_STATES.map((row) => row.code);
  const overridesByState = new Map<string, UnitOverride[]>();
  const mapsByState = new Map<string, PrecinctMapEntry[]>();

  for (const code of targetStates) {
    overridesByState.set(code, []);
    mapsByState.set(code, []);
  }

  for (const override of input.overrides) {
    for (const code of statesForUnitOverride(override, input.pid6ToState)) {
      overridesByState.get(code)?.push(override);
    }
  }
  for (const map of input.precinctMaps) {
    mapsByState.get(map.state)?.push(map);
  }

  const digests = new Map<string, StateBaseConfigDigest>();
  for (const state of targetStates) {
    const stateOverrides = [...(overridesByState.get(state) ?? [])].sort((a, b) =>
      a.pid6 < b.pid6 ? -1 : a.pid6 > b.pid6 ? 1 : 0,
    );
    const stateMaps = [...(mapsByState.get(state) ?? [])].sort((a, b) =>
      a.dataset < b.dataset
        ? -1
        : a.dataset > b.dataset
          ? 1
          : a.edition < b.edition
            ? -1
            : a.edition > b.edition
              ? 1
              : 0,
    );
    const payload = canonicalJson({
      schema_version: BASE_CONFIG_HASH_SCHEMA_VERSION,
      state,
      unit_overrides: stateOverrides,
      precinct_maps: stateMaps,
    });
    const hash = createHash('sha256').update(payload).digest('hex');
    digests.set(state, {
      state,
      hash,
      unitOverrides: stateOverrides.length,
      precinctMaps: stateMaps.length,
    });
  }
  return digests;
}

/** Pure diff returning the sorted state codes whose base config hash changed between two snapshots. */
export function changedStatesBetweenConfigs(input: {
  readonly before: {
    readonly overrides: readonly UnitOverride[];
    readonly precinctMaps: readonly PrecinctMapEntry[];
  };
  readonly after: {
    readonly overrides: readonly UnitOverride[];
    readonly precinctMaps: readonly PrecinctMapEntry[];
  };
  readonly pid6ToState?: ReadonlyMap<string, string>;
  readonly states?: readonly string[];
}): readonly string[] {
  const beforeHashes = computeStateBaseConfigHashes({
    ...input.before,
    ...(input.pid6ToState === undefined ? {} : { pid6ToState: input.pid6ToState }),
    ...(input.states === undefined ? {} : { states: input.states }),
  });
  const afterHashes = computeStateBaseConfigHashes({
    ...input.after,
    ...(input.pid6ToState === undefined ? {} : { pid6ToState: input.pid6ToState }),
    ...(input.states === undefined ? {} : { states: input.states }),
  });
  const changed: string[] = [];
  for (const [state, after] of afterHashes) {
    if (beforeHashes.get(state)?.hash !== after.hash) {
      changed.push(state);
    }
  }
  return changed.sort();
}

/** Builds a PID6 -> state code map from the stored Census listing in the bucket when present. */
export async function loadPid6ToStateFromBucket(
  ctx: RunContext,
): Promise<ReadonlyMap<string, string>> {
  const map = new Map<string, string>();
  try {
    for await (const row of readParsedListing(ctx, LISTING_EDITION)) {
      const code = FIPS_TO_STATE.get(row.fips_state) ?? row.state;
      if (code !== null && STATE_CODES.has(code)) {
        map.set(row.pid6, code);
      }
    }
  } catch {
    // Missing or unreadable parsed listing falls back to fips_state + reason inference.
  }
  return map;
}

/** Records the applied base config hash for `state` in the data bucket after a full `s01-base` run. */
export async function recordStateBaseConfigHash(
  ctx: RunContext,
  state: string,
  opts?: {
    readonly overrides?: readonly UnitOverride[];
    readonly precinctMaps?: readonly PrecinctMapEntry[];
    readonly pid6ToState?: ReadonlyMap<string, string>;
  },
): Promise<BaseConfigHashRecord | null> {
  if (!STATE_CODES.has(state)) return null;
  const overrides = opts?.overrides ?? (await loadUnitOverrides());
  const precinctMaps = opts?.precinctMaps ?? (await loadPrecinctMaps());
  const pid6ToState = opts?.pid6ToState ?? (await loadPid6ToStateFromBucket(ctx));
  const digest = computeStateBaseConfigHashes({
    overrides,
    precinctMaps,
    pid6ToState,
    states: [state],
  }).get(state);
  if (digest === undefined) return null;
  const record: BaseConfigHashRecord = {
    schema_version: BASE_CONFIG_HASH_SCHEMA_VERSION,
    state,
    hash: digest.hash,
    unit_overrides: digest.unitOverrides,
    precinct_maps: digest.precinctMaps,
    recorded_at: ctx.now.toISOString(),
  };
  if (!ctx.bucket.dryRun) {
    await ctx.bucket.putJson(baseConfigHashKey(state), record, BaseConfigHashRecordSchema);
  }
  return record;
}

/**
 * Plans which states need `s01-base` re-run because their `data/unit-overrides.yaml` or
 * `data/precinct-maps.yaml` hash differs from the state's last recorded `config-hash.json`.
 *
 * When a state already has a completed `s01-base` run in the bucket but no `config-hash.json` yet,
 * seeds the baseline hash (unless `seedBaseline: false` or `bucket.dryRun`) so the initial rollout
 * does not needlessly trigger all 51 states; every subsequent change to either YAML file triggers
 * only the affected state(s).
 */
export async function planChangedBaseStates(
  ctx: RunContext,
  states: readonly string[],
  opts?: {
    readonly overrides?: readonly UnitOverride[];
    readonly precinctMaps?: readonly PrecinctMapEntry[];
    readonly pid6ToState?: ReadonlyMap<string, string>;
    readonly seedBaseline?: boolean;
  },
): Promise<readonly string[]> {
  const candidateStates = states.filter((code) => STATE_CODES.has(code));
  if (candidateStates.length === 0) return [];

  const overrides = opts?.overrides ?? (await loadUnitOverrides());
  const precinctMaps = opts?.precinctMaps ?? (await loadPrecinctMaps());
  const pid6ToState = opts?.pid6ToState ?? (await loadPid6ToStateFromBucket(ctx));
  const seedBaseline = opts?.seedBaseline ?? true;
  const digests = computeStateBaseConfigHashes({
    overrides,
    precinctMaps,
    pid6ToState,
    states: candidateStates,
  });

  const changed: string[] = [];
  let seeded = 0;
  let unchanged = 0;

  for (const state of candidateStates) {
    const current = digests.get(state);
    if (current === undefined) continue;
    const stored = await ctx.bucket.readIndexFile(
      baseConfigHashKey(state),
      BaseConfigHashRecordSchema,
    );
    if (stored !== null) {
      if (stored.hash !== current.hash) {
        changed.push(state);
      } else {
        unchanged += 1;
      }
      continue;
    }

    const meta = await readStageMeta(ctx.bucket, 's01-base', state);
    if (meta !== null) {
      // State already has a base load but no hash file yet: establish baseline so future edits trigger.
      if (seedBaseline && !ctx.bucket.dryRun) {
        await ctx.bucket.putJson(
          baseConfigHashKey(state),
          {
            schema_version: BASE_CONFIG_HASH_SCHEMA_VERSION,
            state,
            hash: current.hash,
            unit_overrides: current.unitOverrides,
            precinct_maps: current.precinctMaps,
            recorded_at: ctx.now.toISOString(),
          },
          BaseConfigHashRecordSchema,
        );
        seeded += 1;
      } else {
        unchanged += 1;
      }
      continue;
    }

    // No base load yet: trigger automatically if the state has configured overrides or precinct maps.
    if (current.unitOverrides > 0 || current.precinctMaps > 0) {
      changed.push(state);
    } else {
      unchanged += 1;
    }
  }

  ctx.log.info('s01_base.config_hash_plan', {
    checked: candidateStates.length,
    changed: changed.length,
    unchanged,
    seeded,
    listing_dataset: LISTING_DATASET,
  });
  return changed;
}
