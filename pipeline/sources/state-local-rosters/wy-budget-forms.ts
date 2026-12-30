// Wyoming Department of Audit special-district yearly budget form reader
// (`data/county-local-directories.yaml`, `shape: 'wy_budget_forms'`).
// Walks the Department of Audit Public Funds Google Drive folder across all 23 Wyoming counties
// (County -> Budget Reports -> newest FY YYYY), selects elected special districts, picks the
// newest filing per district (Amended > Final > Proposed, newest date, with same-FY scan fallback),
// reads Section S-C ("Names of Board Members" / "Date of End of Term") while dropping Phone and
// Email columns by x-coordinate before any text leaves memory, extracts board seat counts including
// printed vacant chairs, excludes hired clerks/managers/preparers, and refuses expired terms.
import { load } from 'cheerio';
import {
  loadCountyDirectoryUnitAliasesSync,
  type CountyLocalDirectoryEntry,
} from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeTermEndIso } from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  rangeX,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

/** Official Wyoming Department of Audit Public Funds root folder of county budget filings. */
export const WY_AUDIT_ROOT_FOLDER_ID = '1NrvsM6lpbQJoDHv_QEg7iBUiJp9ovW_t';

export const WY_AUDIT_ROOT_FOLDER_URL = `https://drive.google.com/drive/folders/${WY_AUDIT_ROOT_FOLDER_ID}`;

/** Maximum prior fiscal years to inspect when a district filed no current-year budget form. */
export const WY_BUDGET_FALLBACK_MAX_YEARS = 2;

export type WySupplementalBudgetForm = {
  readonly county: string;
  readonly countyGeoid: string;
  readonly districtName: string;
  readonly censusUnitKey: string;
  readonly fyYear: number;
  readonly url: string;
  readonly asOf: string;
};

/**
 * Verified county-hosted Wyoming special-district FY 2027 budget forms that are absent from the
 * state Department of Audit Google Drive folder (Weston County Hospital District, 7 members).
 */
export const WY_SUPPLEMENTAL_BUDGET_FORMS: readonly WySupplementalBudgetForm[] = Object.freeze([
  {
    county: 'Weston',
    countyGeoid: '56045',
    districtName: 'Weston County Health Services',
    censusUnitKey: 'census:141041',
    fyYear: 2027,
    url: 'https://www.westongov.com/wp-content/uploads/2026/08/WC-Hospital-Dist-FY-26.27-Final.pdf',
    asOf: '2026-05-05',
  },
]);

/**
 * Wyoming special districts verified dissolved on the state Department of Audit registry.
 * Never resurrected by prior-year fallback folders (for example, South Douglas Highway Water and
 * Sewer District filed a FY 2025 Proposed Budget before dissolving on 2024-11-06).
 */
export const WY_DISSOLVED_SPECIAL_DISTRICTS: ReadonlySet<string> = new Set([
  'campbell|south douglas highway water and sewer district',
  'fremont|south lander industrial park improvement and service district',
  'fremont|spencer home sites sewer district',
  'hot springs|cottonwood grass creek watershed improvement district',
  'laramie|laramie county fire district 8',
  'laramie|laramie county fire district 2',
  'lincoln|alpine meadows improvement and service district',
  'lincoln|legacy village improvement and service district',
  'natrona|big river estates improvement and service district',
  'natrona|clear fork improvement and service district',
  'natrona|fullspeed improvement and service district',
  'natrona|north mountain view improvement and service district',
  'natrona|ward well water and sewer district',
  'uinta|ft bridger mobile home improvement and service district',
  'washakie|hillcrest improvement and service district',
  'washakie|packerville improvement and service district',
  'washakie|south flat water and sewer district',
]);

/** Directory key for Wyoming special-district budget forms in `data/county-local-directories.yaml`. */
export const WY_BUDGET_FORMS_DIRECTORY = 'wy-audit-special-district-budgets';

/** All 23 Wyoming counties mapped to five-digit county FIPS GEOIDs. */
export const WY_COUNTY_GEOIDS: Readonly<Record<string, string>> = {
  Albany: '56001',
  'Big Horn': '56003',
  Campbell: '56005',
  Carbon: '56007',
  Converse: '56009',
  Crook: '56011',
  Fremont: '56013',
  Goshen: '56015',
  'Hot Springs': '56017',
  Johnson: '56019',
  Laramie: '56021',
  Lincoln: '56023',
  Natrona: '56025',
  Niobrara: '56027',
  Park: '56029',
  Platte: '56031',
  Sheridan: '56033',
  Sublette: '56035',
  Sweetwater: '56037',
  Teton: '56039',
  Uinta: '56041',
  Washakie: '56043',
  Weston: '56045',
};

const WY_COUNTY_BY_LOWER: ReadonlyMap<string, string> = new Map(
  Object.keys(WY_COUNTY_GEOIDS).map((name) => [name.toLowerCase(), name]),
);

const DEFAULT_MAX_BYTES = 12_000_000;
const DEFAULT_MAX_DRIVE_REQUESTS = 1_000;
const DEFAULT_PACE_MS = 1_000;

export type DriveFolderEntry = {
  readonly id: string;
  readonly title: string;
  readonly isFolder: boolean;
  readonly lastModified: string;
  readonly viewUrl: string;
  readonly downloadUrl: string;
};

export type WyBudgetStage = 'amended' | 'final' | 'proposed' | 'unknown';

export type WyBudgetFileCandidate = {
  readonly entry: DriveFolderEntry;
  readonly districtKey: string;
  readonly baseName: string;
  readonly fyYear: number;
  readonly stage: WyBudgetStage;
  readonly filingDateIso: string | null;
  readonly modifiedSortKey: string;
};

export type WyBudgetBoardSlot = {
  readonly rawName: string;
  readonly holder: HolderName | null;
  readonly role: string | null;
  readonly termEnd: string | null;
  readonly termEndIso: string | null;
  readonly isVacant: boolean;
  readonly isExpired: boolean;
};

export type ParsedWyBudgetForm = {
  readonly districtName: string;
  readonly county: string;
  readonly printedCounty: string | null;
  readonly countyMismatch: boolean;
  readonly fyYear: number | null;
  readonly stage: WyBudgetStage;
  readonly hearingDateIso: string | null;
  readonly asOf: string | null;
  readonly slots: readonly WyBudgetBoardSlot[];
  readonly printedSeats: number;
  readonly bodySize: number | null;
  readonly hasBoardTable: boolean;
  readonly sourceUrl: string;
  readonly rows: readonly DirectoryRow[];
};

const STAGE_RANK: Readonly<Record<WyBudgetStage, number>> = {
  amended: 3,
  final: 2,
  proposed: 1,
  unknown: 0,
};

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Builds the robots-allowed public Google Drive folder URL (`Allow: /drive/`). */
export function driveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

/** Builds the canonical public Google Drive viewer URL cited in row proofs (`Allow: /file`). */
export function driveFileViewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
}

/** Builds the direct download URL on `drive.usercontent.google.com` (open `robots.txt`). */
export function driveFileDownloadUrl(fileId: string): string {
  return `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download`;
}

/**
 * Parses public folder entries from either Google Drive's robots-allowed `/drive/folders/<id>`
 * table HTML (`tr[data-id]`) or legacy `.flip-entry` folder listings.
 */
export function parseDriveFolderEntries(html: string): readonly DriveFolderEntry[] {
  const $ = load(html);
  const entries: DriveFolderEntry[] = [];
  const seen = new Set<string>();

  $('tr[data-id]').each((_idx, el) => {
    const $tr = $(el);
    const id = $tr.attr('data-id')?.trim() ?? '';
    if (id === '' || seen.has(id)) return;
    const $tds = $tr.find('td');
    const $firstTd = $tds.first();
    const ariaLabels = $tr
      .find('[aria-label]')
      .map((__, node) => $(node).attr('aria-label')?.trim() ?? '')
      .get()
      .filter((label) => label !== '');
    const firstAria = ariaLabels[0] ?? '';
    const isFolder =
      ariaLabels.some((label) => /\b(?:shared\s+)?folder\b/iu.test(label)) ||
      ($tr.html() ?? '').includes('application/vnd.google-apps.folder');
    let title = words($firstTd.find('strong').first().text());
    if (title === '' && firstAria !== '') {
      title = words(
        firstAria
          .replace(/\s+(?:shared\s+)?folder$/iu, '')
          .replace(/\s+pdf(?:\s+shared)?$/iu, '')
          .replace(/\s+shared$/iu, ''),
      );
    }
    if (title === '') {
      title = words($firstTd.text());
    }
    if (title === '') return;

    const modifiedAria = ariaLabels.find((label) => /^Modified\s+/iu.test(label));
    const lastModified =
      modifiedAria !== undefined
        ? words(modifiedAria.replace(/^Modified\s+/iu, ''))
        : words($tds.eq(1).text());

    seen.add(id);
    entries.push({
      id,
      title,
      isFolder,
      lastModified,
      viewUrl: isFolder ? driveFolderUrl(id) : driveFileViewUrl(id),
      downloadUrl: driveFileDownloadUrl(id),
    });
  });

  if (entries.length > 0) return entries;

  $('.flip-entry').each((_idx, el) => {
    const rawId = $(el).attr('id')?.trim() ?? '';
    const id = rawId.startsWith('entry-') ? rawId.slice('entry-'.length).trim() : '';
    if (id === '' || seen.has(id)) return;
    const href = $(el).find('a[href]').first().attr('href')?.trim() ?? '';
    const title = words($(el).find('.flip-entry-title').first().text());
    if (title === '') return;
    const lastModified = words($(el).find('.flip-entry-last-modified').first().text());
    const isFolder = /\/folders\//iu.test(href);
    seen.add(id);
    entries.push({
      id,
      title,
      isFolder,
      lastModified,
      viewUrl: isFolder ? driveFolderUrl(id) : driveFileViewUrl(id),
      downloadUrl: driveFileDownloadUrl(id),
    });
  });

  return entries;
}

/** Resolves a Wyoming county name from a folder title or printed PDF county line. */
export function resolveWyCountyName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = words(raw)
    .replace(/\bcounty\b.*$/iu, '')
    .replace(/[,.:;-]+$/u, '')
    .trim()
    .toLowerCase();
  if (cleaned === '') return null;
  return WY_COUNTY_BY_LOWER.get(cleaned) ?? null;
}

/**
 * Picks the newest fiscal-year folder (e.g. `FY 2027` over `FY 2026`) inside a county's
 * `Budget Reports` folder. Returns null when no `FY YYYY` subfolder is present.
 */
export function pickNewestFyFolder(
  entries: readonly DriveFolderEntry[],
): { readonly folder: DriveFolderEntry; readonly fyYear: number } | null {
  return pickFyFoldersWithFallback(entries, 0)[0] ?? null;
}

/**
 * Picks the newest fiscal-year folder plus up to `maxFallbackYears` prior consecutive fiscal-year
 * folders (default 2: e.g. `FY 2027`, `FY 2026`, `FY 2025`), ordered newest-first.
 */
export function pickFyFoldersWithFallback(
  entries: readonly DriveFolderEntry[],
  maxFallbackYears: number = WY_BUDGET_FALLBACK_MAX_YEARS,
): readonly { readonly folder: DriveFolderEntry; readonly fyYear: number }[] {
  const byYear = new Map<number, DriveFolderEntry>();
  for (const entry of entries) {
    if (!entry.isFolder) continue;
    const match = /\bFY\s*(20[2-3]\d)\b/iu.exec(entry.title);
    if (match?.[1] === undefined) continue;
    const fyYear = Number(match[1]);
    if (!byYear.has(fyYear)) {
      byYear.set(fyYear, entry);
    }
  }
  const years = [...byYear.keys()].sort((a, b) => b - a);
  const newest = years[0];
  if (newest === undefined) return [];
  const minYear = newest - Math.max(0, maxFallbackYears);
  return years
    .filter((year) => year >= minYear)
    .map((fyYear) => ({ folder: byYear.get(fyYear) as DriveFolderEntry, fyYear }));
}

let cachedWyAliasesByCountyKey: ReadonlyMap<
  string,
  { readonly censusName: string; readonly censusUnitKey: string }
> | null = null;

function wyAliasLookupMap(): ReadonlyMap<
  string,
  { readonly censusName: string; readonly censusUnitKey: string }
> {
  if (cachedWyAliasesByCountyKey !== null) return cachedWyAliasesByCountyKey;
  const countyByGeoid = new Map<string, string>(
    Object.entries(WY_COUNTY_GEOIDS).map(([name, geoid]) => [geoid, name.toLowerCase()]),
  );
  const map = new Map<string, { readonly censusName: string; readonly censusUnitKey: string }>();
  for (const entry of loadCountyDirectoryUnitAliasesSync()) {
    if (entry.state !== 'WY' || entry.unit_kind !== 'special_district') continue;
    const countyLower = countyByGeoid.get(entry.county_geoid);
    if (countyLower === undefined) continue;
    const printedKey = normalizeWyDistrictKey(entry.printed_name);
    if (printedKey !== '') {
      map.set(`${countyLower}|${printedKey}`, {
        censusName: entry.census_name,
        censusUnitKey: entry.census_unit_key,
      });
    }
    const censusKey = normalizeWyDistrictKey(entry.census_name);
    if (censusKey !== '' && !map.has(`${countyLower}|${censusKey}`)) {
      map.set(`${countyLower}|${censusKey}`, {
        censusName: entry.census_name,
        censusUnitKey: entry.census_unit_key,
      });
    }
  }
  cachedWyAliasesByCountyKey = map;
  return map;
}

/**
 * Resolves a Wyoming budget-form district heading or filename spelling variant to its settled
 * canonical Census district name and unit key from `data/county-directory-unit-aliases.yaml`.
 */
export function resolveWyBudgetDistrictAlias(
  county: string,
  rawName: string,
): { readonly censusName: string; readonly censusUnitKey: string } | null {
  const canonicalCounty = (resolveWyCountyName(county) ?? county).toLowerCase();
  const key = normalizeWyDistrictKey(rawName);
  if (canonicalCounty === '' || key === '') return null;
  return wyAliasLookupMap().get(`${canonicalCounty}|${key}`) ?? null;
}

/** True when `(county, name)` matches one of the 17 state-dissolved Wyoming special districts. */
export function isDissolvedWyDistrict(county: string, rawName: string): boolean {
  const canonicalCounty = (resolveWyCountyName(county) ?? county).toLowerCase();
  const key = normalizeWyDistrictKey(rawName);
  if (canonicalCounty === '' || key === '') return false;
  return WY_DISSOLVED_SPECIAL_DISTRICTS.has(`${canonicalCounty}|${key}`);
}

const APPOINTED_OR_EXCLUDED_PATTERNS: readonly RegExp[] = [
  /\bjoint\s+powe?r?s\b/iu,
  /\bjt\.?\s+pwrs?\b/iu,
  /\bjpb\b/iu,
  /\bj\.p\.b\.?\b/iu,
  /\bpredator(?:y)?\b/iu,
  /\bweed\s*(?:&|and)\s*pest\b/iu,
  /\bweed\s+and\s+pest\b/iu,
  /\bsolid\s+waste\b/iu,
  /\blandfill\b/iu,
  /\btourism\b/iu,
  /\blodging\s+tax\b/iu,
  /\btravel\s*(?:&|and)\s*tourism\b/iu,
  /\bvisitor(?:s)?\s+(?:council|board|bureau)\b/iu,
  /\blibrary\b/iu,
  /\bfair\s*(?:board|grounds?)\b/iu,
  /\bairport\b/iu,
  /\brecreation\s+(?:dist(?:rict)?|board)\b/iu,
  /\brec\.?\s+dist(?:rict)?\b/iu,
  /\birrigation\b/iu,
  /\bdrainage\b/iu,
  /\bwater\s+conservancy\b/iu,
  /\bconservancy\s+dist(?:rict)?\b/iu,
  /\bchild\s+support\b/iu,
  /\bboches\b/iu,
  /\bboces\b/iu,
  /\bcooperative\s+(?:higher\s+)?education\b/iu,
  /\bhousing\s+authority\b/iu,
  /\bdowntown\s+development\b/iu,
  /\burban\s+renewal\b/iu,
  /\bcommunity\s+college\b/iu,
  /\bschool\s+dist(?:rict)?\b/iu,
  /\beconomic\s+development\b/iu,
  /\bcounty\s+government\b/iu,
  /\bcity\s+of\b/iu,
  /\btown\s+of\b/iu,
];

/**
 * True when a filing belongs to an appointed, landowner-acreage-weighted, or non-special-district
 * entity that files in the same Wyoming Department of Audit folder (W.S. 16-1-106, 11-6-202,
 * 18-9-201, 18-11-102, 41-3-740, 41-7-317, 41-9-116).
 */
export function isAppointedOrExcludedWyDistrict(name: string): boolean {
  const cleaned = words(name);
  if (cleaned === '') return true;
  if (/\b(?:city|town)\s+of\s+/iu.test(cleaned)) return true;
  return APPOINTED_OR_EXCLUDED_PATTERNS.some((re) => re.test(cleaned));
}

/** Normalizes a district name for deduplication across filenames and PDF headers. */
export function normalizeWyDistrictKey(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\.pdf$/iu, '')
    .replace(/\b(?:amended|final|proposed|adopted|approved|draft|revised)\s+budget\b.*$/iu, '')
    .replace(/\bbudget(?:\s+report|\s+form)?\b.*$/iu, '')
    .replace(/\bfye?\s*20?\d{2}(?:\s*[-/]\s*20?\d{2})?\b/gu, ' ')
    .replace(/\b20\d{2}\s*[-/]\s*20?\d{2}\b/gu, ' ')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d{2}\b/gu, ' ')
    .replace(/\b26-27\b|\b25-26\b|\b27-28\b/gu, ' ')
    .replace(/\s*-\s*\d{1,2}\s*$/u, '')
    .replace(/\bi\s*&\s*s\b|\bisd\b/gu, ' improvement and service district ')
    .replace(/\b(?:no\.?|number|#)\s*(\d+)\b/gu, ' $1 ')
    .replace(/\bdist\.?(?:ric)?\b/gu, ' district ')
    .replace(/\bimprovment\b|\bimporvement\b|\bimrovement\b/gu, ' improvement ')
    .replace(/\bdsitrict\b|\bdistirct\b|\bdisrict\b/gu, ' district ')
    .replace(/\bservices\b/gu, ' service ')
    .replace(/\bcitizens\b/gu, ' citizen ')
    .replace(/\bspecial\b/gu, ' ')
    .replace(/\brural\s+fire\b/gu, ' fire ')
    .replace(/\bfire\s+protection\b/gu, ' fire ')
    .replace(/\bfire\s+control\b/gu, ' fire ')
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Normalizes a Wyoming special-district display name for clean emission. */
export function normalizeWyDistrictDisplayName(raw: string): string {
  const stripped = words(raw)
    .replace(/\.pdf$/iu, '')
    .replace(/\s*-\s*\d{1,2}\s*$/u, '')
    .replace(/\b(?:amended|final|proposed|adopted|approved|draft|revised)\s+budget\b.*$/iu, '')
    .replace(/\bfye?\s*20?\d{2}(?:\s*[-/]\s*20?\d{2})?\b.*$/iu, '')
    .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:20)?\d{2}\b.*$/iu, '')
    .replace(/\b26-27\b.*$/iu, '');
  const wasAllCaps = stripped !== '' && !/[a-z]/u.test(stripped);
  let text = stripped
    .replace(/\bImporvement\b/giu, 'Improvement')
    .replace(/\bImprovment\b/giu, 'Improvement')
    .replace(/\bImrovement\b/giu, 'Improvement')
    .replace(/\bDsitrict\b/giu, 'District')
    .replace(/\bDistirct\b/giu, 'District')
    .replace(/\bDisrict\b/giu, 'District')
    .replace(/\bDistric\b/giu, 'District')
    .replace(/\bI\s*&\s*S\s+Dist(?:rict)?\b/giu, 'Improvement and Service District')
    .replace(/\bISD\b/gu, 'Improvement and Service District')
    .replace(/\bDist\.?$/iu, 'District')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\bNo\.?\s*(\d+)\b/giu, '$1')
    .replace(/#\s*(\d+)\b/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (wasAllCaps && text !== '') {
    text = normalizeCase(text.toUpperCase())
      .replace(/\bAnd\b/gu, 'and')
      .replace(/\bOf\b/gu, 'of');
  }
  return text;
}

function parseSlashOrDashDateIso(raw: string): string | null {
  const mdy = /\b(0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])[-/.](20\d{2}|\d{2})\b/u.exec(raw);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const yearNum = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const maxDay = new Date(Date.UTC(yearNum, month, 0)).getUTCDate();
    if (day <= maxDay) {
      return `${String(yearNum)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(raw);
  if (iso?.[0] !== undefined && normalizeTermEndIso(iso[0]) !== null) {
    return iso[0];
  }
  return null;
}

function parseModifiedSortKey(modified: string, defaultYear: number): string {
  const slash = parseSlashOrDashDateIso(modified);
  if (slash !== null) return slash;
  const monDay =
    /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:,?\s+(20\d{2}))?\b/iu.exec(
      modified,
    );
  if (monDay?.[1] !== undefined && monDay[2] !== undefined) {
    const month = MONTHS[monDay[1].toLowerCase()];
    const day = Number(monDay[2]);
    const year = monDay[3] !== undefined ? Number(monDay[3]) : defaultYear;
    if (month !== undefined && day >= 1 && day <= 31) {
      return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  return '0000-00-00';
}

function detectBudgetStage(text: string): WyBudgetStage {
  if (/\bamended\b/iu.test(text)) return 'amended';
  if (/\bfinal\b|\badopted\b|\bapproved\b/iu.test(text)) return 'final';
  if (/\bproposed\b|\bdraft\b|\bpreliminary\b/iu.test(text)) return 'proposed';
  return 'unknown';
}

function extractFyYearFromText(text: string, fallbackFy: number): number {
  const range =
    /\bFY\s*(?:7\/1\/|0?7\/0?1\/)?(\d{2,4})\s*[-/]\s*(?:6\/30\/|0?6\/30\/)?(\d{2,4})\b/iu.exec(
      text,
    );
  if (range?.[2] !== undefined) {
    const end = Number(range[2]);
    return end < 100 ? 2000 + end : end;
  }
  const fye = /\bFYE?\s*(?:20)?(\d{2})\b/iu.exec(text);
  if (fye?.[1] !== undefined) {
    return 2000 + Number(fye[1]);
  }
  const shortRange = /(?<![\d/-])\b(2[4-9])-(2[5-9]|30)\b(?![\d/-])/u.exec(text);
  if (shortRange?.[1] !== undefined && shortRange[2] !== undefined) {
    const start = Number(shortRange[1]);
    const end = Number(shortRange[2]);
    if (end === start + 1) {
      return 2000 + end;
    }
  }
  return fallbackFy;
}

/** Parses filing metadata from a Drive budget-file entry and groups/ranks versions per district. */
export function groupAndOrderWyBudgetFiles(
  entries: readonly DriveFolderEntry[],
  folderFyYear: number,
): readonly (readonly WyBudgetFileCandidate[])[] {
  const byDistrict = new Map<string, WyBudgetFileCandidate[]>();

  for (const entry of entries) {
    if (entry.isFolder) continue;
    if (!/\.pdf$/iu.test(entry.title)) continue;
    if (isAppointedOrExcludedWyDistrict(entry.title)) continue;
    const baseName = normalizeWyDistrictDisplayName(entry.title);
    const districtKey = normalizeWyDistrictKey(entry.title);
    if (districtKey === '' || baseName === '') continue;

    const fyYear = extractFyYearFromText(entry.title, folderFyYear);
    const stage = detectBudgetStage(entry.title);
    const filingDateIso = parseSlashOrDashDateIso(entry.title);
    const modifiedSortKey = parseModifiedSortKey(entry.lastModified, folderFyYear - 1);

    const list = byDistrict.get(districtKey) ?? [];
    list.push({
      entry,
      districtKey,
      baseName,
      fyYear,
      stage,
      filingDateIso,
      modifiedSortKey,
    });
    byDistrict.set(districtKey, list);
  }

  const groups: WyBudgetFileCandidate[][] = [];
  for (const list of byDistrict.values()) {
    list.sort((a, b) => {
      if (b.fyYear !== a.fyYear) return b.fyYear - a.fyYear;
      const stageDiff = STAGE_RANK[b.stage] - STAGE_RANK[a.stage];
      if (stageDiff !== 0) return stageDiff;
      const dateA = a.filingDateIso ?? a.modifiedSortKey;
      const dateB = b.filingDateIso ?? b.modifiedSortKey;
      if (dateA !== dateB) return dateB.localeCompare(dateA);
      return a.entry.id.localeCompare(b.entry.id);
    });
    groups.push(list);
  }

  groups.sort((a, b) => (a[0]?.districtKey ?? '').localeCompare(b[0]?.districtKey ?? ''));
  return groups;
}

// --- Section S-C term-end, role, vacancy, staff, and board-size parsing ---

/** Parses a Wyoming budget form term-end string (`12/31/28`, `6/30/30`, `11/4/26`, `Dec 2028`, `2028`). */
export function parseWyTermEnd(raw: string | null | undefined): {
  readonly written: string | null;
  readonly iso: string | null;
} {
  if (!raw) return { written: null, iso: null };
  const cleaned = words(raw)
    .replace(/^(?:exp(?:ires?)?\.?|term\s+ends?|ends?)\s*[:.]?\s*/iu, '')
    .replace(/[()]/gu, ' ')
    .trim();
  if (cleaned === '' || /^(?:n\/a|none|tbd|open|vacant|unknown|-+|—+)$/iu.test(cleaned)) {
    return { written: null, iso: null };
  }

  // M/D/YY or M/D/YYYY or M.D.YY or M-D-YY
  const mdy = /\b(0?[1-9]|1[0-2])[/.-](0?[1-9]|[12]\d|3[01])[/.-](20\d{2}|\d{2})\b/u.exec(cleaned);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const yearNum = mdy[3].length === 2 ? 2000 + Number(mdy[3]) : Number(mdy[3]);
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    if (yearNum >= 2000 && yearNum <= 2050) {
      const maxDay = new Date(Date.UTC(yearNum, month, 0)).getUTCDate();
      if (day <= maxDay) {
        const iso = `${String(yearNum)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { written: iso, iso };
      }
    }
  }

  // ISO YYYY-MM-DD
  const isoMatch = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(cleaned);
  if (isoMatch?.[0] !== undefined && normalizeTermEndIso(isoMatch[0]) !== null) {
    return { written: isoMatch[0], iso: isoMatch[0] };
  }

  // Named month + day + year: "December 31, 2028" or "Dec 31 2026"
  const namedFull =
    /\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+|\s+)(20\d{2}|\d{2})\b/iu.exec(
      cleaned,
    );
  if (namedFull?.[1] !== undefined && namedFull[2] !== undefined && namedFull[3] !== undefined) {
    const month = MONTHS[namedFull[1].toLowerCase()];
    const day = Number(namedFull[2]);
    const yearNum = namedFull[3].length === 2 ? 2000 + Number(namedFull[3]) : Number(namedFull[3]);
    if (month !== undefined && yearNum >= 2000 && yearNum <= 2050) {
      const maxDay = new Date(Date.UTC(yearNum, month, 0)).getUTCDate();
      if (day >= 1 && day <= maxDay) {
        const iso = `${String(yearNum)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { written: iso, iso };
      }
    }
  }

  // Named month + year: "December 2028" or "Nov 2026"
  const namedMy =
    /\b(jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)\.?\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const month = MONTHS[namedMy[1].toLowerCase()];
    const yearNum = Number(namedMy[2]);
    if (month !== undefined) {
      const ym = `${String(yearNum)}-${String(month).padStart(2, '0')}`;
      return { written: ym, iso: normalizeTermEndIso(ym) };
    }
  }

  // MM/YYYY or MM/YY
  const slashMy = /\b(0?[1-9]|1[0-2])[/.-](20\d{2})\b/u.exec(cleaned);
  if (slashMy?.[1] !== undefined && slashMy[2] !== undefined) {
    const ym = `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
    return { written: ym, iso: normalizeTermEndIso(ym) };
  }

  // Bare 4-digit year (e.g. "2028") -> statutory Wyoming December 31
  const bareYear = /\b(20[2-3]\d)\b/u.exec(cleaned);
  if (bareYear?.[1] !== undefined) {
    const iso = normalizeTermEndIso(bareYear[1], { state: 'WY', unitKind: 'special_district' });
    return { written: bareYear[1], iso };
  }

  return { written: null, iso: null };
}

const VACANT_SLOT_RE =
  /\b(?:vacant|vacancy|open\s+(?:seat|position|chair)|seat\s+is\s+(?:currently\s+)?vacant|position\s+(?:is\s+)?vacant|unfilled|to\s+be\s+(?:filled|appointed|elected)|tbd)\b/iu;

const STAFF_NOT_BOARD_RE =
  /\b(?:district\s+(?:clerk|manager|administrator|director|secretary)|hired\s+clerk|office\s+manager|general\s+manager|executive\s+director|fire\s+chief|assistant\s+chief|battalion\s+chief|chief\s+operator|superintendent|bookkeeper|accountant|cpa\b|attorney|legal\s+counsel|administrative\s+assistant|admin\s+assistant|operations\s+manager|controller|budget\s+preparer|preparer|clerk\s*\/\s*bookkeeper|staff)\b/iu;

const BOARD_ROLE_PATTERN =
  '(?:vice\\s+president|vice\\s+chair(?:man|woman|person)?|president|chair(?:man|woman|person)?|secretary\\s*[-/]\\s*treasurer|sec\\.?\\s*[-/]\\s*treas\\.?|secretary|treasurer|director|trustee|supervisor|board\\s+member|member\\s+at\\s+large|member)';

const TRAILING_ROLE_RE = new RegExp(`[,\\-–—:/\\s]+(${BOARD_ROLE_PATTERN})\\s*$`, 'iu');
const LEADING_ROLE_RE = new RegExp(`^(${BOARD_ROLE_PATTERN})\\s*[:\\-–—]+\\s*`, 'iu');
const PAREN_ROLE_RE = new RegExp(`\\((${BOARD_ROLE_PATTERN})\\)`, 'iu');

function normalizeBoardRole(raw: string): string {
  const lower = words(raw).toLowerCase();
  if (/^vice\s+pres/u.test(lower)) return 'Vice President';
  if (/^vice\s+chair/u.test(lower)) return 'Vice Chair';
  if (/^pres/u.test(lower)) return 'President';
  if (/^chair/u.test(lower)) return 'Chair';
  if (/^sec.*treas/u.test(lower)) return 'Secretary-Treasurer';
  if (/^sec/u.test(lower)) return 'Secretary';
  if (/^treas/u.test(lower)) return 'Treasurer';
  if (/^supervisor/u.test(lower)) return 'Supervisor';
  if (/^trustee/u.test(lower)) return 'Trustee';
  if (/^director/u.test(lower)) return 'Director';
  return 'Board Member';
}

function stripContactResiduals(raw: string): string {
  return words(
    raw
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/gu, ' ')
      .replace(/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/gu, ' ')
      .replace(/\bp\.?\s*o\.?\s*box\s+\d+\b/giu, ' '),
  );
}

/**
 * Cleans one Section S-C name cell, extracting an optional inline board role and any parenthetical
 * expiration date (such as `(exp 6.30.26)`), rejecting hired staff, and identifying printed
 * vacant seats.
 */
function parseBoardNameCell(rawNameCell: string): {
  readonly isVacant: boolean;
  readonly isStaff: boolean;
  readonly holder: HolderName | null;
  readonly role: string | null;
  readonly inlineTermEnd: string | null;
} {
  const sanitized = stripContactResiduals(rawNameCell);
  if (sanitized === '' || /^(?:n\/a|none|-+|—+)$/iu.test(sanitized)) {
    return { isVacant: false, isStaff: false, holder: null, role: null, inlineTermEnd: null };
  }

  // Extract inline parenthetical expiration date, e.g. "(exp 6.30.26)" or "(term ends 12/31/26)"
  let inlineTermEnd: string | null = null;
  const expMatch = /\(\s*(?:exp(?:ires?)?\.?|term\s+ends?|ends?)\s*[:.]?\s*([^)]+)\)/iu.exec(
    sanitized,
  );
  if (expMatch?.[1] !== undefined) {
    inlineTermEnd = expMatch[1].trim();
  }

  if (VACANT_SLOT_RE.test(sanitized)) {
    return { isVacant: true, isStaff: false, holder: null, role: null, inlineTermEnd };
  }

  if (STAFF_NOT_BOARD_RE.test(sanitized)) {
    return { isVacant: false, isStaff: true, holder: null, role: null, inlineTermEnd };
  }

  // Check for board role before stripping parentheticals
  let role: string | null = null;
  let working = sanitized;

  const parenRole = PAREN_ROLE_RE.exec(working);
  if (parenRole?.[1] !== undefined) {
    role = normalizeBoardRole(parenRole[1]);
    working = words(working.replace(parenRole[0], ' '));
  }

  // Strip non-role parenthetical notes like "(filling unexpired term)", "(exp 6.30.26)", "(appointed)"
  working = words(
    working.replace(
      /\((?:[^)]*(?:term|exp|appt|appointed|elected|rural|urban|at[- ]large|seat|position|partial|unexpired)[^)]*)\)/giu,
      ' ',
    ),
  );

  const leadRole = LEADING_ROLE_RE.exec(working);
  if (leadRole?.[1] !== undefined) {
    role ??= normalizeBoardRole(leadRole[1]);
    working = words(working.slice(leadRole[0].length));
  }

  const trailRole = TRAILING_ROLE_RE.exec(working);
  if (trailRole?.[1] !== undefined) {
    role ??= normalizeBoardRole(trailRole[1]);
    working = words(working.slice(0, trailRole.index));
  }

  // Guard against lone "Clerk" staff entries (e.g. "Jane Doe - Clerk")
  if (/\bclerk\b/iu.test(working)) {
    return { isVacant: false, isStaff: true, holder: null, role: null, inlineTermEnd };
  }

  // Strip stray leading seat numbers like "1. Jane Doe" or "Seat 1: Jane Doe"
  working = words(
    working.replace(/^(?:(?:seat|position|pos\.?|#)\s*\d+[:.\-\s]+|\d+[.)]\s+)/iu, ''),
  );

  const parsed = cleanHolder(working);
  return {
    isVacant: false,
    isStaff: false,
    holder: parsed,
    role,
    inlineTermEnd,
  };
}

/**
 * Determines the board size (number of seats) from the count of printed Section S-C chairs
 * (named + expired + printed vacant rows), respecting Wyoming statutory legal sizes:
 * - Fire protection districts (W.S. 35-9-202) and improvement & service districts (W.S. 18-12-113)
 *   have legal sizes {3, 5}; 4 printed rows implies a 5-seat board with 1 unprinted vacancy.
 * - Boards with fewer than 3 printed rows fail closed (`null`) rather than guessing.
 */
export function inferWyDistrictBodySize(districtName: string, printedSeats: number): number | null {
  if (printedSeats < 3 || printedSeats > 15) return null;
  const lower = districtName.toLowerCase();
  const isThreeOrFiveStatutory =
    /\bfire\b/u.test(lower) ||
    /\bimprovement\b/u.test(lower) ||
    /\bi\s*&\s*s\b/u.test(lower) ||
    /\bisd\b/u.test(lower);
  if (isThreeOrFiveStatutory && !/\bwatershed\b/u.test(lower)) {
    if (printedSeats === 3) return 3;
    if (printedSeats === 4 || printedSeats === 5) return 5;
    return null;
  }
  return printedSeats;
}

/** Classifies the default office title for a Wyoming special district from its name. */
export function wyDistrictOfficeTitle(districtName: string): string {
  const lower = districtName.toLowerCase();
  if (/\bconservation\b/u.test(lower) && !/\bwater\s+conserv/u.test(lower)) {
    return 'Board of Supervisors';
  }
  if (/\b(?:cemetery|hospital|museum|rural\s+health|senior\s+citizen)\b/u.test(lower)) {
    return 'Board of Trustees';
  }
  return 'Board of Directors';
}

function lineText(line: PdfLine): string {
  return words(line.map((item) => item.str).join(' '));
}

function extractPageHeaderMeta(
  page1: readonly PdfLine[],
  fallbackCounty: string,
  fallbackDistrict: string,
  fallbackFy: number | null,
): {
  readonly districtName: string;
  readonly printedCounty: string | null;
  readonly county: string;
  readonly countyMismatch: boolean;
  readonly fyYear: number | null;
  readonly stage: WyBudgetStage;
  readonly hearingDateIso: string | null;
} {
  let fyYear: number | null = fallbackFy;
  let stage: WyBudgetStage = 'unknown';
  let districtName = '';
  let printedCounty: string | null = null;
  let hearingDateIso: string | null = null;

  const limit = Math.min(page1.length, 22);
  let stageLineIdx = -1;
  let hearingHeaderIdx = -1;

  for (let i = 0; i < limit; i += 1) {
    const line = page1[i];
    if (line === undefined) continue;
    const text = lineText(line);
    if (text === '') continue;

    if (/\bFY\s*(?:7\/1\/|0?7\/0?1\/)?\d{2,4}/iu.test(text)) {
      fyYear = extractFyYearFromText(text, fallbackFy ?? 2027);
    }

    if (stageLineIdx === -1 && /^(?:amended|final|proposed|adopted)\s+budget\b/iu.test(text)) {
      stage = detectBudgetStage(text);
      stageLineIdx = i;
    }

    if (hearingHeaderIdx === -1 && /Budget\s+Hearing\s+Information/iu.test(text)) {
      hearingHeaderIdx = i;
    }

    if (hearingDateIso === null && /\bDate\s*:/iu.test(text)) {
      const afterDate = text.replace(/^.*?\bDate\s*:\s*/iu, '');
      const parsed = parseWyTermEnd(afterDate);
      if (parsed.iso !== null) hearingDateIso = parsed.iso;
    }

    if (printedCounty === null && /\bBudget\s+Prepared\s+by\b/iu.test(text)) {
      const leftText = words(
        line
          .filter((item) => item.x < 280)
          .map((item) => item.str)
          .join(' '),
      );
      const resolved = resolveWyCountyName(leftText);
      if (resolved !== null) printedCounty = resolved;
    }

    if (
      printedCounty === null &&
      hearingHeaderIdx !== -1 &&
      i > hearingHeaderIdx &&
      /^[A-Za-z][A-Za-z\s]+\s+County$/iu.test(text)
    ) {
      const resolved = resolveWyCountyName(text);
      if (resolved !== null) printedCounty = resolved;
    }
  }

  // The district name sits right between the stage line ("Final Budget"/"Proposed Budget")
  // and "Budget Hearing Information".
  if (stageLineIdx >= 0 && hearingHeaderIdx > stageLineIdx) {
    const nameLines: string[] = [];
    for (let i = stageLineIdx + 1; i < hearingHeaderIdx; i += 1) {
      const line = page1[i];
      if (line === undefined) continue;
      const text = lineText(line);
      if (text !== '' && !/^FY\b/iu.test(text)) nameLines.push(text);
    }
    if (nameLines.length > 0) {
      districtName = normalizeWyDistrictDisplayName(nameLines.join(' '));
    }
  }

  if (districtName === '') {
    districtName = normalizeWyDistrictDisplayName(fallbackDistrict);
  }

  const county = printedCounty ?? fallbackCounty;
  const countyMismatch =
    printedCounty !== null &&
    fallbackCounty !== '' &&
    printedCounty.toLowerCase() !== fallbackCounty.toLowerCase();

  return {
    districtName,
    printedCounty,
    county,
    countyMismatch,
    fyYear,
    stage,
    hearingDateIso,
  };
}

/**
 * Parses extracted PDF pages of one Wyoming Department of Audit special-district budget form.
 * Drops Phone and Email columns strictly by x-coordinate before reading any member row,
 * counts all printed chairs (including vacant and expired rows) toward `bodySize`, refuses
 * hired staff/preparers and expired terms (`termEndIso < readOn`), and emits zero-PII rows.
 */
export function parseWyBudgetFormPages(input: {
  readonly pages: readonly (readonly PdfLine[])[];
  readonly directory: string;
  readonly folderCounty: string;
  readonly fallbackDistrictName: string;
  readonly fallbackFyYear?: number | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly rejectCrossCountyMismatch?: boolean;
  /**
   * When set (for prior-year fallback folders such as FY 2026 or FY 2025 when FY 2027 is current),
   * strictly keeps ONLY members whose printed term ends after `${requireTermEndAfterYear}-12-31`,
   * dropping any member with no printed term end or a term ending on or before that year.
   */
  readonly requireTermEndAfterYear?: number | null;
  /** Optional explicit `asOf` date (e.g., May 5, 2026 election date for county-hosted hospital form). */
  readonly fallbackAsOf?: string | null;
}): ParsedWyBudgetForm {
  const {
    pages,
    directory,
    folderCounty,
    fallbackDistrictName,
    fallbackFyYear = 2027,
    sourceUrl,
    readOn,
    rejectCrossCountyMismatch = false,
    requireTermEndAfterYear = null,
    fallbackAsOf = null,
  } = input;

  const page1 = pages[0] ?? [];
  const rawMeta = extractPageHeaderMeta(page1, folderCounty, fallbackDistrictName, fallbackFyYear);
  const resolvedAlias =
    resolveWyBudgetDistrictAlias(rawMeta.county, rawMeta.districtName) ??
    resolveWyBudgetDistrictAlias(rawMeta.county, fallbackDistrictName);
  const meta = {
    ...rawMeta,
    districtName: resolvedAlias?.censusName ?? rawMeta.districtName,
  };

  const emptyResult = (hasBoardTable: boolean): ParsedWyBudgetForm => ({
    districtName: meta.districtName,
    county: meta.county,
    printedCounty: meta.printedCounty,
    countyMismatch: meta.countyMismatch,
    fyYear: meta.fyYear,
    stage: meta.stage,
    hearingDateIso: meta.hearingDateIso,
    asOf:
      meta.hearingDateIso ??
      fallbackAsOf ??
      (meta.fyYear !== null ? String(meta.fyYear - 1) : null),
    slots: [],
    printedSeats: 0,
    bodySize: null,
    hasBoardTable,
    sourceUrl,
    rows: [],
  });

  if (page1.length === 0) return emptyResult(false);
  if (isAppointedOrExcludedWyDistrict(meta.districtName)) return emptyResult(false);
  if (isDissolvedWyDistrict(meta.county, meta.districtName)) return emptyResult(false);
  if (rejectCrossCountyMismatch && meta.countyMismatch) return emptyResult(false);

  // Locate Section S-C ("Names of Board Members") across all pages (normally page 1, occasionally page 2).
  let tablePage: readonly PdfLine[] | null = null;
  let headerIdx = -1;
  let termColX = 200;
  let phoneColX = 250;

  for (const page of pages) {
    const idx = page.findIndex((line) => /Names\s+of\s+Board\s+Members/iu.test(lineText(line)));
    if (idx === -1) continue;
    tablePage = page;
    headerIdx = idx;
    const headerLine = page[idx];
    const prevLine = idx > 0 ? page[idx - 1] : undefined;
    if (headerLine !== undefined) {
      const termItem =
        headerLine.find((it) => /\bof\s+term\b|\bterm\b/iu.test(it.str)) ??
        prevLine?.find((it) => /\bdate\s+of\s+end\b|\bterm\b/iu.test(it.str));
      const phoneItem =
        headerLine.find((it) => /\bphone\b/iu.test(it.str)) ??
        headerLine.find((it) => /\bemail\b/iu.test(it.str));
      if (termItem !== undefined) termColX = termItem.x;
      if (phoneItem !== undefined) phoneColX = phoneItem.x;
    }
    break;
  }

  if (tablePage === null || headerIdx === -1) {
    return emptyResult(false);
  }

  // Ensure sensible column boundaries even if a custom PDF shifts margins.
  const nameMaxX = termColX - 12;
  const termMinX = termColX - 12;
  const termMaxX = Math.max(termMinX + 20, phoneColX - 8);

  const slots: WyBudgetBoardSlot[] = [];

  for (let i = headerIdx + 1; i < tablePage.length; i += 1) {
    const line = tablePage[i];
    if (line === undefined) continue;
    const fullText = lineText(line);
    if (fullText === '') continue;

    // End of Section S-C
    if (
      /Does\s+the\s+district\s+have\s+regular\s+office\s+hours/iu.test(fullText) ||
      /\bW\.S\.?\s*16-12-303\b/iu.test(fullText) ||
      /^Address\s+of\s+office\b/iu.test(fullText) ||
      /^Where\s+are\s+the\s+(?:minutes|public\s+meetings)/iu.test(fullText) ||
      /^S-[D-Z]\b/u.test(fullText)
    ) {
      break;
    }

    // Strictly read ONLY columns strictly left of Phone/Email (zero PII at parse time).
    const nameRaw = rangeX(line, 0, nameMaxX);
    const termRaw = rangeX(line, termMinX, termMaxX);

    if (nameRaw === '' && termRaw === '') continue;
    // Skip continuation/header noise lines
    if (/^(?:names\s+of\s+board|date\s+of\s+end|of\s+term|phone|email|page\s+\d)/iu.test(nameRaw)) {
      continue;
    }

    const parsedName = parseBoardNameCell(nameRaw);
    if (parsedName.isStaff) continue;

    const termParsed = parseWyTermEnd(termRaw !== '' ? termRaw : parsedName.inlineTermEnd);
    const fallbackCutoffIso =
      requireTermEndAfterYear !== null ? `${String(requireTermEndAfterYear)}-12-31` : null;
    const isExpired =
      (termParsed.iso !== null && termParsed.iso < readOn) ||
      (fallbackCutoffIso !== null &&
        (termParsed.iso === null || termParsed.iso <= fallbackCutoffIso));

    if (parsedName.isVacant) {
      slots.push({
        rawName: nameRaw,
        holder: null,
        role: null,
        termEnd: termParsed.written,
        termEndIso: termParsed.iso,
        isVacant: true,
        isExpired,
      });
      continue;
    }

    if (parsedName.holder === null) continue;

    slots.push({
      rawName: nameRaw,
      holder: parsedName.holder,
      role: parsedName.role,
      termEnd: termParsed.written,
      termEndIso: termParsed.iso,
      isVacant: false,
      isExpired,
    });
  }

  const printedSeats = slots.length;
  const bodySize = inferWyDistrictBodySize(meta.districtName, printedSeats);
  const officeTitle = wyDistrictOfficeTitle(meta.districtName);
  const asOf =
    meta.hearingDateIso ?? fallbackAsOf ?? (meta.fyYear !== null ? String(meta.fyYear - 1) : null);

  const rows: DirectoryRow[] = [];
  const seenHolders = new Set<string>();

  for (const slot of slots) {
    if (slot.isVacant || slot.isExpired || slot.holder === null) continue;
    const holderKey = slot.holder.full.toLowerCase();
    if (seenHolders.has(holderKey)) continue;
    seenHolders.add(holderKey);

    const roleSegment = slot.role !== null ? ` (${slot.role})` : '';
    const termSegment = slot.termEnd !== null ? ` | Term ends ${slot.termEnd}` : '';
    const quote = `${meta.districtName} | ${officeTitle} | ${slot.holder.full}${roleSegment}${termSegment}`;

    const row = directoryRow({
      directory,
      unit: {
        state: 'WY',
        name: meta.districtName,
        kind: 'special_district',
        county: meta.county,
      },
      officeTitle,
      bodyName: officeTitle,
      holder: slot.holder,
      role: slot.role,
      termEnd: slot.termEnd,
      selection: 'elected',
      bodySize,
      sourceUrl,
      quote,
      readOn,
      asOf,
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }

  // When every printed chair is expired or vacant, still emit a unit-level bodySize fact row so
  // the form's verified board size is not lost.
  if (rows.length === 0 && bodySize !== null) {
    const row = directoryRow({
      directory,
      unit: {
        state: 'WY',
        name: meta.districtName,
        kind: 'special_district',
        county: meta.county,
      },
      officeTitle: null,
      bodyName: officeTitle,
      holder: null,
      selection: 'elected',
      bodySize,
      sourceUrl,
      quote: `${meta.districtName} | ${officeTitle} | ${String(bodySize)} seats`,
      readOn,
      asOf,
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  }

  return {
    districtName: meta.districtName,
    county: meta.county,
    printedCounty: meta.printedCounty,
    countyMismatch: meta.countyMismatch,
    fyYear: meta.fyYear,
    stage: meta.stage,
    hearingDateIso: meta.hearingDateIso,
    asOf,
    slots,
    printedSeats,
    bodySize,
    hasBoardTable: true,
    sourceUrl,
    rows,
  };
}

/**
 * Deduplicates parsed Wyoming budget forms across files that resolve to the same canonical
 * `(county, districtName)` (for example, a filename typo like `Hyatteville Cemetery` paired with
 * `Hyattville Cemetery District`), keeping ONLY the newest version (highest FY -> Amended > Final >
 * Proposed -> latest hearing date -> richer parsed slot count).
 */
export function deduplicateWyBudgetForms(
  forms: readonly ParsedWyBudgetForm[],
): readonly ParsedWyBudgetForm[] {
  const bestByKey = new Map<string, ParsedWyBudgetForm>();

  const scoreCompare = (a: ParsedWyBudgetForm, b: ParsedWyBudgetForm): number => {
    const fyDiff = (a.fyYear ?? 0) - (b.fyYear ?? 0);
    if (fyDiff !== 0) return fyDiff;
    const stageDiff = STAGE_RANK[a.stage] - STAGE_RANK[b.stage];
    if (stageDiff !== 0) return stageDiff;
    const dateA = a.hearingDateIso ?? '';
    const dateB = b.hearingDateIso ?? '';
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    return a.printedSeats - b.printedSeats;
  };

  for (const form of forms) {
    if (!form.hasBoardTable || form.rows.length === 0) continue;
    const key = `${form.county.toLowerCase()}|${normalizeWyDistrictKey(form.districtName)}`;
    const existing = bestByKey.get(key);
    if (existing === undefined || scoreCompare(form, existing) > 0) {
      bestByKey.set(key, form);
    }
  }

  return [...bestByKey.values()];
}

/**
 * Enforces precedence between Wyoming 2026 special-district budget forms and county special-district
 * lists (`wy-*-local-directory`): whenever a district has rows from the budget forms, county-list
 * rows for that same `(county, district)` are suppressed so the 2026 budget form wins and the two
 * sources meet on the same seats instead of adding up.
 */
function normalizeComparableDay(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/u.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/u.test(trimmed)) return `${trimmed}-01-01`;
  return null;
}

function isStrictlyNewerDay(
  candidateDay: string | null | undefined,
  budgetDay: string | null | undefined,
): boolean {
  const cand = normalizeComparableDay(candidateDay);
  const bud = normalizeComparableDay(budgetDay);
  return cand !== null && bud !== null && cand > bud;
}

function setLatestDay(
  map: Map<string, string | null>,
  key: string,
  day: string | null | undefined,
): void {
  const norm = normalizeComparableDay(day);
  const existing = map.get(key);
  if (existing === undefined) {
    map.set(key, norm);
  } else if (norm !== null && (existing === null || norm > existing)) {
    map.set(key, norm);
  }
}

export function preferWyBudgetFormsOverCountyLists(
  rows: readonly DirectoryRow[],
  budgetDirectoryKey: string = WY_BUDGET_FORMS_DIRECTORY,
): readonly DirectoryRow[] {
  const budgetDistricts = new Map<string, string | null>();
  for (const row of rows) {
    if (row.directory !== budgetDirectoryKey) continue;
    if (row.unit.state !== 'WY' || row.unit.kind !== 'special_district') continue;
    const county = (row.unit.county ?? '').toLowerCase();
    const dist = normalizeWyDistrictKey(row.unit.name);
    if (dist !== '') setLatestDay(budgetDistricts, `${county}|${dist}`, row.asOf);
  }

  if (budgetDistricts.size === 0) return rows;

  return rows.filter((row) => {
    if (row.directory === budgetDirectoryKey) return true;
    if (row.unit.state !== 'WY' || row.unit.kind !== 'special_district') return true;
    const county = (row.unit.county ?? '').toLowerCase();
    const dist = normalizeWyDistrictKey(row.unit.name);
    if (dist === '') return true;
    const key = `${county}|${dist}`;
    if (!budgetDistricts.has(key)) return true;
    return isStrictlyNewerDay(row.asOf, budgetDistricts.get(key));
  });
}

/**
 * Stored-row counterpart to `preferWyBudgetFormsOverCountyLists` for `s09-local.ts`
 * `DirectoryHolder` rows: suppresses WY county-directory special-district rows for any
 * `(county, district)` present in the 2026/FY2027 budget forms unless the county list carries
 * a strictly newer `as_of` date.
 */
export function preferWyBudgetFormDirectoryHolders<
  T extends {
    readonly directory: string;
    readonly unit_name: string;
    readonly unit_county?: string | null | undefined;
    readonly unit_kind: string | null;
    readonly as_of?: string | null | undefined;
  },
>(
  rows: readonly T[],
  countyDirectoryKeys: ReadonlySet<string>,
  budgetDirectoryKey: string = WY_BUDGET_FORMS_DIRECTORY,
): readonly T[] {
  const budgetDistricts = new Map<string, string | null>();
  for (const row of rows) {
    if (row.directory !== budgetDirectoryKey) continue;
    if (row.unit_kind !== 'special_district') continue;
    const county = (row.unit_county ?? '').toLowerCase();
    const dist = normalizeWyDistrictKey(row.unit_name);
    if (dist !== '') setLatestDay(budgetDistricts, `${county}|${dist}`, row.as_of);
  }

  if (budgetDistricts.size === 0) return rows;

  return rows.filter((row) => {
    if (row.directory === budgetDirectoryKey) return true;
    if (!countyDirectoryKeys.has(row.directory)) return true;
    if (row.unit_kind !== 'special_district') return true;
    const county = (row.unit_county ?? '').toLowerCase();
    const dist = normalizeWyDistrictKey(row.unit_name);
    if (dist === '') return true;
    const key = `${county}|${dist}`;
    if (!budgetDistricts.has(key)) return true;
    return isStrictlyNewerDay(row.as_of, budgetDistricts.get(key));
  });
}

/**
 * Post-match office-level precedence for `s09-local.ts`: whenever `wy-audit-special-district-budgets`
 * produces holdings for an `officeKey`, drop any competing WY county-directory fallback holdings on
 * that same resolved `officeKey` BEFORE `leagueFallback`, unless the county list carries a strictly
 * newer `as_of` date than the budget form.
 */
export function preferWyBudgetFormHoldings<
  T extends {
    readonly kind: string;
    readonly officeKey: string;
    readonly directory?: string | null | undefined;
    readonly proof?:
      | {
          readonly source_url?: string | null | undefined;
          readonly as_of?: string | null | undefined;
        }
      | null
      | undefined;
  },
>(
  holdings: readonly T[],
  countyDirectoryKeys: ReadonlySet<string>,
  budgetDirectoryKey: string = WY_BUDGET_FORMS_DIRECTORY,
): { readonly holdings: readonly T[]; readonly dropped: number } {
  const budgetOffices = new Map<string, string | null>();
  for (const holding of holdings) {
    if (holding.kind === 'directory' && holding.directory === budgetDirectoryKey) {
      setLatestDay(budgetOffices, holding.officeKey, holding.proof?.as_of);
    }
  }
  if (budgetOffices.size === 0) {
    return { holdings, dropped: 0 };
  }

  const kept: T[] = [];
  let dropped = 0;
  for (const holding of holdings) {
    const dir = holding.directory ?? null;
    if (
      holding.kind === 'directory' &&
      dir !== null &&
      dir !== budgetDirectoryKey &&
      countyDirectoryKeys.has(dir) &&
      budgetOffices.has(holding.officeKey) &&
      !isStrictlyNewerDay(holding.proof?.as_of, budgetOffices.get(holding.officeKey))
    ) {
      dropped += 1;
      continue;
    }
    kept.push(holding);
  }
  return { holdings: kept, dropped };
}

export type ReadWyBudgetFormsOptions = {
  /** Optional subset of Wyoming county names (e.g. `['Albany', 'Big Horn']`) to read. */
  readonly counties?: readonly string[];
  /** Upper bound on Google Drive requests in a single run to keep fetches paced. */
  readonly maxDriveRequests?: number;
  /** Inter-request pacing delay in milliseconds when reading Google Drive live. */
  readonly paceMs?: number;
};

async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Networked reader for `shape: 'wy_budget_forms'` in `data/county-local-directories.yaml`.
 * Walks the Wyoming Department of Audit Public Funds Google Drive hierarchy across all 23 counties,
 * downloads each district's newest FY budget form transiently in memory, falls back to same-FY
 * Proposed only when a Final PDF is an unreadable scan, deduplicates by canonical district name,
 * and emits zero-PII `DirectoryRow` records.
 */
export async function readWyBudgetForms(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  options: ReadWyBudgetFormsOptions = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const maxBytes = entry.max_bytes ?? DEFAULT_MAX_BYTES;
  const maxRequests = options.maxDriveRequests ?? DEFAULT_MAX_DRIVE_REQUESTS;
  const paceMs = options.paceMs ?? DEFAULT_PACE_MS;
  const countyFilter =
    options.counties !== undefined && options.counties.length > 0
      ? new Set(options.counties.map((c) => c.toLowerCase()))
      : null;

  let documents = 0;
  let requestCount = 0;
  const refused: string[] = [];
  const failed: string[] = [];
  const parsedForms: ParsedWyBudgetForm[] = [];

  const fetchPaced = async (url: string) => {
    if (requestCount >= maxRequests) {
      return { kind: 'deferred' as const };
    }
    if (requestCount > 0 && paceMs > 0) {
      await sleepMs(paceMs);
    }
    requestCount += 1;
    return streamTransient(ctx, url, entry.state, maxBytes);
  };

  const rootUrl = entry.edition_link.direct_url || WY_AUDIT_ROOT_FOLDER_URL;
  const rootRes = await fetchPaced(rootUrl);
  if (rootRes.kind !== 'ok') return readFailure(entry.directory, rootRes);
  documents += 1;

  const rootEntries = parseDriveFolderEntries(rootRes.bytes.toString('utf8'));
  const countyFolders = rootEntries
    .filter((item) => item.isFolder)
    .map((item) => ({ item, county: resolveWyCountyName(item.title) }))
    .filter(
      (pair): pair is { item: DriveFolderEntry; county: string } =>
        pair.county !== null &&
        (countyFilter === null || countyFilter.has(pair.county.toLowerCase())),
    );

  if (countyFolders.length === 0) {
    return { kind: 'not_found', directory: entry.directory, url: rootUrl };
  }

  let budgetExhausted = false;

  for (const { item: countyFolder, county } of countyFolders) {
    if (budgetExhausted) break;
    const countyRes = await fetchPaced(driveFolderUrl(countyFolder.id));
    if (countyRes.kind === 'deferred') {
      budgetExhausted = true;
      break;
    }
    if (countyRes.kind === 'refused') {
      refused.push(countyRes.url);
      continue;
    }
    if (countyRes.kind !== 'ok') {
      failed.push(countyRes.url);
      continue;
    }
    documents += 1;

    const countyChildren = parseDriveFolderEntries(countyRes.bytes.toString('utf8'));
    const budgetFolder = countyChildren.find(
      (child) => child.isFolder && /budget\s+reports?/iu.test(child.title),
    );
    if (budgetFolder === undefined) continue;

    const budgetRes = await fetchPaced(driveFolderUrl(budgetFolder.id));
    if (budgetRes.kind === 'deferred') {
      budgetExhausted = true;
      break;
    }
    if (budgetRes.kind === 'refused') {
      refused.push(budgetRes.url);
      continue;
    }
    if (budgetRes.kind !== 'ok') {
      failed.push(budgetRes.url);
      continue;
    }
    documents += 1;

    const fyFolders = parseDriveFolderEntries(budgetRes.bytes.toString('utf8'));
    const orderedFyFolders = pickFyFoldersWithFallback(fyFolders, WY_BUDGET_FALLBACK_MAX_YEARS);
    const newestFyYear = orderedFyFolders[0]?.fyYear;
    if (newestFyYear === undefined) continue;

    // Canonical district keys already parsed from a newer fiscal-year folder in this county.
    const seenCountyDistricts = new Set<string>();

    for (const fyEntry of orderedFyFolders) {
      if (budgetExhausted) break;
      const isFallbackYear = fyEntry.fyYear < newestFyYear;

      const fyRes = await fetchPaced(driveFolderUrl(fyEntry.folder.id));
      if (fyRes.kind === 'deferred') {
        budgetExhausted = true;
        break;
      }
      if (fyRes.kind === 'refused') {
        refused.push(fyRes.url);
        continue;
      }
      if (fyRes.kind !== 'ok') {
        failed.push(fyRes.url);
        continue;
      }
      documents += 1;

      const pdfFiles = parseDriveFolderEntries(fyRes.bytes.toString('utf8'));
      const districtGroups = groupAndOrderWyBudgetFiles(pdfFiles, fyEntry.fyYear);

      for (const group of districtGroups) {
        if (budgetExhausted) break;
        const topCandidate = group[0];
        if (topCandidate === undefined) continue;
        const alias = resolveWyBudgetDistrictAlias(county, topCandidate.baseName);
        const canonicalName = alias?.censusName ?? topCandidate.baseName;
        const canonicalKey = normalizeWyDistrictKey(canonicalName);
        if (isDissolvedWyDistrict(county, canonicalName)) continue;
        if (seenCountyDistricts.has(canonicalKey)) continue;

        const topFy = topCandidate.fyYear;

        for (const candidate of group) {
          // Never fall back within a folder from a newer fiscal year to an older fiscal year.
          if (candidate.fyYear < topFy) break;

          const pdfRes = await fetchPaced(candidate.entry.downloadUrl);
          if (pdfRes.kind === 'deferred') {
            budgetExhausted = true;
            break;
          }
          if (pdfRes.kind === 'refused') {
            refused.push(candidate.entry.viewUrl);
            continue;
          }
          if (pdfRes.kind !== 'ok') {
            failed.push(candidate.entry.viewUrl);
            continue;
          }
          documents += 1;

          if (!isPdfBytes(pdfRes.bytes)) continue;

          let pages: readonly (readonly PdfLine[])[];
          try {
            pages = await pdfPageLines(pdfRes.bytes);
          } catch {
            continue;
          }

          const parsed = parseWyBudgetFormPages({
            pages,
            directory: entry.directory,
            folderCounty: county,
            fallbackDistrictName: canonicalName,
            fallbackFyYear: candidate.fyYear,
            sourceUrl: candidate.entry.viewUrl,
            readOn,
            rejectCrossCountyMismatch: true,
            requireTermEndAfterYear: isFallbackYear ? newestFyYear - 1 : null,
          });

          if (parsed.hasBoardTable && parsed.rows.length > 0) {
            parsedForms.push(parsed);
            seenCountyDistricts.add(normalizeWyDistrictKey(parsed.districtName));
            break;
          }
        }
      }
    }
  }

  // Read verified county-hosted FY 2027 budget forms that have no file in the state Google Drive
  // folder (e.g., Weston County Hospital District / Weston County Health Services, 7 members).
  const parsedCanonicalKeys = new Set(
    parsedForms.map((f) => `${f.county.toLowerCase()}|${normalizeWyDistrictKey(f.districtName)}`),
  );
  const activeCounties = new Set(countyFolders.map((pair) => pair.county.toLowerCase()));
  for (const supplemental of WY_SUPPLEMENTAL_BUDGET_FORMS) {
    if (budgetExhausted) break;
    const suppCountyLower = supplemental.county.toLowerCase();
    if (countyFilter !== null && !countyFilter.has(suppCountyLower)) continue;
    if (countyFilter === null && !activeCounties.has(suppCountyLower)) continue;
    const suppKey = `${suppCountyLower}|${normalizeWyDistrictKey(supplemental.districtName)}`;
    if (parsedCanonicalKeys.has(suppKey)) continue;

    const pdfRes = await fetchPaced(supplemental.url);
    if (pdfRes.kind === 'deferred') {
      budgetExhausted = true;
      break;
    }
    if (pdfRes.kind === 'refused') {
      refused.push(supplemental.url);
      continue;
    }
    if (pdfRes.kind !== 'ok') {
      failed.push(supplemental.url);
      continue;
    }
    documents += 1;

    if (!isPdfBytes(pdfRes.bytes)) continue;

    let pages: readonly (readonly PdfLine[])[];
    try {
      pages = await pdfPageLines(pdfRes.bytes);
    } catch {
      continue;
    }

    const parsed = parseWyBudgetFormPages({
      pages,
      directory: entry.directory,
      folderCounty: supplemental.county,
      fallbackDistrictName: supplemental.districtName,
      fallbackFyYear: supplemental.fyYear,
      sourceUrl: supplemental.url,
      readOn,
      rejectCrossCountyMismatch: true,
      fallbackAsOf: supplemental.asOf,
    });

    if (parsed.hasBoardTable && parsed.rows.length > 0) {
      parsedForms.push(parsed);
      parsedCanonicalKeys.add(suppKey);
    }
  }

  const deduped = deduplicateWyBudgetForms(parsedForms);
  const allRows = deduped.flatMap((form) => form.rows);

  if (allRows.length === 0 && budgetExhausted) {
    return { kind: 'deferred', directory: entry.directory };
  }

  return finalizeDirectoryRead(entry.directory, rootUrl, allRows, documents, [], {
    refused,
    failed,
  });
}
