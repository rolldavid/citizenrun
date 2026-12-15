// State controllers', auditors' and revenue departments' annual local finance reports: the total
// expenditure each county, city, town and special district reports to its state each year, read
// beside the Census Bureau's computed budget (PIPE-budgets) as a fresher second official source.
// Three states publish theirs as files a visitor without an account downloads: the California
// State Controller's Financial Transactions Reports (ByTheNumbers, a Socrata portal, public
// domain), the Minnesota State Auditor's city, town and special district finance data, and the
// Wisconsin Department of Revenue's county and municipal revenues and expenditures. Each state's
// files are read only when that state runs.
//
// The two-source rule: a reported total of a newer period than the Census figure replaces it when
// it is within a factor of FRESHER_RATIO_MAX of it (or when the unit has no Census figure); a
// reported total of the Census figure's own period corroborates it within CORROBORATION_TOLERANCE
// (the Census figure keeps its value and gains a second source) and is a conflict beyond it.
import type { FieldConflict, FieldMetaRow } from '@citizenrun/shared';
import { FieldMetaRowSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { resolve } from '../lib/confidence.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import type { RunContext } from '../lib/runner.ts';
import { readSheetsSync } from '../lib/xlsx-sync.ts';
import { XlsxFormatError } from '../lib/xlsx.ts';
import type { Budget } from '../stages/base/budgets.ts';
import { unitKey } from '../stages/base/jurisdictions.ts';
import type { UnitKind } from '../stages/base/listing.ts';
import { ensureDatasetFile, readEditionRecord } from './dataset.ts';
import type { EnsureDatasetFileOptions } from './dataset.ts';

export const SOURCE_IDS = [
  'ca-sco-city-expenditures',
  'ca-sco-county-expenditures',
  'ca-sco-special-district-expenditures',
  'mn-osa-city-finances',
  'mn-osa-town-finances',
  'mn-osa-special-district-finances',
  'wi-dor-municipal-finances',
] as const;

/** The kinds of local government a state finance report covers. */
export type FinanceKind = Extract<UnitKind, 'county' | 'city' | 'township' | 'special_district'>;

/**
 * How a report's fiscal year meets the Census Bureau's survey year, whose data are for fiscal years
 * that ended between 1 July of the year before and 30 June of the survey year: a fiscal year that
 * ends on 30 June is in the survey of its own year, a calendar year in the survey of the next.
 */
export type FiscalPeriod = 'ends_june' | 'calendar';

/** The Census survey year a report's fiscal year falls in. */
export function censusYearOf(period: FiscalPeriod, fiscalYear: number): number {
  return period === 'calendar' ? fiscalYear + 1 : fiscalYear;
}

/** What every feed records about where its totals come from. */
type FeedBase = {
  readonly dataset: (typeof SOURCE_IDS)[number];
  readonly edition: string;
  readonly state: string;
  /** The page a value cites: the dataset's page, never a query URL. */
  readonly page: string;
  readonly period: FiscalPeriod;
  /** How the total is worked out from the report's lines. */
  readonly citation: string;
  /** The stored file of the edition. */
  readonly file: string;
};

/** A ByTheNumbers expenditures dataset, read as one aggregate query per run. */
export type ScoFeed = FeedBase & {
  readonly format: 'sco';
  readonly view: string;
  readonly kind: FinanceKind;
  readonly columns: {
    readonly name: string;
    readonly county: string | null;
    readonly year: string;
    readonly value: string;
    readonly type: string;
  };
};

/** One year's Minnesota State Auditor finance workbook. */
export type OsaFeed = FeedBase & {
  readonly format: 'osa';
  readonly url: string;
  readonly year: number;
  readonly kind: FinanceKind;
  readonly columns: { readonly name: string; readonly county: string | null };
};

/** One year's Wisconsin county and municipal revenues and expenditures workbook. */
export type DorFeed = FeedBase & {
  readonly format: 'dor';
  readonly url: string;
  readonly year: number;
};

export type StateFinanceFeed = ScoFeed | OsaFeed | DorFeed;

const SCO_HOST = 'https://bythenumbers.sco.ca.gov';
/** The first fiscal year read (D-1024). */
export const FROM_FISCAL_YEAR = 2018;
/** Categories left out of a California total: internal charges and pass-through debt. */
export const SCO_LEFT_OUT = ['Internal Service Fund', 'Conduit Financing'] as const;
/** The most rows one aggregate query returns; a full answer is refused as cut short. */
export const SCO_ROW_LIMIT = 50_000;

const SCO_CITATION =
  'Sum of the Expenditures lines of the Financial Transactions Report, Internal Service Fund and Conduit Financing left out';
const OSA_CITATION =
  'Governmental funds Total Expenditures plus each enterprise fund’s Cost of Sales, Operating Expenses and Nonoperating Expenses';
const DOR_CITATION =
  'Sub-total Expenditure (operations, capital and debt service) plus Propriety Funds - Expenses';

function sco(
  dataset: ScoFeed['dataset'],
  view: string,
  kind: FinanceKind,
  columns: ScoFeed['columns'],
): ScoFeed {
  return {
    format: 'sco',
    dataset,
    edition: `fy${String(FROM_FISCAL_YEAR)}`,
    state: 'CA',
    page: `${SCO_HOST}/d/${view}`,
    period: 'ends_june',
    citation: SCO_CITATION,
    file: 'expenditure-totals.json',
    view,
    kind,
    columns,
  };
}

const OSA_MEDIA = 'https://www.osa.state.mn.us/media/';
const OSA_DATA = 'https://www.osa.state.mn.us/forms-deadlines/forms-reports-and-data/';

function osa(
  dataset: OsaFeed['dataset'],
  year: number,
  path: string,
  kind: FinanceKind,
  page: string,
  columns: OsaFeed['columns'],
): OsaFeed {
  const file = path.slice(path.lastIndexOf('/') + 1);
  return {
    format: 'osa',
    dataset,
    edition: String(year),
    state: 'MN',
    page: `${OSA_DATA}${page}/`,
    period: 'calendar',
    citation: OSA_CITATION,
    file,
    url: `${OSA_MEDIA}${path}`,
    year,
    kind,
    columns,
  };
}

const DOR_PAGE =
  'https://www.revenue.wi.gov/Pages/Report/county-municipal-revenues-expenditures.aspx';

function dor(year: number, file: string): DorFeed {
  return {
    format: 'dor',
    dataset: 'wi-dor-municipal-finances',
    edition: String(year),
    state: 'WI',
    page: DOR_PAGE,
    period: 'calendar',
    citation: DOR_CITATION,
    file: file.toLowerCase(),
    url: `https://www.revenue.wi.gov/SLFReportscotvc/${file}`,
    year,
  };
}

const CITY = { name: 'Entity Name', county: 'ParentEntityName' } as const;
const TOWN = { name: 'Town Name', county: 'CountyName' } as const;
const DISTRICT = { name: 'Entity Name', county: null } as const;

/** Every file read, by state, as each publisher lists it (verified 2026-12-15). */
export const FEEDS: readonly StateFinanceFeed[] = Object.freeze([
  sco('ca-sco-city-expenditures', 'ju3w-4gxp', 'city', {
    name: 'entity_name',
    county: 'county',
    year: 'fiscal_year',
    value: 'value',
    type: 'type',
  }),
  sco('ca-sco-county-expenditures', 'uctr-c2j8', 'county', {
    name: 'entity_name',
    county: null,
    year: 'fiscal_year',
    value: 'values',
    type: 'type',
  }),
  sco('ca-sco-special-district-expenditures', 'm9u3-wdam', 'special_district', {
    name: 'entityname',
    county: 'county',
    year: 'fiscalyear',
    value: 'value',
    type: 'sd_type',
  }),
  osa('mn-osa-city-finances', 2021, 'nvghbnw1/cired_21_data.xlsx', 'city', 'cities', CITY),
  osa('mn-osa-city-finances', 2022, 'eg3pcaz3/cired_22_data.xlsx', 'city', 'cities', CITY),
  osa('mn-osa-city-finances', 2023, 'x30lkoud/cired_23_data.xlsx', 'city', 'cities', CITY),
  osa('mn-osa-town-finances', 2023, 'ooqdopiz/tnfinances_23_data.xlsx', 'township', 'towns', TOWN),
  ...(
    [
      [2019, 'p1ekvyim/sdred_data_19.xlsx'],
      [2020, 'bqdn5jao/sdred_data_20.xlsx'],
      [2021, 'g4tndacr/sdred_data_21.xlsx'],
      [2022, 'us0jkqkc/sdred_data_22.xlsx'],
      [2023, 'jh2p43s2/sdred_data_23.xlsx'],
    ] as const
  ).map(([year, path]) =>
    osa(
      'mn-osa-special-district-finances',
      year,
      path,
      'special_district',
      'special-districts',
      DISTRICT,
    ),
  ),
  dor(2023, 'cmreb2023.xlsx'),
  dor(2024, 'CMREB2024.xlsx'),
]);

/** The feeds of one state. */
export function feedsOf(state: string): readonly StateFinanceFeed[] {
  return FEEDS.filter((feed) => feed.state === state);
}

/** A file whose sheets or columns are not the ones recorded. */
export class StateFinanceLayoutError extends Error {
  override readonly name = 'StateFinanceLayoutError';
}

/** One government's total expenditure for one fiscal year, as its state's report gives it. */
export type ReportedTotal = {
  readonly dataset: string;
  readonly edition: string;
  /** The government within its dataset: the same across the dataset's years. */
  readonly entity: string;
  readonly kind: FinanceKind;
  readonly name: string;
  /** The county the report places the government in; null when the report names none. */
  readonly county: string | null;
  readonly fiscalYear: number;
  readonly period: FiscalPeriod;
  /** Whole cents; may be negative where a report nets recoveries. */
  readonly cents: number;
  readonly quote: string;
  readonly sourceUrl: string;
  readonly citation: string;
  readonly checkedAt: string;
};

const AMOUNT = /^-?\d+(\.\d+)?$/;

/** A cell's amount in dollars; null for an empty cell, and a layout error for any other text. */
function amountOf(value: string | null | undefined, where: string): number | null {
  if (value === null || value === undefined) return null;
  const text = value.trim().replace(/,/g, '');
  if (text === '') return null;
  if (!AMOUNT.test(text)) {
    throw new StateFinanceLayoutError(`${where}: "${text.slice(0, 40)}" is not an amount`);
  }
  return Number(text);
}

const toCents = (dollars: number): number => Math.round(dollars * 100);

/** A government's key within one file or dataset: its name and county as the report writes them. */
const entityKey = (name: string, county: string | null): string =>
  `${name.toUpperCase()}|${(county ?? '').toUpperCase()}`;

/** A dollar amount as the quote prints it: the report's figure, without separators. */
const printed = (dollars: number): string => String(dollars);

// ---------------------------------------------------------------------------------------------
// California: the State Controller's ByTheNumbers datasets

/** The aggregate query of one dataset: each government's sum of expenditure lines by year. */
export function scoQueryUrl(feed: ScoFeed): string {
  const c = feed.columns;
  const keys = [c.name, ...(c.county === null ? [] : [c.county]), c.year].join(',');
  const params = new URLSearchParams({
    $select: `${keys},sum(${c.value}) as total,count(*) as lines`,
    $where: `${c.year}>=${String(FROM_FISCAL_YEAR)} AND ${c.type}='Expenditures' AND category not in (${SCO_LEFT_OUT.map((value) => `'${value}'`).join(',')})`,
    $group: keys,
    $order: keys,
    $limit: String(SCO_ROW_LIMIT),
  });
  return `${SCO_HOST}/resource/${feed.view}.json?${params.toString()}`;
}

const ScoRowSchema = z.record(z.string(), z.string());

/** The totals of one aggregate answer; a row without its name, year or total is a layout error. */
export function readScoTotals(
  body: unknown,
  feed: ScoFeed,
  checkedAt: string,
): readonly ReportedTotal[] {
  const parsed = z.array(ScoRowSchema).safeParse(body);
  if (!parsed.success) {
    throw new StateFinanceLayoutError(`${feed.dataset}: the answer is not a list of rows`);
  }
  if (parsed.data.length >= SCO_ROW_LIMIT) {
    throw new StateFinanceLayoutError(`${feed.dataset}: the answer reached the row limit`);
  }
  const c = feed.columns;
  return parsed.data.map((row, index) => {
    const where = `${feed.dataset} row ${String(index + 1)}`;
    const name = row[c.name]?.trim() ?? '';
    const county = c.county === null ? null : (row[c.county]?.trim() ?? '');
    const year = Number(row[c.year]);
    const total = amountOf(row['total'], where);
    const lines = Number(row['lines']);
    if (
      name === '' ||
      county === '' ||
      !Number.isInteger(year) ||
      year < FROM_FISCAL_YEAR ||
      total === null ||
      !Number.isInteger(lines)
    ) {
      throw new StateFinanceLayoutError(`${where} is not of the recorded layout`);
    }
    return {
      dataset: feed.dataset,
      edition: feed.edition,
      entity: entityKey(name, county),
      kind: feed.kind,
      name,
      county,
      fiscalYear: year,
      period: feed.period,
      cents: toCents(total),
      quote: `${feed.kind === 'county' ? `${name} County` : name}${county === null ? '' : ` (${county} County)`}, fiscal year ${String(year - 1)}-${String(year).slice(2)}: Expenditures total ${printed(total)} over ${String(lines)} lines, ${SCO_LEFT_OUT.join(' and ')} left out`,
      sourceUrl: feed.page,
      citation: feed.citation,
      checkedAt,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Workbooks

type Sheet = { readonly name: string; readonly rows: readonly (readonly (string | null)[])[] };

const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();

function sheetNamed(sheets: readonly Sheet[], name: string, file: string): Sheet {
  const found = sheets.find((sheet) => clean(sheet.name) === name);
  if (found === undefined) {
    throw new StateFinanceLayoutError(`${file}: no sheet "${name}"`);
  }
  return found;
}

/** The column positions of `wanted` in the sheet's first row. */
function columnsOf(
  sheet: Sheet,
  wanted: readonly string[],
  file: string,
): ReadonlyMap<string, number> {
  const header = (sheet.rows[0] ?? []).map((cell) => clean(cell));
  const out = new Map<string, number>();
  for (const column of wanted) {
    const at = header.indexOf(column);
    if (at < 0) {
      throw new StateFinanceLayoutError(`${file} sheet "${sheet.name}": no column "${column}"`);
    }
    out.set(column, at);
  }
  return out;
}

function cellOf(
  row: readonly (string | null)[],
  columns: ReadonlyMap<string, number>,
  name: string,
) {
  const at = columns.get(name);
  return at === undefined ? null : (row[at] ?? null);
}

// ---------------------------------------------------------------------------------------------
// Minnesota: the State Auditor's finance data

export const OSA_GOVERNMENTAL = 'Governmental Funds';
export const OSA_ENTERPRISE = 'Enterprise Funds';
const OSA_YEAR = 'FinancialYear';
const OSA_TOTAL = 'Total Expenditures';
const OSA_ENTERPRISE_PARTS = [
  'Cost of Sales',
  'Operating Expenses',
  'Nonoperating Expenses',
] as const;

/**
 * The totals of one State Auditor workbook: each government's governmental funds Total
 * Expenditures plus its enterprise funds' expenses. A government listed twice in the
 * governmental sheet is left out; a row without a name or total is passed over.
 */
export function readOsaTotals(
  workbook: Uint8Array,
  feed: OsaFeed,
  checkedAt: string,
): readonly ReportedTotal[] {
  const sheets = readSheetsSync(workbook);
  const keyColumns = [
    feed.columns.name,
    ...(feed.columns.county === null ? [] : [feed.columns.county]),
  ];
  const governmental = sheetNamed(sheets, OSA_GOVERNMENTAL, feed.file);
  const enterprise = sheetNamed(sheets, OSA_ENTERPRISE, feed.file);
  const gov = columnsOf(governmental, [...keyColumns, OSA_YEAR, OSA_TOTAL], feed.file);
  const ent = columnsOf(enterprise, [...keyColumns, ...OSA_ENTERPRISE_PARTS], feed.file);
  const keyOf = (row: readonly (string | null)[], columns: ReadonlyMap<string, number>) => {
    const name = clean(cellOf(row, columns, feed.columns.name));
    const county =
      feed.columns.county === null ? null : clean(cellOf(row, columns, feed.columns.county));
    return { name, county: county === '' ? null : county };
  };

  const expenses = new Map<string, Record<(typeof OSA_ENTERPRISE_PARTS)[number], number>>();
  enterprise.rows.slice(1).forEach((row, index) => {
    const { name, county } = keyOf(row, ent);
    if (name === '') return;
    const key = entityKey(name, county);
    const sums = expenses.get(key) ?? {
      'Cost of Sales': 0,
      'Operating Expenses': 0,
      'Nonoperating Expenses': 0,
    };
    for (const part of OSA_ENTERPRISE_PARTS) {
      const where = `${feed.file} ${OSA_ENTERPRISE} row ${String(index + 2)}`;
      sums[part] += amountOf(cellOf(row, ent, part), where) ?? 0;
    }
    expenses.set(key, sums);
  });

  const seen = new Map<string, number>();
  const rows: { key: string; total: ReportedTotal }[] = [];
  governmental.rows.slice(1).forEach((row, index) => {
    const where = `${feed.file} ${OSA_GOVERNMENTAL} row ${String(index + 2)}`;
    const { name, county } = keyOf(row, gov);
    const total = amountOf(cellOf(row, gov, OSA_TOTAL), where);
    if (name === '' || total === null) return;
    const year = Number(clean(cellOf(row, gov, OSA_YEAR)) || String(feed.year));
    if (!Number.isInteger(year)) {
      throw new StateFinanceLayoutError(`${where}: no financial year`);
    }
    const key = entityKey(name, county);
    seen.set(key, (seen.get(key) ?? 0) + 1);
    const parts = expenses.get(key) ?? {
      'Cost of Sales': 0,
      'Operating Expenses': 0,
      'Nonoperating Expenses': 0,
    };
    const dollars =
      total + parts['Cost of Sales'] + parts['Operating Expenses'] + parts['Nonoperating Expenses'];
    rows.push({
      key,
      total: {
        dataset: feed.dataset,
        edition: feed.edition,
        entity: key,
        kind: feed.kind,
        name,
        county,
        fiscalYear: year,
        period: feed.period,
        cents: toCents(dollars),
        quote: `${name}${county === null ? '' : ` (${county} County)`}, ${String(year)}: Total Expenditures ${printed(total)}; enterprise funds: Cost of Sales ${printed(parts['Cost of Sales'])}, Operating Expenses ${printed(parts['Operating Expenses'])}, Nonoperating Expenses ${printed(parts['Nonoperating Expenses'])}`,
        sourceUrl: feed.page,
        citation: feed.citation,
        checkedAt,
      },
    });
  });
  return rows.filter((row) => seen.get(row.key) === 1).map((row) => row.total);
}

// ---------------------------------------------------------------------------------------------
// Wisconsin: the Department of Revenue's county and municipal revenues and expenditures

/** The workbook's sheets and the kind of government each holds, by its municipality type code. */
export const DOR_SHEETS = ['Cities', 'Villages', 'Towns', 'Counties'] as const;
const DOR_KINDS: Readonly<Record<string, { kind: FinanceKind; word: string }>> = Object.freeze({
  C: { kind: 'city', word: 'City' },
  V: { kind: 'city', word: 'Village' },
  T: { kind: 'township', word: 'Town' },
  Y: { kind: 'county', word: 'County' },
});
const DOR_COLUMNS = [
  'CountyName',
  'Municipality',
  'MuniTypeCode',
  'Sub-total Expenditure',
  'Propriety Funds - Expenses',
] as const;

/**
 * The totals of one Department of Revenue workbook: each municipality's and county's Sub-total
 * Expenditure plus its proprietary funds' expenses. A row without a municipality is passed over;
 * a type code other than C, V, T or Y is a layout error.
 */
export function readDorTotals(
  workbook: Uint8Array,
  feed: DorFeed,
  checkedAt: string,
): readonly ReportedTotal[] {
  const sheets = readSheetsSync(workbook);
  const seen = new Map<string, number>();
  const rows: { key: string; total: ReportedTotal }[] = [];
  for (const sheetName of DOR_SHEETS) {
    const sheet = sheetNamed(sheets, sheetName, feed.file);
    const columns = columnsOf(sheet, DOR_COLUMNS, feed.file);
    sheet.rows.slice(1).forEach((row, index) => {
      const where = `${feed.file} ${sheetName} row ${String(index + 2)}`;
      const name = clean(cellOf(row, columns, 'Municipality'));
      if (name === '') return;
      const county = clean(cellOf(row, columns, 'CountyName'));
      const code = clean(cellOf(row, columns, 'MuniTypeCode'));
      const type = DOR_KINDS[code];
      if (type === undefined) {
        throw new StateFinanceLayoutError(`${where}: municipality type "${code.slice(0, 10)}"`);
      }
      const general = amountOf(cellOf(row, columns, 'Sub-total Expenditure'), where);
      if (general === null) return;
      const proprietary = amountOf(cellOf(row, columns, 'Propriety Funds - Expenses'), where) ?? 0;
      const key = `${code}|${entityKey(name, county)}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      const label =
        type.kind === 'county' ? `${name} County` : `${type.word} of ${name}, ${county} County`;
      rows.push({
        key,
        total: {
          dataset: feed.dataset,
          edition: feed.edition,
          entity: key,
          kind: type.kind,
          name,
          county: county === '' ? null : county,
          fiscalYear: feed.year,
          period: feed.period,
          cents: toCents(general + proprietary),
          quote: `${label}, ${String(feed.year)}: Sub-total Expenditure ${printed(general)}; Propriety Funds - Expenses ${printed(proprietary)}`,
          sourceUrl: feed.page,
          citation: feed.citation,
          checkedAt,
        },
      });
    });
  }
  return rows.filter((row) => seen.get(row.key) === 1).map((row) => row.total);
}

// ---------------------------------------------------------------------------------------------
// The join to the unit listing

/** One local government of the unit listing, by PID6. */
export type ListedUnit = {
  readonly pid6: string;
  readonly kind: UnitKind;
  readonly name: string;
  /** The listing's county area name; null when it gives none. */
  readonly county: string | null;
};

const GENERAL_PREFIX =
  /^(CITY AND COUNTY OF|CHARTER TOWNSHIP OF|CITY OF|TOWN OF|TOWNSHIP OF|VILLAGE OF|COUNTY OF) /;
const GENERAL_SUFFIX = / (CITY|TOWN|TOWNSHIP|VILLAGE|COUNTY)$/;

function plain(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\bSAINT\b/g, 'ST')
    .replace(/\bMOUNT\b/g, 'MT')
    .replace(/\bFORT\b/g, 'FT');
}

/**
 * The name a report and the listing share: capitals, no punctuation, Saint, Mount and Fort
 * shortened; for a county, city or town, without the "City of" or "County" its form adds.
 */
export function nameKey(name: string, kind: UnitKind): string {
  const text = plain(name);
  if (kind === 'special_district' || kind === 'school_district') return text;
  return text.replace(GENERAL_PREFIX, '').replace(GENERAL_SUFFIX, '');
}

/** A county's name as both sides write it, without "County". */
export function countyKey(county: string): string {
  return plain(county)
    .replace(/^COUNTY OF /, '')
    .replace(/ COUNTY$/, '');
}

export type MatchedTotals = {
  /** Each matched unit's totals, newest Census year first. */
  readonly byPid6: ReadonlyMap<string, readonly ReportedTotal[]>;
  /** Governments of the reports (one per dataset, name and county), by outcome. */
  readonly entities: number;
  readonly matched: number;
  readonly unmatched: number;
  readonly ambiguous: number;
};

/**
 * Joins the reports' governments to the listing's units of the same kind: by name and county
 * first, then by name alone when that is unique in the state. A government that fits several
 * units, and a unit that two governments fit, is left out (ambiguous).
 */
export function matchTotals(
  units: readonly ListedUnit[],
  totals: readonly ReportedTotal[],
): MatchedTotals {
  const byNameCounty = new Map<string, string[]>();
  const byName = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, pid6: string) => {
    const list = map.get(key);
    if (list === undefined) map.set(key, [pid6]);
    else list.push(pid6);
  };
  for (const unit of units) {
    const name = nameKey(unit.name, unit.kind);
    if (name === '') continue;
    push(byName, `${unit.kind}|${name}`, unit.pid6);
    if (unit.county !== null) {
      push(byNameCounty, `${unit.kind}|${name}|${countyKey(unit.county)}`, unit.pid6);
    }
  }

  const entities = new Map<string, ReportedTotal[]>();
  for (const total of totals) {
    const key = `${total.dataset}|${total.entity}`;
    const list = entities.get(key);
    if (list === undefined) entities.set(key, [total]);
    else list.push(total);
  }

  let unmatched = 0;
  let ambiguous = 0;
  const claims = new Map<string, ReportedTotal[][]>();
  for (const group of entities.values()) {
    const [first] = group;
    if (first === undefined) continue;
    const name = nameKey(first.name, first.kind);
    const withCounty =
      first.county === null
        ? undefined
        : byNameCounty.get(`${first.kind}|${name}|${countyKey(first.county)}`);
    let found: readonly string[] | undefined = withCounty;
    if (found === undefined || found.length === 0) found = byName.get(`${first.kind}|${name}`);
    if (found === undefined || found.length === 0) {
      unmatched += 1;
      continue;
    }
    const [pid6] = found;
    if (found.length > 1 || pid6 === undefined) {
      ambiguous += 1;
      continue;
    }
    const list = claims.get(pid6);
    if (list === undefined) claims.set(pid6, [group]);
    else list.push(group);
  }

  const byPid6 = new Map<string, readonly ReportedTotal[]>();
  let matched = 0;
  for (const [pid6, groups] of claims) {
    const [group] = groups;
    if (groups.length > 1 || group === undefined) {
      ambiguous += groups.length;
      continue;
    }
    matched += 1;
    byPid6.set(
      pid6,
      [...group].sort(
        (a, b) =>
          censusYearOf(b.period, b.fiscalYear) - censusYearOf(a.period, a.fiscalYear) ||
          b.fiscalYear - a.fiscalYear,
      ),
    );
  }
  return { byPid6, entities: entities.size, matched, unmatched, ambiguous };
}

// ---------------------------------------------------------------------------------------------
// The two-source budget rule

/** A same-period reported total within this share of the Census figure corroborates it. */
export const CORROBORATION_TOLERANCE = 0.1;
/** A newer reported total further than this factor from the Census figure is refused. */
export const FRESHER_RATIO_MAX = 3;

/** The coverage counters of the reconciliation; every one is a budget counter (BUDGET_COUNTER). */
export const COMPTROLLER_COUNTERS = [
  'budgets:comptroller_entities',
  'budgets:comptroller_matched',
  'budgets:comptroller_unmatched',
  'budgets:comptroller_ambiguous',
  'budgets:comptroller',
  'budgets:comptroller_corroborated',
  'budgets:comptroller_differs',
  'budgets:comptroller_implausible',
  'budgets:comptroller_negative',
] as const;
type ComptrollerCounter = (typeof COMPTROLLER_COUNTERS)[number];

/** A reported total's proof: the computed sum through PIPE-confidence, medium. */
export function reportedBudget(total: ReportedTotal, now: Date): Budget | null {
  const resolved = resolve(
    'budget_cents',
    [
      {
        kind: 'computed',
        value: total.cents,
        source_url: total.sourceUrl,
        quote: total.quote,
        rule_citation: total.citation,
        checked_at: total.checkedAt,
      },
    ],
    now,
    { keepSources: true },
  );
  if (typeof resolved.value !== 'number' || resolved.meta === null) return null;
  return { cents: resolved.value, year: total.fiscalYear, meta: resolved.meta };
}

const conflictOf = (total: ReportedTotal): FieldConflict => ({
  value: String(total.cents),
  source_url: total.sourceUrl,
  quote: total.quote,
  checked_at: total.checkedAt,
});

const RAISED: Readonly<Record<FieldMetaRow['confidence'], FieldMetaRow['confidence']>> = {
  low: 'medium',
  medium: 'high',
  high: 'high',
};

export type ReconcileInput = {
  readonly units: readonly ListedUnit[];
  /** The budgets of the Census step, by PID6. */
  readonly budgets: ReadonlyMap<string, Budget>;
  /** The Census step's conflict rows, kept. */
  readonly conflicts: readonly ConflictRow[];
  readonly totals: readonly ReportedTotal[];
};

export type Reconciled = {
  readonly budgets: ReadonlyMap<string, Budget>;
  readonly conflicts: readonly ConflictRow[];
  readonly counters: ReadonlyMap<ComptrollerCounter, number>;
};

/**
 * The budgets with the state reports applied by the two-source rule. Pure: reads no clock and
 * writes nothing.
 */
export function reconcileBudgets(input: ReconcileInput, now: Date): Reconciled {
  const counters = new Map<ComptrollerCounter, number>(
    COMPTROLLER_COUNTERS.map((name) => [name, 0]),
  );
  const add = (name: ComptrollerCounter) => counters.set(name, (counters.get(name) ?? 0) + 1);
  const matched = matchTotals(input.units, input.totals);
  counters.set('budgets:comptroller_entities', matched.entities);
  counters.set('budgets:comptroller_matched', matched.matched);
  counters.set('budgets:comptroller_unmatched', matched.unmatched);
  counters.set('budgets:comptroller_ambiguous', matched.ambiguous);

  const budgets = new Map(input.budgets);
  const conflicts = [...input.conflicts];
  for (const [pid6, all] of matched.byPid6) {
    const totals = all.filter((total) => total.cents >= 0);
    if (totals.length < all.length) add('budgets:comptroller_negative');
    const [newest] = totals;
    if (newest === undefined) continue;
    const census = input.budgets.get(pid6) ?? null;
    if (census === null) {
      const written = reportedBudget(newest, now);
      if (written !== null) {
        budgets.set(pid6, written);
        add('budgets:comptroller');
      }
      continue;
    }
    const newestYear = censusYearOf(newest.period, newest.fiscalYear);
    if (newestYear > census.year) {
      const ratio = census.cents > 0 ? newest.cents / census.cents : Infinity;
      if (ratio <= FRESHER_RATIO_MAX && ratio >= 1 / FRESHER_RATIO_MAX) {
        const written = reportedBudget(newest, now);
        if (written !== null) {
          budgets.set(pid6, written);
          add('budgets:comptroller');
          continue;
        }
      } else {
        add('budgets:comptroller_implausible');
      }
    }
    // The Census figure stays: a report of its own period corroborates it or disagrees.
    const same = totals.find(
      (total) => censusYearOf(total.period, total.fiscalYear) === census.year,
    );
    if (same === undefined) continue;
    const share =
      census.cents === 0
        ? same.cents === 0
          ? 0
          : Infinity
        : Math.abs(same.cents - census.cents) / census.cents;
    if (share <= CORROBORATION_TOLERANCE) {
      budgets.set(pid6, {
        ...census,
        meta: FieldMetaRowSchema.parse({
          ...census.meta,
          confidence: RAISED[census.meta.confidence],
          second_source_url: same.sourceUrl,
        }),
      });
      add('budgets:comptroller_corroborated');
      continue;
    }
    const conflict = conflictOf(same);
    budgets.set(pid6, {
      ...census,
      meta: FieldMetaRowSchema.parse({
        ...census.meta,
        conflict: [...(census.meta.conflict ?? []), conflict].slice(0, 5),
      }),
    });
    conflicts.push({
      table: 'jurisdictions',
      row_key: unitKey(pid6),
      field: 'budget_cents',
      chosen: {
        value: String(census.cents),
        source_url: census.meta.source_url,
        checked_at: census.meta.checked_at,
      },
      others: [conflict],
    });
    add('budgets:comptroller_differs');
  }
  return { budgets, conflicts, counters };
}

// ---------------------------------------------------------------------------------------------
// The run's inputs

export type ComptrollerInputs = {
  readonly totals: readonly ReportedTotal[];
  /** The dataset editions read, for the stage's `_meta.json`. */
  readonly used: readonly (readonly [string, string])[];
  /** Feeds whose file could not be had, by dataset and edition. */
  readonly unavailable: readonly string[];
};

const JSON_TYPE = /^application\/json\b/i;
const XLSX_TYPE =
  /^application\/(vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet|octet-stream)\b/i;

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
  ctx.log.warn('comptroller.unavailable', {
    dataset: opts.dataset,
    edition: opts.edition,
    reason,
  });
  return null;
}

/** The day the stored edition was downloaded or last confirmed unchanged, as an instant. */
async function checkedAtOf(ctx: RunContext, dataset: string, edition: string): Promise<string> {
  const record = await readEditionRecord(ctx, dataset, edition);
  const day = record === null ? ctx.today : (record.confirmed_on ?? record.downloaded_on);
  return `${day}T00:00:00.000Z`;
}

function optionsOf(feed: StateFinanceFeed): EnsureDatasetFileOptions {
  if (feed.format === 'sco') {
    return {
      dataset: feed.dataset,
      edition: feed.edition,
      url: scoQueryUrl(feed),
      file: feed.file,
      class: 'api',
      expectContentType: JSON_TYPE,
      sourceUrl: feed.page,
    };
  }
  return {
    dataset: feed.dataset,
    edition: feed.edition,
    url: feed.url,
    file: feed.file,
    expectContentType: XLSX_TYPE,
  };
}

async function readFeed(
  ctx: RunContext,
  feed: StateFinanceFeed,
  key: string,
): Promise<readonly ReportedTotal[]> {
  const bytes = await ctx.bucket.getBytes(key);
  if (bytes === null) {
    throw new StateFinanceLayoutError(`${feed.dataset} ${feed.edition}: the stored file is gone`);
  }
  const checkedAt = await checkedAtOf(ctx, feed.dataset, feed.edition);
  switch (feed.format) {
    case 'sco': {
      let body: unknown;
      try {
        body = JSON.parse(Buffer.from(bytes).toString('utf8'));
      } catch {
        throw new StateFinanceLayoutError(`${feed.dataset}: the answer is not JSON`);
      }
      return readScoTotals(body, feed, checkedAt);
    }
    case 'osa':
      return readOsaTotals(bytes, feed, checkedAt);
    case 'dor':
      return readDorTotals(bytes, feed, checkedAt);
  }
}

async function loadState(ctx: RunContext, state: string): Promise<ComptrollerInputs> {
  const totals: ReportedTotal[] = [];
  const used: [string, string][] = [];
  const unavailable: string[] = [];
  for (const feed of feedsOf(state)) {
    const key = await obtain(ctx, optionsOf(feed));
    if (key === null) {
      unavailable.push(`${feed.dataset}/${feed.edition}`);
      continue;
    }
    try {
      totals.push(...(await readFeed(ctx, feed, key)));
      used.push([feed.dataset, feed.edition]);
    } catch (error) {
      if (!(error instanceof StateFinanceLayoutError) && !(error instanceof XlsxFormatError)) {
        throw error;
      }
      // A file whose layout changed is left out, so the other files and the Census figures stand.
      ctx.log.warn('comptroller.layout', {
        dataset: feed.dataset,
        edition: feed.edition,
        detail: error.message.slice(0, 300),
      });
      unavailable.push(`${feed.dataset}/${feed.edition}`);
    }
  }
  ctx.log.info('comptroller.read', {
    state,
    totals: totals.length,
    files: used.length,
    unavailable: unavailable.length,
  });
  return { totals, used, unavailable };
}

const runInputs = new WeakMap<RunContext, Map<string, Promise<ComptrollerInputs>>>();

/**
 * The state finance reports of one state, downloaded or confirmed and read once per run. A file
 * the fetcher cannot get falls back on its stored copy; with neither it is left out. A state with
 * no feed reads nothing and makes no request.
 */
export function readComptroller(ctx: RunContext, state: string): Promise<ComptrollerInputs> {
  let byState = runInputs.get(ctx);
  if (byState === undefined) {
    byState = new Map();
    runInputs.set(ctx, byState);
  }
  let found = byState.get(state);
  if (found === undefined) {
    found = loadState(ctx, state);
    byState.set(state, found);
  }
  return found;
}
