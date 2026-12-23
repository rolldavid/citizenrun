// Sitting New Jersey county and municipal party committee rosters:
// 1-2. Morris County Clerk official Democratic & Republican County Committee PDFs (N.J.S.A. 19:5-3)
// 3-4. Atlantic County Clerk official 2026 Democratic & Republican County Committee XLSX (N.J.S.A. 19:5-3)
// 5. Hunterdon County Democratic Committee Municipal Chairs & Vice Chairs (names only)
// Drops all voter IDs, residential/mailing addresses, genders, and email columns at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import ExcelJS from 'exceljs';
import { extractText } from 'unpdf';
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

export const SOURCE_IDS = [
  'nj-morris-democratic-committee',
  'nj-morris-republican-committee',
  'nj-atlantic-democratic-committee',
  'nj-atlantic-republican-committee',
  'nj-hunterdon-democratic-municipal-chairs',
] as const;

const MORRIS_INDEX_URL =
  'https://www.morriscountyclerk.org/Elections/Elected-Officials-County-Committee';
const MORRIS_ORIGIN = 'https://www.morriscountyclerk.org';
const ATLANTIC_INDEX_URL = 'https://www.atlanticcountyclerk.org/atlantic-county-committee-list/';
const ATLANTIC_PREFIX = 'https://www.atlanticcountyclerk.org/wp-content/uploads/';
const HUNTERDON_URL = 'https://hcdems.org/our-team/municipal-chairs/';
const SEP = ' … ';

export const NJ_MORRIS_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Morris County Democratic County Committee',
  publisher: 'Morris County Clerk',
  url: MORRIS_INDEX_URL,
  hosts: ['www.morriscountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Official Morris County Clerk PDF of sitting Democratic County Committee members by municipality-ward-district. Reads only name, election district, selection (elected/appointed), and report date; drops ID, gender, and address columns at parse time.',
};

export const NJ_MORRIS_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Morris County Republican County Committee',
  publisher: 'Morris County Clerk',
  url: MORRIS_INDEX_URL,
  hosts: ['www.morriscountyclerk.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Official Morris County Clerk PDF of sitting Republican County Committee members by municipality-ward-district. Reads only name, election district, selection (elected/appointed), and report date; drops ID, gender, and address columns at parse time.',
};

export const NJ_ATLANTIC_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NJ',
  name: 'Atlantic County Democratic County Committee (2026)',
  publisher: 'Atlantic County Clerk',
  url: ATLANTIC_INDEX_URL,
  hosts: ['www.atlanticcountyclerk.org'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.atlanticcountyclerk.org/privacy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Official Atlantic County Clerk 2026 Excel roster (Democrat sheet) of sitting County Committee members by municipality. Reads only municipality and name columns; drops street address, city/ZIP, and email columns at parse time.',
};

export const NJ_ATLANTIC_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'NJ',
  name: 'Atlantic County Republican County Committee (2026)',
  publisher: 'Atlantic County Clerk',
  url: ATLANTIC_INDEX_URL,
  hosts: ['www.atlanticcountyclerk.org'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.atlanticcountyclerk.org/privacy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Official Atlantic County Clerk 2026 Excel roster (Republican sheet) of sitting County Committee members by municipality. Reads only municipality and name columns; drops street address, city/ZIP, and email columns at parse time.',
};

export const NJ_HUNTERDON_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'NJ',
  name: 'Municipal Chairs & Vice Chairs | Hunterdon County Democrats',
  publisher: 'Hunterdon County Democratic Committee',
  url: HUNTERDON_URL,
  hosts: ['hcdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Hunterdon County Democratic Committee municipal chairs and vice chairs across all 26 municipalities. Page publishes names only with zero personal contact fields.',
};

export const NJ_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  NJ_MORRIS_DEMOCRATIC_COMMITTEE,
  NJ_MORRIS_REPUBLICAN_COMMITTEE,
  NJ_ATLANTIC_DEMOCRATIC_COMMITTEE,
  NJ_ATLANTIC_REPUBLICAN_COMMITTEE,
  NJ_HUNTERDON_DEMOCRATIC_CHAIRS,
] as const;

// All 39 municipalities in Morris County, NJ, sorted longest-first for unambiguous suffix match.
const MORRIS_MUNICIPALITIES: readonly string[] = [
  'Parsippany-Troy Hills Township',
  'Mount Arlington Borough',
  'Victory Gardens Borough',
  'Mountain Lakes Borough',
  'East Hanover Township',
  'Florham Park Borough',
  'Morris Plains Borough',
  'Lincoln Park Borough',
  'Mount Olive Township',
  'Washington Township',
  'Pequannock Township',
  'Jefferson Township',
  'Long Hill Township',
  'Mine Hill Township',
  'Montville Township',
  'Morristown Town',
  'Randolph Township',
  'Rockaway Township',
  'Boonton Township',
  'Chatham Township',
  'Chester Township',
  'Denville Township',
  'Hanover Township',
  'Harding Township',
  'Kinnelon Borough',
  'Mendham Township',
  'Riverdale Borough',
  'Rockaway Borough',
  'Roxbury Township',
  'Chatham Borough',
  'Chester Borough',
  'Madison Borough',
  'Mendham Borough',
  'Morris Township',
  'Netcong Borough',
  'Wharton Borough',
  'Butler Borough',
  'Boonton Town',
  'Dover Town',
];

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|candidate)\b/iu;

export function njBatch2Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-06-01' && day < '2028-07-01';
}

function hasUnexpectedTerms(html: string): boolean {
  const $ = load(html);
  return $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
}

function cleanName(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || cleaned.includes('/') || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function flipLastFirst(raw: string): string | null {
  const cleaned = words(raw);
  const comma = cleaned.indexOf(',');
  if (comma <= 0 || cleaned.indexOf(',', comma + 1) !== -1) return null;
  const last = words(cleaned.slice(0, comma));
  const rest = words(cleaned.slice(comma + 1));
  if (!last || !rest) return null;
  const suffixMatch = /\b(JR\.?|SR\.?|II|III|IV|V)$/iu.exec(rest);
  if (suffixMatch?.[1]) {
    const firstPart = words(rest.slice(0, suffixMatch.index));
    if (!firstPart) return null;
    return words(firstPart + ' ' + last + ' ' + suffixMatch[1]);
  }
  return words(rest + ' ' + last);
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

function matchMorrisDistrict(segment: string): string | null {
  const norm = words(segment)
    .replace(/Parsippany-\s+Troy Hills/giu, 'Parsippany-Troy Hills')
    .replace(/\s*-\s*/gu, '-');
  const codeMatch = /-(\d{2}-\d{2})$/u.exec(norm);
  if (!codeMatch?.[1]) return null;
  const prefix = norm.slice(0, codeMatch.index).trim();
  for (const muni of MORRIS_MUNICIPALITIES) {
    if (prefix.toLowerCase().endsWith(muni.toLowerCase())) {
      return muni + '-' + codeMatch[1];
    }
  }
  return null;
}

function parseMorrisHeaderDate(text: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\s+County Committee\b/u.exec(text);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

export function extractMorrisPdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    if (!/\.pdf$/iu.test(href)) continue;
    const resolved = URL.parse(href, MORRIS_ORIGIN)?.href ?? '';
    if (!resolved.startsWith(MORRIS_ORIGIN + '/files/')) continue;
    if (
      /democratic county committee/iu.test(text) &&
      /democratic-county-committee/iu.test(resolved)
    ) {
      democratic = resolved;
    } else if (
      /republican county committee/iu.test(text) &&
      /republican-county-committee/iu.test(resolved)
    ) {
      republican = resolved;
    }
  }
  return democratic && republican ? { democratic, republican } : null;
}

export function parseMorrisCommitteeText(input: {
  readonly fullText: string;
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly today: string;
}): DirectoryRead {
  const { fullText, party, bodyPage, today } = input;
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const partyCode = party === 'democratic' ? 'DEM' : 'REP';
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const unitName = `Morris County ${partyLabel} Party`;
  const invalid = { kind: 'format', directory: key, url: MORRIS_INDEX_URL } as const;
  if (!njBatch2Period(today)) return invalid;

  const asOf = parseMorrisHeaderDate(fullText);
  if (!asOf || asOf > today) return invalid;
  if (!new RegExp(`Party:\\s*${partyLabel}`, 'iu').test(fullText)) return invalid;

  const re =
    /\b[A-Z]\d{10}\s+([A-Z][A-Z,'’.\- \n]+?)\s+A\s+[MFNU]\b([\s\S]{0,450}?)\b(ELECTED|APPOINTED)\s+(DEM|REP)\s+CC\b/gu;

  const parsed: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly selection: 'elected' | 'appointed';
  }[] = [];
  let unread = 0;

  for (const m of fullText.matchAll(re)) {
    if (m[4] !== partyCode) continue;
    const rawName = m[1] ?? '';
    const middle = m[2] ?? '';
    const selRaw = m[3] ?? '';
    const seat = matchMorrisDistrict(middle);
    const flipped = flipLastFirst(rawName);
    const holder = flipped ? cleanName(flipped) : null;
    if (!seat || !holder) {
      unread++;
      continue;
    }
    parsed.push({
      seat,
      holder,
      selection: selRaw === 'APPOINTED' ? 'appointed' : 'elected',
    });
  }

  const seenKeys = new Map<string, number>();
  for (const item of parsed) {
    const k = item.seat + ':' + personId(item.holder);
    seenKeys.set(k, (seenKeys.get(k) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const k = item.seat + ':' + personId(item.holder);
    if (seenKeys.get(k) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: { state: 'NJ', kind: null, name: unitName, county: 'Morris County' },
      officeTitle: `County Committee Member, ${item.seat}`,
      seat: item.seat,
      holder: item.holder,
      party,
      selection: item.selection,
      sourceUrl: MORRIS_INDEX_URL,
      bodyPage,
      asOf,
      quote: [
        'Morris County Clerk',
        `${partyLabel} County Committee`,
        asOf,
        item.seat,
        item.selection.toUpperCase(),
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function extractAtlanticXlsxLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    if (!/Atlantic-County-Committee-2026-List\.xlsx$/iu.test(href)) continue;
    const resolved = URL.parse(href, ATLANTIC_INDEX_URL)?.href ?? '';
    if (resolved.startsWith(ATLANTIC_PREFIX)) return resolved;
  }
  return null;
}

export async function parseAtlanticCommitteeXlsx(input: {
  readonly bytes: Uint8Array;
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly today: string;
}): Promise<DirectoryRead> {
  const { bytes, party, bodyPage, today } = input;
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const sheetName = party === 'democratic' ? 'Democrat' : 'Republican';
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const unitName = `Atlantic County ${partyLabel} Party`;
  const invalid = { kind: 'format', directory: key, url: ATLANTIC_INDEX_URL } as const;
  if (!njBatch2Period(today)) return invalid;

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(new Uint8Array(bytes).buffer);
  } catch {
    return invalid;
  }
  const ws = wb.getWorksheet(sheetName);
  if (!ws) return invalid;

  const titleCell = words(ws.getRow(1).getCell(1).text);
  if (!titleCell.toLowerCase().includes('atlantic county')) return invalid;

  let currentMuni: string | null = null;
  const parsed: { readonly muni: string; readonly holder: HolderName }[] = [];
  let unread = 0;

  ws.eachRow((row, rowNum) => {
    if (rowNum <= 1) return;
    const colA = words(row.getCell(1).text);
    const colB = words(row.getCell(2).text);
    if (colA && !colB) {
      if (!/^(?:Male|Female|Total|District|Ward|Street|Address)$/iu.test(colA)) {
        currentMuni = colA;
      }
      return;
    }
    if (!colB || !currentMuni) return;
    const holder = cleanName(colB);
    if (!holder) {
      unread++;
      return;
    }
    parsed.push({ muni: currentMuni, holder });
  });

  const seenKeys = new Map<string, number>();
  for (const item of parsed) {
    const k = item.muni.toLowerCase() + ':' + personId(item.holder);
    seenKeys.set(k, (seenKeys.get(k) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const k = item.muni.toLowerCase() + ':' + personId(item.holder);
    if (seenKeys.get(k) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: { state: 'NJ', kind: null, name: unitName, county: 'Atlantic County' },
      officeTitle: `County Committee Member, ${item.muni}`,
      seat: item.muni,
      holder: item.holder,
      party,
      sourceUrl: ATLANTIC_INDEX_URL,
      bodyPage,
      quote: [
        'Atlantic County Clerk',
        `Atlantic County ${partyLabel} County Committee`,
        item.muni,
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseHunterdonDemocraticChairs(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: HUNTERDON_URL } as const;
  if (!njBatch2Period(today)) return invalid;
  if (hasUnexpectedTerms(html)) {
    return { kind: 'refused', directory: key, url: HUNTERDON_URL, status: 200 };
  }
  const $ = load(html);
  const title = words($('title').text());
  if (!/Municipal Chairs/iu.test(title) || !/Hunterdon/iu.test(title)) return invalid;

  const table = $('table')
    .toArray()
    .find((t) => {
      const hdr = $(t)
        .find('tr')
        .first()
        .find('th,td')
        .toArray()
        .map((c) => words($(c).text()))
        .join('|');
      return hdr === 'Municipality|Chair|Vice Chair';
    });
  if (!table) return invalid;

  const trs = $(table).find('tr').toArray().slice(1);
  if (trs.length < 15 || trs.length > 35) return invalid;

  const parsed: {
    readonly muni: string;
    readonly role: 'Municipal Chair' | 'Municipal Vice Chair';
    readonly holder: HolderName;
  }[] = [];
  let unread = 0;

  for (const tr of trs) {
    const cells = $(tr)
      .find('td,th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length !== 3) {
      unread++;
      continue;
    }
    const [muni, chairRaw, viceRaw] = cells;
    if (!muni) {
      unread++;
      continue;
    }
    const entries: readonly [string | undefined, 'Municipal Chair' | 'Municipal Vice Chair'][] = [
      [chairRaw, 'Municipal Chair'],
      [viceRaw, 'Municipal Vice Chair'],
    ];
    for (const [raw, role] of entries) {
      if (!raw || /^vacant$/iu.test(raw)) continue;
      const holder = cleanName(raw);
      if (!holder) {
        unread++;
        continue;
      }
      parsed.push({ muni, role, holder });
    }
  }

  const seen = new Map<string, number>();
  for (const p of parsed) {
    const k = p.muni.toLowerCase() + ':' + p.role + ':' + personId(p.holder);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const p of parsed) {
    const k = p.muni.toLowerCase() + ':' + p.role + ':' + personId(p.holder);
    if (seen.get(k) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NJ',
        kind: null,
        name: 'Hunterdon County Democratic Party',
        county: 'Hunterdon County',
      },
      officeTitle: `${p.role}, ${p.muni}`,
      seat: `${p.muni} (${p.role})`,
      holder: p.holder,
      party: 'democratic',
      sourceUrl: HUNTERDON_URL,
      quote: ['Hunterdon County Democrats', p.muni, p.role, p.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Uint8Array | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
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
  if (result.status !== 200 || result.aborted || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readMorrisCommittee(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  if (!njBatch2Period(ctx.today))
    return { kind: 'not_found', directory: key, url: MORRIS_INDEX_URL };
  const indexBytes = await fetchBytes(ctx, key, MORRIS_INDEX_URL, 500_000);
  if (!(indexBytes instanceof Uint8Array)) return indexBytes;
  const indexHtml = new TextDecoder('utf-8').decode(indexBytes);
  if (hasUnexpectedTerms(indexHtml)) {
    return { kind: 'refused', directory: key, url: MORRIS_INDEX_URL, status: 200 };
  }
  const links = extractMorrisPdfLinks(indexHtml);
  if (!links) return { kind: 'format', directory: key, url: MORRIS_INDEX_URL };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdfBytes = await fetchBytes(ctx, key, pdfUrl, 2_000_000);
  if (!(pdfBytes instanceof Uint8Array)) return pdfBytes;
  try {
    const { text } = await extractText(new Uint8Array(pdfBytes), { mergePages: false });
    return parseMorrisCommitteeText({
      fullText: text.join('\n'),
      party,
      bodyPage: pdfUrl,
      today: ctx.today,
    });
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
}

export function readMorrisDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readMorrisCommittee(ctx, 'democratic');
}

export function readMorrisRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readMorrisCommittee(ctx, 'republican');
}

async function readAtlanticCommittee(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  if (!njBatch2Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ATLANTIC_INDEX_URL };
  }
  const indexBytes = await fetchBytes(ctx, key, ATLANTIC_INDEX_URL, 500_000);
  if (!(indexBytes instanceof Uint8Array)) return indexBytes;
  const indexHtml = new TextDecoder('utf-8').decode(indexBytes);
  if (hasUnexpectedTerms(indexHtml)) {
    return { kind: 'refused', directory: key, url: ATLANTIC_INDEX_URL, status: 200 };
  }
  const xlsxUrl = extractAtlanticXlsxLink(indexHtml);
  if (!xlsxUrl) return { kind: 'format', directory: key, url: ATLANTIC_INDEX_URL };
  const xlsxBytes = await fetchBytes(ctx, key, xlsxUrl, 1_000_000);
  if (!(xlsxBytes instanceof Uint8Array)) return xlsxBytes;
  return parseAtlanticCommitteeXlsx({
    bytes: xlsxBytes,
    party,
    bodyPage: xlsxUrl,
    today: ctx.today,
  });
}

export function readAtlanticDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readAtlanticCommittee(ctx, 'democratic');
}

export function readAtlanticRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readAtlanticCommittee(ctx, 'republican');
}

export async function readHunterdonDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  if (!njBatch2Period(ctx.today)) return { kind: 'not_found', directory: key, url: HUNTERDON_URL };
  const bytes = await fetchBytes(ctx, key, HUNTERDON_URL, 500_000);
  if (!(bytes instanceof Uint8Array)) return bytes;
  return parseHunterdonDemocraticChairs(new TextDecoder('utf-8').decode(bytes), ctx.today);
}
