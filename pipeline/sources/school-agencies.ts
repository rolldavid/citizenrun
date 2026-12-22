// The same two federal finance files must independently identify a single
// regular open agency. Consumers still have to verify the state's current
// Census unit, its kind, and their own evidence (e.g. current site or pay year).
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext, StageMeta } from '../lib/runner.ts';
import { openZipEntry } from '../lib/zip.ts';
import { datasetTempFile, openDatasetFile } from './dataset.ts';
import { CCD_LEA, F33, LEA_STATUS, readCcdLeaDirectory, readF33Crosswalk } from './nces-edge.ts';
import type { CcdLea, F33Crosswalk } from './nces-edge.ts';
import {
  SCHOOL_FINANCE_DATASET,
  SCHOOL_FINANCE_EDITION,
  SCHOOL_FINANCE_FILE,
  readSchoolFinance,
} from './school-finance.ts';

// Reviewed together. A dataset edition change requires a fresh school-year scope check.
const CCD_EDITION: typeof CCD_LEA.edition = '2024-25';
const F33_EDITION: typeof F33.edition = '2023';
const FINANCE_EDITION: typeof SCHOOL_FINANCE_EDITION = '2024';

export type SchoolAgencies = {
  readonly directory: ReadonlyMap<string, CcdLea>;
  readonly byPid6: ReadonlyMap<string, CcdLea>;
};

function repeated(values: Iterable<string>): Set<string> {
  const once = new Set<string>();
  const twice = new Set<string>();
  for (const value of values) {
    if (once.has(value)) twice.add(value);
    once.add(value);
  }
  return twice;
}

export function joinSchoolAgencies(
  f33: F33Crosswalk,
  finance: ReadonlyMap<string, string>,
  leas: ReadonlyMap<string, CcdLea>,
): SchoolAgencies {
  const reverseConflicts = repeated(Array.from(f33.rows.values(), (row) => row.leaid));
  const financeConflicts = repeated(finance.values());

  const byPid6 = new Map<string, CcdLea>();
  for (const [pid6, row] of f33.rows) {
    if (
      row.year !== 2023 ||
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
      !agency.leaid.startsWith(row.fips) ||
      agency.fips !== row.fips ||
      agency.status !== LEA_STATUS.open ||
      agency.leaType !== 1 ||
      agency.charter !== false
    )
      continue;
    byPid6.set(pid6, agency);
  }
  return { directory: leas, byPid6 };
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

async function readAgencies(ctx: RunContext): Promise<SchoolAgencies> {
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
    throw new Error('Empty school agency crosswalk');
  return joinSchoolAgencies(f33, finance, leas);
}

// One set of national files per run. Check the state's own stage metadata
// before consulting the cache. No live requests or separate dataset refresh.
const loaded = new WeakMap<RunContext, Promise<SchoolAgencies>>();
export function baseSchoolAgencies(
  ctx: RunContext,
  base: StageMeta | null,
): Promise<SchoolAgencies> | null {
  if (
    base?.datasets[CCD_LEA.dataset]?.edition !== CCD_EDITION ||
    base.datasets[F33.dataset]?.edition !== F33_EDITION ||
    base.datasets[SCHOOL_FINANCE_DATASET]?.edition !== FINANCE_EDITION
  )
    return null;
  const existing = loaded.get(ctx);
  if (existing) return existing;
  const pending = readAgencies(ctx);
  loaded.set(ctx, pending);
  return pending;
}
