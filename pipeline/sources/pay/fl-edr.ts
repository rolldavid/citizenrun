// The Florida Office of Economic and Demographic Research's salaries of elected county
// constitutional officers and school district officials (PIPE-pay): one PDF a fiscal year, whose
// Table 3 gives each county's chapter 145 salaries. Every report from fiscal year 2017-18 on is read
// (D-1024), each its own edition. The report names no person.
import { FL_CHARTER_COUNTY_UNPRICED } from '@citizenrun/rules/states/fl-county-pay';
import type { FlOfficer } from '@citizenrun/rules/states/fl-county-pay';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { bucketKeyParts, bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PAY_FIRST_YEAR } from '../../pay/data-files.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';
import {
  DatasetFileMissingError,
  EDITION_RECORD_FILE,
  datasetEntry,
  ensureDatasetFile,
  readEditionRecord,
} from '../dataset.ts';

export const SOURCE_IDS = ['fl-edr-county-salaries'] as const;

export const FL_EDR_DATASET = 'fl-edr-county-salaries';

/** The first fiscal year read, by the year it begins in: 2017-18, whose second half is 2018 (D-1024). */
export const FL_EDR_FIRST_FISCAL_YEAR = PAY_FIRST_YEAR - 1;

/** The report's file name for the fiscal year that begins in `year` (`finsal26.pdf` for 2026-27). */
export function flEdrFile(year: number): string {
  return `finsal${String(year % 100).padStart(2, '0')}.pdf`;
}

/** The report of the fiscal year that begins in `year`. */
export function flEdrUrl(year: number): string {
  return `https://edr.state.fl.us/Content/local-government/reports/${flEdrFile(year)}`;
}

/** Table 3's columns after the county, in the table's order, each with the officer it prices. */
export const FL_EDR_COLUMNS: readonly (readonly [position: string, officer: FlOfficer])[] = [
  ['Clerk of Circuit Court', 'clerk_of_circuit_court'],
  ['Property Appraiser', 'property_appraiser'],
  ['Supervisor of Elections', 'supervisor_of_elections'],
  ['Tax Collector', 'tax_collector'],
  ['Sheriff', 'sheriff'],
  ['County Commissioners', 'county_commissioner'],
  ['School Superintendent', 'school_superintendent'],
  ['School Board Members', 'school_board_member'],
];

/** The two header lines of Table 3, as the PDF's text layer gives them. */
const HEADER = [
  'Clerk of Property Supervisor Tax County School School Board',
  'County Circuit Court Appraiser of Elections Collector Sheriff Commissioners Superintendent Members',
] as const;

const TITLE =
  /Salaries of Elected County Constitutional Officers and School District Officials for Fiscal Year (\d{4})-(\d{2})/;

/** A row: the county, its marks ("c" charter county, "e" elected superintendent), eight amounts. */
const ROW = /^([A-Z][A-Za-z.\- ]*?)((?: [ce])*)((?: \d{1,3}(?:,\d{3})*\$){8})$/;

/** A report whose text is not the table this reader knows. */
export class FlEdrLayoutError extends Error {
  override readonly name = 'FlEdrLayoutError';
}

export type FlEdrRow = {
  readonly county: string;
  readonly charter: boolean;
  readonly electedSuperintendent: boolean;
  /** The eight salaries in cents, in FL_EDR_COLUMNS order. */
  readonly cents: readonly number[];
};

export type FlEdrReport = {
  /** The year the report's fiscal year begins in. */
  readonly fiscalYear: number;
  readonly rows: readonly FlEdrRow[];
};

/** Table 3 of the report's text: its fiscal year and one row a county. Throws on another layout. */
export function parseFlEdrReport(text: string): FlEdrReport {
  const lines = text
    .split(/[\n\f]/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter((line) => line !== '');
  const title = lines.map((line) => TITLE.exec(line)).find((match) => match !== null) ?? null;
  const start = Number(title?.[1]);
  if (title === null || (start + 1) % 100 !== Number(title[2])) {
    throw new FlEdrLayoutError('the report states no fiscal year');
  }
  for (const header of HEADER) {
    if (!lines.includes(header)) {
      throw new FlEdrLayoutError('Table 3 has another header');
    }
  }
  const rows: FlEdrRow[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const match = ROW.exec(line);
    if (match === null) {
      continue;
    }
    const county = match[1] ?? '';
    if (seen.has(county)) {
      throw new FlEdrLayoutError(`Table 3 lists ${county} twice`);
    }
    seen.add(county);
    const marks = (match[2] ?? '').trim().split(' ');
    const cents = (match[3] ?? '')
      .trim()
      .split(' ')
      .map((amount) => Number(amount.replaceAll(',', '').replace('$', '')) * 100);
    rows.push({
      county,
      charter: marks.includes('c'),
      electedSuperintendent: marks.includes('e'),
      cents,
    });
  }
  if (rows.length === 0) {
    throw new FlEdrLayoutError('Table 3 has no rows');
  }
  return { fiscalYear: start, rows };
}

/**
 * The register records of a parsed report. A county officer's unit is the county; a school
 * superintendent's is the county's school district, which the Census listing names
 * "<County> County School District". Left out: the chapter 145 officers of a charter county that
 * the rules leave unpriced (s. 145.012, s. 145.031(2)); the superintendent of a district whose
 * superintendent is not elected (the formula applies only to elected superintendents); and every
 * school board member, whose salary is the formula amount or the district's beginning teacher salary,
 * whichever is less (s. 1001.395(3)), so the table's figure is not the rate.
 */
export function flEdrRecords(report: FlEdrReport, sourceUrl: string): RegisterRecord[] {
  const records: RegisterRecord[] = [];
  for (const row of report.rows) {
    FL_EDR_COLUMNS.forEach(([position, officer], index) => {
      const amount = row.cents[index];
      if (amount === undefined) {
        return;
      }
      let unit: RegisterRecord['unit'];
      if (officer === 'school_board_member') {
        return;
      } else if (officer === 'school_superintendent') {
        if (!row.electedSuperintendent) {
          return;
        }
        unit = {
          name: `${row.county} County School District`,
          county: row.county,
          kind: 'school_district',
        };
      } else {
        if (
          row.charter &&
          (officer === 'county_commissioner' || FL_CHARTER_COUNTY_UNPRICED.has(officer))
        ) {
          return;
        }
        unit = { name: row.county, county: row.county, kind: 'county' };
      }
      records.push({
        year: report.fiscalYear,
        unit,
        position,
        rate: { kind: 'salary', amount_cents: amount, period: 'year' },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: sourceUrl,
      });
    });
  }
  return records;
}

type StoredReport = { readonly edition: string; readonly key: string; readonly url: string };

/**
 * Every stored edition from FL_EDR_FIRST_FISCAL_YEAR whose record lists its report, with the
 * report's key and URL, oldest first.
 */
async function storedEditions(ctx: RunContext): Promise<StoredReport[]> {
  const editions = new Set<string>();
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(FL_EDR_DATASET))) {
    const parts = bucketKeyParts.dataset(info.key);
    if (
      parts !== null &&
      info.key.endsWith(`/${EDITION_RECORD_FILE}`) &&
      /^\d{4}$/.test(parts.edition) &&
      Number(parts.edition) >= FL_EDR_FIRST_FISCAL_YEAR
    ) {
      editions.add(parts.edition);
    }
  }
  const reports: StoredReport[] = [];
  for (const edition of [...editions].sort()) {
    const record = await readEditionRecord(ctx, FL_EDR_DATASET, edition);
    const file = record?.files.find((entry) => entry.name === flEdrFile(Number(edition)));
    if (record !== null && file !== undefined) {
      reports.push({
        edition,
        key: bucketKeys.dataset(FL_EDR_DATASET, edition, file.name),
        url: file.url ?? record.source_url,
      });
    }
  }
  return reports;
}

/** The records of every stored report, oldest fiscal year first; a report this reader cannot read throws. */
async function* flEdrRows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
  if (state !== 'FL') {
    return;
  }
  for (const edition of await storedEditions(ctx)) {
    const bytes = await ctx.bucket.getBytes(edition.key);
    if (bytes === null) {
      throw new DatasetFileMissingError(edition.key);
    }
    const pdf = await extractPdfText(bytes);
    if (!pdf.hasTextLayer) {
      throw new FlEdrLayoutError('the report has no text layer');
    }
    const report = parseFlEdrReport(pdf.text);
    if (String(report.fiscalYear) !== edition.edition) {
      throw new FlEdrLayoutError('the report is of another fiscal year than its edition');
    }
    yield* flEdrRecords(report, edition.url);
  }
}

export const flEdrRegister: PayRegister = {
  id: FL_EDR_DATASET,
  states: ['FL'],
  /**
   * PIPE-pay step 1: a conditional request of the report of every fiscal year from
   * FL_EDR_FIRST_FISCAL_YEAR to the one that begins this calendar year, whose report is not
   * published until the factors' certification in August or September. Gives the newest report
   * stored, or null when none is.
   */
  async fetch(ctx): Promise<RegisterEdition | null> {
    const year = Number(ctx.today.slice(0, 4));
    let newest: RegisterEdition | null = null;
    for (let fiscal = FL_EDR_FIRST_FISCAL_YEAR; fiscal <= year; fiscal += 1) {
      const result = await ensureDatasetFile(ctx, {
        dataset: FL_EDR_DATASET,
        edition: String(fiscal),
        url: flEdrUrl(fiscal),
        file: flEdrFile(fiscal),
        expectContentType: /^application\/pdf\b/i,
      });
      if ('key' in result) {
        const use = datasetEntry(ctx, FL_EDR_DATASET, String(fiscal));
        newest = {
          edition: use.edition,
          downloaded_on: use.downloaded_on,
          source_url: use.source_url,
        };
      }
    }
    return newest;
  },
  rows: (ctx, state) => flEdrRows(ctx, state),
};
