// West Virginia county statutory classes (W. Va. Code § 7-7-3) derived from the State Tax
// Division's annual Classified Assessed Valuations & Taxes Levied report. The report lists all 55
// counties' certified total assessed valuation (all property classes), which determines each
// county's Class I–X bracket for elected county official compensation under W. Va. Code § 7-7-4.
import { PdfUnreadable, extractPdfText } from '../crawlers/text-pdf.ts';
import type { RunContext } from '../lib/runner.ts';

export const SOURCE_IDS = ['wv-tax-classified-assessed-valuations'] as const;

export const WV_ASSESSED_VALUATIONS_2026_URL =
  'https://tax.wv.gov/Documents/PropertyTax/Classified-Assessed-Valuations-Taxes-Levied-2026.pdf';

export type WvCountyClass = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

export type WvCountyValuationRow = {
  readonly geoid: string;
  readonly county: string;
  readonly taxableDollars: number;
  readonly homesteadExemptDollars: number;
  readonly totalAssessedDollars: number;
  readonly countyClass: WvCountyClass;
};

export type WvCountyValuationReport = {
  readonly taxYear: number;
  readonly rows: readonly WvCountyValuationRow[];
  readonly totalAssessedDollars: number;
};

/** Canonical FIPS GEOID for each of West Virginia's 55 counties, keyed by upper-case county name. */
export const WV_COUNTY_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  BARBOUR: '54001',
  BERKELEY: '54003',
  BOONE: '54005',
  BRAXTON: '54007',
  BROOKE: '54009',
  CABELL: '54011',
  CALHOUN: '54013',
  CLAY: '54015',
  DODDRIDGE: '54017',
  FAYETTE: '54019',
  GILMER: '54021',
  GRANT: '54023',
  GREENBRIER: '54025',
  HAMPSHIRE: '54027',
  HANCOCK: '54029',
  HARDY: '54031',
  HARRISON: '54033',
  JACKSON: '54035',
  JEFFERSON: '54037',
  KANAWHA: '54039',
  LEWIS: '54041',
  LINCOLN: '54043',
  LOGAN: '54045',
  MCDOWELL: '54047',
  MARION: '54049',
  MARSHALL: '54051',
  MASON: '54053',
  MERCER: '54055',
  MINERAL: '54057',
  MINGO: '54059',
  MONONGALIA: '54061',
  MONROE: '54063',
  MORGAN: '54065',
  NICHOLAS: '54067',
  OHIO: '54069',
  PENDLETON: '54071',
  PLEASANTS: '54073',
  POCAHONTAS: '54075',
  PRESTON: '54077',
  PUTNAM: '54079',
  RALEIGH: '54081',
  RANDOLPH: '54083',
  RITCHIE: '54085',
  ROANE: '54087',
  SUMMERS: '54089',
  TAYLOR: '54091',
  TUCKER: '54093',
  TYLER: '54095',
  UPSHUR: '54097',
  WAYNE: '54099',
  WEBSTER: '54101',
  WETZEL: '54103',
  WIRT: '54105',
  WOOD: '54107',
  WYOMING: '54109',
});

const WV_COUNTY_COUNT = 55;
const PDF_MAX_BYTES = 10_000_000;

/**
 * Maps a county's total assessed valuation of all property classes (in whole dollars) to its
 * statutory county class under W. Va. Code § 7-7-3(a).
 */
export function classifyWvCountyValuation(totalAssessedDollars: number): WvCountyClass {
  if (!Number.isFinite(totalAssessedDollars) || totalAssessedDollars < 0) {
    throw new RangeError(
      `invalid West Virginia assessed valuation: ${String(totalAssessedDollars)}`,
    );
  }
  if (totalAssessedDollars >= 2_000_000_000) return 1;
  if (totalAssessedDollars >= 1_500_000_000) return 2;
  if (totalAssessedDollars >= 1_000_000_000) return 3;
  if (totalAssessedDollars >= 700_000_000) return 4;
  if (totalAssessedDollars >= 600_000_000) return 5;
  if (totalAssessedDollars >= 500_000_000) return 6;
  if (totalAssessedDollars >= 400_000_000) return 7;
  if (totalAssessedDollars >= 300_000_000) return 8;
  if (totalAssessedDollars >= 200_000_000) return 9;
  return 10;
}

const TAX_YEAR_RE = /\b(20\d{2})\s+TAX\s+YEAR\b/i;
const ALL_PROPERTY_TOTAL_PAGE_RE =
  /CLASSIFIED\s+ASSESSED\s+VALUATIONS[\s\S]*?ALL\s+PROPERTY|ALL\s+PROPERTY[\s\S]*?HOMESTEAD[\s\S]*?EXEMPT/i;
const HOMESTEAD_HEADER_RE = /HOMESTEAD[\s\S]*?EXEMPT[\s\S]*?ASSESSED[\s\S]*?VALUATIONS/i;
const ROW_RE =
  /^([A-Z]+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)\s+([0-9,]+)$/;

function parseDollars(raw: string): number {
  const n = Number(raw.replaceAll(',', ''));
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`invalid dollar figure: ${raw}`);
  }
  return n;
}

/**
 * Parses the extracted PDF text of West Virginia Tax Division's Classified Assessed Valuations
 * report, returning all 55 counties' certified assessed valuations and § 7-7-3 classes. Returns
 * null if the All Property valuation table is missing, incomplete, or fails its totals cross-check.
 */
export function parseWvAssessedValuationsPdfText(text: string): WvCountyValuationReport | null {
  const pages = text.split('\f');
  const targetPages = pages.filter(
    (page) => ALL_PROPERTY_TOTAL_PAGE_RE.test(page) && HOMESTEAD_HEADER_RE.test(page),
  );
  if (targetPages.length === 0) return null;

  const yearMatch = TAX_YEAR_RE.exec(targetPages[0] ?? '') ?? TAX_YEAR_RE.exec(text);
  if (yearMatch === null) return null;
  const taxYear = Number(yearMatch[1]);

  const byGeoid = new Map<string, WvCountyValuationRow>();
  let statedTotal: number | null = null;

  for (const page of targetPages) {
    for (const rawLine of page.split(/\r?\n/)) {
      const match = ROW_RE.exec(rawLine.trim());
      if (match === null) continue;
      const county = match[1] ?? '';
      const taxableDollars = parseDollars(match[6] ?? '');
      const homesteadExemptDollars = parseDollars(match[7] ?? '');
      const totalAssessedDollars = parseDollars(match[8] ?? '');
      if (taxableDollars + homesteadExemptDollars !== totalAssessedDollars) {
        return null;
      }
      if (county === 'TOTALS') {
        statedTotal = totalAssessedDollars;
        continue;
      }
      const geoid = WV_COUNTY_GEOIDS[county];
      if (geoid === undefined || byGeoid.has(geoid)) {
        return null;
      }
      byGeoid.set(geoid, {
        geoid,
        county,
        taxableDollars,
        homesteadExemptDollars,
        totalAssessedDollars,
        countyClass: classifyWvCountyValuation(totalAssessedDollars),
      });
    }
  }

  if (byGeoid.size !== WV_COUNTY_COUNT) return null;

  const rows = [...byGeoid.values()].sort((a, b) => a.geoid.localeCompare(b.geoid));
  const computedTotal = rows.reduce((sum, row) => sum + row.totalAssessedDollars, 0);
  if (statedTotal !== null && statedTotal !== computedTotal) {
    return null;
  }

  return { taxYear, rows, totalAssessedDollars: computedTotal };
}

export type WvCountyClassesRead =
  | { readonly kind: 'ok'; readonly url: string; readonly report: WvCountyValuationReport }
  | { readonly kind: 'fetch_failed'; readonly url: string; readonly reason: string }
  | { readonly kind: 'format'; readonly url: string };

/**
 * Fetches West Virginia Tax Division's Classified Assessed Valuations PDF through the pipeline
 * fetcher and parses all 55 counties' statutory classes under W. Va. Code § 7-7-3(a).
 */
export async function fetchWvCountyClasses(
  ctx: RunContext,
  url: string = WV_ASSESSED_VALUATIONS_2026_URL,
): Promise<WvCountyClassesRead> {
  const res = await ctx.fetcher.fetch({
    url,
    class: 'dataset',
    maxBytes: PDF_MAX_BYTES,
  });
  if (res.kind !== 'ok') {
    const reason = res.kind === 'error' ? res.reason : res.kind;
    return { kind: 'fetch_failed', url, reason };
  }
  const bytes = await ctx.bucket.getBytes(res.cacheKey);
  if (bytes === null) {
    return { kind: 'fetch_failed', url: res.finalUrl, reason: 'missing_cache' };
  }
  try {
    const pdf = await extractPdfText(bytes);
    if (!pdf.hasTextLayer) return { kind: 'format', url: res.finalUrl };
    const report = parseWvAssessedValuationsPdfText(pdf.text);
    if (report === null) return { kind: 'format', url: res.finalUrl };
    return { kind: 'ok', url: res.finalUrl, report };
  } catch (error) {
    if (error instanceof PdfUnreadable) {
      return { kind: 'format', url: res.finalUrl };
    }
    throw error;
  }
}
