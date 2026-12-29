// LaSalle County, Illinois 37-township officials reader with County Highway Department (2026)
// township highway commissioner corroboration.
//
// Reads the LaSalle County Clerk township index (`https://www.lasallecountyil.gov/305/Townships-Officials`),
// follows its 37 same-host township links (`/306/...` through `/366/...`), parses each township
// table (`Office` + `Last, First` name), strips all street addresses, town/ZIP lines, and phone
// numbers at parse time, and cross-checks highway commissioners against the LaSalle County
// Highway Department (2026) roster (`https://lasallecountyhighway.org/township-map-and-commissioners/`).
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import { IL_TOWNSHIP_MAX_HOLDERS, IL_TOWNSHIP_MAX_TRUSTEES } from './il-county-books.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['il-lasalle-townships', 'il-lasalle-highway-map'] as const;

export const IL_LASALLE_TOWNSHIPS_INDEX_URL =
  'https://www.lasallecountyil.gov/305/Townships-Officials';
export const IL_LASALLE_HIGHWAY_MAP_URL =
  'https://lasallecountyhighway.org/township-map-and-commissioners/';

export const IL_LASALLE_TOWNSHIPS = {
  key: SOURCE_IDS[0],
  county: 'LaSalle',
  fips: '17099',
  url: IL_LASALLE_TOWNSHIPS_INDEX_URL,
  highwayMapUrl: IL_LASALLE_HIGHWAY_MAP_URL,
} as const;

const EXPECTED_TOWNSHIP_COUNT = 37;
const TOWNSHIP_PATH_ID_MIN = 306;
const TOWNSHIP_PATH_ID_MAX = 366;

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|no\s+candidate|pending|-+|—+|\s*)$/iu;
const SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;
const SIDE_MENU_SKIP_RE =
  /\b(?:county\s+(?:board|clerk|treasurer|coroner|sheriff|auditor|recorder|assessor|highway|officials)|townships?\s*[-–—]?\s*officials|election|voter|home|departments?|government|contact\s+us|directory|calendar|agendas?|minutes)\b/iu;

export type LaSalleTownshipLink = {
  readonly township: string;
  readonly url: string;
  readonly pageId: number;
};

export type LaSalleCorroborationSummary = {
  readonly rows: readonly DirectoryRow[];
  readonly agreedHighwayCommissioners: number;
  readonly spellingVariantMatches: number;
  readonly filledFromHighwayMap: number;
  readonly conflictingTownships: readonly string[];
  readonly corroboratedBy2026HighwayMap: boolean;
};

function normalizeTownshipName(raw: string): string {
  const cleaned = words(
    raw
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\b(?:township|twp\.?)\s*(?:officials|officers)?\s*$/iu, '')
      .replace(/^township\s+of\s+/iu, '')
      .replace(/[,:;]+$/u, ''),
  );
  if (cleaned === '') return '';
  return cleaned === cleaned.toUpperCase() && /[A-Z]{2}/u.test(cleaned)
    ? normalizeCase(cleaned)
    : cleaned;
}

function normalizeTownshipKey(raw: string): string {
  return normalizeTownshipName(raw)
    .toLowerCase()
    .replace(/['’.-]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Flips a LaSalle table name from `Last, First` (including `Jr., Last, First`,
 * `Last, Jr., First`, and `Last, First, Jr.`) into `First Last [Suffix]`.
 * Returns null for vacant, blank, or non-person entries.
 */
export function flipLaSalleLastFirstName(raw: string): HolderName | null {
  const text = words(
    raw
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/iu, '')
      .replace(/\s*[-–—]\s*(?:appointed|appt\.?|acting|interim)\s*$/iu, ''),
  );
  if (text === '' || VACANT_RE.test(text)) return null;
  if (/\d{3}[-.)\s]\d{3}|@|https?:\/\/|p\.?o\.?\s*box|\b\d{5}\b/iu.test(text)) return null;

  let flipped = text;
  if (text.includes(',')) {
    const rawParts = text
      .split(',')
      .map((p) => words(p))
      .filter((p) => p !== '');
    if (rawParts.length === 2) {
      const [firstPart = '', secondPart = ''] = rawParts;
      if (SUFFIX_RE.test(secondPart)) {
        // Already `First Last, Jr.`
        flipped = `${firstPart} ${secondPart}`;
      } else {
        // Standard `Last, First [Middle] [Suffix]` or `Last Jr., First`
        const lastTokens = firstPart.split(' ');
        let suffix: string | null = null;
        if (lastTokens.length >= 2 && SUFFIX_RE.test(lastTokens[lastTokens.length - 1] ?? '')) {
          suffix = lastTokens.pop() ?? null;
        }
        const last = lastTokens.join(' ');
        flipped = suffix ? `${secondPart} ${last} ${suffix}` : `${secondPart} ${last}`;
      }
    } else if (rawParts.length === 3) {
      const [p0 = '', p1 = '', p2 = ''] = rawParts;
      if (SUFFIX_RE.test(p0)) {
        // `Jr., Last, First`
        flipped = `${p2} ${p1} ${p0}`;
      } else if (SUFFIX_RE.test(p1)) {
        // `Last, Jr., First`
        flipped = `${p2} ${p0} ${p1}`;
      } else if (SUFFIX_RE.test(p2)) {
        // `Last, First, Jr.`
        flipped = `${p1} ${p0} ${p2}`;
      } else {
        flipped = `${p1} ${p0}`;
      }
    }
  }

  flipped = words(flipped);
  if (flipped === flipped.toUpperCase() && /[A-Z]{2}/u.test(flipped)) {
    flipped = normalizeCase(flipped);
  }
  const holder = cleanHolder(flipped) ?? holderName(flipped);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (VACANT_RE.test(holder.full)) return null;
  return holder;
}

/**
 * Extracts the 37 same-host township page links (`/306/...` through `/366/...`) from the
 * LaSalle County Clerk Townships Officials index HTML while ignoring side-menu county links.
 */
export function parseIlLaSalleTownshipIndexHtml(
  html: string,
  baseUrl: string = IL_LASALLE_TOWNSHIPS_INDEX_URL,
): readonly LaSalleTownshipLink[] {
  const base = URL.parse(baseUrl);
  if (base === null) return [];
  const $ = load(html);
  // Remove side navigation, header, and footer menus that carry county-level links.
  $('nav, header, footer, aside, .sideNav, .sidebar, #moduleSideNav, script, style').remove();

  const seenUrls = new Set<string>();
  const seenTowns = new Set<string>();
  const links: LaSalleTownshipLink[] = [];

  const root = $('main, #page, .fr-view, #moduleContent, body').first();
  root.find('a[href]').each((_idx, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || /^mailto:|^tel:|^javascript:/iu.test(href)) return;
    const resolved = URL.parse(href, base);
    if (resolved === null || resolved.hostname.toLowerCase() !== base.hostname.toLowerCase()) {
      return;
    }
    if (resolved.protocol !== 'https:') return;

    const idMatch = /^\/(\d{3})\/([A-Za-z0-9_-]+)\/?$/u.exec(resolved.pathname);
    if (!idMatch?.[1] || !idMatch[2]) return;
    const pageId = Number(idMatch[1]);
    if (pageId < TOWNSHIP_PATH_ID_MIN || pageId > TOWNSHIP_PATH_ID_MAX) return;

    const rawLabel = words($(el).text()) || idMatch[2].replace(/[-_]+/gu, ' ');
    if (SIDE_MENU_SKIP_RE.test(rawLabel)) return;

    const township = normalizeTownshipName(rawLabel);
    const key = normalizeTownshipKey(township);
    if (township === '' || key === '' || seenTowns.has(key) || seenUrls.has(resolved.href)) {
      return;
    }
    seenTowns.add(key);
    seenUrls.add(resolved.href);
    links.push({ township, url: resolved.href, pageId });
  });

  return links.sort((a, b) => a.pageId - b.pageId);
}

type ClassifiedLaSalleOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
};

function classifyLaSalleOffice(rawOffice: string): ClassifiedLaSalleOffice | null {
  const text = words(rawOffice);
  if (text === '') return null;
  if (/\b(?:deputy|appointed|collector|cemetery|library|county|committee)\b/iu.test(text)) {
    return null;
  }
  if (/\bsupervisor\b/iu.test(text)) {
    return { officeTitle: 'Supervisor', bodyName: null };
  }
  if (/\bclerk\b/iu.test(text)) {
    return { officeTitle: 'Clerk', bodyName: null };
  }
  if (/\bassessor\b/iu.test(text)) {
    return { officeTitle: 'Assessor', bodyName: null };
  }
  if (/\b(?:highway|road(?:\s+district)?)\s+comm/iu.test(text)) {
    return { officeTitle: 'Highway Commissioner', bodyName: null };
  }
  if (/\btrustees?\b/iu.test(text)) {
    return { officeTitle: 'Trustee', bodyName: 'Board of Trustees' };
  }
  return null;
}

/**
 * Parses one LaSalle County township HTML page table (`Office` col 1, `Name` col 2 in
 * `Last, First` format). Strips all street, town, ZIP, and phone columns at parse time and
 * ignores side-menu county links and blank/unfilled rows.
 */
export function parseIlLaSalleTownshipPageHtml(
  html: string,
  townshipName: string,
  sourceUrl: string,
  readOn: string,
  options: { readonly asOf?: string | null; readonly termEnd?: string | null } = {},
): { readonly rows: readonly DirectoryRow[]; readonly blankSeats: number } {
  const township = normalizeTownshipName(townshipName);
  if (township === '') return { rows: [], blankSeats: 0 };

  const $ = load(html);
  $('nav, header, footer, aside, .sideNav, .sidebar, #moduleSideNav, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  let trusteeCount = 0;
  let blankSeats = 0;

  const tables = $('main table, #page table, .fr-view table, #moduleContent table, table');
  const targetTable = tables.first();
  if (targetTable.length === 0) return { rows: [], blankSeats: 0 };

  targetTable.find('tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((cell) => words($(cell).text()));
    if (cells.length < 2) return;

    const rawOffice = cells[0] ?? '';
    const rawName = cells[1] ?? '';
    if (/^(?:office|position|title)$/iu.test(rawOffice) && /^(?:name|official)$/iu.test(rawName)) {
      return;
    }

    const classified = classifyLaSalleOffice(rawOffice);
    if (classified === null) return;

    if (rawName === '' || VACANT_RE.test(rawName)) {
      blankSeats += 1;
      return;
    }

    const holder = flipLaSalleLastFirstName(rawName);
    if (holder === null) {
      blankSeats += 1;
      return;
    }

    if (classified.officeTitle === 'Trustee') {
      if (trusteeCount >= IL_TOWNSHIP_MAX_TRUSTEES) return;
      trusteeCount += 1;
    }

    const dedupeKey = `${classified.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) return;
    if (rows.length >= IL_TOWNSHIP_MAX_HOLDERS) return;

    const termEnd = options.termEnd ?? '2029';
    const row = directoryRow({
      directory: IL_LASALLE_TOWNSHIPS.key,
      unit: {
        state: 'IL',
        name: township,
        kind: 'township',
        county: IL_LASALLE_TOWNSHIPS.county,
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      holder,
      selection: 'elected',
      termEnd,
      asOf: options.asOf ?? null,
      sourceUrl,
      quote: words(`${township} Township | ${classified.officeTitle} | ${holder.full}`),
      readOn,
    });
    if (rowCarriesContact(row)) return;
    seenKeys.add(dedupeKey);
    rows.push(row);
  });

  return { rows, blankSeats };
}

/**
 * Parses the LaSalle County Highway Department (2026) township highway commissioner roster
 * (`https://lasallecountyhighway.org/township-map-and-commissioners/`), keeping only township
 * and highway commissioner name while stripping street addresses and phone numbers.
 */
export function parseIlLaSalleHighwayMapHtml(
  html: string,
  sourceUrl: string = IL_LASALLE_HIGHWAY_MAP_URL,
  readOn: string = '2026-12-29',
): readonly DirectoryRow[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seenTownships = new Set<string>();

  const record = (rawTownship: string, rawName: string) => {
    const township = normalizeTownshipName(rawTownship);
    const key = normalizeTownshipKey(township);
    if (township === '' || key === '' || seenTownships.has(key)) return;
    if (SIDE_MENU_SKIP_RE.test(township)) return;

    // Strip trailing street/phone fragments if glued onto the name cell.
    const nameOnly = words(
      rawName.split(/\s+\d{1,5}\s+[A-Za-z]|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}/iu)[0] ?? '',
    );
    const holder = nameOnly.includes(',')
      ? flipLaSalleLastFirstName(nameOnly)
      : (cleanHolder(nameOnly) ?? holderName(nameOnly));
    if (holder === null || holder.first === null || holder.last === null) return;
    if (VACANT_RE.test(holder.full)) return;

    const row = directoryRow({
      directory: SOURCE_IDS[1],
      unit: {
        state: 'IL',
        name: township,
        kind: 'township',
        county: IL_LASALLE_TOWNSHIPS.county,
      },
      officeTitle: 'Highway Commissioner',
      bodyName: null,
      holder,
      selection: 'elected',
      termEnd: '2029',
      asOf: '2026',
      sourceUrl,
      quote: words(
        `LaSalle County Highway Department 2026 | ${township} Township | Highway Commissioner | ${holder.full}`,
      ),
      readOn,
    });
    if (rowCarriesContact(row)) return;
    seenTownships.add(key);
    rows.push(row);
  };

  $('table').each((_ti, table) => {
    const trs = $(table).find('tr').toArray();
    let twpIdx = 0;
    let nameIdx = 1;
    let startIdx = 0;
    if (trs[0] !== undefined) {
      const headers = $(trs[0])
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()).toLowerCase());
      const tIdx = headers.findIndex((h) => /\btownship|road\s+district\b/u.test(h));
      const nIdx = headers.findIndex((h) => /\bcommissioner|name\b/u.test(h));
      if (tIdx >= 0 && nIdx >= 0) {
        twpIdx = tIdx;
        nameIdx = nIdx;
        startIdx = 1;
      }
    }
    for (const tr of trs.slice(startIdx)) {
      const cells = $(tr)
        .children('td,th')
        .toArray()
        .map((c) => words($(c).text()));
      const rawTwp = cells[twpIdx] ?? '';
      const rawName = cells[nameIdx] ?? '';
      if (rawTwp === '' || rawName === '') continue;
      if (/^(?:township|road\s+district)$/iu.test(rawTwp)) continue;
      record(rawTwp, rawName);
    }
  });

  // Fallback for block/card layout (`<Township> Township` followed by commissioner name).
  if (rows.length === 0) {
    const lines = $.root()
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const inline = /^([A-Za-z][A-Za-z .'-]{1,28})\s+Township\s*[:\-–—]\s*(.+)$/iu.exec(line);
      if (inline?.[1] && inline[2]) {
        record(inline[1], inline[2]);
        continue;
      }
      if (/^[A-Za-z][A-Za-z .'-]{1,28}\s+Township$/iu.test(line)) {
        const next = lines[i + 1] ?? '';
        if (next !== '' && !/^(?:Phone|Address|\d)/iu.test(next)) {
          record(line, next);
        }
      }
    }
  }

  return rows;
}

function normalizedNameParts(holder: HolderName): { first: string; last: string } {
  const clean = (s: string | null) =>
    (s ?? '')
      .toLowerCase()
      .replace(/[^a-z]/gu, '')
      .trim();
  return { first: clean(holder.first), last: clean(holder.last) };
}

function sameCommissionerPerson(a: HolderName, b: HolderName): 'exact' | 'variant' | 'conflict' {
  const pa = normalizedNameParts(a);
  const pb = normalizedNameParts(b);
  if (pa.last === '' || pb.last === '' || pa.last !== pb.last) return 'conflict';
  if (pa.first === pb.first) {
    return a.full.toLowerCase() === b.full.toLowerCase() ? 'exact' : 'variant';
  }
  // Allow common spelling/nickname prefix variants (`Dan`/`Daniel`, `Jim`/`James`, `Bob`/`Robert`, initial match).
  if (
    pa.first.length >= 1 &&
    pb.first.length >= 1 &&
    (pa.first.startsWith(pb.first) || pb.first.startsWith(pa.first) || pa.first[0] === pb.first[0])
  ) {
    return 'variant';
  }
  return 'conflict';
}

/**
 * Cross-checks LaSalle township page rows against the 2026 county highway map roster:
 * - Verifies agreement on shared highway commissioners (tolerating minor spelling variants),
 * - Fills any townships where the county township page left the highway commissioner blank,
 * - Marks township rows with `asOf: '2026'` when corroborated by the 2026 highway map.
 */
export function corroborateLaSalleTownshipsWithHighwayMap(
  townshipRows: readonly DirectoryRow[],
  highwayRows: readonly DirectoryRow[],
): LaSalleCorroborationSummary {
  const townHwyByKey = new Map<string, DirectoryRow>();
  for (const row of townshipRows) {
    if (row.officeTitle === 'Highway Commissioner') {
      townHwyByKey.set(normalizeTownshipKey(row.unit.name), row);
    }
  }

  let agreedHighwayCommissioners = 0;
  let spellingVariantMatches = 0;
  const filledRows: DirectoryRow[] = [];
  const conflictingTownships: string[] = [];

  for (const hwy of highwayRows) {
    if (hwy.holder === null) continue;
    const key = normalizeTownshipKey(hwy.unit.name);
    const existing = townHwyByKey.get(key);
    if (existing?.holder) {
      const cmp = sameCommissionerPerson(existing.holder, hwy.holder);
      if (cmp === 'exact') {
        agreedHighwayCommissioners += 1;
      } else if (cmp === 'variant') {
        agreedHighwayCommissioners += 1;
        spellingVariantMatches += 1;
      } else {
        conflictingTownships.push(hwy.unit.name);
      }
    } else {
      filledRows.push(hwy);
    }
  }

  const corroboratedBy2026HighwayMap =
    agreedHighwayCommissioners >= 1 && conflictingTownships.length === 0;

  const mergedTownshipRows = corroboratedBy2026HighwayMap
    ? townshipRows.map((row) => ({ ...row, asOf: row.asOf ?? '2026' }))
    : [...townshipRows];

  const allRows = [...mergedTownshipRows, ...filledRows].filter((row) => !rowCarriesContact(row));

  return {
    rows: allRows,
    agreedHighwayCommissioners,
    spellingVariantMatches,
    filledFromHighwayMap: filledRows.length,
    conflictingTownships,
    corroboratedBy2026HighwayMap,
  };
}

/**
 * Networked reader for LaSalle County's 37 township pages corroborated by the 2026 County
 * Highway Department township commissioner roster.
 */
export async function readIlLaSalleTownships(ctx: RunContext): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const directory = IL_LASALLE_TOWNSHIPS.key;

  const indexFetch = await streamTransient(ctx, IL_LASALLE_TOWNSHIPS_INDEX_URL, 'IL');
  if (indexFetch.kind !== 'ok') return readFailure(directory, indexFetch);

  const links = parseIlLaSalleTownshipIndexHtml(
    indexFetch.bytes.toString('utf8'),
    indexFetch.finalUrl,
  );
  if (links.length === 0 || links.length > EXPECTED_TOWNSHIP_COUNT + 5) {
    return { kind: 'format', directory, url: indexFetch.finalUrl };
  }

  const townshipRows: DirectoryRow[] = [];
  let documents = 1;

  for (const link of links) {
    const pageFetch = await streamTransient(ctx, link.url, 'IL');
    if (pageFetch.kind !== 'ok') return readFailure(directory, pageFetch);
    documents += 1;
    const parsed = parseIlLaSalleTownshipPageHtml(
      pageFetch.bytes.toString('utf8'),
      link.township,
      pageFetch.finalUrl,
      readOn,
    );
    townshipRows.push(...parsed.rows);
  }

  let highwayRows: readonly DirectoryRow[] = [];
  const hwyFetch = await streamTransient(ctx, IL_LASALLE_HIGHWAY_MAP_URL, 'IL');
  if (hwyFetch.kind === 'ok') {
    documents += 1;
    highwayRows = parseIlLaSalleHighwayMapHtml(
      hwyFetch.bytes.toString('utf8'),
      hwyFetch.finalUrl,
      readOn,
    );
  }

  const summary = corroborateLaSalleTownshipsWithHighwayMap(townshipRows, highwayRows);
  return finalizeDirectoryRead(
    directory,
    indexFetch.finalUrl,
    summary.rows,
    documents,
    withoutContact(summary.conflictingTownships.map((t) => `Highway conflict: ${t}`)),
  );
}
