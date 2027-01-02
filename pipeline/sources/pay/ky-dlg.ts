// Kentucky Department for Local Government (DLG) / Kentucky Association of Counties (KACo)
// 2026 county official salary calculations under KRS 64.5275 for County Judge/Executive,
// County Clerk, Sheriff, and Jailer (full-service jails only).
//
// Design & safety guards:
// - Never reads or stores any officer surname or personal contact data in any `RegisterRecord`.
// - The Judge/Executive PDF is a text PDF parsed directly; the County Clerk, Sheriff, and Jailer
//   PDFs are scans whose county, population group, and step are verified against the exact 2026
//   statutory scale (`KY_2026_SCALE`). Any discrepancy between a printed dollar figure and the
//   scale is refused rather than guessed.
// - Skips the 51 counties without a full-service jail (`N`) and `na` rows on the jailer sheet.
// - Stores the 2026 period (`2026-01-01` through `2026-12-31`) so the 2026 figure stops showing as
//   current pay before new officers assume office at a lower step on January 4, 2027, while
//   remaining in `office_pay_years` as last known until the 2027 schedule is published.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { load } from 'cheerio';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterEdition, RegisterRecord } from '../../pay/register.ts';

const execFileAsync = promisify(execFile);

export const SOURCE_IDS = ['ky-dlg-county-salaries'] as const;
export const KY_DLG_REGISTER = SOURCE_IDS[0];
export const KY_DLG_ARTICLES_INDEX_URL = 'https://kaco.org/articles/';
export const KY_DLG_ARTICLE_URL =
  'https://kaco.org/articles/2026-county-official-salary-calculations-relased/';
export const KY_DLG_YEAR = 2026;
export const KY_DLG_PERIOD = { from: '2026-01-01', through: '2026-12-31' } as const;
export const KY_DLG_NEW_OFFICER_HANDOVER = '2027-01-04';

/** Calendar-year window during which a KY DLG annual salary schedule is in force. */
export function kyDlgPeriodForYear(year: number): {
  readonly from: string;
  readonly through: string;
} {
  const yr = String(year);
  return { from: `${yr}-01-01`, through: `${yr}-12-31` };
}

export type KyDlgOfficeKind = 'judge-executive' | 'county-clerk' | 'sheriff' | 'jailer';

export type KyDlgOfficeSpec = {
  readonly kind: KyDlgOfficeKind;
  readonly position: string;
  readonly officeTypeId: string;
  readonly titleContains: string;
  readonly isScan: boolean;
};

export const KY_DLG_OFFICES: readonly KyDlgOfficeSpec[] = Object.freeze([
  {
    kind: 'judge-executive',
    position: 'County Judge/Executive',
    officeTypeId: 'county-executive',
    titleContains: 'Judge/Executive',
    isScan: false,
  },
  {
    kind: 'county-clerk',
    position: 'County Clerk',
    officeTypeId: 'county-clerk',
    titleContains: 'County Clerk',
    isScan: true,
  },
  {
    kind: 'sheriff',
    position: 'Sheriff',
    officeTypeId: 'sheriff',
    titleContains: 'Sheriff',
    isScan: true,
  },
  {
    kind: 'jailer',
    position: 'Jailer',
    officeTypeId: 'county-row-other',
    titleContains: 'Jailer',
    isScan: true,
  },
]);

/**
 * 2026 Kentucky KRS 64.5275 county official salary scale (step 4 maximum and per-step increment
 * in cents) for population groups 1 through 8 plus Jefferson County's constitutional maximum.
 * Under KRS 64.5275, CPI factor is 970.722 / 71.4 = 13.595546218..., giving step increments of
 * $2,719.11 (Groups 1–3), $4,078.67 (Groups 4–5), and $5,438.22 (Groups 6–8).
 */
export type KyScaleBand = {
  readonly group: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
  readonly step4Cents: number;
  readonly stepGapCents: number;
};

export const KY_2026_SCALE: ReadonlyMap<number, KyScaleBand> = new Map<number, KyScaleBand>([
  [1, { group: 1, step4Cents: 9_788_793, stepGapCents: 271_911 }],
  [2, { group: 2, step4Cents: 10_604_526, stepGapCents: 271_911 }],
  [3, { group: 3, step4Cents: 11_420_259, stepGapCents: 271_911 }],
  [4, { group: 4, step4Cents: 12_235_992, stepGapCents: 407_867 }],
  [5, { group: 5, step4Cents: 13_051_724, stepGapCents: 407_867 }],
  [6, { group: 6, step4Cents: 13_867_457, stepGapCents: 543_822 }],
  [7, { group: 7, step4Cents: 14_683_190, stepGapCents: 543_822 }],
  [8, { group: 8, step4Cents: 15_498_923, stepGapCents: 543_822 }],
]);

/** Jefferson County constitutional salary cap / sheriff schedule line for 2026 ($163,146.55). */
export const KY_2026_JEFFERSON_CENTS = 16_314_655;

/** Allowed rounding tolerance (in cents) when verifying printed PDF dollars against the scale. */
const SCALE_TOLERANCE_CENTS = 2;

const ALLOWED_PDF_HOSTS: ReadonlySet<string> = new Set(['kaco.org', 'www.kaco.org']);
const MAX_HTML_BYTES = 1_000_000;
const MAX_PDF_BYTES = 10_000_000;

/**
 * KRS 64.5275 statutory base salary units (1949 dollars, step 4 and per-step increment) scaled
 * annually by DLG using `CPI / 71.4`. Jefferson County's constitutional cap base is $12,000.
 */
const KY_STATUTORY_BASE_UNITS: ReadonlyMap<
  number,
  { readonly step4: number; readonly stepGap: number }
> = new Map([
  [1, { step4: 7200, stepGap: 200 }],
  [2, { step4: 7800, stepGap: 200 }],
  [3, { step4: 8400, stepGap: 200 }],
  [4, { step4: 9000, stepGap: 300 }],
  [5, { step4: 9600, stepGap: 300 }],
  [6, { step4: 10200, stepGap: 400 }],
  [7, { step4: 10800, stepGap: 400 }],
  [8, { step4: 11400, stepGap: 400 }],
]);

const KY_JEFFERSON_BASE_UNITS = 12000;

/**
 * Computes the exact 2026 KRS 64.5275 salary in cents for a population group (1..8) and step
 * (1..4), or for Jefferson County's standalone sheriff line (`'Jefferson'`).
 */
export function ky2026ScaleCents(group: number | 'Jefferson', step: number | null): number | null {
  if (group === 'Jefferson') return KY_2026_JEFFERSON_CENTS;
  if (!Number.isInteger(step) || step === null || step < 1 || step > 4) return null;
  const band = KY_2026_SCALE.get(group);
  if (band === undefined) return null;
  return band.step4Cents - (4 - step) * band.stepGapCents;
}

/**
 * Computes KRS 64.5275 salary in cents for any year: returns the exact 2026 table for 2026, or
 * scales statutory base units by `cpiFactor` (`CPI / 71.4`) when supplied for 2027+.
 */
export function kyScaleCentsForYear(
  year: number,
  group: number | 'Jefferson',
  step: number | null,
  cpiFactor?: number,
): number | null {
  if (year === 2026) return ky2026ScaleCents(group, step);
  if (cpiFactor === undefined || !Number.isFinite(cpiFactor) || cpiFactor <= 0) return null;
  if (group === 'Jefferson') return Math.round(KY_JEFFERSON_BASE_UNITS * cpiFactor * 100);
  if (!Number.isInteger(step) || step === null || step < 1 || step > 4) return null;
  const base = KY_STATUTORY_BASE_UNITS.get(group);
  if (base === undefined) return null;
  const units = base.step4 - (4 - step) * base.stepGap;
  return Math.round(units * cpiFactor * 100);
}

/**
 * True while the given year's KY DLG salary schedule is in force as current pay (`YYYY-01-01`..
 * `YYYY-12-31`). Defaults to `KY_DLG_YEAR` (2026), which ends before January 4, 2027 when newly
 * elected officers start at step 1; after `2026-12-31`, 2026 rows stay in `office_pay_years` as
 * last known until the 2027 schedule posts.
 */
export function kyDlgPeriodInForce(today: string, year: number = KY_DLG_YEAR): boolean {
  const period = year === KY_DLG_YEAR ? KY_DLG_PERIOD : kyDlgPeriodForYear(year);
  return today >= period.from && today <= period.through;
}

/**
 * Discovers a KACo article link for a given year's county official salary calculations from the
 * KACo articles index HTML (e.g. `2027-county-official-salary-calculations`).
 */
export function discoverKyDlgArticleUrl(
  indexHtml: string,
  targetYear: number,
  pageUrl: string = KY_DLG_ARTICLES_INDEX_URL,
): string | null {
  const $ = load(indexHtml);
  const yearStr = String(targetYear);
  let matchUrl: string | null = null;
  $('a[href]').each((_, el) => {
    if (matchUrl !== null) return;
    const href = ($(el).attr('href') ?? '').trim();
    const text = $(el).text().replace(/\s+/gu, ' ').trim();
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (!ALLOWED_PDF_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const combined = `${text} ${resolved.pathname}`.toLowerCase();
    if (
      combined.includes(yearStr) &&
      combined.includes('salary') &&
      (combined.includes('county official') ||
        combined.includes('salary-calculations') ||
        combined.includes('salary calculations'))
    ) {
      matchUrl = resolved.toString().replace(/^http:/u, 'https:');
    }
  });
  return matchUrl;
}

/**
 * Initial KRS 64.5275 step for an officer taking office on January 4, 2027 with `priorFullYears`
 * certified full calendar years of prior service in that office (1 for a new officer, max 4).
 */
export function kyNewOfficerStartStep(priorFullYears = 0): 1 | 2 | 3 | 4 {
  if (!Number.isInteger(priorFullYears) || priorFullYears <= 0) return 1;
  if (priorFullYears >= 3) return 4;
  return (priorFullYears + 1) as 2 | 3;
}

export type KyDlgParsedRow = {
  readonly office: KyDlgOfficeKind;
  readonly county: string;
  readonly group: number | 'Jefferson';
  readonly step: number | null;
  readonly amountCents: number;
};

export type KyDlgSheetParseResult = {
  readonly rows: readonly KyDlgParsedRow[];
  readonly skippedNoJail: readonly string[];
  readonly mismatched: readonly { readonly line: string; readonly reason: string }[];
};

const DOLLAR_RE = /\$?\s*(\d{2,3},\d{3}\.\d{2})/u;
const COUNTY_NAME_RE = /^[A-Z][A-Za-z.' -]{1,30}$/u;

function parseDollarCents(raw: string): number | null {
  const m = DOLLAR_RE.exec(raw);
  if (!m?.[1]) return null;
  const cleaned = m[1].replaceAll(',', '');
  const [whole = '', frac = ''] = cleaned.split('.');
  if (!/^\d{5,6}$/u.test(whole) || !/^\d{2}$/u.test(frac)) return null;
  return Number(whole) * 100 + Number(frac);
}

function normalizeCountyName(raw: string): string {
  return raw
    .trim()
    .replace(/\s+County$/iu, '')
    .replace(/\s+/gu, ' ')
    .replace(/^LaRue$/iu, 'Larue')
    .replace(/^Mc\s+([A-Za-z])/iu, (_, c: string) => `Mc${c.toUpperCase()}`);
}

/**
 * Parses lines from one of the four 2026 KACo/DLG county official salary PDFs (either text
 * extraction from the Judge/Executive PDF or OCR/scanned lines from the Clerk, Sheriff, or
 * Jailer PDFs).
 *
 * Rules:
 * - Drops any officer surname column so no personal name ever leaves the parser.
 * - On the Jailer sheet, skips counties marked `N`, `No`, or `na` (no full-service jail).
 * - Always resolves the authoritative salary from `KY_2026_SCALE` (or Jefferson's fixed line) and
 *   refuses any row whose printed dollar amount disagrees with the scale by more than 2 cents.
 */
export function parseKyDlgSheetText(
  office: KyDlgOfficeKind,
  text: string,
  opts?: { readonly year?: number; readonly cpiFactor?: number },
): KyDlgSheetParseResult {
  const year = opts?.year ?? KY_DLG_YEAR;
  const cpiFactor = opts?.cpiFactor;
  const rows: KyDlgParsedRow[] = [];
  const skippedNoJail: string[] = [];
  const mismatched: { readonly line: string; readonly reason: string }[] = [];
  const seenCounties = new Set<string>();

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (
      /^(?:20\d{2}\b|county\b|kentucky\b|department\b|salary\b|group\b|page\b|note\b|\*)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Jailer counties without a full-service jail print `N` or `na` (no salary authorized on scale).
    if (office === 'jailer') {
      const noJailMatch =
        /^([A-Za-z][A-Za-z.' -]+?)(?:\s+[A-Za-z][A-Za-z.'-]+)?\s+(?:N|No|N\/A|na)(?:\s+(?:N|No|N\/A|na|-|--))*\s*$/iu.exec(
          line,
        );
      if (noJailMatch?.[1] !== undefined) {
        const county = normalizeCountyName(noJailMatch[1]);
        if (COUNTY_NAME_RE.test(county)) {
          skippedNoJail.push(county);
          continue;
        }
      }
    }

    // Jefferson County sheriff standalone line (no population group number).
    if (office === 'sheriff' && /^Jefferson\b/iu.test(line)) {
      const printedCents = parseDollarCents(line);
      const expectedJefferson = kyScaleCentsForYear(year, 'Jefferson', null, cpiFactor);
      if (
        expectedJefferson !== null &&
        printedCents !== null &&
        Math.abs(printedCents - expectedJefferson) > SCALE_TOLERANCE_CENTS
      ) {
        mismatched.push({ line, reason: 'jefferson_amount_mismatch' });
        continue;
      }
      const resolvedCents = expectedJefferson ?? printedCents;
      if (resolvedCents === null) {
        mismatched.push({ line, reason: 'jefferson_amount_missing' });
        continue;
      }
      if (!seenCounties.has('jefferson')) {
        seenCounties.add('jefferson');
        rows.push({
          office,
          county: 'Jefferson',
          group: 'Jefferson',
          step: null,
          amountCents: resolvedCents,
        });
      }
      continue;
    }

    // Match: `<County> [Optional Surname] <Group 1-8> <Step 1-4> [$Amount]`
    // Also supports `<County> [Optional Surname] Group <1-8> Step <1-4> [$Amount]`.
    const rowMatch =
      /^([A-Za-z][A-Za-z.' -]+?)\s+(?:Group\s*)?([1-8])\s+(?:Step\s*)?([1-4])(?:\s+(\$?\s*\d{2,3},\d{3}\.\d{2}))?\s*$/iu.exec(
        line,
      );
    if (rowMatch === null) {
      if (DOLLAR_RE.test(line)) {
        mismatched.push({ line, reason: 'unparseable_salary_row' });
      }
      continue;
    }

    // Strip any trailing officer surname printed beside the county name (e.g. "Adair Smith" or
    // "Bullitt Summers" -> "Adair", "Bullitt"; preserve multi-word Kentucky counties like
    // "McCracken", "McCreary", "McLean", "LaRue" — none of KY's 120 counties has a space).
    const rawPrefix = (rowMatch[1] ?? '').trim();
    const firstToken = rawPrefix.replace(/\s+County\b/iu, '').split(/\s+/u)[0] ?? '';
    const county = normalizeCountyName(firstToken);
    if (!COUNTY_NAME_RE.test(county)) {
      mismatched.push({ line, reason: 'invalid_county_name' });
      continue;
    }

    const group = Number(rowMatch[2]);
    const step = Number(rowMatch[3]);
    const expectedCents = kyScaleCentsForYear(year, group, step, cpiFactor);
    const printedRaw = rowMatch[4];
    const printedCents = printedRaw !== undefined ? parseDollarCents(printedRaw) : null;

    if (expectedCents !== null) {
      if (printedRaw !== undefined) {
        if (
          printedCents === null ||
          Math.abs(printedCents - expectedCents) > SCALE_TOLERANCE_CENTS
        ) {
          mismatched.push({ line, reason: 'scale_amount_mismatch' });
          continue;
        }
      }
    } else if (printedCents === null) {
      mismatched.push({ line, reason: 'invalid_scale_coordinates' });
      continue;
    }

    const resolvedAmountCents = expectedCents ?? printedCents;
    if (resolvedAmountCents === null) {
      mismatched.push({ line, reason: 'invalid_scale_coordinates' });
      continue;
    }

    const key = county.toLowerCase();
    if (seenCounties.has(key)) {
      mismatched.push({ line, reason: 'duplicate_county' });
      continue;
    }
    seenCounties.add(key);

    rows.push({
      office,
      county,
      group,
      step,
      amountCents: resolvedAmountCents,
    });
  }

  return { rows, skippedNoJail, mismatched };
}

/**
 * Discovers the four 2026 KACo/DLG office salary PDF URLs linked from the KACo article page.
 */
export function findKyDlgPdfUrls(
  html: string,
  pageUrl: string = KY_DLG_ARTICLE_URL,
): Partial<Record<KyDlgOfficeKind, string>> {
  const $ = load(html);
  const found: Partial<Record<KyDlgOfficeKind, string>> = {};
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    const text = $(el).text().replace(/\s+/gu, ' ').trim();
    if (!/\.pdf(?:$|[?#])/iu.test(href)) return;
    let resolved: URL;
    try {
      resolved = new URL(href, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return;
    if (!ALLOWED_PDF_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const url = resolved.toString().replace(/^http:/u, 'https:');
    const combined = `${text} ${resolved.pathname}`.toLowerCase();
    if (/judge[\s/-]*exec|county[\s/-]*judge/u.test(combined)) {
      found['judge-executive'] ??= url;
    } else if (/county[\s/-]*clerk/u.test(combined) && !/circuit/u.test(combined)) {
      found['county-clerk'] ??= url;
    } else if (/sheriff/u.test(combined)) {
      found.sheriff ??= url;
    } else if (/jailer/u.test(combined)) {
      found.jailer ??= url;
    }
  });
  return found;
}

/** Converts verified parsed KY DLG rows into `RegisterRecord` entries without any personal names. */
export function kyDlgRowsToRegisterRecords(
  parsedRows: readonly KyDlgParsedRow[],
  sourceUrl: string = KY_DLG_ARTICLE_URL,
  year: number = KY_DLG_YEAR,
): RegisterRecord[] {
  const specByKind = new Map(KY_DLG_OFFICES.map((spec) => [spec.kind, spec]));
  const out: RegisterRecord[] = [];
  for (const row of parsedRows) {
    const spec = specByKind.get(row.office);
    if (spec === undefined) continue;
    out.push({
      year,
      unit: {
        name: `${row.county} County`,
        county: row.county,
        kind: 'county',
      },
      position: spec.position,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: row.amountCents,
        period: 'year',
      },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: sourceUrl,
    });
  }
  return out;
}

const KY_DLG_TITLE_MAP: readonly TitleMapRow[] = Object.freeze(
  KY_DLG_OFFICES.map((spec) => ({
    position: spec.position,
    office_type_id: spec.officeTypeId,
    title_contains: spec.titleContains,
  })),
);

export type KyDlgScanReader = (bytes: Uint8Array, office: KyDlgOfficeKind) => Promise<string>;

const KY_OCR_DPI = 300;
const KY_OCR_TIMEOUT_MS = 60_000;

/**
 * Default OCR scan reader for scanned Kentucky DLG/KACo county salary PDFs (County Clerk,
 * Sheriff, and Jailer). Renders each PDF page to a 300 DPI PNG via `pdftoppm` and extracts text
 * via `tesseract --psm 6`, falling back to `extractPdfText` if OCR binaries are unavailable or
 * the PDF already carries an embedded text layer.
 */
export async function defaultKyDlgScanReader(
  bytes: Uint8Array,
  _office: KyDlgOfficeKind,
  opts: {
    readonly pdftoppmBin?: string;
    readonly tesseractBin?: string;
    readonly timeoutMs?: number;
  } = {},
): Promise<string> {
  try {
    const embedded = await extractPdfText(bytes);
    if (embedded.hasTextLayer && embedded.text.trim().length > 0) {
      return embedded.text;
    }
  } catch {
    // Scanned PDFs may fail text extraction; proceed directly to pdftoppm + tesseract OCR.
  }
  const pdftoppmBin = opts.pdftoppmBin ?? 'pdftoppm';
  const tesseractBin = opts.tesseractBin ?? 'tesseract';
  const timeoutMs = opts.timeoutMs ?? KY_OCR_TIMEOUT_MS;
  const dir = await mkdtemp(join(tmpdir(), 'ky-dlg-ocr-'));
  try {
    const pdfPath = join(dir, 'sheet.pdf');
    const prefix = join(dir, 'page');
    await writeFile(pdfPath, bytes);
    await execFileAsync(pdftoppmBin, ['-png', '-r', String(KY_OCR_DPI), pdfPath, prefix], {
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
    });
    const pageFiles = (await readdir(dir))
      .filter((name) => /^page-\d+\.png$/u.test(name))
      .sort((a, b) => {
        const na = Number(/^page-(\d+)\.png$/u.exec(a)?.[1] ?? 0);
        const nb = Number(/^page-(\d+)\.png$/u.exec(b)?.[1] ?? 0);
        return na - nb;
      });
    const chunks: string[] = [];
    for (const pageFile of pageFiles) {
      const { stdout } = await execFileAsync(
        tesseractBin,
        [join(dir, pageFile), 'stdout', '--psm', '6'],
        { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 },
      );
      if (stdout.trim() !== '') chunks.push(stdout);
    }
    return chunks.join('\n');
  } catch {
    return '';
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const EDITION_META_KEY = `s03-pay/registers/${KY_DLG_REGISTER}/latest-meta.json`;
const EDITION_KEY = (office: KyDlgOfficeKind, year: number = KY_DLG_YEAR) =>
  `s03-pay/registers/${KY_DLG_REGISTER}/${String(year)}/${office}.txt`;

/**
 * Infers a consistent KRS 64.5275 CPI factor from a parsed 2027+ sheet (when at least 2 printed
 * dollar rows agree within 2 cents) so scanned OCR digits are still verified against the scale.
 */
function inferKyCpiFactorFromText(text: string): number | undefined {
  const factors: number[] = [];
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    const m =
      /^([A-Za-z][A-Za-z.' -]+?)\s+(?:Group\s*)?([1-8])\s+(?:Step\s*)?([1-4])\s+(\$?\s*\d{2,3},\d{3}\.\d{2})\s*$/iu.exec(
        line,
      );
    if (m === null) continue;
    const base = KY_STATUTORY_BASE_UNITS.get(Number(m[2]));
    const step = Number(m[3]);
    const cents = parseDollarCents(m[4] ?? '');
    if (base === undefined || cents === null) continue;
    const units = base.step4 - (4 - step) * base.stepGap;
    if (units > 0) factors.push(cents / (units * 100));
  }
  if (factors.length === 0) return undefined;
  factors.sort((a, b) => a - b);
  return factors[Math.floor(factors.length / 2)];
}

export function kyDlgRegister(deps?: {
  readonly extractText?: (bytes: Uint8Array) => Promise<string>;
  readonly readScan?: KyDlgScanReader;
}): PayRegister {
  const defaultExtractText = async (bytes: Uint8Array): Promise<string> => {
    const extracted = await extractPdfText(bytes);
    return extracted.text;
  };
  const scanReader: KyDlgScanReader = deps?.readScan ?? defaultKyDlgScanReader;
  return {
    id: KY_DLG_REGISTER,
    states: ['KY'],
    async fetch(ctx: RunContext): Promise<RegisterEdition | null> {
      const currentYear = Number(ctx.today.slice(0, 4));
      let editionYear = KY_DLG_YEAR;
      let articleUrl = KY_DLG_ARTICLE_URL;
      if (currentYear > KY_DLG_YEAR) {
        const idx = await ctx.fetcher.fetch({
          url: KY_DLG_ARTICLES_INDEX_URL,
          class: 'adapter',
          state: 'KY',
          maxBytes: MAX_HTML_BYTES,
        });
        if (idx.kind === 'ok' && idx.status === 200) {
          const idxBytes = await ctx.bucket.getBytes(idx.cacheKey);
          if (idxBytes !== null) {
            const discovered = discoverKyDlgArticleUrl(
              new TextDecoder('utf-8').decode(idxBytes),
              currentYear,
              idx.finalUrl,
            );
            if (discovered !== null) {
              editionYear = currentYear;
              articleUrl = discovered;
            }
          }
        }
      }
      const article = await ctx.fetcher.fetch({
        url: articleUrl,
        class: 'adapter',
        state: 'KY',
        maxBytes: MAX_HTML_BYTES,
      });
      if (article.kind !== 'ok' || article.status !== 200) {
        ctx.log.warn('pay_register.zero_rows', {
          register: KY_DLG_REGISTER,
          state: 'KY',
          edition: String(editionYear),
          reason: 'article_fetch_failed',
        });
        return null;
      }
      const articleBytes = await ctx.bucket.getBytes(article.cacheKey);
      if (articleBytes === null) return null;
      const html = new TextDecoder('utf-8').decode(articleBytes);
      const pdfUrls = findKyDlgPdfUrls(html, article.finalUrl);
      let storedAny = false;
      let inferredCpiFactor: number | undefined;
      for (const spec of KY_DLG_OFFICES) {
        const pdfUrl = pdfUrls[spec.kind];
        if (pdfUrl === undefined) continue;
        const pdf = await ctx.fetcher.fetch({
          url: pdfUrl,
          class: 'adapter',
          state: 'KY',
          maxBytes: MAX_PDF_BYTES,
        });
        if (pdf.kind !== 'ok' || pdf.status !== 200) continue;
        const pdfBytes = await ctx.bucket.getBytes(pdf.cacheKey);
        if (pdfBytes === null) continue;
        let text = '';
        if (spec.isScan) {
          try {
            text = await scanReader(pdfBytes, spec.kind);
          } catch {
            continue;
          }
        } else {
          try {
            text = await (deps?.extractText ?? defaultExtractText)(pdfBytes);
          } catch {
            continue;
          }
        }
        if (editionYear > KY_DLG_YEAR && inferredCpiFactor === undefined) {
          inferredCpiFactor = inferKyCpiFactorFromText(text);
        }
        const parsed = parseKyDlgSheetText(spec.kind, text, {
          year: editionYear,
          ...(inferredCpiFactor === undefined ? {} : { cpiFactor: inferredCpiFactor }),
        });
        // Refuse the sheet if any row had a scale mismatch; never publish mismatched figures.
        if (parsed.mismatched.length > 0 || parsed.rows.length === 0) continue;
        // Persist only normalized, surname-free county/group/step/cents lines.
        const cleanLines = parsed.rows
          .map(
            (r) =>
              `${r.county}\t${String(r.group)}\t${r.step === null ? '' : String(r.step)}\t${String(r.amountCents)}`,
          )
          .join('\n');
        await ctx.bucket.putBytes(
          EDITION_KEY(spec.kind, editionYear),
          Buffer.from(cleanLines, 'utf8'),
          'text/plain; charset=utf-8',
        );
        storedAny = true;
      }
      if (!storedAny) {
        ctx.log.warn('pay_register.zero_rows', {
          register: KY_DLG_REGISTER,
          state: 'KY',
          edition: String(editionYear),
          reason: 'zero_verified_sheets',
        });
        return null;
      }
      await ctx.bucket.putBytes(
        EDITION_META_KEY,
        Buffer.from(
          JSON.stringify({
            year: editionYear,
            sourceUrl: articleUrl,
            ...(inferredCpiFactor === undefined ? {} : { cpiFactor: inferredCpiFactor }),
          }),
          'utf8',
        ),
        'application/json; charset=utf-8',
      );
      return {
        edition: String(editionYear),
        downloaded_on: ctx.today,
        source_url: articleUrl,
      };
    },
    async *rows(ctx: RunContext, state: string): AsyncIterable<RegisterRecord> {
      if (state !== 'KY') return;
      let editionYear = KY_DLG_YEAR;
      let sourceUrl = KY_DLG_ARTICLE_URL;
      let cpiFactor: number | undefined;
      const metaBytes = await ctx.bucket.getBytes(EDITION_META_KEY);
      if (metaBytes !== null) {
        try {
          const meta = JSON.parse(new TextDecoder('utf-8').decode(metaBytes)) as {
            year?: number;
            sourceUrl?: string;
            cpiFactor?: number;
          };
          if (typeof meta.year === 'number' && Number.isInteger(meta.year)) {
            editionYear = meta.year;
          }
          if (typeof meta.sourceUrl === 'string' && meta.sourceUrl !== '') {
            sourceUrl = meta.sourceUrl;
          }
          if (typeof meta.cpiFactor === 'number' && Number.isFinite(meta.cpiFactor)) {
            cpiFactor = meta.cpiFactor;
          }
        } catch {
          // Fall back to default 2026 metadata.
        }
      }
      for (const spec of KY_DLG_OFFICES) {
        const storedBytes = await ctx.bucket.getBytes(EDITION_KEY(spec.kind, editionYear));
        if (storedBytes === null) continue;
        const text = new TextDecoder('utf-8').decode(storedBytes);
        const parsedRows: KyDlgParsedRow[] = [];
        for (const line of text.split('\n')) {
          const [county = '', groupRaw = '', stepRaw = '', centsRaw = ''] = line.split('\t');
          if (county === '') continue;
          const group: number | 'Jefferson' =
            groupRaw === 'Jefferson' ? 'Jefferson' : Number(groupRaw);
          const step = stepRaw === '' ? null : Number(stepRaw);
          const expected = kyScaleCentsForYear(editionYear, group, step, cpiFactor);
          const storedCents = Number(centsRaw);
          if (
            !Number.isInteger(storedCents) ||
            storedCents <= 0 ||
            (expected !== null && Math.abs(storedCents - expected) > SCALE_TOLERANCE_CENTS)
          ) {
            continue;
          }
          parsedRows.push({
            office: spec.kind,
            county,
            group,
            step,
            amountCents: expected ?? storedCents,
          });
        }
        for (const rec of kyDlgRowsToRegisterRecords(parsedRows, sourceUrl, editionYear)) {
          yield rec;
        }
      }
    },
    titleMap(): Promise<readonly TitleMapRow[]> {
      return Promise.resolve(KY_DLG_TITLE_MAP);
    },
  };
}
