// The National Center for Education Statistics' Common Core of Data (D-311): the School District
// Finance Survey (F-33) file, whose rows carry both the Census Bureau's PID6 and the NCES LEAID
// (the GEOID of a TIGER school district), and the LEA directory file, which gives each agency's
// website, grade span, type and status. The F-33 crosswalk joins a listing school district the
// Census school finance file leaves without a usable NCES id; never by names.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { FieldMetaRow } from '@citizenrun/shared';
import { readDelimited } from '../lib/csv.ts';
import type { RunContext } from '../lib/runner.ts';
import { openZipEntry } from '../lib/zip.ts';
import { DatasetUnavailableError, datasetTempFile, requireDatasetFile } from './dataset.ts';

export const SOURCE_IDS = ['nces-ccd-lea', 'nces-f33'] as const;

/** The CCD LEA universe directory file, school year 2024-25 (version 1a). */
export const CCD_LEA = Object.freeze({
  dataset: 'nces-ccd-lea',
  edition: '2024-25',
  url: 'https://nces.ed.gov/ccd/Data/zip/ccd_lea_029_2425_w_1a_073025.zip',
  file: 'ccd_lea_029_2425_w_1a_073025.zip',
  entry: 'ccd_lea_029_2425_w_1a_073025.csv',
} as const);

/** The F-33 School District Finance Survey flat file, fiscal year 2023 (version 2a). */
export const F33 = Object.freeze({
  dataset: 'nces-f33',
  edition: '2023',
  url: 'https://nces.ed.gov/ccd/Data/zip/sdf23_2a.zip',
  file: 'sdf23_2a.zip',
  entry: 'sdf23_2a.txt',
} as const);

/** The directory file's header, in order. Address and phone columns are never read (D-084). */
export const CCD_LEA_HEADER = [
  'SCHOOL_YEAR',
  'FIPST',
  'STATENAME',
  'ST',
  'LEA_NAME',
  'STATE_AGENCY_NO',
  'UNION',
  'ST_LEAID',
  'LEAID',
  'MSTREET1',
  'MSTREET2',
  'MSTREET3',
  'MCITY',
  'MSTATE',
  'MZIP',
  'MZIP4',
  'LSTREET1',
  'LSTREET2',
  'LSTREET3',
  'LCITY',
  'LSTATE',
  'LZIP',
  'LZIP4',
  'PHONE',
  'WEBSITE',
  'SY_STATUS',
  'SY_STATUS_TEXT',
  'UPDATED_STATUS',
  'UPDATED_STATUS_TEXT',
  'EFFECTIVE_DATE',
  'LEA_TYPE',
  'LEA_TYPE_TEXT',
  'OUT_OF_STATE_FLAG',
  'CHARTER_LEA',
  'CHARTER_LEA_TEXT',
  'NOGRADES',
  'G_PK_OFFERED',
  'G_KG_OFFERED',
  'G_1_OFFERED',
  'G_2_OFFERED',
  'G_3_OFFERED',
  'G_4_OFFERED',
  'G_5_OFFERED',
  'G_6_OFFERED',
  'G_7_OFFERED',
  'G_8_OFFERED',
  'G_9_OFFERED',
  'G_10_OFFERED',
  'G_11_OFFERED',
  'G_12_OFFERED',
  'G_13_OFFERED',
  'G_UG_OFFERED',
  'G_AE_OFFERED',
  'GSLO',
  'GSHI',
  'LEVEL',
  'IGOFFERED',
  'OPERATIONAL_SCHOOLS',
] as const;

/**
 * The first columns of the F-33 file's header, in order, through the fall membership; the finance
 * columns after them are not read. The file is tab-delimited with no quoting.
 */
export const F33_HEADER = [
  'LEAID',
  'PID6',
  'UNIT_TYPE',
  'FIPST',
  'CONUM',
  'CSA',
  'CBSA',
  'NAME',
  'STNAME',
  'STABBR',
  'SCHLEV',
  'AGCHRT',
  'YEAR',
  'CCDNF',
  'CENFILE',
  'GSLO',
  'GSHI',
  'V33',
] as const;

/** A file whose header or rows are not of the recorded layout. */
export class NcesLayoutError extends Error {
  override readonly name = 'NcesLayoutError';
}

/** An NCES agency id: seven characters, digits and capital letters (a few F-33 ids hold a D). */
const LEAID = /^[0-9A-Z]{7}$/;
const PID6 = /^\d{6}$/;
const FIPS = /^\d{2}$/;
/** The grade codes both files write: prekindergarten, kindergarten, 1 to 13, ungraded, adult. */
const GRADE = /^(PK|KG|0[1-9]|1[0-3]|UG|AE)$/;

/** A grade code, or null for the files' not-applicable and missing marks. */
function grade(value: string | undefined): string | null {
  const text = (value ?? '').trim();
  return GRADE.test(text) ? text : null;
}

/** The LEA's status in the directory's UPDATED_STATUS codes (CCD file documentation). */
export const LEA_STATUS = Object.freeze({
  open: 1,
  closed: 2,
  new: 3,
  added: 4,
  changed: 5,
  inactive: 6,
  future: 7,
  reopened: 8,
} as const);

/** The statuses of an agency that operates: a closed, inactive or future one gives no website. */
const OPERATING: ReadonlySet<number> = new Set([
  LEA_STATUS.open,
  LEA_STATUS.new,
  LEA_STATUS.added,
  LEA_STATUS.changed,
  LEA_STATUS.reopened,
]);

/** One agency of the directory file. */
export type CcdLea = {
  readonly leaid: string;
  /** State-assigned agency id (`ST_LEAID`, e.g. `AR-0401000`), when present. */
  readonly stLeaid?: string | null;
  readonly fips: string;
  readonly name: string;
  /** The WEBSITE cell as written, or null when it is empty. Not yet validated. */
  readonly website: string | null;
  /** UPDATED_STATUS, one of LEA_STATUS. */
  readonly status: number;
  /** LEA_TYPE: 1 regular, 2 component of a supervisory union, 3 supervisory union, 4 service agency, 5 state, 6 federal, 7 independent charter, 8 other, 9 specialized. */
  readonly leaType: number;
  /** CHARTER_LEA: true for a charter agency, false for NOTCHR, null when not applicable. */
  readonly charter: boolean | null;
  readonly gradeLow: string | null;
  readonly gradeHigh: string | null;
};

/** The marks a WEBSITE cell holds when no website is known. */
const NO_WEBSITE = new Set(['', 'N', 'M', '-1', '-2', '-9']);

function charterOf(code: string): boolean | null {
  if (code === 'NOTCHR') return false;
  if (code.startsWith('CHRT')) return true;
  return null;
}

/**
 * The directory file's agencies by LEAID, after an exact check of the header. A data row whose
 * LEAID, FIPST or codes are not of their form throws NcesLayoutError with its line number.
 */
export async function readCcdLeaDirectory(
  body: Readable,
  opts: { unique?: boolean } = {},
): Promise<ReadonlyMap<string, CcdLea>> {
  const out = new Map<string, CcdLea>();
  const at = (name: (typeof CCD_LEA_HEADER)[number]): number => CCD_LEA_HEADER.indexOf(name);
  let headed = false;
  for await (const { line, record } of readDelimited(body, {
    delimiter: ',',
    header: true,
    encoding: 'utf8',
  })) {
    if (!headed) {
      if (
        record.length !== CCD_LEA_HEADER.length ||
        CCD_LEA_HEADER.some((name, i) => record[i]?.trim() !== name)
      ) {
        throw new NcesLayoutError('the CCD LEA directory header is not the recorded one');
      }
      headed = true;
      continue;
    }
    const leaid = (record[at('LEAID')] ?? '').trim();
    const fips = (record[at('FIPST')] ?? '').trim();
    const status = Number((record[at('UPDATED_STATUS')] ?? '').trim());
    const leaType = Number((record[at('LEA_TYPE')] ?? '').trim());
    if (
      !LEAID.test(leaid) ||
      !FIPS.test(fips) ||
      !Number.isInteger(status) ||
      !Number.isInteger(leaType)
    ) {
      throw new NcesLayoutError(`CCD LEA directory line ${String(line)} is not of the layout`);
    }
    if (opts.unique && out.has(leaid)) throw new NcesLayoutError('duplicate CCD LEAID');
    const stLeaid = (record[at('ST_LEAID')] ?? '').trim();
    const website = (record[at('WEBSITE')] ?? '').trim();
    out.set(leaid, {
      leaid,
      ...(stLeaid !== '' ? { stLeaid } : {}),
      fips,
      name: (record[at('LEA_NAME')] ?? '').trim(),
      website: NO_WEBSITE.has(website) ? null : website,
      status,
      leaType,
      charter: charterOf((record[at('CHARTER_LEA')] ?? '').trim()),
      gradeLow: grade(record[at('GSLO')]),
      gradeHigh: grade(record[at('GSHI')]),
    });
  }
  return out;
}

/** One F-33 row that the Census Bureau's file also holds (it has a PID6). */
export type F33Row = {
  readonly pid6: string;
  readonly leaid: string;
  readonly fips: string;
  /** The fiscal year, from YEAR (`23` is 2023). */
  readonly year: number;
  /** V33, fall membership; null for the file's missing, not-applicable and suppressed marks. */
  readonly enrollment: number | null;
  readonly gradeLow: string | null;
  readonly gradeHigh: string | null;
};

export type F33Crosswalk = {
  /** Each PID6's row; a PID6 on more than one row is left out. */
  readonly rows: ReadonlyMap<string, F33Row>;
  /** The PID6s found on more than one row, sorted. */
  readonly ambiguous: readonly string[];
};

const F33_PID6 = F33_HEADER.indexOf('PID6');
const F33_LEAID = F33_HEADER.indexOf('LEAID');
const F33_FIPST = F33_HEADER.indexOf('FIPST');
const F33_YEAR = F33_HEADER.indexOf('YEAR');
const F33_GSLO = F33_HEADER.indexOf('GSLO');
const F33_GSHI = F33_HEADER.indexOf('GSHI');
const F33_V33 = F33_HEADER.indexOf('V33');

/**
 * The F-33 rows that carry a PID6, by PID6, after a check of the header's first columns. A row
 * whose PID6 is the file's not-applicable mark (it is not in the Census file) is passed over; a
 * row whose LEAID, FIPST or YEAR is not of its form throws NcesLayoutError.
 */
export async function readF33Crosswalk(body: Readable): Promise<F33Crosswalk> {
  const rows = new Map<string, F33Row>();
  const twice = new Set<string>();
  let lineNumber = 0;
  let width = 0;
  for await (const raw of createInterface({ input: body, crlfDelay: Infinity })) {
    lineNumber += 1;
    const cells = raw.replace(/^\uFEFF/, '').split('\t');
    if (lineNumber === 1) {
      if (F33_HEADER.some((name, i) => cells[i]?.trim() !== name)) {
        throw new NcesLayoutError('the F-33 header does not start with the recorded columns');
      }
      width = cells.length;
      continue;
    }
    if (raw.trim() === '') continue;
    const leaid = (cells[F33_LEAID] ?? '').trim();
    const fips = (cells[F33_FIPST] ?? '').trim();
    const year = (cells[F33_YEAR] ?? '').trim();
    if (cells.length !== width || !LEAID.test(leaid) || !FIPS.test(fips) || !/^\d{2}$/.test(year)) {
      throw new NcesLayoutError(`F-33 line ${String(lineNumber)} is not of the layout`);
    }
    const pid6 = (cells[F33_PID6] ?? '').trim();
    if (!PID6.test(pid6)) continue;
    if (rows.has(pid6) || twice.has(pid6)) {
      rows.delete(pid6);
      twice.add(pid6);
      continue;
    }
    const v33 = (cells[F33_V33] ?? '').trim();
    rows.set(pid6, {
      pid6,
      leaid,
      fips,
      year: 2000 + Number(year),
      enrollment: /^\d+$/.test(v33) ? Number(v33) : null,
      gradeLow: grade(cells[F33_GSLO]),
      gradeHigh: grade(cells[F33_GSHI]),
    });
  }
  if (lineNumber === 0) throw new NcesLayoutError('the F-33 file is empty');
  return { rows, ambiguous: [...twice].sort() };
}

/** The school crosswalk a state's joins use: each PID6's NCES id, and the PID6s F-33 gave. */
export type SchoolCrosswalk = {
  readonly ids: ReadonlyMap<string, string>;
  /** The PID6s whose id is F-33's because the Census file's gave no TIGER feature or none at all. */
  readonly fromF33: ReadonlySet<string>;
};

/**
 * Each PID6's NCES id for the school joins (D-311): the Census school finance file's NCESID when
 * a school layer holds it; else F-33's LEAID when a school layer holds that; else the Census id,
 * then F-33's, which join nothing but still name the agency. By codes only.
 */
export function schoolCrosswalk(
  census: ReadonlyMap<string, string> | null,
  f33: ReadonlyMap<string, F33Row> | null,
  inSchoolLayer: (geoid: string) => boolean,
): SchoolCrosswalk {
  const ids = new Map<string, string>();
  const fromF33 = new Set<string>();
  const pid6s = new Set([...(census?.keys() ?? []), ...(f33?.keys() ?? [])]);
  for (const pid6 of pid6s) {
    const primary = census?.get(pid6) ?? null;
    const second = f33?.get(pid6)?.leaid ?? null;
    if (primary !== null && inSchoolLayer(primary)) {
      ids.set(pid6, primary);
    } else if (second !== null && inSchoolLayer(second)) {
      ids.set(pid6, second);
      fromF33.add(pid6);
    } else {
      const either = primary ?? second;
      if (either !== null) ids.set(pid6, either);
    }
  }
  return { ids, fromF33 };
}

/** A website the directory gives a school unit the listing gives none, with its proof. */
export type NcesWebsite = { readonly address: string; readonly meta: FieldMetaRow };

/**
 * The directory's website of an operating agency, as an address to validate, with the field's
 * proof: the directory file and its row. Null for a closed, inactive or future agency, or one
 * with no website.
 */
export function ncesWebsite(lea: CcdLea | undefined, checkedAt: string): NcesWebsite | null {
  if (lea === undefined || lea.website === null || !OPERATING.has(lea.status)) return null;
  return {
    address: lea.website,
    meta: {
      source_url: CCD_LEA.url,
      quote: `LEAID ${lea.leaid}: WEBSITE ${lea.website}`.slice(0, 2000),
      confidence: 'medium',
      checked_at: checkedAt,
    },
  };
}

/** The NCES files a run read: each may be absent, and the base load goes on without it. */
export type NcesInputs = {
  readonly f33: F33Crosswalk | null;
  readonly leas: ReadonlyMap<string, CcdLea> | null;
  /** The datasets that answered `needs_seed` with no stored copy. */
  readonly needsSeed: readonly string[];
};

const ZIP_TYPE = /zip/i;

async function readZipped<T>(
  ctx: RunContext,
  spec: typeof CCD_LEA | typeof F33,
  read: (body: Readable) => Promise<T>,
): Promise<{ value: T } | { reason: string }> {
  let key: string;
  try {
    key = await requireDatasetFile(ctx, {
      dataset: spec.dataset,
      edition: spec.edition,
      url: spec.url,
      file: spec.file,
      expectContentType: ZIP_TYPE,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) return { reason: error.reason };
    throw error;
  }
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    return { value: await read(await openZipEntry(temp.path, spec.entry)) };
  } finally {
    await temp.remove();
  }
}

async function readNces(ctx: RunContext): Promise<NcesInputs> {
  const needsSeed: string[] = [];
  const f33 = await readZipped(ctx, F33, readF33Crosswalk);
  if ('reason' in f33) {
    ctx.log.warn('nces.unavailable', { dataset: F33.dataset, reason: f33.reason });
    if (f33.reason === 'needs_seed') needsSeed.push(F33.dataset);
  } else {
    ctx.log.info('nces.f33_read', {
      pid6s: f33.value.rows.size,
      ambiguous: f33.value.ambiguous.length,
    });
  }
  const leas = await readZipped(ctx, CCD_LEA, readCcdLeaDirectory);
  if ('reason' in leas) {
    ctx.log.warn('nces.unavailable', { dataset: CCD_LEA.dataset, reason: leas.reason });
    if (leas.reason === 'needs_seed') needsSeed.push(CCD_LEA.dataset);
  } else {
    ctx.log.info('nces.ccd_lea_read', { agencies: leas.value.size });
  }
  return {
    f33: 'value' in f33 ? f33.value : null,
    leas: 'value' in leas ? leas.value : null,
    needsSeed,
  };
}

const runInputs = new WeakMap<RunContext, Promise<NcesInputs>>();
const runCcdLeas = new WeakMap<RunContext, Promise<ReadonlyMap<string, CcdLea> | null>>();

/** The NCES files, fetched with conditional requests and read once per run. */
export function loadNces(ctx: RunContext): Promise<NcesInputs> {
  let found = runInputs.get(ctx);
  if (found === undefined) {
    found = readNces(ctx);
    runInputs.set(ctx, found);
  }
  return found;
}

/** Loads only the NCES CCD LEA directory once per run, without fetching F-33. */
export function loadCcdLeaDirectory(ctx: RunContext): Promise<ReadonlyMap<string, CcdLea> | null> {
  let found = runCcdLeas.get(ctx);
  if (found === undefined) {
    found = (async () => {
      const existingNces = runInputs.get(ctx);
      if (existingNces !== undefined) {
        return (await existingNces).leas;
      }
      const leas = await readZipped(ctx, CCD_LEA, readCcdLeaDirectory);
      if ('reason' in leas) {
        ctx.log.warn('nces.unavailable', { dataset: CCD_LEA.dataset, reason: leas.reason });
        return null;
      }
      ctx.log.info('nces.ccd_lea_read', { agencies: leas.value.size });
      return leas.value;
    })();
    runCcdLeas.set(ctx, found);
  }
  return found;
}
