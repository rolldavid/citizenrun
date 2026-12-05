// Fixture coverage stats for the coverage report's tests: counts only, every value made up.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FRESHNESS_FAMILIES, LevelSchema, RefIdSchema } from '@citizenrun/shared';
import { parse } from 'yaml';
import { z } from 'zod';
import { dataDir } from '../../../lib/paths.ts';
import { CoverageStatsSchema } from '../../coverage.ts';
import type { CoverageStats } from '../../coverage.ts';
import type { BundleTallies } from '../../coverage-report.ts';

type StateStats = CoverageStats['states'][string];
type TypeStats = StateStats['by_office_type'][string];
type Counts = { complete: number; partial: number; minimal: number };

export const FIXTURE_VERSION = '20261102T030000Z-full';
export const FIXTURE_GENERATED_AT = '2026-11-03T12:00:00.000Z';
export const FIXTURE_AS_OF = '2026-11-02T03:00:00.000Z';

const OfficeTypesSchema = z.array(z.looseObject({ id: RefIdSchema, level: LevelSchema }));
let officeTypes: readonly { id: string; level: string }[] | null = null;

/** The office types of the repository's data/office-types.yaml, in file order. */
export function fixtureOfficeTypes(): readonly { id: string; level: string }[] {
  officeTypes ??= OfficeTypesSchema.parse(
    parse(readFileSync(join(dataDir(), 'office-types.yaml'), 'utf8')),
  ).map((row) => ({ id: row.id, level: row.level }));
  return officeTypes;
}

/** One office type's counts: by default one office with every act-on value known. */
export function fixtureType(extra: Partial<TypeStats> = {}): TypeStats {
  return {
    offices: 1,
    pay_known: 1,
    deadline_known: 1,
    fee_known: 1,
    signatures_known: 1,
    where_known: 1,
    results_source: 'medsl',
    confidence: { high: 0, medium: 5, low: 0 },
    ...extra,
  };
}

/** An office type present with no office. */
export const ZERO_TYPE: Partial<TypeStats> = {
  offices: 0,
  pay_known: 0,
  deadline_known: 0,
  fee_known: 0,
  signatures_known: 0,
  where_known: 0,
  confidence: { high: 0, medium: 0, low: 0 },
};

/**
 * A state's override: its keys replace the default's; under `by_office_type`, an object merges
 * into that type's counts and null removes the type. `offices.total` follows the types unless set.
 */
export type StateOverride = Partial<Omit<StateStats, 'by_office_type'>> & {
  readonly by_office_type?: Readonly<Record<string, Partial<TypeStats> | null>>;
};

/** Every office type removed: a state with no office. */
export function noOffices(): StateOverride {
  return {
    by_office_type: Object.fromEntries(fixtureOfficeTypes().map((type) => [type.id, null])),
  };
}

function fixtureState(code: string, overrides: readonly StateOverride[]): StateStats {
  const types = new Map<string, TypeStats>(
    fixtureOfficeTypes().map((type) => [type.id, fixtureType()]),
  );
  let rest: Partial<Omit<StateStats, 'by_office_type'>> = {};
  for (const override of overrides) {
    const { by_office_type: byType, ...others } = override;
    for (const [id, change] of Object.entries(byType ?? {})) {
      if (change === null) {
        types.delete(id);
      } else {
        types.set(id, fixtureType({ ...types.get(id), ...change }));
      }
    }
    rest = { ...rest, ...others };
  }
  const total = [...types.values()].reduce((sum, type) => sum + type.offices, 0);
  return {
    units: {
      county: 2,
      city: 3,
      township: 0,
      school_district: 2,
      special_district: 1,
      coop: 1,
      party: 4,
    },
    units_with_website: 8,
    units_website_valid: 8,
    districts: { exact: 10, parent_fallback: 0, county_approx: 0 },
    offices: { total, placeholder: 0 },
    by_office_type: Object.fromEntries(types),
    template: 'valid',
    rules: { fixtures: 42, passing: true, newest_source: '2026-10-01' },
    filing_adapter: { id: `${code.toLowerCase()}-fixture`, status: 'adapter', reason: null },
    blocked_hosts: [],
    filing_adapters: [],
    results_export: null,
    ai: { units_extracted: 5, units_queued: 0, budget_exhausted: false },
    quotes_ungrounded: 0,
    reported: {},
    freshness: Object.fromEntries(
      FRESHNESS_FAMILIES.map((family) => [family, { fields: 0, past_target: 0 }]),
    ) as StateStats['freshness'],
    conflicts: 0,
    ...rest,
  };
}

/**
 * Coverage stats with one office of each office type per listed code, every act-on value known
 * and nothing partial. `overrides['*']` applies to every state, then the state's own entry.
 */
export function fixtureStats(
  codes: readonly string[],
  overrides: Readonly<Record<string, StateOverride>> = {},
): CoverageStats {
  const all = overrides['*'];
  const states: Record<string, StateStats> = {};
  for (const code of codes) {
    const own = overrides[code];
    states[code] = fixtureState(
      code,
      [all, own].filter((o): o is StateOverride => o !== undefined),
    );
  }
  return CoverageStatsSchema.parse({
    version: FIXTURE_VERSION,
    generated_at: FIXTURE_GENERATED_AT,
    states,
    missing_states: [],
  });
}

/**
 * Tallies matching `stats`: every office complete, no holder, and the names given for the states
 * the stats hold. `completeness` entries replace a state's counts per office type.
 */
export function fixtureTallies(
  stats: CoverageStats,
  opts: {
    readonly names?: Readonly<Record<string, string>>;
    readonly completeness?: Readonly<Record<string, Readonly<Record<string, Counts>>>>;
    readonly cash?: BundleTallies['cash'];
  } = {},
): BundleTallies {
  const stateNames: Record<string, string> = {};
  const completeness: Record<string, Record<string, Counts>> = {};
  for (const [code, state] of Object.entries(stats.states)) {
    const name = opts.names?.[code];
    if (name !== undefined) {
      stateNames[code] = name;
    }
    if (state.offices.total === 0) {
      continue;
    }
    const byType: Record<string, Counts> = {};
    for (const [id, type] of Object.entries(state.by_office_type)) {
      if (type.offices > 0) {
        byType[id] = { complete: type.offices, partial: 0, minimal: 0 };
      }
    }
    completeness[code] = { ...byType, ...opts.completeness?.[code] };
  }
  return { asOf: FIXTURE_AS_OF, stateNames, completeness, cash: opts.cash ?? {} };
}
