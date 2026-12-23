// Tennessee's certified precinct results (`tn-sos-results`): the Secretary of State's Historical
// Election Results page links each election's certified Results by Precinct workbook (`.xlsx`) on
// its official file hosts. Each row carries one precinct's counts for one office, with up to ten
// repeating candidate groups (`RNAME<n>`, `PARTY<n>`, `PVTALLY<n>`). Rows are summed across
// precincts by election type and office name, keeping single-county contests scoped to their
// county and separating named write-ins (`Write-In - <Name>`).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { XlsxFormatError } from '../../lib/xlsx.ts';
import { readFirstSheetSync } from '../../lib/xlsx-sync.ts';
import {
  ContestAccumulator,
  cleanCell,
  countCell,
  decodeText,
  fetchPage,
  sortTallies,
} from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'tn-sos-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const TN_RESULTS_URL = 'https://sos.tn.gov/elections/results';

const ALLOWED_FILE_HOSTS: ReadonlySet<string> = new Set([
  'sos-prod.tnsosgovfiles.com',
  'sos-tn-gov-files.tnsosfiles.com',
  'sos-tn-gov-files.s3.amazonaws.com',
]);

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const NAMED_WRITE_IN = /^Write-In\s*-\s*(.+)$/iu;

function validIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function dateFromText(text: string): string | null {
  const match = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),\s*(\d{4})\b/u.exec(text);
  if (match === null) return null;
  const monthStr = MONTHS[(match[1] ?? '').toLowerCase()];
  if (monthStr === undefined) return null;
  return validIsoDate(Number(match[3]), Number(monthStr), Number(match[2]));
}

function dateFromFileName(pathname: string): string | null {
  const base = decodeURIComponent(pathname.split('/').at(-1) ?? '');
  const ymd8 = /^(\d{4})(\d{2})(\d{2})/u.exec(base);
  if (ymd8 !== null) {
    return validIsoDate(Number(ymd8[1]), Number(ymd8[2]), Number(ymd8[3]));
  }
  const ymd6 = /^(\d{2})(\d{2})(\d{2})_/u.exec(base);
  if (ymd6 !== null) {
    return validIsoDate(2000 + Number(ymd6[1]), Number(ymd6[2]), Number(ymd6[3]));
  }
  return null;
}

/**
 * Extracts official `.xlsx` precinct results workbooks from the Tennessee Secretary of State
 * Historical Election Results page, keyed by ISO election date (`YYYY-MM-DD`). Legacy `.xls`
 * workbooks are skipped.
 */
export function parseTnResultsPage(
  html: string,
  pageUrl: string = TN_RESULTS_URL,
): ReadonlyMap<string, string> {
  const $ = load(html);
  const byDate = new Map<string, string>();
  $('a[href]').each((_, anchor) => {
    const rawHref = ($(anchor).attr('href') ?? '').trim();
    if (rawHref === '') return;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (
      resolved.protocol !== 'https:' ||
      !ALLOWED_FILE_HOSTS.has(resolved.hostname.toLowerCase())
    ) {
      return;
    }
    if (!/\.xlsx$/iu.test(resolved.pathname)) return;
    // Prefer the election date in the filename, else look at link text and enclosing section header.
    let date = dateFromFileName(resolved.pathname);
    if (date === null) {
      date = dateFromText($(anchor).text());
    }
    if (date === null) {
      const section = $(anchor).closest('div, section, li, tr, article');
      const heading = section.find('h1, h2, h3, h4, h5, strong').first().text();
      date = dateFromText(heading) ?? dateFromText(section.text());
    }
    if (date !== null && !byDate.has(date)) {
      byDate.set(date, resolved.toString());
    }
  });
  return byDate;
}

function primaryPartyOf(electType: string): string | null {
  if (/\bdemocratic\b/iu.test(electType) && /\bprimary\b/iu.test(electType)) return 'Democratic';
  if (/\brepublican\b/iu.test(electType) && /\bprimary\b/iu.test(electType)) return 'Republican';
  return null;
}

function integerVoteCell(value: string | null | undefined): number {
  const cleaned = cleanCell(value ?? undefined).replace(/\.0+$/u, '');
  if (cleaned === '') return 0;
  return countCell(SOURCE_ID, cleaned) ?? 0;
}

type CandidateSlot = {
  readonly nameIndex: number;
  readonly partyIndex: number;
  readonly votesIndex: number;
};

/**
 * Parses a Tennessee Secretary of State precinct results `.xlsx` workbook into aggregated
 * `ContestTally` rows. Rejects workbooks missing required columns.
 */
export function parseTnWorkbook(raw: Uint8Array): readonly ContestTally[] {
  let rows: (string | null)[][];
  try {
    rows = readFirstSheetSync(raw);
  } catch (error) {
    if (error instanceof XlsxFormatError) {
      throw new ResultsFormatError(SOURCE_ID, error.message);
    }
    throw new ResultsFormatError(SOURCE_ID, 'the export is not a readable xlsx workbook');
  }
  const [headerRow, ...body] = rows;
  if (headerRow === undefined || headerRow.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the workbook has no header row');
  }
  const header = headerRow.map((cell) => cleanCell(cell ?? undefined).toUpperCase());
  const col = (name: string): number => header.indexOf(name);

  const countyIdx = col('COUNTY');
  const officeIdx = col('OFFICENAME');
  const dateIdx = col('ELECTDATE');
  const typeIdx = col('ELECTTYPE');
  if (countyIdx === -1 || officeIdx === -1 || dateIdx === -1 || typeIdx === -1) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the workbook header is missing required Tennessee precinct columns',
    );
  }

  const slots: CandidateSlot[] = [];
  for (let i = 0; i < header.length; i += 1) {
    const match = /^RNAME(\d+)$/u.exec(header[i] ?? '');
    if (match === null) continue;
    const slotNum = match[1];
    if (slotNum === undefined) continue;
    const votesIndex = col(`PVTALLY${slotNum}`);
    if (votesIndex === -1) continue;
    slots.push({
      nameIndex: i,
      partyIndex: col(`PARTY${slotNum}`),
      votesIndex,
    });
  }
  if (slots.length === 0) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the workbook header has no candidate/tally column groups',
    );
  }

  const contests = new Map<string, ContestAccumulator>();
  for (const row of body) {
    const officeName = cleanCell(row[officeIdx] ?? undefined);
    if (officeName === '') continue;
    const county = cleanCell(row[countyIdx] ?? undefined) || null;
    const electType = cleanCell(row[typeIdx] ?? undefined) || null;
    const key = `${electType ?? ''}\u0000${officeName}`;
    let acc = contests.get(key);
    if (acc === undefined) {
      acc = new ContestAccumulator(officeName, {
        districtText: null,
        partyText: electType === null ? null : primaryPartyOf(electType),
        electionLabel: electType,
      });
      contests.set(key, acc);
    }
    for (const slot of slots) {
      const candidateRaw = cleanCell(row[slot.nameIndex] ?? undefined);
      if (candidateRaw === '') continue;
      const partyText =
        slot.partyIndex === -1 ? null : cleanCell(row[slot.partyIndex] ?? undefined) || null;
      const votes = integerVoteCell(row[slot.votesIndex]);
      const writeInMatch = NAMED_WRITE_IN.exec(candidateRaw);
      acc.add({
        choice: candidateRaw,
        namedWriteIn: writeInMatch === null ? null : (writeInMatch[1]?.trim() ?? null),
        partyText,
        votes,
        place: county,
        magnitude: null,
      });
    }
  }
  return sortTallies([...contests.values()].map((acc) => acc.tally(SOURCE_ID)));
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'TN',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 2,

  async listDates(ctx: RunContext): Promise<readonly string[] | null> {
    const page = await fetchPage(ctx, SOURCE, TN_RESULTS_URL);
    if (page === null) return null;
    const files = parseTnResultsPage(decodeText(page.bytes), page.finalUrl);
    return files.size === 0 ? null : [...files.keys()].sort();
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const page = await fetchPage(ctx, SOURCE, TN_RESULTS_URL);
    if (page === null) return null;
    const files = parseTnResultsPage(decodeText(page.bytes), page.finalUrl);
    const url = files.get(date);
    if (url === undefined) {
      throw new ResultsFetchError(SOURCE_ID, 'no_workbook_for_date');
    }
    const fileName = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? `${date}.xlsx`);
    return downloadExport(ctx, SOURCE, { date, url, fileName, previous });
  },

  parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseTnWorkbook(raw));
  },
};
