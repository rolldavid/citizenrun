// Some registers and the CCD use an agency's full official name while the Census
// listing abbreviates it. The finance files join by codes only. The register
// still has to supply the exact district name, county and kind (PIPE-pay R1).
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, openDatasetFile } from '../sources/dataset.ts';
import {
  CCD_LEA,
  F33,
  LEA_STATUS,
  readCcdLeaDirectory,
  readF33Crosswalk,
} from '../sources/nces-edge.ts';
import type { CcdLea, F33Crosswalk } from '../sources/nces-edge.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  readSchoolFinance,
} from '../sources/school-finance.ts';
import type { RegisterRecord } from './register.ts';
import type { PayRegisterRow } from './schema.ts';
import { matchUnit, normalizeUnitName } from './units.ts';
import type { UnitIndex } from './units.ts';

// Reviewed together. A dataset edition change requires a fresh school-year scope check.
const CCD_EDITION: typeof CCD_LEA.edition = '2024-25';
const F33_EDITION: typeof F33.edition = '2023';
const FINANCE_EDITION: typeof SCHOOL_FINANCE_EDITION = '2024';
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
  f33: F33Crosswalk,
  finance: ReadonlyMap<string, string>,
  leas: ReadonlyMap<string, CcdLea>,
): (unit: SourceUnit, year: number) => Match {
  const fips = PIPELINE_STATES.find((state) => state.code === units.state)?.fips;
  if (!fips) return (unit) => matchUnit(units, unit);
  const reverseConflicts = repeated(Array.from(f33.rows.values(), (row) => row.leaid));
  const financeConflicts = repeated(finance.values());
  const ambiguousNames = repeated(
    Array.from(leas.values())
      .filter((agency) => agency.fips === fips)
      .map((agency) => normalizeUnitName(agency.name)),
  );
  const agencies = new Map<string, { key: string; leaid: string; county: string }>();
  for (const [pid6, unit] of units.byPid6) {
    if (unit.kind !== 'school_district' || !unit.fipsCounty) continue;
    const row = f33.rows.get(pid6);
    if (
      !row ||
      row.year !== 2023 ||
      row.fips !== fips ||
      row.pid6 !== pid6 ||
      finance.get(pid6) !== row.leaid ||
      reverseConflicts.has(row.leaid) ||
      financeConflicts.has(row.leaid)
    )
      continue;
    const agency = leas.get(row.leaid);
    if (
      !agency ||
      agency.leaid !== row.leaid ||
      !agency.leaid.startsWith(fips) ||
      agency.fips !== fips ||
      agency.status !== LEA_STATUS.open ||
      agency.leaType !== 1 ||
      agency.charter !== false
    )
      continue;
    const name = normalizeUnitName(agency.name);
    if (name) agencies.set(name, { key: unit.key, leaid: row.leaid, county: unit.fipsCounty });
  }

  return (unit, year) => {
    const direct = matchUnit(units, unit);
    if (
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

async function zipped<T>(
  ctx: RunContext,
  spec: typeof CCD_LEA | typeof F33,
  read: (input: Awaited<ReturnType<typeof openZipEntry>>) => Promise<T>,
) {
  const temp = await datasetTempFile(
    ctx,
    bucketKeys.dataset(spec.dataset, spec.edition, spec.file),
    '.zip',
  );
  try {
    return await read(await openZipEntry(temp.path, spec.entry));
  } finally {
    await temp.remove();
  }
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
  if (
    !units.byPid6.size ||
    base?.datasets[CCD_LEA.dataset]?.edition !== CCD_EDITION ||
    base.datasets[F33.dataset]?.edition !== F33_EDITION ||
    base.datasets[SCHOOL_FINANCE_DATASET]?.edition !== FINANCE_EDITION
  ) {
    // A failed dependency must not replace the last successful register with its direct subset.
    if (previous.some((row) => row.quote.includes(TRACE)))
      throw new Error('School register crosswalk unavailable');
    return null;
  }
  const f33 = await zipped(ctx, F33, readF33Crosswalk);
  const leas = await zipped(ctx, CCD_LEA, (input) => readCcdLeaDirectory(input, { unique: true }));
  const finance = await readSchoolFinance(
    await openDatasetFile(
      ctx,
      bucketKeys.dataset(SCHOOL_FINANCE_DATASET, SCHOOL_FINANCE_EDITION, SCHOOL_FINANCE_FILE),
    ),
    { unique: true },
  );
  if (!f33.rows.size || !leas.size || !finance.size)
    throw new Error('Empty school register crosswalk');
  return schoolRegisterMatch(units, f33, finance, leas);
}

export function schoolRegisterQuote(row: PayRegisterRow, leaid: string): PayRegisterRow {
  return {
    ...row,
    quote: row.quote + '. ' + TRACE + leaid + ', Census school finance 2024 and NCES F-33 2023.',
  };
}
