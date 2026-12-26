// Georgia Department of Community Affairs (DCA) 2022 Municipal and County Elected Officials Wage
// & Salary Surveys. Two text PDFs formatted as three columns (jurisdiction, salary, unit) repeated
// twice side-by-side per page. Emits dated 2022 historical annual pay records only; never stores
// personal names, drops ambiguous/error-prone /Occur. and Hrly entries, drops annual entries below
// $300, and omits Mayor Pro Tem (not a standalone office).
import { extractTextItems, getDocumentProxy } from 'unpdf';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { isReadSource, loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { dollars } from '../../pay/group.ts';
import type { TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterRecord } from '../../pay/register.ts';
import type { PayRegisterRow } from '../../pay/schema.ts';
import { matchUnit, normalizeUnitName, unitByPid6 } from '../../pay/units.ts';
import type { IndexedUnit, UnitIndex } from '../../pay/units.ts';

export const GA_DCA_COUNTY_SOURCE_ID = 'ga-dca-county-salaries-2022';
export const GA_DCA_MUNICIPAL_SOURCE_ID = 'ga-dca-municipal-salaries-2022';
export const SOURCE_IDS = [GA_DCA_COUNTY_SOURCE_ID, GA_DCA_MUNICIPAL_SOURCE_ID] as const;

export const GA_DCA_SURVEY_YEAR = 2022;
/** Minimum plausible annual salary in cents ($300); smaller values marked yearly are dropped. */
export const GA_DCA_MIN_ANNUAL_CENTS = 30_000;
/** Maximum plausible local annual salary in cents ($500,000) to guard against OCR/column shifts. */
export const GA_DCA_MAX_ANNUAL_CENTS = 50_000_000;

export const GA_DCA_COUNTY_URL =
  'https://dca.georgia.gov/document/reports/2022surveycountyelectedofficialsfinalpdf/download';
export const GA_DCA_MUNICIPAL_URL =
  'https://dca.georgia.gov/document/reports/2022surveymunicipalelectedofficialsfinalpdf/download';

export type GaDcaSurveyKind = 'county' | 'municipal';

export type GaDcaSurveySpec = {
  readonly id: string;
  readonly kind: GaDcaSurveyKind;
  readonly year: number;
  readonly edition: string;
  readonly url: string;
};

export const GA_DCA_SURVEYS: readonly GaDcaSurveySpec[] = Object.freeze([
  {
    id: GA_DCA_COUNTY_SOURCE_ID,
    kind: 'county',
    year: GA_DCA_SURVEY_YEAR,
    edition: String(GA_DCA_SURVEY_YEAR),
    url: GA_DCA_COUNTY_URL,
  },
  {
    id: GA_DCA_MUNICIPAL_SOURCE_ID,
    kind: 'municipal',
    year: GA_DCA_SURVEY_YEAR,
    edition: String(GA_DCA_SURVEY_YEAR),
    url: GA_DCA_MUNICIPAL_URL,
  },
]);

/** Canonical title map for Georgia DCA elected positions mapped to Georgia template office types. */
export const GA_DCA_TITLE_MAP: readonly TitleMapRow[] = Object.freeze([
  // Municipal offices (Mayor Pro Tem is intentionally omitted: not a standalone office).
  { position: 'Mayor', office_type_id: 'mayor', title_contains: null },
  { position: 'City Council Member', office_type_id: 'city-council', title_contains: null },
  // County offices.
  { position: 'Sheriff', office_type_id: 'sheriff', title_contains: null },
  {
    position: 'Clerk of Superior Court',
    office_type_id: 'county-row-other',
    title_contains: 'Clerk of Superior Court',
  },
  {
    position: 'Tax Commissioner',
    office_type_id: 'county-treasurer',
    title_contains: 'Tax Commissioner',
  },
  { position: 'Coroner', office_type_id: 'county-row-other', title_contains: 'Coroner' },
  {
    position: 'County Commissioner',
    office_type_id: 'county-commission',
    title_contains: null,
  },
  {
    position: 'County Commission Chairman',
    office_type_id: 'county-commission',
    title_contains: 'Chairman',
  },
  {
    position: 'Judge of Probate Court',
    office_type_id: 'trial-judge',
    title_contains: 'Probate',
  },
  {
    position: 'Chief Magistrate',
    office_type_id: 'trial-judge',
    title_contains: 'Magistrate',
  },
  {
    position: 'Solicitor-General',
    office_type_id: 'district-attorney',
    title_contains: 'Solicitor-General',
  },
  { position: 'Surveyor', office_type_id: 'county-row-other', title_contains: 'Surveyor' },
  {
    position: 'County Treasurer',
    office_type_id: 'county-treasurer',
    title_contains: 'Treasurer',
  },
]);

/** A layout or verification failure on a Georgia DCA survey PDF. */
export class GaDcaSurveyError extends Error {
  override readonly name = 'GaDcaSurveyError';
}

/** One positioned text item returned by `unpdf`'s `extractTextItems`. */
export type PdfTextItem = {
  readonly str: string;
  readonly x: number;
  readonly y: number;
};

/** One parsed annual pay entry from a Georgia DCA survey (strictly PII-free). */
export type GaDcaParsedEntry = {
  readonly jurisdiction: string;
  readonly kind: 'city' | 'county';
  readonly position: string;
  readonly annualCents: number;
  readonly year: number;
};

/** Summary statistics from parsing a Georgia DCA survey text. */
export type GaDcaParseResult = {
  readonly entries: readonly GaDcaParsedEntry[];
  readonly skippedNonAnnual: number;
  readonly skippedBelowMin: number;
  readonly skippedMayorProTem: number;
  readonly skippedUnrecognizedPosition: number;
};

type HeadingMatch =
  | { readonly kind: 'position'; readonly position: string }
  | { readonly kind: 'skip_mayor_pro_tem' }
  | { readonly kind: 'ignore' };

const HEADING_RULES: readonly (readonly [RegExp, HeadingMatch])[] = [
  [/\bmayor\s+pro[\s-]*tem\b/i, { kind: 'skip_mayor_pro_tem' }],
  [/^mayor(?:\s*\([^)]*\))?$/i, { kind: 'position', position: 'Mayor' }],
  [
    /^(?:city\s+)?council\s*(?:member|man|woman|person|commissioner|alderman)s?(?:\s*\([^)]*\))?$/i,
    { kind: 'position', position: 'City Council Member' },
  ],
  [/^alderman(?:\/council\s*member)?s?$/i, { kind: 'position', position: 'City Council Member' }],
  [/^sheriff$/i, { kind: 'position', position: 'Sheriff' }],
  [
    /^(?:clerk\s+of\s+(?:the\s+)?superior\s+court|superior\s+court\s+clerk)$/i,
    { kind: 'position', position: 'Clerk of Superior Court' },
  ],
  [/^tax\s+commissioner$/i, { kind: 'position', position: 'Tax Commissioner' }],
  [/^coroner$/i, { kind: 'position', position: 'Coroner' }],
  [
    /^(?:county\s+commission\s+chair(?:man|person)?|chair(?:man|person),?\s+(?:board\s+of\s+)?commissioners|sole\s+commissioner)$/i,
    { kind: 'position', position: 'County Commission Chairman' },
  ],
  [
    /^(?:county\s+commissioner|commissioner,?\s+board\s+of\s+commissioners|board\s+of\s+commissioners(?:\s+member)?)$/i,
    { kind: 'position', position: 'County Commissioner' },
  ],
  [
    /^(?:probate\s+(?:court\s+)?judge|judge\s+of\s+(?:the\s+)?probate\s+court)$/i,
    { kind: 'position', position: 'Judge of Probate Court' },
  ],
  [
    /^(?:chief\s+magistrate(?:\s+judge)?|magistrate\s+court\s+chief\s+judge)$/i,
    { kind: 'position', position: 'Chief Magistrate' },
  ],
  [/^solicitor[\s-]*general$/i, { kind: 'position', position: 'Solicitor-General' }],
  [/^(?:county\s+)?surveyor$/i, { kind: 'position', position: 'Surveyor' }],
  [/^(?:county\s+)?treasurer$/i, { kind: 'position', position: 'County Treasurer' }],
];

/** Recognizes an office section heading line in the Georgia DCA survey PDFs. */
export function matchGaDcaHeading(raw: string): HeadingMatch | null {
  const cleaned = raw
    .replace(/^\d+\s*[-.)]\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned === '' || cleaned.length > 90) return null;
  // Data lines contain a dollar amount or frequency token; section headings do not.
  if (
    /\$\s*\d/.test(cleaned) ||
    /\b(?:yrly|yearly|annual|hrly|hourly|\/occur|mthly)\b/i.test(cleaned)
  ) {
    return null;
  }
  for (const [pattern, match] of HEADING_RULES) {
    if (pattern.test(cleaned)) return match;
  }
  return null;
}

const ANNUAL_UNIT = /^(?:yrly|yearly|annual(?:ly)?|\/yr\.?|per\s+year|yr\.?)$/i;
const REJECTED_UNIT =
  /^(?:\/occur\.?|occur\.?|per\s+occur(?:rence)?|hrly|hourly|\/hr\.?|mthly|monthly|\/mo\.?|per\s+mtg\.?|\/mtg\.?|wkly|bi-?wkly|daily|per\s+day)$/i;

/** Parses a formatted dollar token (`$12,345`, `12,345.00`, `$4800`) into integer cents, or null. */
export function parseDollarCents(raw: string): number | null {
  const cleaned = raw
    .trim()
    .replace(/^\$\s*/, '')
    .replace(/,/g, '');
  if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) return null;
  const [wholeText, fracText = ''] = cleaned.split('.');
  if (wholeText === undefined) return null;
  const whole = Number(wholeText);
  const cents = Number(fracText.padEnd(2, '0'));
  const total = whole * 100 + cents;
  return Number.isSafeInteger(total) ? total : null;
}

const HEADER_NOISE =
  /^(?:municipality|city|county|jurisdiction|government|salary|rate|compensation|pay|unit|freq(?:uency)?|page\s+\d|2022\s+(?:municipal|county)|georgia\s+department\s+of\s+community\s+affairs|summary|average|median|minimum|maximum|total\s+reporting)/i;

/**
 * Matches one 3-column cell tuple: `<Jurisdiction> <$Amount> <Unit>`.
 * Used globally so lines carrying two side-by-side 3-column blocks extract both tuples in order.
 */
const TRIPLE_PATTERN =
  /([A-Za-z][A-Za-z0-9 .,'&/-]{1,48}?)\s+(\$?\d{1,3}(?:,\d{3})+(?:\.\d{2})?|\$?\d+(?:\.\d{2})?)\s+(Yrly|Yearly|Annual(?:ly)?|\/Yr\.?|Yr\.?|\/Occur\.?|Occur\.?|Hrly|Hourly|\/Hr\.?|Mthly|Monthly|\/Mo\.?|Per\s+Mtg\.?|\/Mtg\.?|Wkly|Bi-?Wkly|Daily)\b/gi;

/**
 * Reconstructs ordered single-column lines from a 2-up (side-by-side 3-column) PDF page using
 * text item coordinates. Keeps each office heading in its own column at its exact vertical
 * position so multi-office pages never misassign left-column rows under a right-column or
 * mid-column heading; only single headings whose tokens straddle `midX` are kept whole.
 */
export function gaDcaPageLines(items: readonly PdfTextItem[], splitX?: number): string[] {
  const nonEmpty = items.filter((item) => item.str.trim() !== '');
  if (nonEmpty.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  for (const item of nonEmpty) {
    if (item.x < minX) minX = item.x;
    if (item.x > maxX) maxX = item.x;
  }
  const midX = splitX ?? (minX + maxX) / 2;

  const joinRow = (row: readonly PdfTextItem[]): string =>
    [...row]
      .sort((a, b) => a.x - b.x)
      .map((item) => item.str.trim())
      .join(' ');

  const byYAll = new Map<number, PdfTextItem[]>();
  for (const item of nonEmpty) {
    // Bucket items within 2pt vertically onto the same printed row.
    const yKey = Math.round(item.y / 2) * 2;
    const row = byYAll.get(yKey);
    if (row === undefined) byYAll.set(yKey, [item]);
    else row.push(item);
  }

  const leftRows: [number, string][] = [];
  const rightRows: [number, string][] = [];

  for (const [yKey, row] of [...byYAll.entries()].sort(([a], [b]) => b - a)) {
    const leftItems = row.filter((item) => item.x < midX);
    const rightItems = row.filter((item) => item.x >= midX);

    if (leftItems.length > 0 && rightItems.length > 0) {
      const leftText = joinRow(leftItems);
      const rightText = joinRow(rightItems);
      const fullText = joinRow(row);
      const leftHasData = new RegExp(TRIPLE_PATTERN.source, 'i').test(leftText);
      const rightHasData = new RegExp(TRIPLE_PATTERN.source, 'i').test(rightText);

      // Keep a centered heading or page title whole when its tokens straddle the column split.
      if (
        !leftHasData &&
        !rightHasData &&
        matchGaDcaHeading(leftText) === null &&
        matchGaDcaHeading(rightText) === null &&
        (matchGaDcaHeading(fullText) !== null || HEADER_NOISE.test(fullText))
      ) {
        leftRows.push([yKey, fullText]);
        continue;
      }

      leftRows.push([yKey, leftText]);
      rightRows.push([yKey, rightText]);
    } else if (leftItems.length > 0) {
      leftRows.push([yKey, joinRow(leftItems)]);
    } else if (rightItems.length > 0) {
      rightRows.push([yKey, joinRow(rightItems)]);
    }
  }

  leftRows.sort(([a], [b]) => b - a);
  rightRows.sort(([a], [b]) => b - a);
  return [...leftRows.map(([, line]) => line), ...rightRows.map(([, line]) => line)];
}

/**
 * Parses extracted text from either the municipal or county 2022 Georgia DCA salary survey PDF.
 * Handles both single-column reconstructed lines (from `gaDcaPageLines`) and raw 2-up lines where
 * two `[Jurisdiction, Amount, Unit]` triples appear side by side on one text line.
 */
export function parseGaDcaSurveyText(
  text: string,
  surveyKind: GaDcaSurveyKind,
  year: number = GA_DCA_SURVEY_YEAR,
): GaDcaParseResult {
  const unitKind: 'city' | 'county' = surveyKind === 'county' ? 'county' : 'city';
  const entries: GaDcaParsedEntry[] = [];
  const seen = new Set<string>();
  let skippedNonAnnual = 0;
  let skippedBelowMin = 0;
  let skippedMayorProTem = 0;
  let skippedUnrecognizedPosition = 0;

  let currentSection: HeadingMatch | null = null;

  for (const rawLine of text.split(/\r?\n|\f/)) {
    const line = rawLine.replace(/\s+/g, ' ').trim();
    if (line === '') continue;

    const heading = matchGaDcaHeading(line);
    if (heading !== null) {
      currentSection = heading;
      continue;
    }

    if (HEADER_NOISE.test(line)) continue;

    const matches = [...line.matchAll(TRIPLE_PATTERN)];
    if (matches.length === 0) continue;

    for (const match of matches) {
      const rawJurisdiction = (match[1] ?? '')
        .trim()
        .replace(/^[-–—|]+\s*/, '')
        .trim();
      const rawAmount = (match[2] ?? '').trim();
      const rawUnit = (match[3] ?? '').trim();

      if (rawJurisdiction === '' || HEADER_NOISE.test(rawJurisdiction)) continue;

      if (currentSection === null || currentSection.kind === 'ignore') {
        skippedUnrecognizedPosition += 1;
        continue;
      }
      if (currentSection.kind === 'skip_mayor_pro_tem') {
        skippedMayorProTem += 1;
        continue;
      }

      if (REJECTED_UNIT.test(rawUnit) || !ANNUAL_UNIT.test(rawUnit)) {
        skippedNonAnnual += 1;
        continue;
      }

      const annualCents = parseDollarCents(rawAmount);
      if (
        annualCents === null ||
        annualCents < GA_DCA_MIN_ANNUAL_CENTS ||
        annualCents > GA_DCA_MAX_ANNUAL_CENTS
      ) {
        skippedBelowMin += 1;
        continue;
      }

      const dedupeKey = `${normalizeUnitName(rawJurisdiction)}|${currentSection.position}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      entries.push({
        jurisdiction: rawJurisdiction,
        kind: unitKind,
        position: currentSection.position,
        annualCents,
        year,
      });
    }
  }

  return {
    entries,
    skippedNonAnnual,
    skippedBelowMin,
    skippedMayorProTem,
    skippedUnrecognizedPosition,
  };
}

/**
 * Matches a Georgia city name against the state's `UnitIndex` when the DCA municipal survey does
 * not print the county name: accepts only a unique normalized municipal match across Georgia.
 */
export function matchGeorgiaCity(units: UnitIndex, cityName: string): IndexedUnit | null {
  const target = normalizeUnitName(cityName);
  if (target === '') return null;
  let found: IndexedUnit | null = null;
  for (const unit of units.byPid6.values()) {
    if (unit.kind !== 'city') continue;
    if (normalizeUnitName(unit.name) !== target) continue;
    if (found !== null && found.key !== unit.key) {
      // Ambiguous municipal name across counties: never guess.
      return null;
    }
    found = unit;
  }
  return found;
}

/** Converts parsed Georgia DCA 2022 survey entries into PII-free `RegisterRecord`s joined to GA units. */
export function gaDcaRecords(
  text: string,
  units: UnitIndex,
  spec: GaDcaSurveySpec,
): RegisterRecord[] {
  if (units.state !== 'GA') {
    throw new GaDcaSurveyError(`Georgia DCA survey expects GA units, got ${units.state}`);
  }
  const parsed = parseGaDcaSurveyText(text, spec.kind, spec.year);
  const out: RegisterRecord[] = [];
  for (const entry of parsed.entries) {
    let pid6: string | null = null;
    if (entry.kind === 'county') {
      const matched = matchUnit(units, {
        name: entry.jurisdiction,
        county: entry.jurisdiction,
        kind: 'county',
      });
      if (typeof matched !== 'string') {
        pid6 = matched.key.slice('census:'.length);
      }
    } else {
      const city = matchGeorgiaCity(units, entry.jurisdiction);
      if (city !== null) {
        pid6 = city.key.slice('census:'.length);
      }
    }
    if (pid6 === null) continue;
    out.push({
      year: entry.year,
      unit: { pid6 },
      position: entry.position,
      annual_observed: true,
      rate: {
        kind: 'salary',
        amount_cents: entry.annualCents,
        period: 'year',
      },
      paid_cents: null,
      health_cents: null,
      retirement_cents: null,
      source_url: spec.url,
    });
  }
  return out;
}

/** Formats a dated 2022 historical proof quote for a grouped Georgia DCA pay row. */
export function gaDcaProof(row: PayRegisterRow, units: UnitIndex): PayRegisterRow {
  const unit = unitByPid6(units, row.jurisdiction_key.slice('census:'.length));
  if (
    units.state !== 'GA' ||
    unit === null ||
    row.pay === null ||
    row.pay.period !== 'year' ||
    row.pay.amount_cents < GA_DCA_MIN_ANNUAL_CENTS
  ) {
    throw new GaDcaSurveyError('Georgia DCA pay row could not be verified');
  }
  const surveyLabel =
    unit.kind === 'county'
      ? 'County Elected Officials Salary Survey'
      : 'Municipal Elected Officials Salary Survey';
  return {
    ...row,
    quote: `Georgia Department of Community Affairs, ${String(row.year)} ${surveyLabel} (historical), ${unit.name}, ${row.position}: reported annual salary ${dollars(row.pay.amount_cents)}`,
  };
}

async function extractGaDcaPdfText(bytes: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes), { verbosity: 0 });
    const { items, totalPages } = await extractTextItems(pdf);
    if (totalPages > 0 && items.length > 0) {
      const pages: string[] = [];
      for (const pageItems of items) {
        pages.push(gaDcaPageLines(pageItems).join('\n'));
      }
      const combined = pages.join('\f').trim();
      if (combined.length > 0) return combined;
    }
  } catch {
    // Fall back to plain text layer extraction when coordinate extraction is unavailable.
  }
  const fallback = await extractPdfText(bytes);
  if (!fallback.hasTextLayer) {
    throw new GaDcaSurveyError('Georgia DCA survey PDF has no text layer');
  }
  return fallback.text;
}

async function downloadSurvey(ctx: RunContext, spec: GaDcaSurveySpec): Promise<string> {
  const source = (await loadSources()).find((row) => row.id === spec.id);
  if (
    source === undefined ||
    !isReadSource(source) ||
    source.url !== spec.url ||
    !source.terms_read_on ||
    source.kind !== 'dataset' ||
    source.fetch_class !== 'dataset'
  ) {
    throw new GaDcaSurveyError(`Georgia DCA source ${spec.id} is not registered for fetch`);
  }
  const response = await ctx.fetcher.fetch({
    url: spec.url,
    class: source.fetch_class,
    state: 'GA',
    maxBytes: 10_000_000,
  });
  if (
    response.kind !== 'ok' ||
    response.contentType?.split(';')[0]?.trim().toLowerCase() !== 'application/pdf'
  ) {
    throw new GaDcaSurveyError(`Georgia DCA survey ${spec.id} fetch failed`);
  }
  const bytes = await ctx.bucket.getBytes(response.cacheKey);
  if (bytes === null) {
    throw new GaDcaSurveyError(`Georgia DCA survey ${spec.id} bytes missing from cache`);
  }
  return extractGaDcaPdfText(bytes);
}

/** Creates a `PayRegister` reader for one of the Georgia DCA 2022 historical salary surveys. */
export function gaDcaRegister(
  spec: GaDcaSurveySpec,
  read: (ctx: RunContext, survey: GaDcaSurveySpec) => Promise<string> = downloadSurvey,
): PayRegister {
  const texts = new WeakMap<RunContext, string>();
  return {
    id: spec.id,
    states: ['GA'],
    titleMap: () => Promise.resolve(GA_DCA_TITLE_MAP),
    async fetch(ctx) {
      texts.delete(ctx);
      const text = await read(ctx, spec);
      texts.set(ctx, text);
      return {
        edition: spec.edition,
        downloaded_on: ctx.today,
        source_url: spec.url,
      };
    },
    rows(ctx, state, units) {
      const text = texts.get(ctx);
      if (state !== 'GA' || text === undefined) {
        throw new GaDcaSurveyError(`Georgia DCA survey ${spec.id} was not fetched for GA`);
      }
      texts.delete(ctx);
      const records = gaDcaRecords(text, units, spec);
      return {
        [Symbol.asyncIterator]() {
          const it = records.values();
          return { next: () => Promise.resolve(it.next()) };
        },
      };
    },
  };
}
