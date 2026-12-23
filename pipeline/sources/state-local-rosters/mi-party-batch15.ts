// Michigan County Clerk certified August 4, 2026 Primary Election Precinct Delegate rosters
// (MCL 168.623a, 2026-2028 term) for six counties:
// 1-2. Wayne County Clerk — Official Democratic & Republican Precinct Delegate Results PDFs
// 3-4. St. Clair County Clerk — Official 2026 Elected Precinct Delegates PDFs (Dem & Rep)
// 5-6. Montcalm County Clerk — Official 2026 Elected Precinct Delegate XLSX workbooks (Dem & Rep)
// 7-8. Jackson County Clerk — Official August 4, 2026 Election Summary Report PDF (Dem & Rep)
// 9-10. Muskegon County Clerk — Official August 4, 2026 Cumulative Results PDF (Dem & Rep)
// 11-12. Lenawee County Clerk — Official August 4, 2026 Election Summary Report PDF (Dem & Rep)
// Reads only jurisdiction/precinct and elected delegate name; drops all mailing addresses,
// phone numbers, email addresses, unelected rows, and ex-officio candidate rows at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import type { RunContext } from '../../lib/runner.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-wayne-democratic-delegates',
  'mi-wayne-republican-delegates',
  'mi-st-clair-democratic-delegates',
  'mi-st-clair-republican-delegates',
  'mi-montcalm-democratic-delegates',
  'mi-montcalm-republican-delegates',
  'mi-jackson-democratic-delegates',
  'mi-jackson-republican-delegates',
  'mi-muskegon-democratic-delegates',
  'mi-muskegon-republican-delegates',
  'mi-lenawee-democratic-delegates',
  'mi-lenawee-republican-delegates',
] as const;

const WAYNE_PAGE =
  'https://www.waynecountymi.gov/Government/Elected-Officials/Clerk/Elections/Election-Results-Candidates/August-4th-2026-Primary-Election';
const ST_CLAIR_PAGE = 'https://stclaircountyclerk.org/Page/Elections_2026_Election_Information';
const MONTCALM_PAGE = 'https://www.montcalm.us/955/August-4-2026-Election-Results';
const JACKSON_PAGE = 'https://www.mijackson.org/1798/Election-Results-Archive';
const MUSKEGON_PAGE = 'https://co.muskegon.mi.us/523/Election-Results-Archive';
const LENAWEE_PAGE = 'https://www.electionlenawee.com/past-election-results/2026/';

const MAX_HTML_BYTES = 2_500_000;
const MAX_DOC_BYTES = 5_000_000;
const SEP = ' … ';

const MI_DELEGATE_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'bodyPage',
] as const;

export const MI_WAYNE_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Wayne County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Wayne County Clerk',
  url: WAYNE_PAGE,
  hosts: ['www.waynecountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official Wayne County Clerk August 4, 2026 Primary Election Democratic Precinct Delegate Results PDF. Emits only rows explicitly marked E (Elected); drops street address, city, state, and ZIP columns by x-coordinate at parse time.',
};

export const MI_WAYNE_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MI',
  name: 'Wayne County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Wayne County Clerk',
  url: WAYNE_PAGE,
  hosts: ['www.waynecountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official Wayne County Clerk August 4, 2026 Primary Election Republican Precinct Delegate Results PDF. Emits only rows explicitly marked E (Elected); drops street address, city, state, and ZIP columns by x-coordinate at parse time.',
};

export const MI_ST_CLAIR_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MI',
  name: 'St. Clair County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'St. Clair County Clerk',
  url: ST_CLAIR_PAGE,
  hosts: ['stclaircountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS],
  notes:
    'Official St. Clair County Clerk PDF of 2026 Elected Democratic Precinct Delegates. Reads only First Name, Last Name, Jurisdiction, and Pct columns by x-coordinate; drops Street Address and City, State, Zip columns at parse time.',
};

export const MI_ST_CLAIR_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MI',
  name: 'St. Clair County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'St. Clair County Clerk',
  url: ST_CLAIR_PAGE,
  hosts: ['stclaircountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS],
  notes:
    'Official St. Clair County Clerk PDF of 2026 Elected Republican Precinct Delegates. Reads only First Name, Last Name, Jurisdiction, and Pct columns by x-coordinate; drops Street Address and City, State, Zip columns at parse time.',
};

export const MI_MONTCALM_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'MI',
  name: 'Montcalm County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Montcalm County Clerk',
  url: MONTCALM_PAGE,
  hosts: ['www.montcalm.us'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.montcalm.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS],
  notes:
    'Official Montcalm County Clerk XLSX workbook of 2026 Elected Democratic Precinct Delegates. Reads only precinct label and First/Middle/Last name columns; drops address, city, state, ZIP, phone, and email columns at parse time.',
};

export const MI_MONTCALM_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'MI',
  name: 'Montcalm County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Montcalm County Clerk',
  url: MONTCALM_PAGE,
  hosts: ['www.montcalm.us'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.montcalm.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS],
  notes:
    'Official Montcalm County Clerk XLSX workbook of 2026 Elected Republican Precinct Delegates. Reads only municipal/township precinct rows and First/Middle/Last name columns; omits ex-officio nominee rows and drops address, phone, and email columns at parse time.',
};

export const MI_JACKSON_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'MI',
  name: 'Jackson County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Jackson County Clerk',
  url: JACKSON_PAGE,
  hosts: ['www.mijackson.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Primary Election Summary Report PDF for Jackson County (56 of 56 precincts reporting). Emits deterministic top-N Democratic delegate winners outvoting unresolved write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_JACKSON_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'MI',
  name: 'Jackson County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Jackson County Clerk',
  url: JACKSON_PAGE,
  hosts: ['www.mijackson.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Primary Election Summary Report PDF for Jackson County (56 of 56 precincts reporting). Emits deterministic top-N Republican delegate winners outvoting unresolved write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_MUSKEGON_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[8],
  state: 'MI',
  name: 'Muskegon County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Muskegon County Clerk',
  url: MUSKEGON_PAGE,
  hosts: ['co.muskegon.mi.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://co.muskegon.mi.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Cumulative Results PDF for Muskegon County (52 of 52 precincts reporting). Emits deterministic top-N Democratic delegate winners with at least one vote per precinct; zero personal contact fields.',
};

export const MI_MUSKEGON_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[9],
  state: 'MI',
  name: 'Muskegon County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Muskegon County Clerk',
  url: MUSKEGON_PAGE,
  hosts: ['co.muskegon.mi.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://co.muskegon.mi.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Cumulative Results PDF for Muskegon County (52 of 52 precincts reporting). Emits deterministic top-N Republican delegate winners with at least one vote per precinct; zero personal contact fields.',
};

export const MI_LENAWEE_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[10],
  state: 'MI',
  name: 'Lenawee County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Lenawee County Clerk',
  url: LENAWEE_PAGE,
  hosts: ['www.electionlenawee.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.electionlenawee.com/j/privacy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Primary Election Summary Report PDF for Lenawee County (40 of 40 precincts reporting). Emits deterministic top-N Democratic delegate winners outvoting unresolved write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_LENAWEE_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[11],
  state: 'MI',
  name: 'Lenawee County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Lenawee County Clerk',
  url: LENAWEE_PAGE,
  hosts: ['www.electionlenawee.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.electionlenawee.com/j/privacy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...MI_DELEGATE_FIELDS, 'asOf'],
  notes:
    'Official August 4, 2026 Primary Election Summary Report PDF for Lenawee County (40 of 40 precincts reporting). Emits deterministic top-N Republican delegate winners outvoting unresolved write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const MI_PARTY_BATCH15_SOURCES: readonly DirectorySource[] = [
  MI_WAYNE_DEMOCRATIC_DELEGATES,
  MI_WAYNE_REPUBLICAN_DELEGATES,
  MI_ST_CLAIR_DEMOCRATIC_DELEGATES,
  MI_ST_CLAIR_REPUBLICAN_DELEGATES,
  MI_MONTCALM_DEMOCRATIC_DELEGATES,
  MI_MONTCALM_REPUBLICAN_DELEGATES,
  MI_JACKSON_DEMOCRATIC_DELEGATES,
  MI_JACKSON_REPUBLICAN_DELEGATES,
  MI_MUSKEGON_DEMOCRATIC_DELEGATES,
  MI_MUSKEGON_REPUBLICAN_DELEGATES,
  MI_LENAWEE_DEMOCRATIC_DELEGATES,
  MI_LENAWEE_REPUBLICAN_DELEGATES,
] as const;

const NON_INCUMBENT =
  /\b(?:no candidates?|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|cast votes|undervotes|overvotes|invalid votes|ballots cast|registered voters|turnout|totals?|choice|party|times cast|unresolved|withdrawn)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function miPartyBatch15Period(day: string): boolean {
  return validDay(day) && day >= '2026-08-15' && day < '2028-09-01';
}

function parseUsDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validDay(iso) ? iso : null;
}

function titleCaseToken(token: string): string {
  const upper = token.toUpperCase();
  if (SUFFIX_CANON[upper]) return SUFFIX_CANON[upper];
  if (/^[A-Z]\.?$/u.test(token)) return token.toUpperCase();
  if (/^MC[A-Z]{2,}$/u.test(token)) {
    return 'Mc' + token.slice(2, 3) + token.slice(3).toLowerCase();
  }
  return token
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub ? sub.slice(0, 1).toUpperCase() + sub.slice(1).toLowerCase() : ''))
        .join("'"),
    )
    .join('-');
}

function titleCaseLabel(raw: string): string {
  return words(raw)
    .split(' ')
    .map((tok) => {
      if (/^(?:PCT\.?|TWP\.?|ST\.?|MT\.?)$/iu.test(tok)) {
        return tok.slice(0, 1).toUpperCase() + tok.slice(1).toLowerCase();
      }
      if (/^\d+[A-Z]?$/iu.test(tok)) return tok.toUpperCase();
      return titleCaseToken(tok);
    })
    .join(' ');
}

function normalizeName(raw: string): string {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/\s*\(W\)\s*$/iu, '')
      .replace(/^\*W-I\s*/iu, '')
      .replace(/\s*\*\s*$/u, ''),
  );
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned
      .split(' ')
      .map((tok) => {
        const comma = tok.endsWith(',');
        const core = comma ? tok.slice(0, -1) : tok;
        return titleCaseToken(core) + (comma ? ',' : '');
      })
      .join(' ');
  }
  return cleaned;
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = normalizeName(raw);
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  if (/@|https?:\/\/|\d{3}[-.)\s]\d{3}/iu.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

type VisualLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
};

function groupPdfLines(items: readonly PdfItem[], yTolerance = 2): VisualLine[] {
  const sorted = [...items]
    .filter((i) => words(i.str).length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function lineText(line: VisualLine): string {
  return words(line.items.map((i) => i.str).join(' '));
}

function textInRange(line: VisualLine, minX: number, maxX: number): string {
  return words(
    line.items
      .filter((i) => i.x >= minX && i.x < maxX)
      .map((i) => i.str)
      .join(' '),
  );
}

type CandidateTally = {
  readonly holder: HolderName;
  readonly votes: number;
};

function pickDeterministicWinners(
  candidates: readonly CandidateTally[],
  seats: number,
  unresolvedWriteIns = 0,
): CandidateTally[] {
  if (seats <= 0) return [];
  const positive = candidates.filter((c) => c.votes > 0);
  if (!positive.length) return [];
  const sorted = [...positive].sort((a, b) => b.votes - a.votes);
  const cutoffVotes = sorted.length > seats ? (sorted[seats]?.votes ?? 0) : 0;
  return sorted
    .slice(0, seats)
    .filter(
      (c) => c.votes > cutoffVotes && (unresolvedWriteIns <= 0 || c.votes > unresolvedWriteIns),
    );
}

function makeDelegateRow(input: {
  readonly key: string;
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly holder: HolderName;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly quote: string;
  readonly readOn: string;
  readonly asOf?: string | null;
}): DirectoryRow {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  return directoryRow({
    directory: input.key,
    unit: {
      state: 'MI',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: 'Precinct Delegate',
    bodyName: `${input.county} County ${partyLabel} Convention`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: 'elected',
    termStart: '2026-08-04',
    termEnd: '2028-08-08',
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: input.quote,
    readOn: input.readOn,
    asOf: input.asOf ?? null,
  });
}

function finalizeRows(
  key: string,
  sourceUrl: string,
  candidates: readonly DirectoryRow[],
  pagesRead: number,
  vacant = 0,
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return { kind: 'format', directory: key, url: sourceUrl };
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 1-2. Wayne County, MI (Official Elected Precinct Delegate Results PDFs) ---

export function extractWaynePdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    if (!/\.pdf$/iu.test(href)) continue;
    const resolved = URL.parse(href, WAYNE_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://www.waynecountymi.gov/files/assets/')) continue;
    if (
      /official democratic precinct delegate results/iu.test(text) ||
      /delegates-dem-080426/iu.test(resolved)
    ) {
      democratic = resolved;
    } else if (
      /official republican precinct delegate results/iu.test(text) ||
      /delegates-rep-080426/iu.test(resolved)
    ) {
      republican = resolved;
    }
  }
  return democratic && republican ? { democratic, republican } : null;
}

export function parseWayneDelegatePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, party, bodyPage, day } = input;
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: WAYNE_PAGE } as const;
  if (!miPartyBatch15Period(day) || !pages.length) return invalid;

  const partyHeading =
    party === 'democratic' ? 'DEMOCRATIC PRECINCT DELEGATES' : 'REPUBLICAN PRECINCT DELEGATES';
  const firstPageLines = groupPdfLines(pages[0] ?? []);
  const firstPageText = firstPageLines.map(lineText).join('\n');
  if (
    !/OFFICE OF THE WAYNE COUNTY CLERK/iu.test(firstPageText) ||
    !/AUGUST 4,\s*2026 PRIMARY ELECTION/iu.test(firstPageText) ||
    !firstPageText.toUpperCase().includes(partyHeading)
  ) {
    return invalid;
  }

  let asOf: string | null = null;
  for (const line of firstPageLines) {
    const d = parseUsDate(lineText(line));
    if (d && d >= '2026-08-04' && d <= day) {
      asOf = d;
      break;
    }
  }

  // Locate column header x-positions so ADDRESS / CITY / STATE / ZIP are never read.
  let pctX = -1;
  let wiX = -1;
  let nameX = -1;
  let addrX = -1;
  let electedX = -1;
  let headerY = -1;
  for (const line of firstPageLines) {
    const text = lineText(line);
    if (/\bJURISDICTION\b/u.test(text) && /\bNAME\b/u.test(text) && /\bADDRESS\b/u.test(text)) {
      headerY = line.y;
      for (const item of line.items) {
        const w = words(item.str).toUpperCase();
        if (w === 'PCT.' || w === 'PCT') pctX = item.x;
        else if (w === 'W/I') wiX = item.x;
        else if (w === 'NAME') nameX = item.x;
        else if (w === 'ADDRESS') addrX = item.x;
        else if (w === 'ELECTED' || w === 'ELECTED/NOT') electedX = item.x;
      }
      break;
    }
  }
  if (pctX < 0 || wiX < 0 || nameX < 0 || addrX < 0 || electedX < 0) return invalid;

  const pctMin = pctX - 15;
  const pctMax = pctX + 30;
  const nameMin = wiX + 18;
  const addrCut = Math.min(addrX - 5, 468);
  const electedMin = electedX - 15;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let currentJurisdiction = '';
  let vacant = 0;

  for (const page of pages) {
    const lines = groupPdfLines(page);
    let pageHeaderY = headerY;
    for (const line of lines) {
      const t = lineText(line);
      if (/\bJURISDICTION\b/u.test(t) && /\bNAME\b/u.test(t) && /\bADDRESS\b/u.test(t)) {
        pageHeaderY = line.y;
        break;
      }
    }
    for (const line of lines) {
      if (line.y >= pageHeaderY - 4 || line.y < 65) continue;
      const jurisCell = textInRange(line, 0, Math.min(pctMin - 20, 150));
      if (jurisCell && !/^\d{1,2}\/\d{1,2}\/20\d{2}$/u.test(jurisCell)) {
        currentJurisdiction = titleCaseLabel(jurisCell);
      }
      if (!currentJurisdiction) continue;

      const pctCell = textInRange(line, pctMin, pctMax);
      const nameCell = textInRange(line, nameMin, addrCut);
      const statusCell = textInRange(line, electedMin, 10_000).toUpperCase();

      if (!nameCell) {
        if (/^\d+[A-Z]?$/iu.test(pctCell)) vacant++;
        continue;
      }
      if (statusCell !== 'E') continue;
      if (!/^[A-Z0-9-]+$/iu.test(pctCell)) continue;

      const holder = cleanPerson(nameCell);
      if (!holder) continue;
      const seat = `${currentJurisdiction} Precinct ${pctCell.toUpperCase()}`;
      const dedupKey = `${seat.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const row = makeDelegateRow({
        key,
        county: 'Wayne',
        party,
        seat,
        holder,
        sourceUrl: WAYNE_PAGE,
        bodyPage,
        quote: [partyHeading, seat, holder.full, 'Elected'].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, WAYNE_PAGE, rows, pages.length + 1, vacant);
}

// --- 3-4. St. Clair County, MI (Official 2026 Elected Precinct Delegates PDFs) ---

export function extractStClairPdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    const resolved = URL.parse(href, ST_CLAIR_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://stclaircountyclerk.org/Public/File/')) continue;
    if (
      /2026 elected precinct delegates\s*-\s*democrats/iu.test(text) ||
      /2026_elected_precinct_delegates_democrats/iu.test(resolved)
    ) {
      democratic = resolved;
    } else if (
      /2026 elected precinct delegates\s*-\s*republicans/iu.test(text) ||
      /2026_elected_precinct_delegates_republicans/iu.test(resolved)
    ) {
      republican = resolved;
    }
  }
  return democratic && republican ? { democratic, republican } : null;
}

export function parseStClairDelegatePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, party, bodyPage, day } = input;
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: ST_CLAIR_PAGE } as const;
  if (!miPartyBatch15Period(day) || !pages.length) return invalid;

  const firstLines = groupPdfLines(pages[0] ?? []);
  let firstX = -1;
  let lastX = -1;
  let addrX = -1;
  let jurisX = -1;
  let pctX = -1;
  let headerY = -1;
  for (const line of firstLines) {
    const text = lineText(line);
    if (
      /First Name/iu.test(text) &&
      /Last Name/iu.test(text) &&
      /Street Address/iu.test(text) &&
      /Jurisdiction/iu.test(text)
    ) {
      headerY = line.y;
      for (const item of line.items) {
        const w = words(item.str);
        if (/^First Name$/iu.test(w)) firstX = item.x;
        else if (/^Last Name$/iu.test(w)) lastX = item.x;
        else if (/^Street Address$/iu.test(w)) addrX = item.x;
        else if (/^Jurisdiction$/iu.test(w)) jurisX = item.x;
        else if (/^Pct$/iu.test(w)) pctX = item.x;
      }
      break;
    }
  }
  if (firstX < 0 || lastX < 0 || addrX < 0 || jurisX < 0 || pctX < 0) return invalid;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';

  for (const page of pages) {
    const lines = groupPdfLines(page);
    for (const line of lines) {
      const t = lineText(line);
      if (/First Name/iu.test(t) && /Last Name/iu.test(t) && /Jurisdiction/iu.test(t)) continue;
      if (page === pages[0] && line.y >= headerY - 2) continue;

      const firstName = textInRange(line, 0, lastX - 5);
      const lastName = textInRange(line, lastX - 5, addrX - 5);
      // Street Address & City/State/Zip between addrX - 5 and jurisX - 5 are intentionally dropped.
      const jurisdiction = textInRange(line, jurisX - 5, pctX - 5);
      const pct = textInRange(line, pctX - 5, 10_000);

      if (!firstName || !lastName || !jurisdiction || !/^[A-Z0-9-]+$/iu.test(pct)) continue;
      const holder = cleanPerson(`${firstName} ${lastName}`);
      if (!holder) continue;

      const seat = `${words(jurisdiction)} Precinct ${pct.toUpperCase()}`;
      const dedupKey = `${seat.toLowerCase()}|${personId(holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const row = makeDelegateRow({
        key,
        county: 'St. Clair',
        party,
        seat,
        holder,
        sourceUrl: ST_CLAIR_PAGE,
        bodyPage,
        quote: [`2026 Elected ${partyLabel} Precinct Delegates`, seat, holder.full].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, ST_CLAIR_PAGE, rows, pages.length + 1);
}

// --- 5-6. Montcalm County, MI (Official 2026 Elected Precinct Delegate XLSX) ---

const MONTCALM_EX_OFFICIO_RE =
  /^(?:comm\.?\s*dist|commissioner|state\s+(?:senate|house)|county\s+|congress|u\.?s\.?\s+|at[- ]?large|elevated|clerk|treasurer|sheriff|prosecut|register|drain|road|probate)/iu;

export function extractMontcalmXlsxLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    const resolved = URL.parse(href, MONTCALM_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://www.montcalm.us/DocumentCenter/View/')) continue;
    if (/elected democratic precinct delegates/iu.test(text)) {
      democratic = resolved;
    } else if (/elected republican precinct delegates/iu.test(text)) {
      republican = resolved;
    }
  }
  return democratic && republican ? { democratic, republican } : null;
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return words(value);
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if ('text' in value && typeof value.text === 'string') return words(value.text);
  if ('richText' in value && Array.isArray(value.richText)) {
    return words(value.richText.map((r) => r.text).join(''));
  }
  if ('result' in value) {
    if (typeof value.result === 'string') return words(value.result);
    if (typeof value.result === 'number') return String(value.result);
  }
  return '';
}

export async function parseMontcalmDelegateWorkbook(input: {
  readonly buffer: Buffer;
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): Promise<DirectoryRead> {
  const { buffer, party, bodyPage, day } = input;
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  const invalid = { kind: 'format', directory: key, url: MONTCALM_PAGE } as const;
  if (!miPartyBatch15Period(day)) return invalid;

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return invalid;
  }
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 2) return invalid;

  let firstCol = -1;
  let middleCol = -1;
  let lastCol = -1;
  const header = ws.getRow(1);
  header.eachCell((cell, col) => {
    const label = cellText(cell.value).toLowerCase();
    if (label === 'first name') firstCol = col;
    else if (label === 'middle' || label === 'middle name') middleCol = col;
    else if (label === 'last name') lastCol = col;
  });
  if (firstCol < 1 || lastCol < 1) return invalid;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  let currentPrecinct = '';
  let skipSection = false;

  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const precinctRaw = cellText(row.getCell(1).value);
    if (precinctRaw) {
      if (MONTCALM_EX_OFFICIO_RE.test(precinctRaw)) {
        skipSection = true;
        continue;
      }
      skipSection = false;
      currentPrecinct = titleCaseLabel(precinctRaw);
    }
    if (skipSection || !currentPrecinct) continue;

    // Address, City, State, Zip, Phone, and Email columns are intentionally never read.
    const firstName = cellText(row.getCell(firstCol).value);
    const middleName = middleCol > 0 ? cellText(row.getCell(middleCol).value) : '';
    const lastName = cellText(row.getCell(lastCol).value);
    if (!firstName || !lastName) continue;

    const fullName = words([firstName, middleName, lastName].filter(Boolean).join(' '));
    const holder = cleanPerson(fullName);
    if (!holder) continue;

    const seat = /\bPct\.?\b|\bPrecinct\b/iu.test(currentPrecinct)
      ? currentPrecinct.replace(/\bPct\.?\s*/iu, 'Precinct ')
      : `${currentPrecinct} Precinct 1`;
    const dedupKey = `${seat.toLowerCase()}|${personId(holder)}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const out = makeDelegateRow({
      key,
      county: 'Montcalm',
      party,
      seat,
      holder,
      sourceUrl: MONTCALM_PAGE,
      bodyPage,
      quote: [`2026 Elected ${partyLabel} Precinct Delegates`, seat, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(out)) rows.push(out);
  }

  return finalizeRows(key, MONTCALM_PAGE, rows, 2);
}

// --- 7-8 & 11-12. Jackson & Lenawee Counties, MI (Dominion Election Summary PDFs) ---

export function extractJacksonPdfLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    const resolved = URL.parse(href, JACKSON_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://www.mijackson.org/DocumentCenter/View/')) continue;
    if (/august 4,\s*2026 official election summary report/iu.test(text)) {
      return resolved;
    }
  }
  return null;
}

export function extractLenaweePdfLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const resolved = URL.parse(href, LENAWEE_PAGE)?.href ?? '';
    if (
      resolved.startsWith('https://www.electionlenawee.com/app/download/') &&
      /OFFICIAL_ElectionSummaryReportRPT\.pdf/iu.test(resolved)
    ) {
      return resolved;
    }
  }
  return null;
}

const DOMINION_DELEGATE_RE =
  /^Delegate to County Convention for (.+?)\s*\((DEM|REP)\)\s*\(Vote for (\d+)\)$/iu;

export function parseDominionDelegatePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly county: 'Jackson' | 'Lenawee';
  readonly key: string;
  readonly sourceUrl: string;
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, county, key, sourceUrl, party, bodyPage, day } = input;
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!miPartyBatch15Period(day) || !pages.length) return invalid;

  const firstText = groupPdfLines(pages[0] ?? [])
    .map(lineText)
    .join('\n');
  if (
    !new RegExp(
      `${county} County,? Michigan|Precincts Reported:\\s*\\d+ of \\d+ \\(100\\.00%\\)`,
      'iu',
    ).test(firstText)
  ) {
    return invalid;
  }

  let asOf: string | null = null;
  const dateM = parseUsDate(firstText);
  if (dateM && dateM >= '2026-08-04' && dateM <= day) asOf = dateM;

  const wantCode = party === 'democratic' ? 'DEM' : 'REP';
  const allLines: VisualLine[] = [];
  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      const t = lineText(line);
      if (/^Page:\s*\d+\s+of\s+\d+/iu.test(t)) continue;
      allLines.push(line);
    }
  }

  type Contest = {
    readonly seat: string;
    readonly seats: number;
    readonly candidates: CandidateTally[];
    writeIns: number;
    inTable: boolean;
    inWriteInSubtable: boolean;
    complete: boolean;
  };

  const contests: Contest[] = [];
  let active: Contest | null = null;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (!line) continue;
    const text = lineText(line);

    // Check 1-line or 2-line wrapped contest header.
    const nextLine = allLines[i + 1];
    const nextText = nextLine ? lineText(nextLine) : '';
    const joined2 = `${text} ${nextText}`;
    const m1 = DOMINION_DELEGATE_RE.exec(text);
    const m2 =
      !m1 && /^Delegate to County Convention for /iu.test(text)
        ? DOMINION_DELEGATE_RE.exec(joined2)
        : null;
    const match = m1 ?? m2;
    if (match) {
      if (m2) i++;
      if (match[2]?.toUpperCase() === wantCode) {
        active = {
          seat: words(match[1] ?? '').replace(/,\s*Precinct\s+/iu, ' Precinct '),
          seats: Number.parseInt(match[3] ?? '0', 10),
          candidates: [],
          writeIns: 0,
          inTable: false,
          inWriteInSubtable: false,
          complete: false,
        };
        contests.push(active);
      } else {
        active = null;
      }
      continue;
    }

    // Any non-delegate contest header ends the active delegate contest.
    if (
      /\((?:DEM|REP|NON)\)\s*\(Vote for \d+\)$/iu.test(text) ||
      /\(Vote for \d+\)$/iu.test(text)
    ) {
      active = null;
      continue;
    }

    if (!active) continue;

    if (/^Precincts Reported:\s*(\d+) of (\d+) \(100\.00%\)$/iu.test(text)) {
      active.complete = true;
      continue;
    }

    if (/^Candidate\b.*\bTotal\b/iu.test(text)) {
      active.inTable = true;
      active.inWriteInSubtable = false;
      continue;
    }

    if (/^Total Votes\b/iu.test(text)) {
      active.inTable = false;
      active.inWriteInSubtable = true;
      continue;
    }

    if (/^Unresolved Write-In\b/iu.test(text)) {
      const nums = text.match(/\b\d[\d,]*\b/gu);
      const lastNum = nums?.at(-1);
      if (lastNum) {
        active.writeIns = Math.max(
          active.writeIns,
          Number.parseInt(lastNum.replaceAll(',', ''), 10),
        );
      }
      continue;
    }

    if (!active.inTable) continue;

    const namePart = textInRange(line, 0, 148);
    if (!namePart || /^Boards$/iu.test(namePart)) continue;
    const totalNums = textInRange(line, 180, 10_000).match(/\b\d[\d,]*\b/gu);
    const totalStr = totalNums?.at(-1);
    if (!totalStr) continue;
    const votes = Number.parseInt(totalStr.replaceAll(',', ''), 10);

    if (/^Write-in$/iu.test(namePart)) {
      active.writeIns = Math.max(active.writeIns, votes);
      continue;
    }

    const holder = cleanPerson(namePart);
    if (!holder) continue;
    active.candidates.push({ holder, votes });
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let vacant = 0;

  for (const contest of contests) {
    if (!contest.complete) continue;
    const winners = pickDeterministicWinners(contest.candidates, contest.seats, contest.writeIns);
    if (!winners.length) {
      vacant++;
      continue;
    }
    for (const w of winners) {
      const dedupKey = `${contest.seat.toLowerCase()}|${personId(w.holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const row = makeDelegateRow({
        key,
        county,
        party,
        seat: contest.seat,
        holder: w.holder,
        sourceUrl,
        bodyPage,
        quote: [
          `Delegate to County Convention for ${contest.seat} (${wantCode}) (Vote for ${String(contest.seats)})`,
          w.holder.full,
          `${String(w.votes)} votes`,
        ].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, sourceUrl, rows, pages.length + 1, vacant);
}

// --- 9-10. Muskegon County, MI (ElectionWare Cumulative Results PDF) ---

export function extractMuskegonPdfLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const resolved = URL.parse(href, MUSKEGON_PAGE)?.href ?? '';
    if (
      resolved.startsWith('https://co.muskegon.mi.us/DocumentCenter/View/') &&
      /2026-08-04_Cumulative_Results/iu.test(resolved)
    ) {
      return resolved;
    }
  }
  return null;
}

const MUSKEGON_DELEGATE_RE =
  /^(.+?)\s+Delegate to County Convention\s*-\s*(Democratic|Republican) Party\s*-\s*Vote for not more than (\d+)$/iu;

export function parseMuskegonDelegatePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, party, bodyPage, day } = input;
  const key = party === 'democratic' ? SOURCE_IDS[8] : SOURCE_IDS[9];
  const invalid = { kind: 'format', directory: key, url: MUSKEGON_PAGE } as const;
  if (!miPartyBatch15Period(day) || !pages.length) return invalid;

  const firstText = groupPdfLines(pages[0] ?? [])
    .map(lineText)
    .join('\n');
  if (
    !/Muskegon County,\s*Michigan/iu.test(firstText) ||
    !/8\/4\/2026/u.test(firstText) ||
    !/Official Results/iu.test(firstText) ||
    !/100\.00%/u.test(firstText)
  ) {
    return invalid;
  }

  let asOf: string | null = null;
  const runMatch = /Run Date\s+(\d{2}\/\d{2}\/2026)/iu.exec(firstText);
  if (runMatch?.[1]) asOf = parseUsDate(runMatch[1]);

  const wantParty = party === 'democratic' ? 'democratic' : 'republican';

  type Contest = {
    readonly seat: string;
    readonly seats: number;
    readonly candidates: CandidateTally[];
  };
  const contests: Contest[] = [];
  let active: Contest | null = null;

  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      if (line.y > 480) continue; // page header block
      const text = lineText(line);
      const m = MUSKEGON_DELEGATE_RE.exec(text);
      if (m) {
        if (m[2]?.toLowerCase() === wantParty) {
          const seat = words(m[1] ?? '').replace(/\bPct\s+/iu, 'Precinct ');
          active = {
            seat,
            seats: Number.parseInt(m[3] ?? '0', 10),
            candidates: [],
          };
          contests.push(active);
        } else {
          active = null;
        }
        continue;
      }

      if (
        /^Cast Votes:/iu.test(text) ||
        /^Undervotes:/iu.test(text) ||
        /^Overvotes:/iu.test(text)
      ) {
        if (/^Cast Votes:/iu.test(text)) active = null;
        continue;
      }

      if (!active) continue;
      if (/^Choice\b/iu.test(text) || /^Early Voting/iu.test(text) || /^County$/iu.test(text))
        continue;

      const namePart = textInRange(line, 0, 175);
      if (!namePart) continue;
      // Total votes column is near x >= 590, just left of the final percentage.
      const totalBand = textInRange(line, 580, 10_000);
      const voteMatch = /\b(\d[\d,]*)\s+\d+\.\d+%/u.exec(totalBand);
      if (!voteMatch?.[1]) continue;
      const votes = Number.parseInt(voteMatch[1].replaceAll(',', ''), 10);

      const holder = cleanPerson(namePart);
      if (!holder) continue;
      active.candidates.push({ holder, votes });
    }
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let vacant = 0;

  for (const contest of contests) {
    const winners = pickDeterministicWinners(contest.candidates, contest.seats, 0);
    if (!winners.length) {
      vacant++;
      continue;
    }
    for (const w of winners) {
      const dedupKey = `${contest.seat.toLowerCase()}|${personId(w.holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const row = makeDelegateRow({
        key,
        county: 'Muskegon',
        party,
        seat: contest.seat,
        holder: w.holder,
        sourceUrl: MUSKEGON_PAGE,
        bodyPage,
        quote: [
          `${contest.seat} Delegate to County Convention - ${party === 'democratic' ? 'Democratic' : 'Republican'} Party`,
          w.holder.full,
          `${String(w.votes)} votes`,
        ].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, MUSKEGON_PAGE, rows, pages.length + 1, vacant);
}

// --- Network Fetch Helpers & Readers ---

async function fetchStreamBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  allowRedirectHost?: string,
): Promise<{ readonly bytes: Buffer; readonly finalUrl: string } | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const host = new URL(url).hostname;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MI',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (to) => {
        const target = URL.parse(to);
        return (
          target !== null &&
          target.protocol === 'https:' &&
          (target.hostname === host ||
            (allowRedirectHost !== undefined && target.hostname === allowRedirectHost))
        );
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return { bytes: Buffer.concat(parts), finalUrl: result.finalUrl };
}

async function fetchHtml(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead> {
  const res = await fetchStreamBytes(ctx, directory, url, MAX_HTML_BYTES);
  if ('kind' in res) return res;
  return new TextDecoder().decode(res.bytes);
}

async function fetchPdfPages(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  const res = await fetchStreamBytes(ctx, directory, url, MAX_DOC_BYTES);
  if ('kind' in res) return res;
  try {
    const pages = await pdfItems(new Uint8Array(res.bytes));
    return { pages, finalUrl: res.finalUrl };
  } catch {
    return { kind: 'format', directory, url };
  }
}

async function readWayneParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const html = await fetchHtml(ctx, key, WAYNE_PAGE);
  if (typeof html !== 'string') return html;
  const links = extractWaynePdfLinks(html);
  if (!links) return { kind: 'format', directory: key, url: WAYNE_PAGE };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseWayneDelegatePages({
    pages: pdf.pages,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

async function readStClairParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const html = await fetchHtml(ctx, key, ST_CLAIR_PAGE);
  if (typeof html !== 'string') return html;
  const links = extractStClairPdfLinks(html);
  if (!links) return { kind: 'format', directory: key, url: ST_CLAIR_PAGE };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseStClairDelegatePages({
    pages: pdf.pages,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

async function readMontcalmParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  const html = await fetchHtml(ctx, key, MONTCALM_PAGE);
  if (typeof html !== 'string') return html;
  const links = extractMontcalmXlsxLinks(html);
  if (!links) return { kind: 'format', directory: key, url: MONTCALM_PAGE };
  const docUrl = party === 'democratic' ? links.democratic : links.republican;
  const doc = await fetchStreamBytes(ctx, key, docUrl, MAX_DOC_BYTES);
  if ('kind' in doc) return doc;
  return parseMontcalmDelegateWorkbook({
    buffer: doc.bytes,
    party,
    bodyPage: doc.finalUrl,
    day: ctx.today,
  });
}

async function readJacksonParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[6] : SOURCE_IDS[7];
  const html = await fetchHtml(ctx, key, JACKSON_PAGE);
  if (typeof html !== 'string') return html;
  const pdfUrl = extractJacksonPdfLink(html);
  if (!pdfUrl) return { kind: 'format', directory: key, url: JACKSON_PAGE };
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseDominionDelegatePages({
    pages: pdf.pages,
    county: 'Jackson',
    key,
    sourceUrl: JACKSON_PAGE,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

async function readMuskegonParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[8] : SOURCE_IDS[9];
  const html = await fetchHtml(ctx, key, MUSKEGON_PAGE);
  if (typeof html !== 'string') return html;
  const pdfUrl = extractMuskegonPdfLink(html);
  if (!pdfUrl) return { kind: 'format', directory: key, url: MUSKEGON_PAGE };
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseMuskegonDelegatePages({
    pages: pdf.pages,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

async function readLenaweeParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[10] : SOURCE_IDS[11];
  const html = await fetchHtml(ctx, key, LENAWEE_PAGE);
  if (typeof html !== 'string') return html;
  const pdfUrl = extractLenaweePdfLink(html);
  if (!pdfUrl) return { kind: 'format', directory: key, url: LENAWEE_PAGE };
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseDominionDelegatePages({
    pages: pdf.pages,
    county: 'Lenawee',
    key,
    sourceUrl: LENAWEE_PAGE,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

export function readMiWayneDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readWayneParty(ctx, 'democratic');
}
export function readMiWayneRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readWayneParty(ctx, 'republican');
}
export function readMiStClairDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readStClairParty(ctx, 'democratic');
}
export function readMiStClairRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readStClairParty(ctx, 'republican');
}
export function readMiMontcalmDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readMontcalmParty(ctx, 'democratic');
}
export function readMiMontcalmRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readMontcalmParty(ctx, 'republican');
}
export function readMiJacksonDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readJacksonParty(ctx, 'democratic');
}
export function readMiJacksonRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readJacksonParty(ctx, 'republican');
}
export function readMiMuskegonDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readMuskegonParty(ctx, 'democratic');
}
export function readMiMuskegonRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readMuskegonParty(ctx, 'republican');
}
export function readMiLenaweeDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readLenaweeParty(ctx, 'democratic');
}
export function readMiLenaweeRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readLenaweeParty(ctx, 'republican');
}
