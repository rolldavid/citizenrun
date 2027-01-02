// Some registers and the CCD use an agency's full official name while the Census
// listing abbreviates it. The finance files join by codes only. The register
// still has to supply the exact district name, county and kind (PIPE-pay R1).
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { baseSchoolAgencies } from '../sources/school-agencies.ts';
import type { SchoolAgencies } from '../sources/school-agencies.ts';
import type { RegisterRecord } from './register.ts';
import type { PayRegisterRow } from './schema.ts';
import { matchUnit, normalizeUnitName } from './units.ts';
import type { UnitIndex } from './units.ts';

const SCHOOL_REGISTER = 'ca-gcc-raw-export-school';
const TRACE = 'NCES CCD 2024-25 LEAID ';
type SourceUnit = Exclude<RegisterRecord['unit'], { pid6: string }>;
type Match = ReturnType<typeof matchUnit> | { key: string; leaid: string };

function repeated(values: Iterable<string>): Set<string> {
  const once = new Set<string>();
  const twice = new Set<string>();
  for (const value of values) {
    if (once.has(value)) twice.add(value);
    once.add(value);
  }
  return twice;
}

/** Both official PID6 crosswalks must independently identify the same single agency. */
export function schoolRegisterMatch(
  units: UnitIndex,
  { byPid6, directory }: SchoolAgencies,
): (unit: SourceUnit, year: number) => Match {
  const fips = PIPELINE_STATES.find((state) => state.code === units.state)?.fips;
  if (!fips) return (unit) => matchUnit(units, unit);
  const ambiguousNames = repeated(
    Array.from(directory.values())
      .filter((agency) => agency.fips === fips)
      .map((agency) => normalizeUnitName(agency.name)),
  );
  const agencies = new Map<string, { key: string; leaid: string; county: string }>();
  for (const [pid6, unit] of units.byPid6) {
    if (unit.kind !== 'school_district' || !unit.fipsCounty) continue;
    const agency = byPid6.get(pid6);
    if (!agency || agency.fips !== fips) continue;
    const name = normalizeUnitName(agency.name);
    if (name) agencies.set(name, { key: unit.key, leaid: agency.leaid, county: unit.fipsCounty });
  }

  return (unit, year) => {
    const direct = matchUnit(units, unit);
    if (
      'state' in unit ||
      unit.kind !== 'school_district' ||
      direct === 'ambiguous' ||
      (year !== 2024 && year !== 2025)
    )
      return direct;
    const name = normalizeUnitName(unit.name);
    const candidate = agencies.get(name);
    if (!candidate) return direct;
    if (ambiguousNames.has(name)) return 'ambiguous';
    const county = units.counties.get(normalizeUnitName(unit.county));
    if (county?.length !== 1 || county[0] !== candidate.county) return direct;
    if (direct !== 'unmatched') return direct.key === candidate.key ? direct : 'ambiguous';
    return { key: candidate.key, leaid: candidate.leaid };
  };
}

/** Consume only the editions used by the base load. No separate download during pay. */
export async function schoolRegisterEvidence(
  ctx: RunContext,
  id: string,
  units: UnitIndex,
  previous: readonly PayRegisterRow[],
) {
  if (id !== SCHOOL_REGISTER || units.state !== 'CA') return null;
  const base = await readStageMeta(ctx.bucket, 's01-base', units.state);
  const agencies = units.byPid6.size ? await baseSchoolAgencies(ctx, base) : null;
  if (!agencies) {
    // A failed dependency must not replace the last successful register with its direct subset.
    if (previous.some((row) => row.quote.includes(TRACE)))
      throw new Error('School register crosswalk unavailable');
    return null;
  }
  return schoolRegisterMatch(units, agencies);
}

export function schoolRegisterQuote(row: PayRegisterRow, leaid: string): PayRegisterRow {
  return {
    ...row,
    quote: row.quote + '. ' + TRACE + leaid + ', Census school finance 2024 and NCES F-33 2023.',
  };
}
