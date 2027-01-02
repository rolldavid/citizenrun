// Minnesota Department of Revenue Local Board of Appeal and Equalization (LBAE) full trained
// members list reader (`mn-lbae-training`).
//
// Reads the statewide trained-members spreadsheet linked from
// `https://www.revenue.state.mn.us/board-appeal-and-equalization` across ALL Minnesota townships
// and municipalities (not limited to towns lacking a county directory).
//
// Seating and corroboration rules:
// - Joins rows by normalized `(county, municipality/township)`.
// - Seats a person directly from the training list ONLY when their certification ends in 2029 or
//   2030 (`certificationEndYear >= 2029`) AND the read occurs before the March 9, 2027 Minnesota
//   township election (`today < '2027-03-09'`).
// - Holds every earlier certification (`<= 2028`) as a lead requiring a second proof (county list,
//   filing, or town page), and after `2027-03-09` requires a second proof for ALL township names.
// - Emits a low-row-count alarm if a full statewide spreadsheet parses fewer than 1,500 entries.
// - Strips all personal email, phone, and address columns immediately in memory (`cleanRows`).
import { load } from 'cheerio';
import { parse as parseCsvSync } from 'csv-parse/sync';
import { XMLParser } from 'fast-xml-parser';
import { isCfbBuffer } from '../../crawlers/text-cfb.ts';
import { extractXlsWorkbook } from '../../crawlers/text-legacy-office.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  HolderName,
} from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['mn-lbae-training'] as const;

export const MN_LBAE_TRAINING_KEY = 'mn-lbae-training';
export const MN_LBAE_LANDING_URL = 'https://www.revenue.state.mn.us/board-appeal-and-equalization';

/** Minnesota town election day after which every LBAE township name needs a second paper. */
export const MN_LBAE_TOWN_ELECTION_CUTOFF = '2027-03-09';

/** Minimum certification expiration year eligible to seat directly before the 2027 town vote. */
export const MN_LBAE_DIRECT_SEAT_MIN_YEAR = 2029;

/** Statewide spreadsheet row-count floor below which a truncation alarm is raised. */
export const MN_LBAE_MIN_EXPECTED_ROWS = 1_500;

export const MN_LBAE_TRAINING: DirectorySource = {
  key: MN_LBAE_TRAINING_KEY,
  state: 'MN',
  name: 'Minnesota Department of Revenue Local Board of Appeal and Equalization Training List',
  publisher: 'Minnesota Department of Revenue',
  url: MN_LBAE_LANDING_URL,
  hosts: ['www.revenue.state.mn.us', 'revenue.state.mn.us'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: MN_LBAE_LANDING_URL,
    sentence:
      'Public statewide list of locally elected officials certified for Minnesota Local Boards of Appeal and Equalization published by the Minnesota Department of Revenue; streams strictly in memory with zero personal contact fields.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads the full statewide LBAE training spreadsheet across all Minnesota townships and municipalities, joining by county and town; seats directly only certifications ending in 2029 or 2030 prior to 2027-03-09, holds older certifications and all post-2027-03-09 township entries for second-source corroboration, alarms under 1,500 rows, and strips all contact fields.',
};

const ALLOWED_MN_REV_HOSTS: ReadonlySet<string> = new Set([
  'www.revenue.state.mn.us',
  'revenue.state.mn.us',
]);
const MAX_HTML_BYTES = 2_000_000;
const MAX_FILE_BYTES = 25_000_000;

function isAllowedMnRevenueUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      ALLOWED_MN_REV_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/**
 * Discovers the trained-members `.xls` or `.xlsx` spreadsheet link on the Minnesota Revenue LBAE
 * landing page (`https://www.revenue.state.mn.us/board-appeal-and-equalization`).
 */
export function discoverMnLbaeSpreadsheetUrl(
  html: string,
  baseUrl = MN_LBAE_LANDING_URL,
): string | null {
  const $ = load(html);
  let bestUrl: string | null = null;
  let bestScore = -1;

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (!ALLOWED_MN_REV_HOSTS.has(resolved.hostname.toLowerCase())) return;
    const pathLower = resolved.pathname.toLowerCase();
    const textLower = words($(el).text()).toLowerCase();
    const isSpreadsheet =
      /\.(?:xlsx?|csv)(?:$|\?)/u.test(pathLower) || /\/document\//u.test(pathLower);
    if (!isSpreadsheet) return;

    let score = 0;
    if (/\.xlsx$/u.test(pathLower)) score += 4;
    else if (/\.xls$/u.test(pathLower)) score += 3;
    if (/train|certif|member|lbae|appeal|equalization|list/u.test(`${pathLower} ${textLower}`)) {
      score += 5;
    }
    if (score > bestScore) {
      bestScore = score;
      bestUrl = resolved.href;
    }
  });

  return bestUrl;
}

export type MnLbaeRoleKind = 'township_supervisor' | 'city_council' | 'mayor';

export type MnLbaeTrainingEntry = {
  readonly county: string;
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly holder: HolderName;
  readonly roleKind: MnLbaeRoleKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly certificationEndYear: number;
  readonly certificationEndDate: string | null;
  readonly joinKey: string;
  readonly quote: string;
};

export type MnLbaeClassification = {
  readonly seatedRows: readonly DirectoryRow[];
  readonly leadsNeedingSecondProof: readonly MnLbaeTrainingEntry[];
  readonly totalParsedEntries: number;
  readonly lowRowCountAlarm: boolean;
  readonly droppedPiiCount: number;
};

const EXCLUDED_LBAE_TITLE_RE =
  /\b(?:assessor|county\s+auditor|auditor|treasurer|town\s+clerk|city\s+clerk|deputy\s+clerk|clerk[-\s/]*treasurer|administrator|city\s+manager|staff|employee|attorney|appraiser|county\s+commissioner)\b/iu;

/** Normalizes a `(county, municipality/township)` join key for Minnesota LBAE reconciliation. */
export function mnLbaeJoinKey(county: string, unitName: string): string {
  const normCounty = words(county)
    .toLowerCase()
    .replace(/\bcounty\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  const normUnit = words(unitName)
    .toLowerCase()
    .replace(/\b(?:township|twp\.?|city\s+of|town\s+of|city|town)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${normCounty}|${normUnit}`;
}

function classifyMnUnitAndRole(
  rawUnit: string,
  rawTitle: string,
): {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly roleKind: MnLbaeRoleKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const unitClean = words(rawUnit);
  const titleClean = words(rawTitle);
  if (unitClean === '') return null;
  if (titleClean !== '' && EXCLUDED_LBAE_TITLE_RE.test(titleClean)) return null;

  const isTownship =
    /\b(?:township|twp\.?)\b/iu.test(unitClean) ||
    /\b(?:township|town\s+board|supervisor)\b/iu.test(titleClean);

  if (isTownship) {
    const baseName = unitClean
      .replace(/\b(?:township|twp\.?)\b/giu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    if (baseName === '') return null;
    const isChair = /\bchair(?:man|woman|person)?\b/iu.test(titleClean);
    return {
      unitName: `${baseName} Township`,
      unitKind: 'township',
      roleKind: 'township_supervisor',
      officeTitle: 'Township Supervisor',
      bodyName: 'Town Board of Supervisors',
      role: isChair ? 'Chair' : 'Supervisor',
    };
  }

  const cityName = unitClean
    .replace(/^(?:city|town)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town)$/iu, '')
    .trim();
  if (cityName === '') return null;

  if (/\bmayor\b/iu.test(titleClean) && !/\bvice\s+mayor\b/iu.test(titleClean)) {
    return {
      unitName: cityName,
      unitKind: 'city',
      roleKind: 'mayor',
      officeTitle: 'Mayor',
      bodyName: null,
      role: 'Mayor',
    };
  }

  if (
    titleClean === '' ||
    /\b(?:council|alderm|member|commissioner|board|trustee|vice\s+mayor)\b/iu.test(titleClean)
  ) {
    return {
      unitName: cityName,
      unitKind: 'city',
      roleKind: 'city_council',
      officeTitle: 'City Council Member',
      bodyName: 'City Council',
      role: /\bvice\s+mayor\b/iu.test(titleClean) ? 'Vice Mayor' : 'Council Member',
    };
  }

  return null;
}

function parseCertificationExpiration(raw: string): {
  readonly year: number;
  readonly isoDate: string | null;
} | null {
  const s = words(raw);
  if (s === '') return null;

  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(s);
  if (iso?.[1] && iso[2] && iso[3]) {
    return { year: Number(iso[1]), isoDate: `${iso[1]}-${iso[2]}-${iso[3]}` };
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(s);
  if (slash?.[1] && slash[2] && slash[3]) {
    return {
      year: Number(slash[3]),
      isoDate: `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`,
    };
  }
  const bareYear = /\b(20[2-3]\d)\b/u.exec(s);
  if (bareYear?.[1]) {
    return { year: Number(bareYear[1]), isoDate: null };
  }
  // Excel serial date (days since 1899-12-30).
  if (/^\d{5}(?:\.\d+)?$/u.test(s)) {
    const serial = Math.floor(Number(s));
    if (serial >= 40_000 && serial <= 60_000) {
      const ms = Date.UTC(1899, 11, 30) + serial * 86_400_000;
      const isoDate = new Date(ms).toISOString().slice(0, 10);
      return { year: Number(isoDate.slice(0, 4)), isoDate };
    }
  }
  return null;
}

/**
 * Extracts raw tabular rows from an `.xlsx` workbook, legacy binary BIFF8 `.xls` workbook,
 * HTML-formatted `.xls` table, SpreadsheetML XML `.xls`, or CSV/TSV file strictly in memory.
 */
export function decodeMnLbaeTableRows(bytes: Uint8Array): readonly (readonly string[])[] {
  // 1. OOXML ZIP (.xlsx): starts with PK\x03\x04.
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    const sheets = readSheetsSync(Buffer.from(bytes));
    const allRows: string[][] = [];
    for (const sheet of sheets) {
      for (const row of sheet.rows) {
        allRows.push(row.map((cell) => cell ?? ''));
      }
    }
    return allRows;
  }

  // 2. Legacy binary Excel (.xls / OLE2 BIFF8 compound file).
  if (isCfbBuffer(bytes)) {
    const wb = extractXlsWorkbook(bytes);
    const allRows: string[][] = [];
    for (const sheet of wb.sheets) {
      for (const row of sheet.rows) {
        allRows.push([...row]);
      }
    }
    return allRows;
  }

  const text = Buffer.from(bytes).toString('utf8');
  const trimmed = text.trimStart();

  // 2. HTML table exported with .xls extension.
  if (/^<(?:!doctype|html|table|meta|head|body)\b/iu.test(trimmed)) {
    const $ = load(text);
    const out: string[][] = [];
    $('tr').each((_idx, tr) => {
      const cells = $(tr)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.some((c) => c !== '')) out.push(cells);
    });
    return out;
  }

  // 3. SpreadsheetML XML 2003 (.xls XML format).
  if (/^<\?xml\b/iu.test(trimmed) && /<Workbook\b/iu.test(trimmed)) {
    const xml = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => ['Worksheet', 'Row', 'Cell'].includes(name),
    }).parse(text) as Record<string, unknown>;
    const wb = (xml['Workbook'] ?? xml['ss:Workbook']) as Record<string, unknown> | undefined;
    const sheets = (wb?.['Worksheet'] ?? []) as Record<string, unknown>[];
    const out: string[][] = [];
    for (const sheet of sheets) {
      const table = sheet['Table'] as Record<string, unknown> | undefined;
      const rows = (table?.['Row'] ?? []) as Record<string, unknown>[];
      for (const row of rows) {
        const cells = (row['Cell'] ?? []) as Record<string, unknown>[];
        const vals = cells.map((c) => {
          const data = c['Data'];
          if (typeof data === 'string' || typeof data === 'number') return String(data);
          if (data && typeof data === 'object' && '#text' in data) {
            const inner = (data as Record<string, unknown>)['#text'];
            return typeof inner === 'string' || typeof inner === 'number' ? String(inner) : '';
          }
          return '';
        });
        if (vals.some((v) => v.trim() !== '')) out.push(vals);
      }
    }
    return out;
  }

  // 4. Plain CSV / TSV fallback.
  const delimiter = trimmed.includes('\t') && !trimmed.split('\n')[0]?.includes(',') ? '\t' : ',';
  const records: unknown = parseCsvSync(text, {
    delimiter,
    columns: false,
    relax_column_count: true,
    skip_empty_lines: true,
  });
  if (!Array.isArray(records)) return [];
  return records.map((r) =>
    Array.isArray(r)
      ? r.map((v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : ''))
      : [],
  );
}

/**
 * Parses decoded Minnesota LBAE spreadsheet rows into normalized `MnLbaeTrainingEntry` records,
 * strictly ignoring any email, phone, or address columns.
 */
export function parseMnLbaeRows(
  tableRows: readonly (readonly string[])[],
): readonly MnLbaeTrainingEntry[] {
  if (tableRows.length < 2) return [];

  // Find header row in first 15 lines.
  let headerIdx = -1;
  let countyCol = -1;
  let unitCol = -1;
  let firstNameCol = -1;
  let lastNameCol = -1;
  let fullNameCol = -1;
  let titleCol = -1;
  let expCol = -1;

  for (let i = 0; i < Math.min(15, tableRows.length); i += 1) {
    const hdrs = (tableRows[i] ?? []).map((h) => words(h).toLowerCase());
    const cCol = hdrs.findIndex((h) => /\bcounty\b/u.test(h));
    const uCol = hdrs.findIndex((h) =>
      /\b(?:jurisdiction|municipality|city\s*\/?\s*town(?:ship)?|town(?:ship)?|local\s+unit|mcd|community)\b/u.test(
        h,
      ),
    );
    const eCol = hdrs.findIndex((h) =>
      /\b(?:expir\w*|end\s+date|certif\w*\s+end|valid\s+through|through|thru|term|certification\s+year|good\s+through)\b/u.test(
        h,
      ),
    );
    const fCol = hdrs.findIndex((h) => /\bfirst\s*name\b/u.test(h));
    const lCol = hdrs.findIndex((h) => /\blast\s*name\b/u.test(h));
    const nCol = hdrs.findIndex(
      (h, idx) =>
        idx !== cCol &&
        idx !== uCol &&
        /\b(?:member\s*name|official\s*name|trainee|full\s*name|^name$)\b/u.test(h),
    );
    const tCol = hdrs.findIndex((h) => /\b(?:title|office|position|role)\b/u.test(h));

    if (cCol >= 0 && uCol >= 0 && eCol >= 0 && (nCol >= 0 || (fCol >= 0 && lCol >= 0))) {
      headerIdx = i;
      countyCol = cCol;
      unitCol = uCol;
      firstNameCol = fCol;
      lastNameCol = lCol;
      fullNameCol = nCol;
      titleCol = tCol;
      expCol = eCol;
      break;
    }
  }

  if (headerIdx < 0) return [];

  const entries: MnLbaeTrainingEntry[] = [];
  const seen = new Set<string>();

  for (let r = headerIdx + 1; r < tableRows.length; r += 1) {
    const row = tableRows[r] ?? [];
    const cell = (idx: number): string =>
      idx >= 0 && idx < row.length ? words(row[idx] ?? '') : '';

    const rawCounty = scrubPiiText(cell(countyCol))
      .text.replace(/\s+County$/iu, '')
      .trim();
    const rawUnit = scrubPiiText(cell(unitCol)).text;
    const rawTitle = titleCol >= 0 ? scrubPiiText(cell(titleCol)).text : '';
    const rawExp = cell(expCol);
    const rawName =
      firstNameCol >= 0 && lastNameCol >= 0
        ? words(`${cell(firstNameCol)} ${cell(lastNameCol)}`)
        : cell(fullNameCol);

    if (rawCounty === '' || rawUnit === '' || rawName === '' || rawExp === '') continue;
    const cleanName = scrubPiiText(rawName).text;
    if (containsPii(cleanName) || containsPii(rawCounty) || containsPii(rawUnit)) continue;

    const holder = holderName(cleanName);
    if (!holder?.first || !holder.last || hasUnsafeComma(cleanName, holder)) continue;

    const exp = parseCertificationExpiration(rawExp);
    if (exp === null) continue;

    const classified = classifyMnUnitAndRole(rawUnit, rawTitle);
    if (classified === null) continue;

    const joinKey = mnLbaeJoinKey(rawCounty, classified.unitName);
    const dedupeKey = `${joinKey}|${classified.roleKind}|${holder.first.toLowerCase()}|${holder.last.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    entries.push({
      county: rawCounty,
      unitName: classified.unitName,
      unitKind: classified.unitKind,
      holder,
      roleKind: classified.roleKind,
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      role: classified.role,
      certificationEndYear: exp.year,
      certificationEndDate: exp.isoDate,
      joinKey,
      quote: words(
        `MN Revenue LBAE: ${rawCounty} County | ${classified.unitName} | ${holder.full}${rawTitle ? ` (${rawTitle})` : ''} | certified through ${exp.isoDate ?? String(exp.year)}`,
      ),
    });
  }

  return entries;
}

function entryToDirectoryRow(
  entry: MnLbaeTrainingEntry,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string | null;
    readonly secondProofNote?: string;
  },
): DirectoryRow | null {
  const quote = opts.secondProofNote
    ? `${entry.quote} [corroborated: ${opts.secondProofNote}]`
    : entry.quote;
  const row = directoryRow({
    directory: MN_LBAE_TRAINING_KEY,
    unit: {
      state: 'MN',
      kind: entry.unitKind,
      name: entry.unitName,
      county: entry.county,
    },
    officeTitle: entry.officeTitle,
    bodyName: entry.bodyName,
    holder: entry.holder,
    role: entry.role,
    selection: 'elected',
    asOf: opts.asOf ?? null,
    readOn: opts.readOn,
    sourceUrl: opts.sourceUrl,
    quote,
  });
  return rowCarriesContact(row) ? null : row;
}

/**
 * Classifies parsed Minnesota LBAE training entries into directly seated rows vs leads requiring a
 * second proof:
 * - Before `2027-03-09`: entries with certification ending in 2029 or 2030 seat directly; entries
 *   ending in 2028 or earlier are held in `leadsNeedingSecondProof`.
 * - On or after `2027-03-09` (township election day): EVERY township entry is held in
 *   `leadsNeedingSecondProof` until corroborated by a county list, filing, or town page.
 */
export function classifyMnLbaeEntries(
  entries: readonly MnLbaeTrainingEntry[],
  options: {
    readonly today: string;
    readonly sourceUrl: string;
    readonly asOf?: string | null;
    readonly expectFullStatewideList?: boolean;
  },
): MnLbaeClassification {
  const rawRows: DirectoryRow[] = [];
  const leads: MnLbaeTrainingEntry[] = [];
  const afterTownElection = options.today >= MN_LBAE_TOWN_ELECTION_CUTOFF;

  for (const entry of entries) {
    const townshipNeedsPostVoteProof = afterTownElection && entry.unitKind === 'township';
    const eligibleDirect =
      !townshipNeedsPostVoteProof && entry.certificationEndYear >= MN_LBAE_DIRECT_SEAT_MIN_YEAR;

    if (eligibleDirect) {
      const row = entryToDirectoryRow(entry, {
        sourceUrl: options.sourceUrl,
        readOn: options.today,
        asOf: options.asOf ?? null,
      });
      if (row !== null) rawRows.push(row);
    } else {
      leads.push(entry);
    }
  }

  const cleaned = cleanRows(rawRows);
  const lowRowCountAlarm =
    (options.expectFullStatewideList ?? true) && entries.length < MN_LBAE_MIN_EXPECTED_ROWS;

  return {
    seatedRows: cleaned.rows,
    leadsNeedingSecondProof: leads,
    totalParsedEntries: entries.length,
    lowRowCountAlarm,
    droppedPiiCount: cleaned.droppedContact,
  };
}

export type MnLbaeSecondProofRecord = {
  readonly county: string;
  readonly unitName: string;
  readonly fullName: string;
  readonly proofLabel: string;
};

/**
 * Promotes held Minnesota LBAE training leads into seated `DirectoryRow` records when corroborated
 * by a second official source (county directory, candidate filing, or town webpage) matching BOTH
 * `(county, unit)` join key and full person name (never surname alone).
 */
export function corroborateMnLbaeLeads(
  leads: readonly MnLbaeTrainingEntry[],
  secondProofs: readonly MnLbaeSecondProofRecord[],
  options: {
    readonly today: string;
    readonly sourceUrl: string;
    readonly asOf?: string | null;
  },
): readonly DirectoryRow[] {
  const proofByUnitAndPerson = new Map<string, string>();
  for (const proof of secondProofs) {
    const h = holderName(proof.fullName);
    if (!h?.first || !h.last) continue;
    const key = `${mnLbaeJoinKey(proof.county, proof.unitName)}|${h.first.toLowerCase()}|${h.last.toLowerCase()}`;
    proofByUnitAndPerson.set(key, proof.proofLabel);
  }

  const out: DirectoryRow[] = [];
  for (const lead of leads) {
    const key = `${lead.joinKey}|${(lead.holder.first ?? '').toLowerCase()}|${(lead.holder.last ?? '').toLowerCase()}`;
    const proofLabel = proofByUnitAndPerson.get(key);
    if (proofLabel === undefined) continue;
    const row = entryToDirectoryRow(lead, {
      sourceUrl: options.sourceUrl,
      readOn: options.today,
      asOf: options.asOf ?? null,
      secondProofNote: proofLabel,
    });
    if (row !== null) out.push(row);
  }
  return cleanRows(out).rows;
}

async function streamMnRevenueBytes(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: Uint8Array }
  | { readonly kind: 'refused'; readonly url: string; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'fetch_error'; readonly url: string }
> {
  if (!isAllowedMnRevenueUrl(url)) return { kind: 'fetch_error', url };
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'MN',
      maxBytes,
      transientStream: true,
      followRedirect: isAllowedMnRevenueUrl,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.aborted || res.status !== 200) return { kind: 'fetch_error', url };
  return {
    kind: 'ok',
    url: res.finalUrl,
    bytes: Buffer.concat(chunks),
  };
}

export type ReadMnLbaeOptions = {
  readonly landingUrl?: string;
  readonly spreadsheetUrl?: string;
  readonly secondProofs?: readonly MnLbaeSecondProofRecord[];
  readonly expectFullStatewideList?: boolean;
};

/**
 * Fetches and parses the full Minnesota Department of Revenue LBAE trained-members list, seating
 * 2029/2030 certifications before 2027-03-09 and any second-source corroborated leads, while
 * raising an alarm line if a statewide file parses fewer than 1,500 entries.
 */
export async function readMnLbaeTraining(
  ctx: RunContext,
  options: ReadMnLbaeOptions = {},
): Promise<DirectoryRead> {
  const directory = MN_LBAE_TRAINING_KEY;
  const landingUrl = options.landingUrl ?? MN_LBAE_LANDING_URL;
  let fileUrl = options.spreadsheetUrl ?? null;

  if (fileUrl === null) {
    const landingRes = await streamMnRevenueBytes(ctx, landingUrl, MAX_HTML_BYTES);
    if (landingRes.kind !== 'ok') {
      return readFailure(directory, landingRes);
    }
    const landingHtml = Buffer.from(landingRes.bytes).toString('utf8');
    fileUrl = discoverMnLbaeSpreadsheetUrl(landingHtml, landingRes.url);
    if (fileUrl === null) {
      return { kind: 'format', directory, url: landingUrl };
    }
  }

  const fileRes = await streamMnRevenueBytes(ctx, fileUrl, MAX_FILE_BYTES);
  if (fileRes.kind !== 'ok') {
    return readFailure(directory, fileRes);
  }

  let tableRows: readonly (readonly string[])[];
  try {
    tableRows = decodeMnLbaeTableRows(fileRes.bytes);
  } catch {
    return { kind: 'format', directory, url: fileRes.url };
  }

  const entries = parseMnLbaeRows(tableRows);
  const classified = classifyMnLbaeEntries(entries, {
    today: ctx.today,
    sourceUrl: fileRes.url,
    expectFullStatewideList: options.expectFullStatewideList ?? true,
  });

  const corroborated =
    options.secondProofs && options.secondProofs.length > 0
      ? corroborateMnLbaeLeads(classified.leadsNeedingSecondProof, options.secondProofs, {
          today: ctx.today,
          sourceUrl: fileRes.url,
        })
      : [];

  const unreadLines: string[] = [];
  if (classified.lowRowCountAlarm) {
    unreadLines.push(
      `MN LBAE low-row-count alarm: parsed ${String(classified.totalParsedEntries)} entries (expected >= ${String(MN_LBAE_MIN_EXPECTED_ROWS)})`,
    );
  }
  if (classified.leadsNeedingSecondProof.length > 0) {
    unreadLines.push(
      `MN LBAE held ${String(classified.leadsNeedingSecondProof.length)} leads awaiting second proof`,
    );
  }

  const combined = cleanRows([...classified.seatedRows, ...corroborated]);
  return {
    kind: 'ok',
    directory,
    rows: combined.rows,
    counts: countsOf(
      combined.rows,
      1,
      classified.droppedPiiCount + combined.droppedContact,
      unreadLines.length,
    ),
    refused: [],
    failed: [],
    unreadLines,
  };
}
