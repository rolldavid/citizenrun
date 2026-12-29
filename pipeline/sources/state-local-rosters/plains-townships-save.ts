// Contact-free projection, freshness/hold verification, and bucket reader for
// hand-saved Plains county township officer lists (South Dakota, North Dakota,
// and Minnesota). Reads PDF and HTML files strictly in memory, strips all
// phones, personal emails, and street/mailing addresses before validation,
// enforces stale-edition holds (e.g., 2025 or 2025-2026 editions before the
// March annual township meeting), detects link-index overview pages, filters
// Minnesota November-voting townships, and enforces per-state March meeting
// stop dates so ended terms move cleanly to follow-up.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { MN_NOVEMBER_TOWNS } from '@citizenrun/rules/states/mn/november-towns';
import { load } from 'cheerio';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { saveIdOf } from '../../owner-saves/match.ts';
import {
  directoryRow,
  hasUnsafeComma,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
} from './types.ts';
import { pdfItems, type PdfItem, type PdfItemsReader } from './va.ts';

export type PlainsTownshipState = 'SD' | 'ND' | 'MN';

export type PlainsTownshipCountyConfig = {
  readonly id: string;
  readonly state: PlainsTownshipState;
  readonly county: string;
  readonly countyFips: string;
  readonly folder: 'sd-townships' | 'nd-townships' | 'mn-townships';
  readonly filePrefix: string;
  readonly url: string;
  readonly format: 'pdf' | 'html';
  readonly stopDate: string;
  readonly lastAnnualMeeting: string;
  readonly townshipAliases?: Readonly<Record<string, string>>;
  readonly excludedTownships?: readonly string[];
};

export const SD_TOWNSHIP_STOP_DATE = '2027-03-02';
export const MN_TOWNSHIP_STOP_DATE = '2027-03-09';
export const ND_TOWNSHIP_STOP_DATE = '2027-03-16';

export const SD_LAST_ANNUAL_MEETING = '2026-03-03';
export const MN_LAST_ANNUAL_MEETING = '2026-03-10';
export const ND_LAST_ANNUAL_MEETING = '2026-03-17';

/**
 * Minnesota townships in these county lists that hold town elections in November
 * rather than at the March annual town meeting (Minn. Stat. 205.075). Stage 9
 * also filters every Minnesota township whose Census key is in `MN_NOVEMBER_TOWNS`
 * (covering all eleven November-voting townships of Lyon County as well).
 */
export const MN_EXCLUDED_NOVEMBER_TOWNSHIPS: ReadonlySet<string> = new Set([
  'rice|morristown',
  'chisago|nessel',
  'pope|bangor',
  'pope|langhei',
]);

export const PLAINS_OWNER_SAVED_TOWNSHIPS: readonly PlainsTownshipCountyConfig[] = [
  {
    id: 'sd-edmunds-township-officers',
    state: 'SD',
    county: 'Edmunds',
    countyFips: '46045',
    folder: 'sd-townships',
    filePrefix: 'sd-edmunds-townships',
    url: 'https://edmunds.sdcounties.org/files/2026/07/2026-2027-Township-Officers.pdf',
    format: 'pdf',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
  },
  {
    id: 'sd-douglas-township-officers',
    state: 'SD',
    county: 'Douglas',
    countyFips: '46043',
    folder: 'sd-townships',
    filePrefix: 'sd-douglas-townships',
    url: 'https://douglas.sdcounties.org/files/2026/08/Township-Contacts-2026.pdf',
    format: 'pdf',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
  },
  {
    id: 'sd-day-township-officers',
    state: 'SD',
    county: 'Day',
    countyFips: '46037',
    folder: 'sd-townships',
    filePrefix: 'sd-day-townships',
    url: 'https://day.sdcounties.org/files/2025/05/',
    format: 'html',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
  },
  {
    id: 'sd-minnehaha-township-officers',
    state: 'SD',
    county: 'Minnehaha',
    countyFips: '46099',
    folder: 'sd-townships',
    filePrefix: 'sd-minnehaha-townships',
    url: 'https://www.minnehahacounty.gov/residents/townships/townships.php',
    format: 'html',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
    townshipAliases: {
      lyon: 'Lyons',
    },
  },
  {
    id: 'sd-hanson-township-officers',
    state: 'SD',
    county: 'Hanson',
    countyFips: '46061',
    folder: 'sd-townships',
    filePrefix: 'sd-hanson-townships',
    url: 'https://www.hansoncountysd.gov/wp-content/uploads/2025/08/TOWNSHIP-OFFICERS-2025.pdf',
    format: 'pdf',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
  },
  {
    id: 'sd-pennington-township-officers',
    state: 'SD',
    county: 'Pennington',
    countyFips: '46103',
    folder: 'sd-townships',
    filePrefix: 'sd-pennington-townships',
    url: 'https://docs.pennco.org/Apps/DCI/Home/Details/?Id=5',
    format: 'html',
    stopDate: SD_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: SD_LAST_ANNUAL_MEETING,
  },
  {
    id: 'nd-cass-township-officers',
    state: 'ND',
    county: 'Cass',
    countyFips: '38017',
    folder: 'nd-townships',
    filePrefix: 'nd-cass-townships',
    url: 'https://www.casscountynd.gov/government/local-government-agencies/townships',
    format: 'html',
    stopDate: ND_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: ND_LAST_ANNUAL_MEETING,
  },
  {
    id: 'nd-grand-forks-township-officers',
    state: 'ND',
    county: 'Grand Forks',
    countyFips: '38035',
    folder: 'nd-townships',
    filePrefix: 'nd-grand-forks-townships',
    url: 'https://www.gfcounty.nd.gov/home/showpublisheddocument/5731/638977741700600000',
    format: 'pdf',
    stopDate: ND_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: ND_LAST_ANNUAL_MEETING,
  },
  {
    id: 'mn-rice-township-officers',
    state: 'MN',
    county: 'Rice',
    countyFips: '27131',
    folder: 'mn-townships',
    filePrefix: 'mn-rice-townships',
    url: 'https://www.ricecountymn.gov/DocumentCenter/View/7762/2026-Township-Officials-Listing',
    format: 'pdf',
    stopDate: MN_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: MN_LAST_ANNUAL_MEETING,
    excludedTownships: ['Morristown'],
  },
  {
    id: 'mn-chisago-township-officers',
    state: 'MN',
    county: 'Chisago',
    countyFips: '27025',
    folder: 'mn-townships',
    filePrefix: 'mn-chisago-townships',
    url: 'https://www.chisagocountymn.gov/DocumentCenter/View/6399/Chisago-County-Townships-PDF',
    format: 'pdf',
    stopDate: MN_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: MN_LAST_ANNUAL_MEETING,
    excludedTownships: ['Nessel'],
  },
  {
    id: 'mn-pope-township-officers',
    state: 'MN',
    county: 'Pope',
    countyFips: '27121',
    folder: 'mn-townships',
    filePrefix: 'mn-pope-townships',
    url: 'https://www.popecountymn.gov/wp-content/uploads/2024/05/township-officials.pdf',
    format: 'pdf',
    stopDate: MN_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: MN_LAST_ANNUAL_MEETING,
    excludedTownships: ['Bangor', 'Langhei'],
  },
  {
    id: 'mn-lyon-township-officers',
    state: 'MN',
    county: 'Lyon',
    countyFips: '27083',
    folder: 'mn-townships',
    filePrefix: 'mn-lyon-townships',
    url: 'https://www.lyoncountymn.gov/home/showpublisheddocument/7622/639137600295000000',
    format: 'pdf',
    stopDate: MN_TOWNSHIP_STOP_DATE,
    lastAnnualMeeting: MN_LAST_ANNUAL_MEETING,
  },
] as const;

export const PLAINS_TOWNSHIP_CONFIG_BY_ID: ReadonlyMap<string, PlainsTownshipCountyConfig> =
  new Map(PLAINS_OWNER_SAVED_TOWNSHIPS.map((c) => [c.id, c]));

export const PLAINS_TOWNSHIP_FOLDERS: ReadonlySet<string> = new Set([
  'sd-townships',
  'nd-townships',
  'mn-townships',
]);

export const plainsTownshipsInputLimit = 15_000_000;
export const plainsTownshipsJsonLimit = 256_000;

export const PLAINS_TOWNSHIP_OFFICES = ['Supervisor', 'Clerk', 'Treasurer'] as const;
export type PlainsTownshipOffice = (typeof PLAINS_TOWNSHIP_OFFICES)[number];

export const PlainsTownshipRowSchema = z.strictObject({
  township: z.string().min(2).max(80),
  office: z.enum(PLAINS_TOWNSHIP_OFFICES),
  name: z.string().min(2).max(120),
  role: z.enum(['Chair']).nullable(),
  printed_title: z.string().min(2).max(60),
  term_end: z.iso.date().nullable(),
});
export type PlainsTownshipRow = z.infer<typeof PlainsTownshipRowSchema>;

const ProjectedSchema = z.strictObject({
  version: z.literal(1),
  item_id: z.string().min(5).max(80),
  state: z.enum(['SD', 'ND', 'MN']),
  county: z.string().min(2).max(80),
  county_fips: z.string().regex(/^(?:46|38|27)\d{3}$/u),
  source_url: z.string().min(10).max(240),
  source_sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  edition_date: z.iso.date().nullable(),
  edition_year: z.number().int().min(2024).max(2040).nullable(),
  stop_date: z.iso.date(),
  captured_at: z.iso.datetime(),
  rows: z.array(PlainsTownshipRowSchema).min(1).max(1500),
});
export type PlainsTownshipReport = z.infer<typeof ProjectedSchema>;

export type PlainsTownshipHoldReason =
  | 'stale_edition_before_annual_meeting'
  | 'stale_2025_edition'
  | 'link_index_only'
  | 'no_valid_rows'
  | 'invalid_input';

export type PlainsTownshipParseOutcome =
  | {
      readonly status: 'ok';
      readonly editionDate: string | null;
      readonly editionYear: number | null;
      readonly documentDate: string | null;
      readonly editionLabel: string | null;
      readonly townships: number;
      readonly rows: readonly PlainsTownshipRow[];
    }
  | {
      readonly status: 'held';
      readonly reason: PlainsTownshipHoldReason;
      readonly editionLabel: string | null;
      readonly documentDate: string | null;
      readonly inspectedRows: number;
      readonly townshipLinks: number;
      readonly rows: readonly [];
    };

export type PlainsTownshipProjectionResult =
  | {
      readonly status: 'ok';
      readonly body: Buffer;
      readonly name: string;
      readonly rows: number;
      readonly townships: number;
      readonly editionDate: string | null;
      readonly stopDate: string;
    }
  | {
      readonly status: 'held';
      readonly reason: PlainsTownshipHoldReason;
      readonly editionLabel: string | null;
      readonly documentDate: string | null;
      readonly inspectedRows: number;
      readonly townshipLinks: number;
    };

const sha = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
export const plainsTownshipsFilename = (config: PlainsTownshipCountyConfig, stamp: string) =>
  `${config.filePrefix}-${stamp.slice(0, 10)}.json`;

const CONTACT_RE =
  /[\w.+-]+@[\w-]+\.[\w.-]*\w|\(?[2-9]\d{2}\)?[\s.-/]{1,2}\d{3}[\s.-]\d{4}|\bP\.?\s*O\.?\s*Box\s+\w+/iu;
const SAME_LINE_TOLERANCE = 3;

const NON_INCUMBENT_NAME_RE =
  /\b(?:vacan\w*|open|none|n\/a|tbd|pending|unfilled|unknown|township|county|city\s+of|finance\s+officer|auditor|assessor|weed\s+rep|road\s+supervisor|board|office|title|name|phone)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseTownship(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+#\d[\d-]*$/u, '')
    .replace(/\s+township$/iu, '')
    .replace(/\s+twp\.?$/iu, '')
    .trim();
  if (cleaned === '') return '';
  if (!/[a-z]/u.test(cleaned)) {
    return cleaned
      .toLowerCase()
      .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

function normalizeTownshipName(raw: string, config: PlainsTownshipCountyConfig): string {
  const base = titleCaseTownship(raw);
  if (base === '') return '';
  const aliased = config.townshipAliases?.[base.toLowerCase()];
  return aliased ?? base;
}

function isExcludedTownship(township: string, config: PlainsTownshipCountyConfig): boolean {
  const key = `${config.county.toLowerCase()}|${township.toLowerCase()}`;
  if (config.state === 'MN' && MN_EXCLUDED_NOVEMBER_TOWNSHIPS.has(key)) return true;
  return (config.excludedTownships ?? []).some((t) => t.toLowerCase() === township.toLowerCase());
}

/**
 * Filters out Minnesota November-voting townships using the verified `@citizenrun/rules`
 * Census key set (`MN_NOVEMBER_TOWNS`, which includes all 11 Lyon County November-voting
 * towns as well as Morristown, Nessel, Bangor, and Langhei).
 */
export function filterMnNovemberTownUnits<
  T extends { readonly source_key: string; readonly state?: string },
>(units: readonly T[]): T[] {
  return units.filter((u) => !(u.state === 'MN' && MN_NOVEMBER_TOWNS.has(u.source_key)));
}

function cleanOfficerName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/[’‘]/gu, "'")
    .replace(/^[,;.\s-]+|[,;\s-]+$/gu, '')
    .trim();
  if (
    cleaned === '' ||
    /\d|@/u.test(cleaned) ||
    CONTACT_RE.test(cleaned) ||
    looksPersonal(cleaned) ||
    NON_INCUMBENT_NAME_RE.test(cleaned)
  ) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (
    !parsed ||
    !parsed.first ||
    !parsed.last ||
    parsed.full !== cleaned ||
    hasUnsafeComma(cleaned, parsed) ||
    !nameKey(parsed.first, parsed.last)
  ) {
    return null;
  }
  return parsed.full;
}

/** Extracts the earliest valid YYYY-MM-DD from PDF `/CreationDate` or `/ModDate` headers. */
export function extractPdfCreationDate(bytes: Buffer): string | null {
  const latin = bytes.toString('latin1');
  const dates: string[] = [];
  for (const tag of ['CreationDate', 'ModDate']) {
    const match = new RegExp(`/${tag}\\s*\\(D:(20\\d{2})(\\d{2})(\\d{2})`, 'u').exec(latin);
    if (match?.[1] && match[2] && match[3]) {
      const iso = `${match[1]}-${match[2]}-${match[3]}`;
      if (!Number.isNaN(Date.parse(`${iso}T00:00:00Z`))) dates.push(iso);
    }
  }
  return dates[0] ?? null;
}

type ClassifiedRole =
  | {
      readonly kind: 'single';
      readonly office: PlainsTownshipOffice;
      readonly role: 'Chair' | null;
      readonly printedTitle: string;
    }
  | { readonly kind: 'combined_ct'; readonly printedTitle: string }
  | { readonly kind: 'stop' }
  | { readonly kind: 'skip' };

function classifyTownshipTitle(rawTitle: string): ClassifiedRole {
  const cleaned = words(rawTitle);
  const lower = cleaned.toLowerCase();
  if (lower === '') return { kind: 'skip' };
  if (/\bfinance\s+officer\b/u.test(lower)) return { kind: 'stop' };
  if (
    /\b(?:weed|assessor|auditor|constable|road|zoning|deputy|attorney|appointed|superintendent|office)\b/u.test(
      lower,
    )
  ) {
    return { kind: 'skip' };
  }
  if (
    /\bclerk\s*[/&-]\s*treasurer\b/u.test(lower) ||
    /\btreasurer\s*[/&-]\s*clerk\b/u.test(lower)
  ) {
    return { kind: 'combined_ct', printedTitle: cleaned };
  }
  if (/\bchair(?:man|person)?\b/u.test(lower)) {
    return { kind: 'single', office: 'Supervisor', role: 'Chair', printedTitle: cleaned };
  }
  // Matches `Supervisor`, `Supervisor I`, `Supervisor II`, and common county typo `Supervisior II`.
  if (/\bsupervisi?or\b/u.test(lower)) {
    return { kind: 'single', office: 'Supervisor', role: null, printedTitle: cleaned };
  }
  if (/\bclerk\b/u.test(lower)) {
    return { kind: 'single', office: 'Clerk', role: null, printedTitle: cleaned };
  }
  if (/\btreasurer\b/u.test(lower)) {
    return { kind: 'single', office: 'Treasurer', role: null, printedTitle: cleaned };
  }
  return { kind: 'skip' };
}

function groupPdfLines(items: readonly PdfItem[]): { y: number; items: PdfItem[] }[] {
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const group = lines.find((l) => Math.abs(l.y - item.y) <= SAME_LINE_TOLERANCE);
    if (group) group.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

function bandText(items: readonly PdfItem[], minX: number, maxX: number): string {
  return words(
    items
      .filter((it) => it.x >= minX && it.x < maxX)
      .map((it) => it.str)
      .join(' '),
  );
}

function parseSlashDate(raw: string): string | null {
  const m = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) ? null : iso;
}

type RawOfficerRow = {
  readonly township: string;
  readonly office: PlainsTownshipOffice;
  readonly name: string;
  readonly role: 'Chair' | null;
  readonly printedTitle: string;
  readonly termEnd: string | null;
};

function finalizeCountyRows(
  rawRows: readonly RawOfficerRow[],
  config: PlainsTownshipCountyConfig,
): PlainsTownshipRow[] {
  const byTownship = new Map<string, RawOfficerRow[]>();
  for (const row of rawRows) {
    if (isExcludedTownship(row.township, config)) continue;
    const list = byTownship.get(row.township) ?? [];
    list.push(row);
    byTownship.set(row.township, list);
  }

  const out: PlainsTownshipRow[] = [];
  for (const township of [...byTownship.keys()].sort(byteOrder)) {
    const rows = byTownship.get(township) ?? [];
    const seen = new Set<string>();
    const deduped: RawOfficerRow[] = [];
    for (const row of rows) {
      const holder = holderName(row.name);
      const pKey = holder ? nameKey(holder.first, holder.last) : null;
      if (!pKey) continue;
      const key = `${row.office}|${pKey}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(row);
    }

    const supervisors = deduped.filter((r) => r.office === 'Supervisor');
    const clerks = deduped.filter((r) => r.office === 'Clerk');
    const treasurers = deduped.filter((r) => r.office === 'Treasurer');
    // Standard SD/ND/MN township board has at most 3 supervisors, 1 clerk, 1 treasurer.
    if (supervisors.length > 3 || clerks.length > 1 || treasurers.length > 1) {
      continue;
    }

    const officeOrder: Record<PlainsTownshipOffice, number> = {
      Supervisor: 0,
      Clerk: 1,
      Treasurer: 2,
    };
    deduped.sort(
      (a, b) =>
        officeOrder[a.office] - officeOrder[b.office] ||
        (a.role === 'Chair' ? -1 : b.role === 'Chair' ? 1 : 0) ||
        byteOrder(a.name, b.name),
    );

    for (const r of deduped) {
      if (looksPersonal(r.township) || looksPersonal(r.name) || looksPersonal(r.printedTitle)) {
        continue;
      }
      out.push({
        township: r.township,
        office: r.office,
        name: r.name,
        role: r.role,
        printed_title: r.printedTitle,
        term_end: r.termEnd,
      });
    }
  }
  return out;
}

/**
 * Parses Douglas County SD Township Contacts PDF (`TWP/OFFICERS 2026`).
 * Drops all columns at `x >= 200` (addresses, cities, phones, emails), skips `Weed Rep`,
 * and stops immediately before municipal `CITY OF ...` / `Finance Officer` rows.
 */
export function parseSdDouglasPdfPages(
  pages: readonly (readonly PdfItem[])[],
  config: PlainsTownshipCountyConfig,
  documentDate: string | null,
): PlainsTownshipParseOutcome {
  let currentTownship = '';
  let editionDate: string | null = null;
  let editionYear: number | null = null;
  let stoppedAtFinance = false;
  const rows: RawOfficerRow[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      const col0 = bandText(line.items, 0, 130);
      const col1 = bandText(line.items, 130, 205);

      const slash = parseSlashDate(col0);
      if (slash !== null) {
        editionDate = slash;
        editionYear = Number(slash.slice(0, 4));
        continue;
      }

      if (/^TWP\/OFFICERS\s+(20\d{2})\b/iu.test(col0)) {
        const yMatch = /(20\d{2})/u.exec(col0);
        if (yMatch) editionYear = Number(yMatch[1]);
        continue;
      }

      if (stoppedAtFinance) continue;

      // Stop strictly before municipal city finance officers under Washington township.
      if (/^CITY\s+OF\b/iu.test(col0) || /\bFINANCE\s+OFFICER\b/iu.test(col1)) {
        stoppedAtFinance = true;
        continue;
      }

      // Township heading appears alone in column 0 in uppercase with no office title in column 1.
      if (col0 !== '' && col1 === '' && /^[A-Z][A-Z .'-]{2,}$/u.test(col0)) {
        currentTownship = normalizeTownshipName(col0, config);
        continue;
      }

      if (currentTownship === '' || col0 === '' || col1 === '') continue;

      const classified = classifyTownshipTitle(col1);
      if (classified.kind === 'stop') {
        stoppedAtFinance = true;
        continue;
      }
      if (classified.kind === 'skip') continue;

      const name = cleanOfficerName(col0);
      if (name === null) continue;

      if (classified.kind === 'combined_ct') {
        rows.push(
          {
            township: currentTownship,
            office: 'Clerk',
            name,
            role: null,
            printedTitle: classified.printedTitle,
            termEnd: null,
          },
          {
            township: currentTownship,
            office: 'Treasurer',
            name,
            role: null,
            printedTitle: classified.printedTitle,
            termEnd: null,
          },
        );
      } else {
        rows.push({
          township: currentTownship,
          office: classified.office,
          name,
          role: classified.role,
          printedTitle: classified.printedTitle,
          termEnd: null,
        });
      }
    }
  }

  const effectiveDate = editionDate ?? documentDate;
  const effectiveYear = editionYear ?? (effectiveDate ? Number(effectiveDate.slice(0, 4)) : null);
  const finalized = finalizeCountyRows(rows, config);

  if (
    (effectiveDate !== null && effectiveDate < config.lastAnnualMeeting) ||
    (effectiveDate === null && effectiveYear !== null && effectiveYear < 2026)
  ) {
    return {
      status: 'held',
      reason: effectiveYear === 2025 ? 'stale_2025_edition' : 'stale_edition_before_annual_meeting',
      editionLabel: effectiveYear ? String(effectiveYear) : null,
      documentDate: effectiveDate,
      inspectedRows: finalized.length,
      townshipLinks: 0,
      rows: [],
    };
  }

  if (finalized.length === 0) {
    return {
      status: 'held',
      reason: 'no_valid_rows',
      editionLabel: effectiveYear ? String(effectiveYear) : null,
      documentDate: effectiveDate,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  return {
    status: 'ok',
    editionDate: effectiveDate,
    editionYear: effectiveYear,
    documentDate: effectiveDate,
    editionLabel: effectiveYear ? String(effectiveYear) : null,
    townships: new Set(finalized.map((r) => r.township)).size,
    rows: finalized,
  };
}

/**
 * Parses Edmunds County SD Township Officials PDF (`EDMUNDS COUNTY - SOUTH DAKOTA`).
 * Handles cross-page township continuations (such as Hillside running from page 2 to 3)
 * and combined `Clerk/Treasurer` lines, while strictly holding any `2025-2026` or
 * pre-March-2026 PDF even when its source URL claims `2026-2027`.
 */
export function parseSdEdmundsPdfPages(
  pages: readonly (readonly PdfItem[])[],
  config: PlainsTownshipCountyConfig,
  documentDate: string | null,
): PlainsTownshipParseOutcome {
  let currentTownship = '';
  let cycleLabel: string | null = null;
  let cycleStartYear: number | null = null;
  let cycleEndYear: number | null = null;
  const rawRows: RawOfficerRow[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      const fullHeader = words(line.items.map((it) => it.str).join(' '));
      const cycleMatch = /\b(20\d{2})\s*[-–]\s*(20\d{2})\b/u.exec(fullHeader);
      if (cycleMatch?.[1] && cycleMatch[2] && line.y > 690) {
        cycleLabel = `${cycleMatch[1]}-${cycleMatch[2]}`;
        cycleStartYear = Number(cycleMatch[1]);
        cycleEndYear = Number(cycleMatch[2]);
        continue;
      }
      if (line.y > 690) continue;

      const headingCol = bandText(line.items, 40, 195);
      const nameCol = bandText(line.items, 85, 200);
      const roleCol = bandText(line.items, 200, 285);

      // Township heading starts at x ~ 66 with no role column.
      const firstX = line.items[0]?.x ?? 999;
      if (firstX < 82 && roleCol === '' && /^[A-Z][A-Z .'-]{2,}$/u.test(headingCol)) {
        currentTownship = normalizeTownshipName(headingCol, config);
        continue;
      }

      if (currentTownship === '' || nameCol === '' || roleCol === '') continue;

      const classified = classifyTownshipTitle(roleCol);
      if (classified.kind === 'skip' || classified.kind === 'stop') continue;
      const name = cleanOfficerName(nameCol);
      if (name === null) continue;

      if (classified.kind === 'combined_ct') {
        rawRows.push(
          {
            township: currentTownship,
            office: 'Clerk',
            name,
            role: null,
            printedTitle: classified.printedTitle,
            termEnd: null,
          },
          {
            township: currentTownship,
            office: 'Treasurer',
            name,
            role: null,
            printedTitle: classified.printedTitle,
            termEnd: null,
          },
        );
      } else {
        rawRows.push({
          township: currentTownship,
          office: classified.office,
          name,
          role: classified.role,
          printedTitle: classified.printedTitle,
          termEnd: null,
        });
      }
    }
  }

  const finalized = finalizeCountyRows(rawRows, config);
  const meetingYear = Number(config.lastAnnualMeeting.slice(0, 4));
  const isStaleCycle = cycleStartYear !== null && cycleStartYear < meetingYear;
  const isStaleDocDate = documentDate !== null && documentDate < config.lastAnnualMeeting;

  // Hold when the pages say 2025-2026 OR the PDF was created before the March 2026 annual meeting.
  if (isStaleCycle || isStaleDocDate || (cycleStartYear === null && documentDate === null)) {
    return {
      status: 'held',
      reason: 'stale_edition_before_annual_meeting',
      editionLabel: cycleLabel ?? (documentDate ? documentDate.slice(0, 4) : null),
      documentDate,
      inspectedRows: finalized.length,
      townshipLinks: 0,
      rows: [],
    };
  }

  if (finalized.length === 0) {
    return {
      status: 'held',
      reason: 'no_valid_rows',
      editionLabel: cycleLabel,
      documentDate,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  return {
    status: 'ok',
    editionDate: documentDate,
    editionYear: cycleStartYear ?? cycleEndYear,
    documentDate,
    editionLabel: cycleLabel,
    townships: new Set(finalized.map((r) => r.township)).size,
    rows: finalized,
  };
}

/**
 * Parses Hanson County SD Township Officers PDF (`HANSON COUNTY TOWNSHIP OFFICERS` / year).
 * Holds any 2025 edition (which also prints only Chair, Clerk, and Treasurer labels) cleanly.
 */
export function parseSdHansonPdfPages(
  pages: readonly (readonly PdfItem[])[],
  config: PlainsTownshipCountyConfig,
  documentDate: string | null,
): PlainsTownshipParseOutcome {
  let printedYear: number | null = null;
  let currentTownship = '';
  const rawRows: RawOfficerRow[] = [];

  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      const full = words(line.items.map((it) => it.str).join(' '));
      if (/^HANSON\s+COUNTY\s+TOWNSHIP\s+OFFICERS$/iu.test(full)) continue;
      if (/^(20\d{2})$/u.test(full)) {
        printedYear = Number(full);
        continue;
      }

      const nameCol = bandText(line.items, 40, 185);
      const roleCol = bandText(line.items, 380, 465);
      if (/\bTOWNSHIP$/iu.test(nameCol) && roleCol === '') {
        currentTownship = normalizeTownshipName(nameCol, config);
        continue;
      }

      if (currentTownship === '' || nameCol === '' || roleCol === '') continue;
      const classified = classifyTownshipTitle(roleCol);
      if (classified.kind !== 'single') continue;
      const name = cleanOfficerName(nameCol);
      if (name === null) continue;
      rawRows.push({
        township: currentTownship,
        office: classified.office,
        name,
        role: classified.role,
        printedTitle: classified.printedTitle,
        termEnd: null,
      });
    }
  }

  const finalized = finalizeCountyRows(rawRows, config);
  const meetingYear = Number(config.lastAnnualMeeting.slice(0, 4));
  const isStaleYear = printedYear !== null && printedYear < meetingYear;
  const isStaleDate = documentDate !== null && documentDate < config.lastAnnualMeeting;

  if (isStaleYear || isStaleDate || (printedYear === null && documentDate === null)) {
    return {
      status: 'held',
      reason: printedYear === 2025 ? 'stale_2025_edition' : 'stale_edition_before_annual_meeting',
      editionLabel: printedYear ? String(printedYear) : null,
      documentDate,
      inspectedRows: finalized.length,
      townshipLinks: 0,
      rows: [],
    };
  }

  if (finalized.length === 0) {
    return {
      status: 'held',
      reason: 'no_valid_rows',
      editionLabel: printedYear ? String(printedYear) : null,
      documentDate,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  return {
    status: 'ok',
    editionDate: documentDate,
    editionYear: printedYear,
    documentDate,
    editionLabel: printedYear ? String(printedYear) : null,
    townships: new Set(finalized.map((r) => r.township)).size,
    rows: finalized,
  };
}

/**
 * Parses Minnehaha County SD Township Information HTML table (`Title | Name | Phone Number`).
 * Strictly reads only `Title` and `Name` cells, discards the phone column completely,
 * and maps `LYON TOWNSHIP` to `Lyons` via `config.townshipAliases`.
 */
export function parseSdMinnehahaHtml(
  html: string,
  config: PlainsTownshipCountyConfig,
): PlainsTownshipParseOutcome {
  const $ = load(html);
  const rawRows: RawOfficerRow[] = [];
  let currentTownship = '';

  $('table').each((_tIdx, table) => {
    $(table)
      .find('tr')
      .each((_rIdx, tr) => {
        const ths = $(tr).find('th');
        const tds = $(tr).find('td');
        if (ths.length === 1 && tds.length === 0) {
          const heading = words(ths.text());
          if (/\bTOWNSHIP\b/iu.test(heading)) {
            currentTownship = normalizeTownshipName(heading, config);
          }
          return;
        }
        if (currentTownship === '' || tds.length < 2) return;
        // Read ONLY Title (cell 0) and Name (cell 1); ignore Phone Number (cell 2+).
        const rawTitle = words($(tds[0]).text());
        const rawName = words($(tds[1]).text());
        const classified = classifyTownshipTitle(rawTitle);
        if (classified.kind === 'skip' || classified.kind === 'stop') return;
        const name = cleanOfficerName(rawName);
        if (name === null) return;

        if (classified.kind === 'combined_ct') {
          rawRows.push(
            {
              township: currentTownship,
              office: 'Clerk',
              name,
              role: null,
              printedTitle: classified.printedTitle,
              termEnd: null,
            },
            {
              township: currentTownship,
              office: 'Treasurer',
              name,
              role: null,
              printedTitle: classified.printedTitle,
              termEnd: null,
            },
          );
        } else {
          rawRows.push({
            township: currentTownship,
            office: classified.office,
            name,
            role: classified.role,
            printedTitle: classified.printedTitle,
            termEnd: null,
          });
        }
      });
  });

  const finalized = finalizeCountyRows(rawRows, config);
  if (finalized.length === 0) {
    return {
      status: 'held',
      reason: 'no_valid_rows',
      editionLabel: null,
      documentDate: null,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  return {
    status: 'ok',
    editionDate: null,
    editionYear: null,
    documentDate: null,
    editionLabel: null,
    townships: new Set(finalized.map((r) => r.township)).size,
    rows: finalized,
  };
}

/**
 * Inspects an HTML township page to detect link-index overview pages (such as Cass County ND's
 * 49-link township overview page) rather than mis-parsing navigation links as officers.
 */
export function parseGenericTownshipHtml(
  html: string,
  config: PlainsTownshipCountyConfig,
): PlainsTownshipParseOutcome {
  const $ = load(html);
  const townshipLinkHrefs = new Set<string>();
  $('a[href]').each((_idx, el) => {
    const text = words($(el).text());
    const href = ($(el).attr('href') ?? '').trim();
    if (
      href !== '' &&
      /^[A-Za-z][A-Za-z .'-]{1,40}\s+Township$/iu.test(text) &&
      /township/iu.test(href)
    ) {
      townshipLinkHrefs.add(href.toLowerCase());
    }
  });

  const tableResult = parseSdMinnehahaHtml(html, config);
  if (tableResult.status === 'ok') return tableResult;

  if (townshipLinkHrefs.size >= 10) {
    return {
      status: 'held',
      reason: 'link_index_only',
      editionLabel: null,
      documentDate: null,
      inspectedRows: 0,
      townshipLinks: townshipLinkHrefs.size,
      rows: [],
    };
  }

  return tableResult;
}

/**
 * Parses one owner-saved county township file strictly in memory and evaluates
 * edition freshness, stale-year holds, and link-index detection.
 */
export async function parsePlainsTownshipBytes(
  config: PlainsTownshipCountyConfig,
  bytes: Buffer,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<PlainsTownshipParseOutcome> {
  if (bytes.length === 0 || bytes.length > plainsTownshipsInputLimit) {
    return {
      status: 'held',
      reason: 'invalid_input',
      editionLabel: null,
      documentDate: null,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  if (config.format === 'html') {
    const html = bytes.toString('utf8');
    if (config.id === 'sd-minnehaha-township-officers') {
      return parseSdMinnehahaHtml(html, config);
    }
    return parseGenericTownshipHtml(html, config);
  }

  const documentDate = extractPdfCreationDate(bytes);
  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(bytes);
  } catch {
    return {
      status: 'held',
      reason: 'invalid_input',
      editionLabel: null,
      documentDate,
      inspectedRows: 0,
      townshipLinks: 0,
      rows: [],
    };
  }

  switch (config.id) {
    case 'sd-douglas-township-officers':
      return parseSdDouglasPdfPages(pages, config, documentDate);
    case 'sd-edmunds-township-officers':
      return parseSdEdmundsPdfPages(pages, config, documentDate);
    case 'sd-hanson-township-officers':
      return parseSdHansonPdfPages(pages, config, documentDate);
    default:
      return parseSdDouglasPdfPages(pages, config, documentDate);
  }
}

/**
 * Checks whether a stored Plains township projection is still current on `today`:
 * - captured timestamp is valid and not in the future (`<= today`, `<= now`)
 * - `today < report.stop_date` whenever the edition/capture predates `report.stop_date`
 *   (so on the March annual township meeting stop date, seats expire cleanly to follow-up).
 */
export function isPlainsTownshipSaveCurrent(
  report: Pick<PlainsTownshipReport, 'captured_at' | 'edition_date' | 'stop_date'>,
  today: string,
  now: Date,
): boolean {
  const stamp = Date.parse(report.captured_at);
  if (Number.isNaN(stamp)) return false;
  const capturedDay = report.captured_at.slice(0, 10);
  if (capturedDay > today || stamp > now.getTime()) return false;
  if (now.getTime() - stamp > 366 * 86_400_000) return false;
  const effectiveDay = report.edition_date ?? capturedDay;
  if (effectiveDay < report.stop_date && today >= report.stop_date) {
    return false;
  }
  return true;
}

function validReportRows(
  rows: readonly PlainsTownshipRow[],
  config: PlainsTownshipCountyConfig,
): boolean {
  const counts = new Map<string, { sup: number; clk: number; trs: number; seen: Set<string> }>();
  for (const row of rows) {
    if (
      isExcludedTownship(row.township, config) ||
      looksPersonal(row.township) ||
      looksPersonal(row.name) ||
      looksPersonal(row.printed_title) ||
      CONTACT_RE.test(row.township) ||
      CONTACT_RE.test(row.name) ||
      CONTACT_RE.test(row.printed_title) ||
      cleanOfficerName(row.name) !== row.name
    ) {
      return false;
    }
    const holder = holderName(row.name);
    const pKey = holder ? nameKey(holder.first, holder.last) : null;
    if (!pKey) return false;
    const entry = counts.get(row.township) ?? { sup: 0, clk: 0, trs: 0, seen: new Set<string>() };
    const dupKey = `${row.office}|${pKey}`;
    if (entry.seen.has(dupKey)) return false;
    entry.seen.add(dupKey);
    if (row.office === 'Supervisor') entry.sup += 1;
    else if (row.office === 'Clerk') entry.clk += 1;
    else entry.trs += 1;
    if (entry.sup > 3 || entry.clk > 1 || entry.trs > 1) return false;
    counts.set(row.township, entry);
  }
  return counts.size > 0;
}

/**
 * Projects a hand-saved Plains county township PDF or HTML file into a contact-free
 * canonical JSON payload, or returns a structured `held` decision when the edition is
 * stale, undated 2025, or a link-index overview page.
 */
export async function projectPlainsTownships(
  config: PlainsTownshipCountyConfig,
  bytes: Buffer,
  captured: Date,
  now: Date,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<PlainsTownshipProjectionResult> {
  const stamp = captured.toISOString();
  const today = now.toISOString().slice(0, 10);
  if (
    Number.isNaN(captured.getTime()) ||
    stamp.slice(0, 10) > today ||
    captured.getTime() > now.getTime()
  ) {
    return {
      status: 'held',
      reason: 'invalid_input',
      editionLabel: null,
      documentDate: null,
      inspectedRows: 0,
      townshipLinks: 0,
    };
  }

  const parsed = await parsePlainsTownshipBytes(config, bytes, deps);
  if (parsed.status === 'held') {
    return {
      status: 'held',
      reason: parsed.reason,
      editionLabel: parsed.editionLabel,
      documentDate: parsed.documentDate,
      inspectedRows: parsed.inspectedRows,
      townshipLinks: parsed.townshipLinks,
    };
  }

  const payload = ProjectedSchema.safeParse({
    version: 1,
    item_id: config.id,
    state: config.state,
    county: config.county,
    county_fips: config.countyFips,
    source_url: config.url,
    source_sha256: sha(bytes),
    edition_date: parsed.editionDate,
    edition_year: parsed.editionYear,
    stop_date: config.stopDate,
    captured_at: stamp,
    rows: parsed.rows,
  });
  if (!payload.success || !validReportRows(payload.data.rows, config)) {
    return {
      status: 'held',
      reason: 'no_valid_rows',
      editionLabel: parsed.editionLabel,
      documentDate: parsed.documentDate,
      inspectedRows: parsed.rows.length,
      townshipLinks: 0,
    };
  }

  const body = Buffer.from(JSON.stringify(payload.data));
  const name = plainsTownshipsFilename(config, stamp);
  if (body.length > plainsTownshipsJsonLimit || !parsePlainsTownships(body, name)) {
    return {
      status: 'held',
      reason: 'invalid_input',
      editionLabel: parsed.editionLabel,
      documentDate: parsed.documentDate,
      inspectedRows: parsed.rows.length,
      townshipLinks: 0,
    };
  }

  return {
    status: 'ok',
    body,
    name,
    rows: payload.data.rows.length,
    townships: parsed.townships,
    editionDate: payload.data.edition_date,
    stopDate: payload.data.stop_date,
  };
}

/**
 * Validates canonical JSON bytes before storage and after reading from the
 * private owner-saves bucket. Rejects altered keys, extra fields, or contact data.
 */
export function parsePlainsTownships(bytes: Uint8Array, name: string): PlainsTownshipReport | null {
  if (bytes.length > plainsTownshipsJsonLimit) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  const parsed = ProjectedSchema.safeParse(raw);
  if (!parsed.success) return null;
  const config = PLAINS_TOWNSHIP_CONFIG_BY_ID.get(parsed.data.item_id);
  if (!config) return null;
  if (
    parsed.data.state !== config.state ||
    parsed.data.county !== config.county ||
    parsed.data.county_fips !== config.countyFips ||
    parsed.data.source_url !== config.url ||
    name !== plainsTownshipsFilename(config, parsed.data.captured_at) ||
    !validReportRows(parsed.data.rows, config) ||
    !Buffer.from(bytes).equals(Buffer.from(JSON.stringify(parsed.data)))
  ) {
    return null;
  }
  return parsed.data;
}

/** Converts a verified contact-free township projection into zero-PII `DirectoryRow` records. */
export function plainsTownshipsDirectoryRows(report: PlainsTownshipReport): DirectoryRow[] {
  const readOn = report.captured_at.slice(0, 10);
  const asOf = report.edition_date ?? readOn;
  const out: DirectoryRow[] = [];
  for (const row of report.rows) {
    const holder = holderName(row.name);
    if (!holder) continue;
    const termEnd = row.term_end ?? report.stop_date;
    const quoteParts = [
      `${row.township} Township`,
      row.printed_title,
      row.name,
      `stop ${report.stop_date}`,
    ];
    const built = directoryRow({
      directory: report.item_id,
      unit: {
        state: report.state,
        name: row.township,
        kind: 'township',
        county: report.county,
      },
      officeTitle: row.office,
      bodyName: row.office === 'Supervisor' ? 'Board of Supervisors' : null,
      seat: null,
      holder,
      role: row.role,
      termStart: null,
      termEnd,
      selection: 'elected',
      sourceUrl: report.source_url,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf,
    });
    if (!rowCarriesContact(built)) {
      out.push(built);
    }
  }
  return out;
}

/**
 * Reads all newest verified, current (pre-stop-date) Plains township projections for
 * `state` (`SD`, `ND`, or `MN`) from the owner-saves bucket.
 */
export async function savedPlainsTownships(
  ctx: RunContext,
  state: PlainsTownshipState,
): Promise<
  readonly {
    readonly report: PlainsTownshipReport;
    readonly rows: readonly DirectoryRow[];
    readonly checkedAt: string;
  }[]
> {
  const index = await readOwnerSavesIndex(ctx);
  if (!index || Date.parse(index.generated_at) > ctx.now.getTime()) return [];

  const configs = PLAINS_OWNER_SAVED_TOWNSHIPS.filter((c) => c.state === state);
  const out: {
    readonly report: PlainsTownshipReport;
    readonly rows: readonly DirectoryRow[];
    readonly checkedAt: string;
  }[] = [];

  for (const config of configs) {
    const saves = index.saves
      .filter((s) => s.item_id === config.id && s.folder === config.folder)
      .sort((a, b) => Date.parse(b.saved_at) - Date.parse(a.saved_at));
    const first = saves[0];
    if (
      !first ||
      first.saved_at === saves[1]?.saved_at ||
      first.via !== 'folder' ||
      first.content_type !== 'application/json' ||
      first.bytes > plainsTownshipsJsonLimit ||
      first.save_id !== saveIdOf(first.sha256) ||
      Date.parse(first.saved_at) > Date.parse(index.generated_at)
    ) {
      continue;
    }
    const key = bucketKeys.ownerSave(config.folder, first.save_id, 'json');
    if ((await ctx.bucket.head(key))?.size !== first.bytes) continue;
    const bytes = await ctx.bucket.getBytes(key);
    if (!bytes || bytes.length !== first.bytes || sha(bytes) !== first.sha256) continue;
    const report = parsePlainsTownships(bytes, first.name);
    if (
      !report ||
      Date.parse(report.captured_at) > Date.parse(first.saved_at) ||
      !isPlainsTownshipSaveCurrent(report, ctx.today, ctx.now)
    ) {
      continue;
    }
    out.push({
      report,
      rows: plainsTownshipsDirectoryRows(report),
      checkedAt: report.captured_at,
    });
  }

  return out;
}
