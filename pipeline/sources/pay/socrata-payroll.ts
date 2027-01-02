// City and county payroll datasets on Socrata portals, listed in data/pay/socrata-payroll.yaml
// (PIPE-pay). Each dataset is read by one SoQL request a year (each of its `year_values`, D-1024) that
// selects only its title, amount and year columns and filters to its mapped titles and that year, so
// no name, employee id or department column is ever requested (D-084, D-116). Each answer is stored
// as `datasets/<dataset id>/<year>/answer.json` through the fetcher with a conditional request
// (D-945); an answer that holds any other column is refused.
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { loadSocrataPayroll } from '../../pay/data-files.ts';
import type { SocrataPayrollDataset } from '../../pay/data-files.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type {
  PayRegister,
  RegisterEdition,
  RegisterRate,
  RegisterRecord,
} from '../../pay/register.ts';
import { normalizePosition, unitByPid6 } from '../../pay/units.ts';
import type { UnitIndex } from '../../pay/units.ts';
import { ensureDatasetFile, readEditionRecord } from '../dataset.ts';
import { appendAll } from '../../lib/arrays.ts';

/** The data/sources.yaml ids of data/pay/socrata-payroll.yaml's datasets (a test holds them equal). */
export const SOURCE_IDS = [
  'socrata-pay-controllerdatalacityorg-g9h8-fvhu',
  'socrata-pay-controllerdatalacityorg-i2m4-kg2v',
  'socrata-pay-cookcountydatasocratacom-h548-w4m3',
  'socrata-pay-cthrudatasocratacom-9ttk-7vz6',
  'socrata-pay-databloomingtoningov-fcnf-g862',
  'socrata-pay-databrlagov-g9vh-zeiw',
  'socrata-pay-datacambridgemagov-ixg8-tyau',
  'socrata-pay-datacincinnati-ohgov-wmj4-ygbf',
  'socrata-pay-datacityofchicagoorg-v2t2-vajc',
  'socrata-pay-datacityofchicagoorg-xzkq-xp2w',
  'socrata-pay-datacityofnewyorkus-k397-673e',
  'socrata-pay-datahubsmcgovorg-29rh-6e32',
  'socrata-pay-datamacoupincountyilgov-mvgg-3mfu',
  'socrata-pay-datamarincountygov-w7uw-fvda',
  'socrata-pay-datanjgov-iqwc-r2w7',
  'socrata-pay-datanorfolkgov-4fsk-z8s8',
  'socrata-pay-datanygov-jie5-3b37',
  'socrata-pay-dataoregongov-4cmg-5yp4',
  'socrata-pay-dataramseycountymngov-j6yb-2znn',
  'socrata-pay-dataseattlegov-2khk-5ukd',
  'socrata-pay-datasfgovorg-88g8-5mnd',
  'socrata-pay-datavermontgov-2is8-zt8g',
  'socrata-pay-datavermontgov-g7qe-dtz3',
  'socrata-pay-datavermontgov-jgqy-2smf',
  'socrata-pay-illinois-edpdatasocratacom-iu6r-a89d',
  'socrata-pay-sharefultonfultoncountygagov-y3b5-dyn6',
] as const;

/** The row limit of one request: far above the rows of the mapped titles of one year. */
export const PAYROLL_LIMIT = 5000;
/** The largest answer read (5,000 rows of three short columns are well under 1 MB). */
export const PAYROLL_MAX_BYTES = 5_000_000;
/** The stored answer's file name inside its edition folder. */
export const ANSWER_FILE = 'answer.json';
/** The edition of a dataset with no year column: its current rows. */
export const CURRENT_EDITION = 'current';

const JSON_TYPE = /^application\/json\b/i;
const FIELD = /^[a-z_][a-z0-9_]*$/;

/** A dataset's configuration that cannot make a safe request, or an answer this reader refuses. */
export class SocrataPayrollError extends Error {
  override readonly name = 'SocrataPayrollError';
  readonly reason: string;

  constructor(reason: string) {
    super(`a payroll dataset was refused: ${reason}`);
    this.reason = reason;
  }
}

function fieldName(field: string): string {
  if (!FIELD.test(field)) {
    throw new SocrataPayrollError('invalid_field');
  }
  return field;
}

/** A SoQL text literal: single quotes, a quote inside doubled. */
export function soqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** The columns a request selects, in order: title, amount and the year column when there is one. */
export function selectedColumns(dataset: SocrataPayrollDataset): string[] {
  const columns = [fieldName(dataset.title_column), fieldName(dataset.amount_column)];
  if (dataset.year_column !== null) {
    columns.push(fieldName(dataset.year_column));
  }
  return columns;
}

/** The years a dataset is read for, oldest first; empty with no year column. */
export function yearsOf(dataset: SocrataPayrollDataset): readonly number[] {
  return dataset.year_column === null ? [] : (dataset.year_values ?? []);
}

/**
 * The year a request is filtered to: `year`, else the newest of the dataset's years. Throws for a
 * dataset with a year column and no years, or for a year it does not list.
 */
function requestYear(dataset: SocrataPayrollDataset, year: number | undefined): number {
  const years = yearsOf(dataset);
  const newest = years[years.length - 1];
  if (newest === undefined) {
    throw new SocrataPayrollError('year_column_without_year');
  }
  if (year !== undefined && !years.includes(year)) {
    throw new SocrataPayrollError('year_not_listed');
  }
  return year ?? newest;
}

/** The distinct titles the request filters to, as the dataset writes them. */
function mappedTitles(dataset: SocrataPayrollDataset): string[] {
  return [...new Set(dataset.positions.map((row) => row.position))].sort();
}

/**
 * The `$where` of a request: the title column in the mapped titles and, with a year column, either
 * `date_extract_y(<col>) = <year>` for calendar-date columns (`year_column_kind: 'date'`) or
 * `<col>::text = '<year>'` for text/number year columns. The year is `year`, else the dataset's newest.
 */
export function payrollWhere(dataset: SocrataPayrollDataset, year?: number): string {
  const title = fieldName(dataset.title_column);
  let where = `${title} in(${mappedTitles(dataset).map(soqlText).join(', ')})`;
  if (dataset.filter_column !== undefined && dataset.filter_value !== undefined) {
    where = `${where} and ${fieldName(dataset.filter_column)} = ${soqlText(dataset.filter_value)}`;
  }
  if (dataset.year_column === null) {
    return where;
  }
  const filtered = requestYear(dataset, year);
  if (dataset.year_column_kind === 'date') {
    return `${where} and date_extract_y(${fieldName(dataset.year_column)}) = ${String(filtered)}`;
  }
  return `${where} and ${fieldName(dataset.year_column)}::text = ${soqlText(String(filtered))}`;
}

/** The request of a dataset for one year, by default its newest (SoQL `$select`, `$where`, `$limit`). */
export function payrollUrl(dataset: SocrataPayrollDataset, year?: number): string {
  const select = encodeURIComponent(selectedColumns(dataset).join(','));
  const where = encodeURIComponent(payrollWhere(dataset, year));
  return `https://${dataset.domain}/resource/${dataset.dataset_id}.json?$select=${select}&$where=${where}&$limit=${String(PAYROLL_LIMIT)}`;
}

/** The dataset's resource URL: the source a record cites (its data/sources.yaml `url`). */
export function resourceUrl(dataset: SocrataPayrollDataset): string {
  return `https://${dataset.domain}/resource/${dataset.dataset_id}.json`;
}

/**
 * The editions a dataset's answers are stored under, oldest first: one per year it is read for, or
 * `current` with no year column.
 */
export function editionsOf(dataset: SocrataPayrollDataset): readonly string[] {
  return dataset.year_column === null ? [CURRENT_EDITION] : yearsOf(dataset).map(String);
}

/** The dataset's positions as a title map (PIPE-pay step 3). */
export function titleMapOf(dataset: SocrataPayrollDataset): TitleMapRow[] {
  return dataset.positions.map((row) => ({
    position: row.position,
    office_type_id: row.office_type_id,
    title_contains: row.title_contains,
  }));
}

/** An amount as SODA writes it (a decimal string, or a number) in whole cents; null when it is not one. */
export function amountCents(value: unknown): number | null {
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value : '';
  if (!/^\d+(\.\d+)?$/.test(text.trim())) {
    return null;
  }
  const cents = Math.round(Number(text.trim()) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function datasetUnit(
  dataset: SocrataPayrollDataset,
): { readonly pid6: string } | { readonly state: string } {
  if (dataset.jurisdiction_key.startsWith('state:')) {
    return { state: dataset.jurisdiction_key.slice('state:'.length) };
  }
  return { pid6: dataset.jurisdiction_key.slice('census:'.length) };
}

function cellText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

/**
 * The records of one stored answer, the answer of `year`. The answer must be a JSON array of
 * objects holding only the selected columns; any other column, a year other than `year`, or another shape
 * refuses the whole answer. A row whose title is not a mapped title (after `normalizePosition`) is
 * skipped. An amount of 0, or one that is not a number, states no pay. With `rate_kind: rate` the amount is the position's rate (`salary`, the dataset's
 * period); with `paid` it is the amount paid in the year (ruling R2), which only a yearly dataset
 * gives.
 */
export function parsePayrollAnswer(
  dataset: SocrataPayrollDataset,
  json: unknown,
  year: number,
): RegisterRecord[] {
  if (!Array.isArray(json)) {
    throw new SocrataPayrollError('not_an_array');
  }
  const allowed = new Set(selectedColumns(dataset));
  const titles = new Set(dataset.positions.map((row) => normalizePosition(row.position)));
  const source = resourceUrl(dataset);
  const records: RegisterRecord[] = [];
  for (const row of json as unknown[]) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new SocrataPayrollError('not_an_object');
    }
    const cells = row as Record<string, unknown>;
    for (const key of Object.keys(cells)) {
      if (!allowed.has(key)) {
        throw new SocrataPayrollError('unexpected_column');
      }
    }
    if (dataset.year_column !== null) {
      const stated = cellText(cells[dataset.year_column]);
      const expected = String(year);
      const matches =
        dataset.year_column_kind === 'date'
          ? stated !== null &&
            /^\d{4}-\d{2}-\d{2}/.test(stated.trim()) &&
            stated.trim().slice(0, 4) === expected
          : stated !== null && stated.trim() === expected;
      if (!matches) {
        throw new SocrataPayrollError('unexpected_year');
      }
    }
    const position = cellText(cells[dataset.title_column]);
    if (position === null || !titles.has(normalizePosition(position))) {
      continue;
    }
    // A zero amount is not a stated pay: payrolls leave the column at 0 where the position's
    // pay is kept elsewhere, so 0 reads as unknown, never as an unpaid office.
    const rawGiven = amountCents(cells[dataset.amount_column]);
    const scaled =
      rawGiven === null
        ? null
        : dataset.annualize_hourly_2080
          ? rawGiven * 2080
          : dataset.annualize_semimonthly_24
            ? rawGiven * 24
            : rawGiven;
    const given =
      scaled === null ? null : dataset.round_to_dollar ? Math.round(scaled / 100) * 100 : scaled;
    const amount = given === null || given === 0 ? null : given;
    let rate: RegisterRate | null = null;
    let paid: number | null = null;
    if (amount !== null) {
      if (dataset.rate_kind === 'rate') {
        rate = { kind: 'salary', amount_cents: amount, period: dataset.period };
      } else if (dataset.period === 'year') {
        paid = amount;
      }
    }
    records.push({
      year,
      unit: datasetUnit(dataset),
      position,
      ...(dataset.year_column === 'year' &&
      dataset.period === 'year' &&
      dataset.rate_kind === 'rate' &&
      given !== null
        ? { annual_observed: true }
        : {}),
      rate,
      paid_cents: paid,
      health_cents: null,
      retirement_cents: null,
      source_url: source,
    });
  }
  return records;
}

/** The year of an edition's records: the edition's year, or the year its current answer was downloaded. */
async function recordYear(
  ctx: RunContext,
  dataset: SocrataPayrollDataset,
  edition: string,
): Promise<number | null> {
  if (edition !== CURRENT_EDITION) {
    return Number(edition);
  }
  const record = await readEditionRecord(ctx, dataset.id, CURRENT_EDITION);
  return record === null ? null : Number(record.downloaded_on.slice(0, 4));
}

/**
 * PIPE-pay step 1 for one dataset: one request a year it is read for (or its one request without a
 * year column), each conditional on its stored answer's validators, into
 * `datasets/<dataset id>/<edition>/answer.json`. A refusal, a challenge, an error or an answer that
 * is not JSON keeps that edition as it was stored. Gives the newest edition the requests confirmed
 * or stored, or null when none did.
 */
export async function fetchDataset(
  ctx: RunContext,
  dataset: SocrataPayrollDataset,
): Promise<RegisterEdition | null> {
  let newest: RegisterEdition | null = null;
  for (const edition of editionsOf(dataset)) {
    const result = await ensureDatasetFile(ctx, {
      dataset: dataset.id,
      edition,
      url: edition === CURRENT_EDITION ? payrollUrl(dataset) : payrollUrl(dataset, Number(edition)),
      file: ANSWER_FILE,
      class: 'api',
      maxBytes: PAYROLL_MAX_BYTES,
      expectContentType: JSON_TYPE,
      sourceUrl: resourceUrl(dataset),
    });
    if (!('key' in result)) {
      ctx.log.warn('socrata_payroll.fetch_failed', {
        register: dataset.id,
        edition,
        reason: 'failed' in result ? result.failed : 'needs_seed',
      });
      continue;
    }
    const record = await readEditionRecord(ctx, dataset.id, edition);
    if (record !== null) {
      newest = {
        edition: record.edition,
        downloaded_on: record.downloaded_on,
        source_url: record.source_url,
      };
    }
  }
  return newest;
}

/**
 * The records of one dataset for a state: none when the dataset's unit is not one of the state's;
 * otherwise the records of the stored answer of each year the dataset is read for, oldest first. A
 * year with no stored answer, or one the list does not name, gives no record; a refused answer
 * throws.
 */
export async function datasetRecords(
  ctx: RunContext,
  dataset: SocrataPayrollDataset,
  units: UnitIndex,
): Promise<RegisterRecord[]> {
  if (dataset.jurisdiction_key.startsWith('state:')) {
    if (units.state !== dataset.jurisdiction_key.slice('state:'.length)) {
      return [];
    }
  } else if (unitByPid6(units, dataset.jurisdiction_key.slice('census:'.length)) === null) {
    return [];
  }
  const records: RegisterRecord[] = [];
  for (const edition of editionsOf(dataset)) {
    const bytes = await ctx.bucket.getBytes(bucketKeys.dataset(dataset.id, edition, ANSWER_FILE));
    if (bytes === null) {
      continue;
    }
    const year = await recordYear(ctx, dataset, edition);
    if (year === null) {
      continue;
    }
    let json: unknown;
    try {
      json = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      throw new SocrataPayrollError('not_json');
    }
    appendAll(records, parsePayrollAnswer(dataset, json, year));
  }
  return records;
}

async function* yieldAll(
  records: Promise<readonly RegisterRecord[]>,
): AsyncIterable<RegisterRecord> {
  yield* await records;
}

/** The states a register is asked about: every state, since a dataset's state is its unit's. */
const ALL_STATES: readonly string[] = Object.freeze(PIPELINE_STATES.map((row) => row.code));

/** A pay register with the title map its positions give (PIPE-pay step 3). */
export type DatasetRegister = PayRegister & {
  titleMap(): Promise<readonly TitleMapRow[]>;
};

/**
 * One dataset as a register of its own: its id is the dataset's data/sources.yaml id. It is asked
 * about every state (`states`, by default the 51) and reads only for the state holding its unit.
 */
export function datasetRegister(
  dataset: SocrataPayrollDataset,
  states: readonly string[] = ALL_STATES,
): DatasetRegister {
  return {
    id: dataset.id,
    states,
    titleMap: () => Promise.resolve(titleMapOf(dataset)),
    fetch: (ctx) => fetchDataset(ctx, dataset),
    rows: (ctx, _state, units) => yieldAll(datasetRecords(ctx, dataset, units)),
  };
}

/** Every dataset of data/pay/socrata-payroll.yaml as its own register, with its source ids. */
export async function socrataPayrollEntries(
  dir?: string,
): Promise<{ register: DatasetRegister; sourceIds: readonly string[] }[]> {
  const file = await loadSocrataPayroll(dir);
  return file.datasets.map((dataset) => ({
    register: datasetRegister(dataset),
    sourceIds: [dataset.id],
  }));
}

/**
 * Every dataset of data/pay/socrata-payroll.yaml as one register: each dataset is requested and
 * read in turn, and a dataset whose answer is refused refuses the register's records of the state.
 * Its edition is the newest download of the datasets fetched in the run.
 */
export function makeSocrataPayrollRegister(dir?: string): PayRegister {
  let datasets: Promise<readonly SocrataPayrollDataset[]> | null = null;
  const load = () => {
    datasets ??= loadSocrataPayroll(dir).then((file) => file.datasets);
    return datasets;
  };
  return {
    id: 'socrata-payroll',
    states: ALL_STATES,
    async fetch(ctx) {
      let newest: RegisterEdition | null = null;
      for (const dataset of await load()) {
        const edition = await fetchDataset(ctx, dataset);
        if (edition !== null && (newest === null || edition.downloaded_on > newest.downloaded_on)) {
          newest = edition;
        }
      }
      return newest;
    },
    rows: (ctx, _state, units) =>
      yieldAll(
        load().then(async (list) => {
          const out: RegisterRecord[] = [];
          for (const dataset of list) {
            appendAll(out, await datasetRecords(ctx, dataset, units));
          }
          return out;
        }),
      ),
  };
}

async function* yieldFrom(
  records: Promise<AsyncIterable<RegisterRecord>>,
): AsyncIterable<RegisterRecord> {
  yield* await records;
}

/**
 * The dataset of data/pay/socrata-payroll.yaml with this id as its own register, read from the
 * file when first used: its title map is the dataset's positions, and a dataset the file does not
 * list refuses the register.
 */
export function socrataPayrollDataset(id: string, dir?: string): DatasetRegister {
  let found: Promise<DatasetRegister> | null = null;
  const load = () => {
    found ??= loadSocrataPayroll(dir).then((file) => {
      const dataset = file.datasets.find((row) => row.id === id);
      if (dataset === undefined) {
        throw new SocrataPayrollError('dataset_not_listed');
      }
      return datasetRegister(dataset);
    });
    return found;
  };
  return {
    id,
    states: ALL_STATES,
    titleMap: async () => (await load()).titleMap(),
    fetch: async (ctx) => (await load()).fetch(ctx),
    rows: (ctx, state, units) =>
      yieldFrom(load().then((register) => register.rows(ctx, state, units))),
  };
}

/** Every dataset of `SOURCE_IDS` as its own register, governed by its own data/sources.yaml row. */
export const SOCRATA_PAYROLL_ENTRIES: readonly {
  readonly register: PayRegister;
  readonly sourceIds: readonly string[];
}[] = Object.freeze(
  SOURCE_IDS.map((id) => ({ register: socrataPayrollDataset(id), sourceIds: [id] })),
);
