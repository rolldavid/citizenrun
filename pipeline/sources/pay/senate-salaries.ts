// The U.S. Senate's own table of Senators' salaries since 1789 (PIPE-pay, D-1024): one row a year,
// each "<year>" and "$<amount> per annum". Every year from 2018 the table states is read with its
// own quote, as the salary of a Senator who holds no leadership post. The page names no person.
//
// The page is stored as `datasets/senate-salaries/current/salaries.html` through the fetcher, with a
// conditional request (D-945). It needs its data/sources.yaml row (terms, robots, cadence) before a
// stage calls `fetchSenateSalaries`; until then nothing calls it.
import type { BOfficePayYear } from '@citizenrun/shared';
import { load } from 'cheerio';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { PAY_FIRST_YEAR } from '../../pay/data-files.ts';
import type { RegisterEdition } from '../../pay/register.ts';
import { ensureDatasetFile, readEditionRecord } from '../dataset.ts';

export const SENATE_SALARIES_ID = 'senate-salaries';
/** The Senate's page "Senate Salaries (1789 to Present)". */
export const SENATE_SALARIES_URL = 'https://www.senate.gov/senators/SenateSalariesSince1789.htm';
/** The page changes when a year is added, so it has one edition, confirmed by conditional requests. */
export const SENATE_SALARIES_EDITION = 'current';
export const SENATE_SALARIES_FILE = 'salaries.html';
/** The largest page read (about 27 kB on 2026-12-14). */
const MAX_BYTES = 2_000_000;
const HTML_TYPE = /^text\/html\b/i;

/** One year of an office's pay as the Senate's table states it: a B-office_pay_years row without its keys. */
export type ChamberPayYear = Omit<BOfficePayYear, 'source_key' | 'office_key'>;

/** A page whose table is not the one this reader knows. */
export class SenateSalariesLayoutError extends Error {
  override readonly name = 'SenateSalariesLayoutError';
}

const YEAR = /^(\d{4})$/;
const ANNUAL = /^\$(\d{1,3}(?:,\d{3})*)(?:\.(\d{2}))? per annum$/;

function cellText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * The table's years from `fromYear`, oldest first: each row whose Years cell is one year and whose
 * Salary cell is "$<amount> per annum" gives that year's yearly salary, quoted as "<year> <salary>".
 * A row of a span of years, or of a salary stated another way, gives nothing; a year the table does
 * not state is left out. Throws SenateSalariesLayoutError for a page without the table, a year listed
 * twice, or no year from `fromYear` at all.
 */
export function parseSenateSalaries(
  html: string,
  opts: { readonly sourceUrl: string; readonly checkedAt: string; readonly fromYear?: number },
): ChamberPayYear[] {
  const fromYear = opts.fromYear ?? PAY_FIRST_YEAR;
  const $ = load(html);
  const table = $('table#SortableData_table');
  if (table.length !== 1) {
    throw new SenateSalariesLayoutError('the page has no salary table');
  }
  const headers = table
    .find('th')
    .map((_, cell) => cellText($(cell).text()))
    .get()
    .filter((text) => text !== '');
  if (headers.join('|') !== 'Years|Salary') {
    throw new SenateSalariesLayoutError('the salary table has other columns');
  }
  const years = new Map<number, ChamberPayYear>();
  table.find('tr').each((_, row) => {
    const cells = $(row).children('td');
    if (cells.length !== 2) return;
    const first = cells.eq(0).clone();
    // The sort key the table hides before each Years cell is not part of what it shows.
    first
      .find('span')
      .filter((__, span) => /display\s*:\s*none/i.test($(span).attr('style') ?? ''))
      .remove();
    const yearText = cellText(first.text());
    const salaryText = cellText(cells.eq(1).text());
    const year = YEAR.exec(yearText)?.[1];
    const amount = ANNUAL.exec(salaryText);
    if (year === undefined || amount === null || Number(year) < fromYear) return;
    if (years.has(Number(year))) {
      throw new SenateSalariesLayoutError(`the salary table lists ${year} twice`);
    }
    const cents = Number((amount[1] ?? '').replaceAll(',', '')) * 100 + Number(amount[2] ?? '0');
    years.set(Number(year), {
      year: Number(year),
      period: 'year',
      amount_cents: cents,
      basis: 'statute',
      source_url: opts.sourceUrl,
      quote: `${yearText} ${salaryText}`,
      checked_at: opts.checkedAt,
    });
  });
  if (years.size === 0) {
    throw new SenateSalariesLayoutError(`the salary table states no year from ${String(fromYear)}`);
  }
  return [...years.values()].sort((a, b) => a.year - b.year);
}

/**
 * The page, requested through the fetcher (conditional on the stored copy's validators) into its
 * edition. A refusal, a challenge or an error keeps the stored copy and gives null.
 */
export async function fetchSenateSalaries(
  ctx: RunContext,
  url: string = SENATE_SALARIES_URL,
): Promise<RegisterEdition | null> {
  const result = await ensureDatasetFile(ctx, {
    dataset: SENATE_SALARIES_ID,
    edition: SENATE_SALARIES_EDITION,
    url,
    file: SENATE_SALARIES_FILE,
    class: 'dataset',
    maxBytes: MAX_BYTES,
    expectContentType: HTML_TYPE,
  });
  if (!('key' in result)) {
    ctx.log.warn('senate_salaries.fetch_failed', {
      reason: 'failed' in result ? result.failed : 'needs_seed',
    });
    return null;
  }
  const record = await readEditionRecord(ctx, SENATE_SALARIES_ID, SENATE_SALARIES_EDITION);
  return record === null
    ? null
    : {
        edition: record.edition,
        downloaded_on: record.downloaded_on,
        source_url: record.source_url,
      };
}

/**
 * The years of the stored page from PAY_FIRST_YEAR, each checked on the day the page was last
 * downloaded or confirmed unchanged; empty when no page is stored.
 */
export async function senateSalaryYears(ctx: RunContext): Promise<ChamberPayYear[]> {
  const record = await readEditionRecord(ctx, SENATE_SALARIES_ID, SENATE_SALARIES_EDITION);
  const file = record?.files.find((entry) => entry.name === SENATE_SALARIES_FILE);
  if (record === null || file === undefined) {
    return [];
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.dataset(SENATE_SALARIES_ID, SENATE_SALARIES_EDITION, file.name),
  );
  if (bytes === null) {
    return [];
  }
  const day = record.confirmed_on ?? record.downloaded_on;
  return parseSenateSalaries(new TextDecoder('utf-8').decode(bytes), {
    sourceUrl: file.url ?? record.source_url,
    checkedAt: `${day}T00:00:00.000Z`,
  });
}
