import { describe, expect, it } from 'vitest';
import { loadPrecinctMaps, loadUnitOverrides } from '../../lib/data-files.ts';
import type { PrecinctMapEntry, UnitOverride } from '../../lib/data-files.ts';
import { NO_FETCHER, runStage } from '../../lib/runner.ts';
import type { StageModule, StageResult } from '../../lib/runner.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  BaseConfigHashRecordSchema,
  baseConfigHashKey,
  changedStatesBetweenConfigs,
  computeStateBaseConfigHashes,
  inferOverrideStateFromReason,
  planChangedBaseStates,
  recordStateBaseConfigHash,
  statesForUnitOverride,
} from './config-hashes.ts';

const NOW = new Date('2027-01-02T05:41:00.000Z');

const SAMPLE_OVERRIDE_IN: UnitOverride = {
  pid6: '164024',
  fips_state: '18',
  name: 'Sample Township',
  reason: 'Fixture override for Indiana township reorganization.',
};

const SAMPLE_OVERRIDE_PID_ONLY: UnitOverride = {
  pid6: '183701',
  fips_place: '71550',
  reason: 'TIGER 2026 has the unit place as GEOID 1571550 (Urban Honolulu CDP).',
};

const SAMPLE_PRECINCT_MI: PrecinctMapEntry = {
  state: 'MI',
  state_fips: '26',
  dataset: 'mi-sos-precincts',
  edition: '2026-09-29',
  map_year: 2026,
  format: 'arcgis_geojson',
  url: 'https://example.test/mi/FeatureServer/0',
  source_url: 'https://example.test/mi',
  key_field: 'PrecinctID',
  county_field: 'CountyFIPS',
  county_fips_mode: '3digit',
  label_field: 'PrecinctLongName',
  expected_count: 3895,
  expected_counties: 83,
  replaces_2020_vtd: true,
  max_record_count: 2000,
  checked_on: '2026-12-27',
  notes: 'Fixture Michigan precinct map.',
};

describe('base config per-state hash detector', () => {
  it('resolves affected states from fips_state, listing PID6 map (including cross-state moves), and reason fallback', () => {
    expect(inferOverrideStateFromReason(SAMPLE_OVERRIDE_PID_ONLY.reason)).toBe('HI');
    expect(inferOverrideStateFromReason('Dissolved Town of Sample (Giles County, VA)')).toBe('VA');
    expect(statesForUnitOverride(SAMPLE_OVERRIDE_IN)).toEqual(['IN']);
    // Moving a unit from SC (45) to ME (23) marks BOTH states affected.
    const moved: UnitOverride = {
      pid6: '185785',
      fips_state: '23',
      reason: 'Fixture move to Maine.',
    };
    expect(statesForUnitOverride(moved, new Map([['185785', 'SC']]))).toEqual(['ME', 'SC']);
  });

  it('detects only the states whose unit-overrides.yaml or precinct-maps.yaml slice changed', () => {
    const before = {
      overrides: [SAMPLE_OVERRIDE_IN],
      precinctMaps: [SAMPLE_PRECINCT_MI],
    };
    const afterOverrideAdded = {
      overrides: [SAMPLE_OVERRIDE_IN, SAMPLE_OVERRIDE_PID_ONLY],
      precinctMaps: [SAMPLE_PRECINCT_MI],
    };
    expect(
      changedStatesBetweenConfigs({
        before,
        after: afterOverrideAdded,
        states: ['HI', 'IN', 'MI', 'OH'],
      }),
    ).toEqual(['HI']);

    const afterPrecinctUpdated = {
      overrides: [SAMPLE_OVERRIDE_IN],
      precinctMaps: [{ ...SAMPLE_PRECINCT_MI, edition: '2027-01-02' }],
    };
    expect(
      changedStatesBetweenConfigs({
        before,
        after: afterPrecinctUpdated,
        states: ['HI', 'IN', 'MI', 'OH'],
      }),
    ).toEqual(['MI']);

    // Reordering entries or unchanged configs produce zero changed states.
    expect(
      changedStatesBetweenConfigs({
        before: afterOverrideAdded,
        after: {
          overrides: [SAMPLE_OVERRIDE_PID_ONLY, SAMPLE_OVERRIDE_IN],
          precinctMaps: [SAMPLE_PRECINCT_MI],
        },
        states: ['HI', 'IN', 'MI', 'OH'],
      }),
    ).toEqual([]);
  });

  it('plans only changed states against bucket config-hash.json, seeds existing states cleanly, and clears after recording', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW, runId: 'hash-plan' });

    // Seed completed s01-base metadata for IN and OH (no config-hash.json yet).
    const stubBase: StageModule = {
      id: 's01-base',
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['IN', 'OH']),
      run: (): Promise<StageResult> => Promise.resolve({ files: [], checks: [], datasets: {} }),
    };
    expect((await runStage(stubBase, ctx, ['IN', 'OH'], { dryRun: false })).exitCode).toBe(0);

    // First plan: IN and OH already have s01-base meta so they seed baseline hashes (no spurious run);
    // MI has no s01-base meta yet AND has a precinct map configured -> included;
    // WY has neither meta nor config -> skipped.
    const first = await planChangedBaseStates(ctx, ['IN', 'MI', 'OH', 'WY', 'US'], {
      overrides: [SAMPLE_OVERRIDE_IN],
      precinctMaps: [SAMPLE_PRECINCT_MI],
      pid6ToState: new Map(),
    });
    expect(first).toEqual(['MI']);
    const seededIn = await bucket.getJson(baseConfigHashKey('IN'), BaseConfigHashRecordSchema);
    expect(seededIn?.unit_overrides).toBe(1);

    // Record MI's hash as if s01-base completed for MI.
    await recordStateBaseConfigHash(ctx, 'MI', {
      overrides: [SAMPLE_OVERRIDE_IN],
      precinctMaps: [SAMPLE_PRECINCT_MI],
      pid6ToState: new Map(),
    });

    // Second plan with identical config: 0 states need base!
    const steady = await planChangedBaseStates(ctx, ['IN', 'MI', 'OH', 'WY'], {
      overrides: [SAMPLE_OVERRIDE_IN],
      precinctMaps: [SAMPLE_PRECINCT_MI],
      pid6ToState: new Map(),
    });
    expect(steady).toEqual([]);

    // Now add an override in OH and bump MI's precinct map edition: ONLY MI and OH trigger!
    const updatedOverrides: UnitOverride[] = [
      SAMPLE_OVERRIDE_IN,
      { pid6: '999001', fips_state: '39', name: 'Sample Village', reason: 'Fixture OH add.' },
    ];
    const updatedMaps: PrecinctMapEntry[] = [{ ...SAMPLE_PRECINCT_MI, edition: '2027-02-01' }];
    const triggered = await planChangedBaseStates(ctx, ['IN', 'MI', 'OH', 'WY'], {
      overrides: updatedOverrides,
      precinctMaps: updatedMaps,
      pid6ToState: new Map(),
    });
    expect(triggered).toEqual(['MI', 'OH']);
  });

  it('hashes the real repository data/unit-overrides.yaml and data/precinct-maps.yaml cleanly', async () => {
    const [overrides, precinctMaps] = await Promise.all([loadUnitOverrides(), loadPrecinctMaps()]);
    const hashes = computeStateBaseConfigHashes({ overrides, precinctMaps });
    expect(hashes.size).toBe(51);
    expect(hashes.get('MI')?.precinctMaps).toBeGreaterThanOrEqual(1);
    expect(hashes.get('IN')?.unitOverrides).toBeGreaterThanOrEqual(1);
  });
});
