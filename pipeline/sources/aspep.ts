// The Census Bureau's Annual Survey of Public Employment & Payroll (ASPEP): each government's
// full-time equivalent employment, attached to its jurisdiction as office-scope context beside the
// budget. The 2018 individual unit files are the newest that state part-time hours and full-time
// equivalent employment; from 2019 the files give only employee counts and payroll. The 2018 files
// name a unit by its 14-character legacy ID alone, so the 2022 Census of Governments employment
// ID file, which gives each legacy ID its 6-digit unit ID (the PID6 of the unit listing), joins
// them to the jurisdictions.
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import type { BJurisdiction, FieldMetaMap, FieldMetaRow } from '@citizenrun/shared';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import { resolve } from '../lib/confidence.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { stateKey } from '../stages/base/jurisdictions.ts';
import { datasetTempFile, ensureDatasetFile, readEditionRecord } from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';

export const SOURCE_IDS = ['aspep-2018', 'aspep-2022'] as const;

const DATASETS = 'https://www2.census.gov/programs-surveys/apes/datasets/';

/** The 2018 individual unit files: the data file with full-time equivalent employment. */
export const FTE_FILE = Object.freeze({
  dataset: 'aspep-2018',
  edition: '2018',
  year: 2018,
  url: `${DATASETS}2018/2018_individual_unit_files.zip`,
  file: '2018_individual_unit_files.zip',
  data: /^(?:[^/]+\/)?18empst\.txt$/,
  ids: /^(?:[^/]+\/)?18empid\.txt$/,
} as const);

/** The 2022 Census of Governments employment files: the ID file with each unit's PID6. */
export const CROSSWALK_FILE = Object.freeze({
  dataset: 'aspep-2022',
  edition: '2022',
  year: 2022,
  url: `${DATASETS}2022/2022%20COG-E%20Individual%20Unit%20Files.zip`,
  file: '2022-cog-e-individual-unit-files.zip',
  ids: /^(?:[^/]+\/)?22empid\.txt$/,
} as const);

/**
 * The 2018 data file's record layout, from the zip's technical documentation (section 1.1,
 * "Record Length 94 Characters"), as zero-based [start, end) character ranges. Item code 000 is
 * "Total - All Government Employment Functions"; the counts are those of March.
 */
export const FTE_LAYOUT = Object.freeze({
  recordLength: 94,
  id: [0, 14],
  item: [17, 20],
  fullTime: [20, 30],
  partTime: [46, 56],
  partTimeHours: [72, 82],
  fte: [84, 94],
  totalItem: '000',
} as const);

/**
 * The ID file's record layout (section 1.2): 206 characters in 2018, 213 from the 2021 revision on,
 * which adds the New Individual Unit ID (the PID6) at positions 208 to 213.
 */
export const ID_LAYOUT = Object.freeze({
  legacyLength: 206,
  withPid6Length: 213,
  id: [0, 14],
  name: [14, 78],
  fipsState: [109, 111],
  pid6: [207, 213],
} as const);

/** A line or a zip that does not follow the recorded layout. */
export class AspepLayoutError extends Error {
  override readonly name = 'AspepLayoutError';
}

/** The legacy ID: state code, unit type code, county code, unit number, supplement and sub code. */
const LEGACY_ID = /^\d{14}$/;
const ITEM = /^\d{3}$/;
const COUNT = /^ *\d+$/;
const FIPS = /^\d{2}$/;
const PID6 = /^\d{6}$/;

/** The unit type code of a state government (section 2.2), the third character of the ID. */
const STATE_TYPE = '0';
/** The legacy ID's state code of the United States line of an ID file. */
const NATION_CODE = '00';

const slice = (line: string, [start, end]: readonly [number, number]): string =>
  line.slice(start, end);

function lines(body: Readable): AsyncIterable<string> {
  return createInterface({ input: body, crlfDelay: Infinity });
}

/** One government's total line of the 2018 data file. */
export type FteLine = {
  readonly legacyId: string;
  readonly fte: number;
  /** The line as the file writes it, trailing blanks dropped: the value's quote. */
  readonly line: string;
};

/**
 * The item 000 lines of the 2018 data file, by legacy ID. A blank line is passed over; any other
 * line that is not 94 characters, or whose ID, item code or counts are not of their form, throws
 * AspepLayoutError with its line number, as does a second total line for one ID.
 */
export async function readFteTotals(body: Readable): Promise<ReadonlyMap<string, FteLine>> {
  const L = FTE_LAYOUT;
  const out = new Map<string, FteLine>();
  let lineNumber = 0;
  for await (const raw of lines(body)) {
    lineNumber += 1;
    if (raw.trim() === '') continue;
    const line = raw.trimEnd();
    const legacyId = slice(line, L.id);
    const item = slice(line, L.item);
    const fte = slice(line, L.fte);
    if (
      raw.length !== L.recordLength ||
      !LEGACY_ID.test(legacyId) ||
      !ITEM.test(item) ||
      !COUNT.test(slice(line, L.fullTime)) ||
      !COUNT.test(slice(line, L.partTime)) ||
      !COUNT.test(fte)
    ) {
      throw new AspepLayoutError(`data file line ${String(lineNumber)} is not of the layout`);
    }
    if (item !== L.totalItem) continue;
    if (out.has(legacyId)) {
      throw new AspepLayoutError(`data file line ${String(lineNumber)}: a second total line`);
    }
    out.set(legacyId, { legacyId, fte: Number(fte.trim()), line });
  }
  return out;
}

/** One unit of an ID file. */
export type UnitId = {
  readonly legacyId: string;
  readonly name: string;
  readonly fipsState: string;
  /** The 6-digit unit ID; null in a file of the 2018 layout. */
  readonly pid6: string | null;
};

/**
 * The units of an ID file, by legacy ID. With `withPid6`, every line must be of the 213-character
 * layout and carry a 6-digit unit ID; without, of the 206-character one. The United States line is
 * passed over. A line not of its layout, or a second line for one ID, throws AspepLayoutError.
 */
export async function readUnitIds(
  body: Readable,
  opts: { readonly withPid6: boolean },
): Promise<ReadonlyMap<string, UnitId>> {
  const L = ID_LAYOUT;
  const length = opts.withPid6 ? L.withPid6Length : L.legacyLength;
  const out = new Map<string, UnitId>();
  let lineNumber = 0;
  for await (const line of lines(body)) {
    lineNumber += 1;
    if (line.trim() === '') continue;
    const legacyId = slice(line, L.id);
    const fipsState = slice(line, L.fipsState);
    const pid6 = opts.withPid6 ? slice(line, L.pid6) : null;
    if (line.length !== length || !LEGACY_ID.test(legacyId) || !FIPS.test(fipsState)) {
      throw new AspepLayoutError(`ID file line ${String(lineNumber)} is not of the layout`);
    }
    if (legacyId.startsWith(NATION_CODE)) continue;
    if (pid6 !== null && !PID6.test(pid6)) {
      throw new AspepLayoutError(`ID file line ${String(lineNumber)} has no unit ID`);
    }
    if (out.has(legacyId)) {
      throw new AspepLayoutError(`ID file line ${String(lineNumber)}: a second line for its ID`);
    }
    out.set(legacyId, { legacyId, name: slice(line, L.name).trim(), fipsState, pid6 });
  }
  return out;
}

/** A government's full-time equivalent employment, its year, and the line it was read from. */
export type Employees = {
  readonly fte: number;
  readonly year: number;
  readonly legacyId: string;
  readonly line: string;
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

export type EmployeeTable = {
  /** Local governments by PID6. */
  readonly byPid6: ReadonlyMap<string, Employees>;
  /** State governments by FIPS state code. */
  readonly stateByFips: ReadonlyMap<string, Employees>;
  /** Total lines whose ID the 2018 ID file lacks. */
  readonly unlisted: number;
  /** Local totals whose legacy ID the crosswalk lacks (a unit gone by 2022, or renumbered). */
  readonly unjoined: number;
  /** Local totals whose crosswalk line places the unit in another state. */
  readonly stateMismatch: number;
  /** Local totals that share a PID6 with another, so none of them is kept. */
  readonly ambiguous: number;
};

/**
 * Each government's full-time equivalent employment by where it joins: a state government (type 0)
 * by the FIPS state of its 2018 ID line, a local one by the PID6 the crosswalk gives its legacy ID
 * when the crosswalk places it in the same state. Pure.
 */
export function joinEmployees(input: {
  readonly totals: ReadonlyMap<string, FteLine>;
  readonly ids2018: ReadonlyMap<string, UnitId>;
  readonly crosswalk: ReadonlyMap<string, UnitId>;
  readonly sourceUrl: string;
  readonly checkedAt: string;
}): EmployeeTable {
  const stateByFips = new Map<string, Employees>();
  const claims = new Map<string, Employees[]>();
  let unlisted = 0;
  let unjoined = 0;
  let stateMismatch = 0;
  for (const total of input.totals.values()) {
    const unit = input.ids2018.get(total.legacyId);
    if (unit === undefined) {
      unlisted += 1;
      continue;
    }
    const employees: Employees = {
      fte: total.fte,
      year: FTE_FILE.year,
      legacyId: total.legacyId,
      line: total.line,
      sourceUrl: input.sourceUrl,
      checkedAt: input.checkedAt,
    };
    if (total.legacyId.charAt(2) === STATE_TYPE) {
      stateByFips.set(unit.fipsState, employees);
      continue;
    }
    const pid6 = input.crosswalk.get(total.legacyId)?.pid6 ?? null;
    if (pid6 === null) {
      unjoined += 1;
      continue;
    }
    if (input.crosswalk.get(total.legacyId)?.fipsState !== unit.fipsState) {
      stateMismatch += 1;
      continue;
    }
    claims.set(pid6, [...(claims.get(pid6) ?? []), employees]);
  }
  const byPid6 = new Map<string, Employees>();
  let ambiguous = 0;
  for (const [pid6, claimed] of claims) {
    const [only] = claimed;
    if (only !== undefined && claimed.length === 1) {
      byPid6.set(pid6, only);
    } else {
      ambiguous += claimed.length;
    }
  }
  return { byPid6, stateByFips, unlisted, unjoined, stateMismatch, ambiguous };
}

// ---------------------------------------------------------------------------------------------
// The run's inputs

export type AspepInputs = {
  /** Null when the 2018 files or the crosswalk could not be read: every value stays null. */
  readonly table: EmployeeTable | null;
  /** The dataset editions read, for the stage's `_meta.json`. */
  readonly used: readonly (readonly [string, string])[];
};

const ZIP_TYPE = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;

/** The stored file's key after a download or a confirmation, or the earlier copy; null when none. */
async function obtain(ctx: RunContext, opts: EnsureDatasetFileOptions): Promise<string | null> {
  const result = await ensureDatasetFile(ctx, opts);
  if ('key' in result) return result.key;
  const reason = 'needsSeed' in result ? 'needs_seed' : result.failed;
  const record = await readEditionRecord(ctx, opts.dataset, opts.edition);
  const key = bucketKeys.dataset(opts.dataset, opts.edition, opts.file);
  if (
    record?.files.some((file) => file.name === opts.file) === true &&
    (await ctx.bucket.head(key)) !== null
  ) {
    ctx.log.warn('dataset.previous_file', { dataset: opts.dataset, edition: opts.edition, reason });
    return key;
  }
  ctx.log.warn('aspep.unavailable', { dataset: opts.dataset, edition: opts.edition, reason });
  return null;
}

/** The day the stored edition was downloaded or last confirmed unchanged, as an instant. */
async function checkedAtOf(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await readEditionRecord(ctx, dataset, edition);
  const day = record === null ? ctx.today : (record.confirmed_on ?? record.downloaded_on);
  return `${day}T00:00:00.000Z`;
}

/** The one entry of a zip whose name matches `pattern`. */
async function entryOf(path: string, pattern: RegExp, what: string): Promise<string> {
  const found = (await listZip(path)).filter((entry) => pattern.test(entry.name));
  const [entry] = found;
  if (entry === undefined || found.length > 1) {
    throw new AspepLayoutError(`the zip does not hold one ${what}`);
  }
  return entry.name;
}

/** Reads a stored zip through a temporary file, removed afterwards. */
async function withZip<T>(
  ctx: RunContext,
  key: string,
  read: (path: string) => Promise<T>,
): Promise<T> {
  const temp = await datasetTempFile(ctx, key, '.zip');
  try {
    return await read(temp.path);
  } finally {
    await temp.remove();
  }
}

async function loadAspep(ctx: RunContext): Promise<AspepInputs> {
  const fteKey = await obtain(ctx, {
    dataset: FTE_FILE.dataset,
    edition: FTE_FILE.edition,
    url: FTE_FILE.url,
    file: FTE_FILE.file,
    expectContentType: ZIP_TYPE,
  });
  if (fteKey === null) return { table: null, used: [] };
  const crosswalkKey = await obtain(ctx, {
    dataset: CROSSWALK_FILE.dataset,
    edition: CROSSWALK_FILE.edition,
    url: CROSSWALK_FILE.url,
    file: CROSSWALK_FILE.file,
    expectContentType: ZIP_TYPE,
  });
  if (crosswalkKey === null) return { table: null, used: [] };

  const { totals, ids2018 } = await withZip(ctx, fteKey, async (path) => ({
    totals: await readFteTotals(
      await openZipEntry(path, await entryOf(path, FTE_FILE.data, 'data file')),
    ),
    ids2018: await readUnitIds(
      await openZipEntry(path, await entryOf(path, FTE_FILE.ids, 'ID file')),
      { withPid6: false },
    ),
  }));
  const crosswalk = await withZip(ctx, crosswalkKey, async (path) =>
    readUnitIds(await openZipEntry(path, await entryOf(path, CROSSWALK_FILE.ids, 'ID file')), {
      withPid6: true,
    }),
  );
  const table = joinEmployees({
    totals,
    ids2018,
    crosswalk,
    sourceUrl: FTE_FILE.url,
    checkedAt: await checkedAtOf(ctx, FTE_FILE.dataset, FTE_FILE.edition),
  });
  ctx.log.info('aspep.read', {
    totals: totals.size,
    local: table.byPid6.size,
    states: table.stateByFips.size,
    unlisted: table.unlisted,
    unjoined: table.unjoined,
    stateMismatch: table.stateMismatch,
    ambiguous: table.ambiguous,
  });
  return {
    table,
    used: [
      [FTE_FILE.dataset, FTE_FILE.edition],
      [CROSSWALK_FILE.dataset, CROSSWALK_FILE.edition],
    ],
  };
}

const runInputs = new WeakMap<RunContext, Promise<AspepInputs>>();

/**
 * The ASPEP files of the run, downloaded or confirmed and read once per run (the files are
 * national; each state takes its rows). A file the fetcher cannot get falls back on its stored
 * copy; with neither, the table is absent and every jurisdiction's value stays null.
 */
export function readAspep(ctx: RunContext): Promise<AspepInputs> {
  let found = runInputs.get(ctx);
  if (found === undefined) {
    found = loadAspep(ctx);
    runInputs.set(ctx, found);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// The jurisdiction rows

/** The `field_meta` key of the value. */
export const EMPLOYEES_FIELD = 'government_employees_fte';

/** The coverage counter: how many of a state's jurisdiction rows carry the value. */
export const EMPLOYEES_COUNTER = 'employees:fte';

/** The value's proof: the 2018 data line it was read from, through PIPE-confidence. */
export function employeesMeta(employees: Employees, now: Date): FieldMetaRow | null {
  const resolved = resolve(
    EMPLOYEES_FIELD,
    [
      {
        kind: 'dataset',
        value: employees.fte,
        source_url: employees.sourceUrl,
        quote: employees.line,
        rule_citation: null,
        checked_at: employees.checkedAt,
      },
    ],
    now,
  );
  return resolved.value === employees.fte ? resolved.meta : null;
}

/**
 * A jurisdiction row with its two employee fields replaced: `government_employees_fte`,
 * `government_employees_year` and the `government_employees_fte` entry of `field_meta`, which
 * keeps its place among the other entries. Null clears all three.
 */
export function withEmployees(
  row: BJurisdiction,
  employees: Employees | null,
  now: Date,
): BJurisdiction {
  const meta = employees === null ? null : employeesMeta(employees, now);
  const kept = meta === null ? null : employees;
  const fieldMeta: FieldMetaMap = {};
  let placed = false;
  for (const [key, value] of Object.entries(row.field_meta)) {
    if (key === EMPLOYEES_FIELD) {
      if (meta !== null) fieldMeta[key] = meta;
      placed = true;
    } else {
      fieldMeta[key] = value;
    }
  }
  if (!placed && meta !== null) fieldMeta[EMPLOYEES_FIELD] = meta;
  return BJurisdictionSchema.parse({
    ...row,
    government_employees_fte: kept?.fte ?? null,
    government_employees_year: kept?.year ?? null,
    field_meta: fieldMeta,
  });
}

/** The kinds of jurisdiction a Census unit ID names a government of. */
const GOVERNMENT_KINDS: ReadonlySet<BJurisdiction['kind']> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);

/** The employees of one row of `state`: the state government by FIPS, a local one by PID6. */
function employeesOf(table: EmployeeTable, fips: string, row: BJurisdiction): Employees | null {
  if (row.kind === 'state') {
    return row.source_key === stateKey(row.state) ? (table.stateByFips.get(fips) ?? null) : null;
  }
  if (!GOVERNMENT_KINDS.has(row.kind) || row.census_id === null) return null;
  return table.byPid6.get(row.census_id) ?? null;
}

/**
 * The state's jurisdiction rows with the employee fields set from the table (a row the table does
 * not name gets null, and with no table every row does), and how many carry a value.
 */
export function attachEmployees(
  inputs: AspepInputs,
  state: string,
  rows: readonly BJurisdiction[],
  now: Date,
): { rows: BJurisdiction[]; withValue: number } {
  const { table } = inputs;
  const fips = PIPELINE_STATES.find((entry) => entry.code === state)?.fips;
  let withValue = 0;
  const out = rows.map((row) => {
    const employees = table === null || fips === undefined ? null : employeesOf(table, fips, row);
    const next = withEmployees(row, employees, now);
    if (next.government_employees_fte !== null && next.government_employees_fte !== undefined) {
      withValue += 1;
    }
    return next;
  });
  return { rows: out, withValue };
}
