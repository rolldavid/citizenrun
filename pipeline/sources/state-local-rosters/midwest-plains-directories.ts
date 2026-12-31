// Parsers for the additional Kansas, South Dakota, and North Dakota county directories
// (including Franklin County KS multi-page city officials) dispatched from
// `plains-county-directories.ts` (`shape: 'plains_county_book'`).
//
// Every parser strips street addresses, PO boxes, phone numbers, and emails at parse time and
// returns `CandidatePlainsRow[]` so all rows pass through `finalizePlainsCandidates` (enforcing
// Kansas Jan 11 clerk handover, Dakota March annual meeting turnover, combined Clerk-Treasurer
// expansion, ND/SD 3-vs-5 supervisor board-size guards, and `rowCarriesContact === false`).
import { load } from 'cheerio';
import { rangeX, type PdfLine } from './batch23-shared.ts';
import {
  classifyPlainsOffice,
  normalizePlainsUnitName,
  parsePlainsPersonName,
  parsePlainsTermEnd,
  type CandidatePlainsRow,
} from './plains-county-directories.ts';
import { words, type DirectoryUnitKind } from './types.ts';

/** Directories in this module whose printed per-row terms prove currency on their own. */
export const MIDWEST_PLAINS_EXPLICIT_TERM_DIRS: ReadonlySet<string> = new Set([
  'ks-ford-townships-directory',
  'ks-nemaha-townships-directory',
  'ks-nemaha-cities-directory',
  'ks-pratt-local-directory',
  'ks-franklin-cities-directory',
  'ks-thomas-cities-directory',
]);

const SKIP_VACANT_RE =
  /^(?:vacant|vancant|vacancy|open|none|n\/a|tbd|unfilled|pending|to\s+be\s+determined|no\s+one|not\s+filled)$/iu;

function htmlLines(html: string): string[] {
  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|section|article|header|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header, noscript, iframe').remove();
  return $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');
}

function makeCandidate(opts: {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat?: string | null;
  readonly role?: string | null;
  readonly rawName: string;
  readonly printedTitle: string;
  readonly combinedClerkTreasurer?: boolean;
  readonly termStart?: string | null;
  readonly termEnd?: string | null;
}): CandidatePlainsRow | null {
  const cleanedRaw = words(
    opts.rawName
      .replace(/[*†#]+/gu, ' ')
      .replace(/\s*\(\s*(?:appointed|appt\.?|elected\s+\d{4}|write-?in)\s*\)\s*/giu, ' ')
      .replace(/\s*-\s*\(?\s*appointed\s*\)?\s*$/iu, ''),
  );
  if (cleanedRaw === '' || SKIP_VACANT_RE.test(cleanedRaw)) return null;
  const holder = parsePlainsPersonName(cleanedRaw);
  if (holder === null) return null;
  return {
    unitName: opts.unitName,
    unitKind: opts.unitKind,
    officeTitle: opts.officeTitle,
    bodyName: opts.bodyName,
    seat: opts.seat ?? null,
    role: opts.role ?? null,
    holder,
    printedTitle: opts.printedTitle,
    ...(opts.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    ...(opts.termStart !== undefined ? { termStart: opts.termStart } : {}),
    ...(opts.termEnd !== undefined ? { termEnd: opts.termEnd } : {}),
  };
}

// ============================================================================
// KANSAS — HTML & PDF DIRECTORIES
// ============================================================================

const KS_BARTON_CITIES = new Set([
  'Albert',
  'Claflin',
  'Ellinwood',
  'Galatia',
  'Great Bend',
  'Hoisington',
  'Olmitz',
  'Pawnee Rock',
  'Susank',
]);

/** Parses Barton County KS City Officials HTML (`City Officials` section, 9 cities). */
export function parseKsBartonCitiesHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let inSection = false;
  let currentCity = '';
  let mode: 'none' | 'mayor' | 'council' | 'skip' = 'none';
  let pendingSeat: string | null = null;

  for (const line of lines) {
    if (/^City Officials$/iu.test(line)) {
      inSection = true;
      continue;
    }
    if (!inSection) continue;
    if (/^(?:×?Author Bio|Quicklinks Panel|County Clerksubnav)/iu.test(line)) break;

    if (KS_BARTON_CITIES.has(line)) {
      currentCity = line;
      mode = 'none';
      pendingSeat = null;
      continue;
    }
    if (currentCity === '') continue;

    if (/^Mayor:?$/iu.test(line)) {
      mode = 'mayor';
      pendingSeat = null;
      continue;
    }
    if (/^Council:?$/iu.test(line)) {
      mode = 'council';
      pendingSeat = null;
      continue;
    }
    if (/^(?:Hospital District|School|USD|Township|Clerk|Treasurer)/iu.test(line)) {
      mode = 'skip';
      pendingSeat = null;
      continue;
    }
    if (mode === 'none' || mode === 'skip') continue;

    const wardMatch = /^\((\d+(?:st|nd|rd|th)\s+Ward)\)$/iu.exec(line);
    if (wardMatch?.[1]) {
      pendingSeat = wardMatch[1];
      continue;
    }

    // Skip address, city/state/zip, and phone lines.
    if (/\d/u.test(line) || /\bKansas\b|\bKS\b|\bPO Box\b/iu.test(line) || line.length < 4) {
      continue;
    }

    const cand = makeCandidate({
      unitName: currentCity,
      unitKind: 'city',
      officeTitle: mode === 'mayor' ? 'Mayor' : 'Councilmember',
      bodyName: mode === 'mayor' ? null : 'City Council',
      seat: mode === 'council' ? pendingSeat : null,
      rawName: line,
      printedTitle: mode === 'mayor' ? 'Mayor' : 'Council',
    });
    if (cand !== null) {
      out.push(cand);
      if (mode === 'mayor') mode = 'none';
      pendingSeat = null;
    }
  }
  return out;
}

/** Parses Bourbon County KS Elected Officials HTML (cities, school boards, and townships). */
export function parseKsBourbonLocalHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  type Section = 'none' | 'cities' | 'education' | 'townships';
  let section: Section = 'none';
  let unitName = '';
  let unitKind: DirectoryUnitKind = 'city';
  let listMode: 'none' | 'council' | 'commission' | 'school' = 'none';

  const extractYear = (raw: string): { text: string; termStart: string | null } => {
    const m = /\((?:elected|appointed)\s+(20\d{2})\)/iu.exec(raw);
    const cleaned = words(raw.replace(/\((?:elected|appointed)\s+20\d{2}\)/giu, ''));
    return { text: cleaned, termStart: m?.[1] ?? null };
  };

  for (const line of lines) {
    if (/^CITY OFFICIALS$/iu.test(line)) {
      section = 'cities';
      unitName = '';
      listMode = 'none';
      continue;
    }
    if (/^EDUCATION OFFICIALS$/iu.test(line)) {
      section = 'education';
      unitName = '';
      listMode = 'none';
      continue;
    }
    if (/^TOWNSHIP OFFICIALS$/iu.test(line)) {
      section = 'townships';
      unitName = '';
      listMode = 'none';
      continue;
    }
    if (/^(?:Democratic|Republican)\s+Committeepersons/iu.test(line)) {
      break;
    }
    if (section === 'none') continue;

    if (section === 'cities') {
      const cityMatch = /^City\s+of\s+([A-Za-z][A-Za-z .'-]+?)(?:,|$)/iu.exec(line);
      if (cityMatch?.[1]) {
        unitName = normalizePlainsUnitName(cityMatch[1], 'city');
        unitKind = 'city';
        listMode = 'none';
        continue;
      }
      if (unitName === '') continue;
      if (/^(?:City\s+Manager|City\s+Clerk)\s*:/iu.test(line)) {
        listMode = 'none';
        continue;
      }
      const mayorMatch = /^Mayor\s*:\s*(.+)$/iu.exec(line);
      if (mayorMatch?.[1]) {
        const { text, termStart } = extractYear(mayorMatch[1]);
        const cand = makeCandidate({
          unitName,
          unitKind: 'city',
          officeTitle: 'Mayor',
          bodyName: null,
          rawName: text,
          printedTitle: 'Mayor',
          termStart,
        });
        if (cand !== null) out.push(cand);
        listMode = 'none';
        continue;
      }
      if (/^Commissioners?:?$/iu.test(line)) {
        listMode = 'commission';
        continue;
      }
      if (/^City\s+Council:?$/iu.test(line)) {
        listMode = 'council';
        continue;
      }
      if (listMode === 'council' || listMode === 'commission') {
        const { text, termStart } = extractYear(line);
        const cand = makeCandidate({
          unitName,
          unitKind: 'city',
          officeTitle: listMode === 'commission' ? 'Commissioner' : 'Councilmember',
          bodyName: listMode === 'commission' ? 'City Commission' : 'City Council',
          rawName: text,
          printedTitle: listMode === 'commission' ? 'Commissioner' : 'City Council',
          termStart,
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }

    if (section === 'education') {
      const usdMatch = /^(USD\s+\d+)/iu.exec(line);
      if (usdMatch?.[1]) {
        unitName = words(usdMatch[1]).toUpperCase();
        unitKind = 'school_district';
        listMode = 'school';
        continue;
      }
      if (/Community\s+College/iu.test(line)) {
        unitName = '';
        listMode = 'none';
        continue;
      }
      if (listMode === 'school' && unitName !== '') {
        let seat: string | null = null;
        let rest = line;
        const posMatch = /^(Position\s+\d+|At-?large)\s*[-–—:]\s*(.+)$/iu.exec(line);
        if (posMatch?.[1] && posMatch[2]) {
          seat = words(posMatch[1]);
          rest = posMatch[2];
        }
        const { text, termStart } = extractYear(rest);
        const cand = makeCandidate({
          unitName,
          unitKind,
          officeTitle: 'Board Member',
          bodyName: 'Board of Education',
          seat,
          rawName: text,
          printedTitle: 'Board of Education',
          termStart,
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }

    // section === 'townships'
    const officerMatch =
      /^(.+?),\s*(Clerk|Treasurer|Trustee)\s*(?:\((?:elected|appointed)\s+(20\d{2})\))?$/iu.exec(
        line,
      );
    if (officerMatch?.[1] && officerMatch[2] && unitName !== '') {
      const titleRaw = officerMatch[2];
      const office = classifyPlainsOffice(titleRaw, 'township', 'KS');
      const electedYear = officerMatch[3] ?? null;
      const termEnd =
        electedYear !== null
          ? office?.officeTitle === 'Clerk'
            ? String(Number(electedYear) + 4) === '2026'
              ? '2027-01-10'
              : `${String(Number(electedYear) + 5)}-01`
            : `${String(Number(electedYear) + 5)}-01`
          : null;
      if (office !== null) {
        const cand = makeCandidate({
          unitName,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: officerMatch[1],
          printedTitle: titleRaw,
          termStart: electedYear,
          termEnd,
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }
    // Bare office line without name (e.g., "Treasurer (elected 2024)") -> vacant, skip
    if (/^(?:Clerk|Treasurer|Trustee)\b/iu.test(line)) continue;
    if (/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(line) && !/\d/u.test(line)) {
      unitName = normalizePlainsUnitName(line, 'township');
    }
  }

  return out;
}

/** Parses Ellsworth County KS Townships HTML (19 townships). */
export function parseKsEllsworthTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(
    html.replace(/<br\s*\/?>/giu, '\n').replace(/(<\/(?:p|div|li|h[1-6])>)/giu, '\n$1'),
  );
  $('script, style, nav, footer, header').remove();
  const text = $('body')
    .text()
    .replace(/\u00a0/gu, ' ');
  const out: CandidatePlainsRow[] = [];

  // Normalize missing spaces before Township/Trustee/Treasurer/Clerk/Map
  const normalized = text
    .replace(/Ellsworth County['’]s Townships/giu, '\n')
    .replace(/([A-Za-z])(Township)\b/gu, '$1 $2')
    .replace(/(Township)(Trustee|Treasurer|Clerk)\b/gu, '$1\n$2')
    .replace(/(Trustee|Treasurer|Clerk)\s*[-–—]\s*/giu, '\n$1 - ')
    .replace(/Map of\b/giu, '\nMap of');

  let currentTwp = '';
  for (const rawLine of normalized.split('\n')) {
    const line = words(rawLine);
    if (line === '' || /^Map of/iu.test(line)) continue;
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,35}?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1] && !/Ellsworth County/iu.test(twpMatch[1])) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      continue;
    }
    if (currentTwp === '') continue;
    const roleMatch = /^(Trustee|Treasurer|Clerk)\s*[-–—]\s*(.+)$/iu.exec(line);
    if (roleMatch?.[1] && roleMatch[2]) {
      const office = classifyPlainsOffice(roleMatch[1], 'township', 'KS');
      if (office !== null) {
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: roleMatch[2],
          printedTitle: roleMatch[1],
        });
        if (cand !== null) out.push(cand);
      }
    }
  }
  return out;
}

/** Parses Ford County KS Townships PDF (14 townships with explicit Elected & Expires columns). */
export function parseKsFordTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 115, 225));
      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(col0);
      if (twpMatch?.[1]) {
        currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
        continue;
      }
      if (currentTwp === '') continue;
      const roleRaw = words(rangeX(line, 115, 158));
      const nameRaw = words(rangeX(line, 158, 228));
      if (roleRaw === '' || nameRaw === '') continue;
      const office = classifyPlainsOffice(roleRaw, 'township', 'KS');
      if (office === null) continue;
      const electedRaw = words(rangeX(line, 500, 535));
      const expiresRaw = words(rangeX(line, 535, 565));
      const elected = /^20\d{2}$/u.test(electedRaw) ? electedRaw : null;
      // Kansas township 4-year terms run to the 2nd Monday in January following the end year
      // (Ford prints 2026 for 2022-elected Clerks and 2028 for 2024-elected Trustees/Treasurers;
      // guard against the source typo on Wilburn Trustee printing "2024 | 2024").
      let termEnd: string | null = null;
      if (/^20\d{2}$/u.test(expiresRaw)) {
        const expNum = Number(expiresRaw);
        if (office.officeTitle === 'Clerk' && expNum === 2026) {
          termEnd = '2027-01-10';
        } else if (expNum >= 2028) {
          termEnd = `${String(expNum + 1)}-01`;
        } else if (elected === '2024' && expNum === 2024 && office.officeTitle !== 'Clerk') {
          termEnd = '2029-01';
        }
      }
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        rawName: nameRaw,
        printedTitle: roleRaw,
        termStart: elected,
        termEnd,
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

const KS_FRANKLIN_TWP_ALIASES: Readonly<Record<string, string>> = {
  culter: 'Cutler',
};

/** Parses Franklin County KS Township Boards HTML (16 townships). */
export function parseKsFranklinTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  const defaultByCol = ['Trustee', 'Clerk', 'Treasurer'] as const;

  $('table tr').each((_, tr) => {
    const cells = $(tr).children('td, th').toArray();
    if (cells.length === 1) {
      const heading = words($(cells[0]).text());
      if (heading !== '' && !/Click on Township/iu.test(heading)) {
        const norm = normalizePlainsUnitName(heading, 'township');
        currentTwp = KS_FRANKLIN_TWP_ALIASES[norm.toLowerCase()] ?? norm;
      }
      return;
    }
    if (currentTwp === '' || cells.length < 3) return;
    for (let idx = 0; idx < 3; idx++) {
      const cellEl = cells[idx];
      if (!cellEl) continue;
      // Extract first line before `<br>` or block break so street address is never touched.
      const cellHtml = ($(cellEl).html() ?? '')
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<\/(?:p|div|span|strong|b)>/giu, '\n');
      const $c = load(cellHtml);
      const firstLine = words(
        $c('body')
          .text()
          .replace(/\u00a0/gu, ' ')
          .split('\n')
          .find((l) => words(l) !== '') ?? '',
      );
      if (firstLine === '') continue;
      const explicit = /^(.+?)(?:,\s*|\s+)(Trustee|Clerk|Treasurer)\b/iu.exec(firstLine);
      const rawName = explicit?.[1] ? explicit[1] : firstLine;
      const roleRaw = explicit?.[2] ? explicit[2] : (defaultByCol[idx] ?? 'Trustee');
      const office = classifyPlainsOffice(roleRaw, 'township', 'KS');
      if (office === null) continue;
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        rawName,
        printedTitle: roleRaw,
      });
      if (cand !== null) out.push(cand);
    }
  });
  return out;
}

/**
 * Extracts same-host city detail page URLs from Franklin County KS `/499/Cities` index page.
 */
export function extractKsFranklinCityLinks(html: string, baseUrl: string): string[] {
  const $ = load(html);
  const base = new URL(baseUrl);
  const seen = new Set<string>();
  const links: string[] = [];
  $('.fr-view a, #moduleContent a, .widgetBody a, main a').each((_, el) => {
    const href = $(el).attr('href');
    const text = words($(el).text());
    if (!href || !/^City\s+of\s+/iu.test(text)) return;
    try {
      const resolved = new URL(href, base);
      if (resolved.host !== base.host) return;
      const clean = resolved.toString();
      if (!seen.has(clean)) {
        seen.add(clean);
        links.push(clean);
      }
    } catch {
      // Ignore invalid links
    }
  });
  return links;
}

/**
 * Parses one Franklin County KS city detail page (e.g. `/612/City-of-Lane` .. `/619/City-of-Williamsburg`).
 * Takes names after `City Mayor` (plus `Mayor Pro-Tem`) and `City Council Members` /
 * `Council Members` / `City Commission Members`, and stops at `Monthly Meetings` or `City Clerk`.
 */
export function parseKsFranklinCityPageHtml(
  html: string,
  fallbackCityName?: string,
): CandidatePlainsRow[] {
  const $ = load(html);
  let cityName = '';
  const headingText = words($('h1, .pageTitle, #pageTitle').first().text());
  const h1Match = /^City\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(headingText);
  if (h1Match?.[1]) {
    cityName = normalizePlainsUnitName(h1Match[1], 'city');
  } else if (fallbackCityName) {
    cityName = normalizePlainsUnitName(fallbackCityName, 'city');
  }

  // Collect ordered lines across `.fr-view` content blocks (CivicPlus editor blocks).
  const lines: string[] = [];
  $('.fr-view').each((_, el) => {
    const raw = ($(el).html() ?? '')
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/(<\/(?:p|div|li|h[1-6])>)/giu, '\n$1');
    const $b = load(raw);
    for (const part of $b('body')
      .text()
      .replace(/\u00a0/gu, ' ')
      .split('\n')) {
      const w = words(part);
      if (w !== '') lines.push(w);
    }
  });

  if (cityName === '') {
    for (const l of lines) {
      const m = /^([A-Za-z][A-Za-z .'-]+?)\s+City\s+Hall$/iu.exec(l);
      if (m?.[1]) {
        cityName = normalizePlainsUnitName(m[1], 'city');
        break;
      }
    }
  }
  if (cityName === '') return [];

  const out: CandidatePlainsRow[] = [];
  type Mode = 'none' | 'mayor' | 'mayor_pro_tem' | 'council' | 'commission';
  let mode: Mode = 'none';

  for (const line of lines) {
    if (/^(?:Monthly\s+Meetings|City\s+Clerk)\b/iu.test(line)) {
      break;
    }
    if (/^City\s+Mayor:?$/iu.test(line)) {
      mode = 'mayor';
      continue;
    }
    if (/^Mayor\s+Pro-?Tem:?$/iu.test(line)) {
      mode = 'mayor_pro_tem';
      continue;
    }
    if (/^(?:City\s+)?Council\s+Members:?$/iu.test(line)) {
      mode = 'council';
      continue;
    }
    if (/^City\s+Commission\s+Members:?$/iu.test(line)) {
      mode = 'commission';
      continue;
    }
    if (mode === 'none') continue;

    // Attach explicit term expiration line to the most recent officer when printed right after name.
    const termLineMatch = /^Term\s+expires\s+(.+)$/iu.exec(line);
    if (termLineMatch?.[1]) {
      const parsedEnd = parsePlainsTermEnd(termLineMatch[1]);
      const last = out.at(-1);
      if (parsedEnd !== null && last !== undefined && last.termEnd === undefined) {
        out[out.length - 1] = { ...last, termEnd: parsedEnd };
      }
      continue;
    }

    // Skip street addresses, PO boxes, city/state/zip, phones, emails, and websites.
    if (
      /\d/u.test(line) ||
      /\b(?:PO\s+Box|P\.?\s*O\.?\s*Box|Phone|Fax|Email|Website|www\.|http|KS\s+\d|Kansas)\b/iu.test(
        line,
      )
    ) {
      continue;
    }

    const cand = makeCandidate({
      unitName: cityName,
      unitKind: 'city',
      officeTitle:
        mode === 'mayor'
          ? 'Mayor'
          : mode === 'commission' || mode === 'mayor_pro_tem'
            ? 'Commissioner'
            : 'Councilmember',
      bodyName:
        mode === 'mayor'
          ? null
          : mode === 'commission' || mode === 'mayor_pro_tem'
            ? 'City Commission'
            : 'City Council',
      role: mode === 'mayor_pro_tem' ? 'Mayor Pro-Tem' : null,
      rawName: line,
      printedTitle:
        mode === 'mayor'
          ? 'City Mayor'
          : mode === 'mayor_pro_tem'
            ? 'Mayor Pro-Tem'
            : mode === 'commission'
              ? 'City Commission Member'
              : 'City Council Member',
    });
    if (cand !== null) {
      out.push(cand);
      if (mode === 'mayor' || mode === 'mayor_pro_tem') {
        mode = 'none';
      }
    }
  }
  return out;
}

/**
 * Parses Nemaha County KS City Officials PDF (`city-officials-26.pdf`, 8 cities, two columns side
 * by side). Each entry prints a name with end year in brackets/parentheses beside a home address
 * (which is dropped at parse time). Sabetha commissioners carry task titles (`Commissioner of ...`)
 * and appointed City Clerks at the bottom of each city block are skipped.
 */
export function parseKsNemahaCitiesPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  const columns: readonly (readonly [number, number])[] = [
    [0, 306],
    [306, 650],
  ];

  const parseCityColumn = (colLines: readonly string[]): void => {
    let currentCity = '';
    let mode: 'none' | 'mayor' | 'council' | 'commission' | 'skip' = 'none';

    for (const rawLine of colLines) {
      const line = words(rawLine);
      if (line === '' || /^NEMAHA\s+COUNTY|CITY\s+OFFICIALS|UPDATED/iu.test(line)) continue;

      const cityHeader =
        /^(?:CITY\s+OF\s+)?([A-Z][A-Za-z .'-]{1,24}?)\s+CITY$/iu.exec(line) ??
        /^CITY\s+OF\s+([A-Za-z][A-Za-z .'-]{1,24})$/iu.exec(line);
      if (cityHeader?.[1] && !/^(?:COUNCIL|CLERK|COMMISSIONER|MAYOR)$/iu.test(cityHeader[1])) {
        currentCity = normalizePlainsUnitName(cityHeader[1], 'city');
        mode = 'none';
        continue;
      }
      if (currentCity === '') continue;

      if (
        /^(?:City\s+)?Clerk\b|^(?:City\s+)?Administrator\b|^(?:City\s+)?Attorney\b|^Treasurer\b/iu.test(
          line,
        )
      ) {
        mode = 'skip';
        continue;
      }
      if (/^Mayor\s*[:–—-]?\s*$/iu.test(line)) {
        mode = 'mayor';
        continue;
      }
      if (/^(?:City\s+)?Council(?:\s+Members?)?\s*[:–—-]?\s*$/iu.test(line)) {
        mode = 'council';
        continue;
      }
      if (/^(?:City\s+)?Commission(?:ers?)?\s*[:–—-]?\s*$/iu.test(line)) {
        mode = 'commission';
        continue;
      }

      // Inline role + name + term year: "Mayor: Jane Doe (2027)" or "Commissioner of Finance: Jane Doe [2029]"
      const inlineRole =
        /^(Mayor|(?:City\s+)?Commissioner(?:\s+of\s+[A-Za-z &/]+)?|Council(?:\s+Member)?|Alderman)\s*[:–—-]\s*(.+)$/iu.exec(
          line,
        );
      if (inlineRole?.[1] && inlineRole[2]) {
        const roleLabel = words(inlineRole[1]);
        const rest = words(inlineRole[2]);
        const yearMatch = /[([]\s*(20\d{2})\s*[)\]]/u.exec(rest);
        const termEnd = yearMatch?.[1] ? `${yearMatch[1]}-12-31` : null;
        const nameOnly = words(
          rest
            .replace(/[([]\s*20\d{2}\s*[)\]].*$/u, '')
            .replace(/\b\d+\s+[A-Za-z].*$/u, '')
            .replace(/\bP\.?\s*O\.?\s*Box.*$/iu, '')
            .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, ''),
        );
        const isMayor = /^Mayor$/iu.test(roleLabel);
        const isComm = /Commissioner/iu.test(roleLabel);
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: isMayor ? 'Mayor' : isComm ? 'Commissioner' : 'Councilmember',
          bodyName: isMayor ? null : isComm ? 'City Commission' : 'City Council',
          rawName: nameOnly,
          printedTitle: roleLabel,
          termEnd,
        });
        if (cand !== null) out.push(cand);
        continue;
      }

      if (mode === 'skip' || mode === 'none') continue;
      // Drop pure address or phone lines
      if (
        /^(?:\d+\s+[A-Za-z]|P\.?\s*O\.?\s*Box|\d{3}[-.\s]\d{3}[-.\s]\d{4})/iu.test(line) ||
        /@/u.test(line)
      ) {
        continue;
      }

      const yearMatch = /[([]\s*(20\d{2})\s*[)\]]/u.exec(line);
      const termEnd = yearMatch?.[1] ? `${yearMatch[1]}-12-31` : null;
      const nameOnly = words(
        line
          .replace(/[([]\s*20\d{2}\s*[)\]].*$/u, '')
          .replace(/\b\d+\s+[A-Za-z].*$/u, '')
          .replace(/\bP\.?\s*O\.?\s*Box.*$/iu, '')
          .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, ''),
      );
      const cand = makeCandidate({
        unitName: currentCity,
        unitKind: 'city',
        officeTitle:
          mode === 'mayor' ? 'Mayor' : mode === 'commission' ? 'Commissioner' : 'Councilmember',
        bodyName:
          mode === 'mayor' ? null : mode === 'commission' ? 'City Commission' : 'City Council',
        rawName: nameOnly,
        printedTitle:
          mode === 'mayor' ? 'Mayor' : mode === 'commission' ? 'City Commissioner' : 'City Council',
        termEnd,
      });
      if (cand !== null) out.push(cand);
    }
  };

  for (const page of pages) {
    for (const [minX, maxX] of columns) {
      const colLines = page.map((line) => words(rangeX(line, minX, maxX))).filter((l) => l !== '');
      parseCityColumn(colLines);
    }
  }
  return out;
}

/** Parses Nemaha County KS Township Officers PDF (20 townships). */
export function parseKsNemahaTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 95, 162));
      const col1 = words(rangeX(line, 162, 272));
      if (col0 === '' || /^TOWNSHIP OFFICERS|Trustee\s*&\s*Treasurer/iu.test(col0)) continue;
      if (/^Clerk$/iu.test(col0) && col1 === '') continue;

      if (/^(?:Trustee|Treasurer|Clerk)$/iu.test(col0)) {
        if (currentTwp === '' || col1 === '') continue;
        const office = classifyPlainsOffice(col0, 'township', 'KS');
        if (office === null) continue;
        const isClerk = office.officeTitle === 'Clerk';
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: col1,
          printedTitle: col0,
          termStart: isClerk ? '2022' : '2024',
          termEnd: isClerk ? '2027-01-10' : '2029-01',
        });
        if (cand !== null) out.push(cand);
      } else if (col1 === '' && /^[A-Za-z][A-Za-z .'-]{1,30}$/u.test(col0)) {
        currentTwp = normalizePlainsUnitName(col0, 'township');
      }
    }
  }
  return out;
}

/** Parses Pratt County KS Elected Officials HTML (Table 0: USDs, Townships 6-12, 7 Cities). */
export function parseKsPrattLocalHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  const table = $('table').first();
  if (table.length === 0) return out;

  let unitName = '';
  let unitKind: DirectoryUnitKind | null = null;
  let defaultRole = '';

  table.find('tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()));
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    const c3 = cells[3] ?? cells[2] ?? '';
    if (c0 === '' && c1 === '') return;

    // Section heading row (col 1 & col 3 empty)
    if (c1 === '' && c3 === '') {
      if (/^Pratt\s+County\s+|Community\s+College/iu.test(c0)) {
        unitName = '';
        unitKind = null;
        defaultRole = '';
        return;
      }
      const usdMatch = /^(USD\s+\d+)$/iu.exec(c0);
      if (usdMatch?.[1]) {
        unitName = usdMatch[1].toUpperCase();
        unitKind = 'school_district';
        defaultRole = 'Board Member';
        return;
      }
      const twpMatch = /^(Township\s+\d+)\s+Board\s+of\s+Trustees$/iu.exec(c0);
      if (twpMatch?.[1]) {
        unitName = twpMatch[1];
        unitKind = 'township';
        defaultRole = '';
        return;
      }
      const cityMatch = /^([A-Za-z][A-Za-z .'-]+?)\s*[-–—]\s*City$/iu.exec(c0);
      if (cityMatch?.[1]) {
        unitName = normalizePlainsUnitName(cityMatch[1], 'city');
        unitKind = 'city';
        defaultRole = 'Council';
        return;
      }
      unitName = '';
      unitKind = null;
      return;
    }

    if (unitName === '' || unitKind === null || c0 === '') return;

    // Parse term end from c1 ("Term Jan 2026- Jan 2030") or c3 ("Election Fall 2027" -> Jan 2028)
    let termEnd: string | null = null;
    const termRange = /Term\s+.*?[-–—]\s*(?:Jan\.?\s+)?(20\d{2})/iu.exec(c1);
    if (termRange?.[1]) {
      termEnd = `${termRange[1]}-01`;
    } else {
      const elecMatch = /Election\s*[-–—]?\s*Fall\s+(20\d{2})/iu.exec(c3);
      if (elecMatch?.[1]) {
        const elecYear = Number(elecMatch[1]);
        termEnd =
          unitKind === 'township' && elecYear === 2026
            ? '2027-01-10'
            : `${String(elecYear + 1)}-01`;
      }
    }

    if (unitKind === 'school_district') {
      const cand = makeCandidate({
        unitName,
        unitKind,
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        rawName: c0,
        printedTitle: 'Board of Education',
        termEnd,
      });
      if (cand !== null) out.push(cand);
      return;
    }

    if (unitKind === 'township') {
      const office = classifyPlainsOffice(c1, 'township', 'KS');
      if (office === null) return;
      const cand = makeCandidate({
        unitName,
        unitKind,
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        rawName: c0,
        printedTitle: c1,
        termEnd,
      });
      if (cand !== null) out.push(cand);
      return;
    }

    // City rows: Mayor / Council / blank (inherits Council; Pratt City is commission/council)
    const roleLabel = c1 !== '' ? c1 : defaultRole;
    if (/^Mayor$/iu.test(roleLabel)) {
      const cand = makeCandidate({
        unitName,
        unitKind: 'city',
        officeTitle: 'Mayor',
        bodyName: null,
        rawName: c0,
        printedTitle: 'Mayor',
        termEnd,
      });
      if (cand !== null) out.push(cand);
    } else {
      const isPratt = unitName === 'Pratt';
      const cand = makeCandidate({
        unitName,
        unitKind: 'city',
        officeTitle: isPratt ? 'Commissioner' : 'Councilmember',
        bodyName: isPratt ? 'City Commission' : 'City Council',
        rawName: c0,
        printedTitle: isPratt ? 'City Commissioner' : 'City Council',
        termEnd,
      });
      if (cand !== null) out.push(cand);
    }
  });
  return out;
}

/**
 * Parses Smith County KS City Officials HTML (`.../county-clerk/sity-officials`, 6 cities).
 * Matches the township page format (`"City of X"`, `Mayor`, `Council Members`) and skips
 * appointed `Clerk` staff rows.
 */
export function parseKsSmithCitiesHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentCity = '';
  let mode: 'none' | 'mayor' | 'council' | 'skip' = 'none';

  for (const line of lines) {
    const cityMatch = /^City\s+of\s+([A-Za-z][A-Za-z .'-]{1,30})$/iu.exec(line);
    if (cityMatch?.[1]) {
      currentCity = normalizePlainsUnitName(cityMatch[1], 'city');
      mode = 'none';
      continue;
    }
    if (currentCity === '') continue;

    if (
      /^(?:City\s+)?Clerk\b|^(?:City\s+)?Treasurer\b|^(?:City\s+)?Attorney\b|^Superintendent\b/iu.test(
        line,
      )
    ) {
      mode = 'skip';
      continue;
    }

    const mayorInline = /^Mayor\s*[-–—:]\s*(.+)$/iu.exec(line);
    if (mayorInline?.[1]) {
      mode = 'none';
      const cand = makeCandidate({
        unitName: currentCity,
        unitKind: 'city',
        officeTitle: 'Mayor',
        bodyName: null,
        rawName: mayorInline[1],
        printedTitle: 'Mayor',
      });
      if (cand !== null) out.push(cand);
      continue;
    }
    if (/^Mayor\s*[-–—:]?\s*$/iu.test(line)) {
      mode = 'mayor';
      continue;
    }

    const councilInline = /^Council(?:\s+Members?)?\s*[-–—:]\s*(.+)$/iu.exec(line);
    if (councilInline?.[1]) {
      mode = 'council';
      for (const part of councilInline[1].split(/[,;]+/u)) {
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: 'Councilmember',
          bodyName: 'City Council',
          rawName: part,
          printedTitle: 'Council Member',
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }
    if (/^Council(?:\s+Members?)?\s*[-–—:]?\s*$/iu.test(line)) {
      mode = 'council';
      continue;
    }

    if (mode === 'skip' || mode === 'none') continue;
    if (
      /\d/u.test(line) ||
      /@/u.test(line) ||
      /^(?:Phone|Fax|Email|Address|PO\s+Box)/iu.test(line)
    ) {
      continue;
    }

    const cand = makeCandidate({
      unitName: currentCity,
      unitKind: 'city',
      officeTitle: mode === 'mayor' ? 'Mayor' : 'Councilmember',
      bodyName: mode === 'mayor' ? null : 'City Council',
      rawName: line,
      printedTitle: mode === 'mayor' ? 'Mayor' : 'Council Member',
    });
    if (cand !== null) out.push(cand);
    if (mode === 'mayor') mode = 'none';
  }
  return out;
}

/** Parses Smith County KS Township Officers HTML (25 townships). */
export function parseKsSmithTownshipsHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  let pendingRole: string | null = null;

  for (const line of lines) {
    // Handle source typo "Blaine Towship" alongside "Township"
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,35}?)\s+Town?ship$/iu.exec(line);
    if (twpMatch?.[1] && !/Smith County/iu.test(twpMatch[1])) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      pendingRole = null;
      continue;
    }
    if (currentTwp === '') continue;

    // Handle role-only line where name appears on the very next line (e.g., Beaver Treasurer-)
    const bareRole = /^(Trustee|Treasurer|Clerk)\s*[-–—:]\s*$/iu.exec(line);
    if (bareRole?.[1]) {
      pendingRole = bareRole[1];
      continue;
    }

    const roleLine = /^(Trustee|Treasurer|Clerk)\s*[-–—:]\s*(.+)$/iu.exec(line);
    if (roleLine?.[1] && roleLine[2]) {
      pendingRole = null;
      const office = classifyPlainsOffice(roleLine[1], 'township', 'KS');
      if (office !== null) {
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: roleLine[2],
          printedTitle: roleLine[1],
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }

    if (pendingRole !== null && !/\d/u.test(line)) {
      const office = classifyPlainsOffice(pendingRole, 'township', 'KS');
      pendingRole = null;
      if (office !== null) {
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: line,
          printedTitle: office.officeTitle,
        });
        if (cand !== null) out.push(cand);
      }
    }
  }
  return out;
}

/** Parses Stafford County KS 2027 Township Board PDF (21 townships, matrix layout). */
export function parseKsStaffordTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 620));
      if (/^COUNTY COMMISSIONERS$/iu.test(full)) return out;
      if (/^STAFFORD COUNTY|^TOWNSHIP\s+TRUSTEE/iu.test(full)) continue;
      const twpRaw = words(rangeX(line, 0, 148));
      if (twpRaw === '' || /\d/u.test(twpRaw) || /^\*+$/u.test(twpRaw)) continue;
      if (!/^[A-Z][A-Z .'-]{2,25}$/u.test(twpRaw)) continue;
      const unitName = normalizePlainsUnitName(twpRaw, 'township');
      const cols: ReadonlyArray<readonly [number, number, string]> = [
        [150, 325, 'Trustee'],
        [325, 458, 'Treasurer'],
        [458, 620, 'Clerk'],
      ];
      for (const [minX, maxX, role] of cols) {
        const nameRaw = words(rangeX(line, minX, maxX).replace(/\*+/gu, ' '));
        if (nameRaw === '') continue;
        const cand = makeCandidate({
          unitName,
          unitKind: 'township',
          officeTitle: role,
          bodyName: null,
          rawName: nameRaw,
          printedTitle: role,
        });
        if (cand !== null) out.push(cand);
      }
    }
  }
  return out;
}

/**
 * Parses Sumner County KS City Council PDF (`City Council-2025.pdf`, 11 cities):
 * tabular layout with name, office (`Mayor`, `Council`, `Commissioner`), election date, and
 * `Elected`/`Appointed` status. Skips unnamed vacant council seats (Conway Springs) and appointed
 * municipal staff, and handles Caldwell's City Commission titles.
 */
export function parseKsSumnerCitiesPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentCity = '';

  const parseCityOffice = (
    raw: string,
  ): { readonly officeTitle: string; readonly bodyName: string | null } | null => {
    const t = words(raw);
    if (/^(?:City\s+)?(?:Clerk|Treasurer|Attorney|Administrator|Manager|Police|Judge)/iu.test(t)) {
      return null;
    }
    if (/\bMayor\b/iu.test(t)) {
      return { officeTitle: 'Mayor', bodyName: null };
    }
    if (/\bCommissioner\b/iu.test(t)) {
      return { officeTitle: 'Commissioner', bodyName: 'City Commission' };
    }
    if (/\b(?:Council(?:\s*Member)?|Alderman)\b/iu.test(t)) {
      return { officeTitle: 'Councilmember', bodyName: 'City Council' };
    }
    return null;
  };

  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 720));
      if (full === '' || /^SUMNER\s+COUNTY|^CITY\s+COUNCIL\b|^NAME\s+OFFICE/iu.test(full)) {
        continue;
      }

      // City section heading ("CITY OF WELLINGTON", "Caldwell", etc.)
      const headingMatch = /^CITY\s+OF\s+([A-Za-z][A-Za-z .'-]{1,28})$/iu.exec(full);
      if (headingMatch?.[1]) {
        currentCity = normalizePlainsUnitName(headingMatch[1], 'city');
        continue;
      }

      // Tabular row: "Name | Office | Election Date | Elected" (or "City | Name | Office | Date | Elected")
      const rowMatch =
        /^([A-Za-z][A-Za-z .'-]{2,40}?)\s+(Mayor|(?:City\s+)?Council(?:\s*Member)?(?:\s+(?:Ward\s+\w+|At[- ]Large))?|(?:City\s+)?Commissioner(?:\s+of\s+[A-Za-z &]+)?)\s+(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2})\b/iu.exec(
          full,
        );
      if (rowMatch?.[1] && rowMatch[2]) {
        if (currentCity === '') continue;
        const office = parseCityOffice(rowMatch[2]);
        if (office === null) continue;
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: rowMatch[1],
          printedTitle: words(rowMatch[2]),
        });
        if (cand !== null) out.push(cand);
        continue;
      }

      // Column-aligned fallback (City or Name in left columns, Office in middle column)
      const colName = words(rangeX(line, 0, 215));
      const colOffice = words(rangeX(line, 215, 390));
      if (colOffice !== '' && colName !== '') {
        const office = parseCityOffice(colOffice);
        if (office !== null && currentCity !== '') {
          const cand = makeCandidate({
            unitName: currentCity,
            unitKind: 'city',
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            rawName: colName,
            printedTitle: colOffice,
          });
          if (cand !== null) out.push(cand);
          continue;
        }
      }

      // Bare city heading line without office/date tokens
      if (
        !/\d/u.test(full) &&
        !/\b(?:Mayor|Council|Commissioner|Elected|Appointed|Vacant|Clerk|Office)\b/iu.test(full) &&
        /^[A-Z][A-Za-z .'-]{2,26}$/u.test(full)
      ) {
        currentCity = normalizePlainsUnitName(full, 'city');
      }
    }
  }
  return out;
}

/** Parses Sumner County KS Township Officers PDF (30 townships). */
export function parseKsSumnerTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const line of page) {
      const twpRaw = words(rangeX(line, 10, 82));
      const roleRaw = words(rangeX(line, 82, 138));
      const nameRaw = words(rangeX(line, 138, 232));
      if (twpRaw === '' || roleRaw === '' || nameRaw === '') continue;
      if (/^Township$/iu.test(twpRaw) || /^Office$/iu.test(roleRaw)) continue;
      const office = classifyPlainsOffice(roleRaw, 'township', 'KS');
      if (office === null) continue;
      const unitName = normalizePlainsUnitName(twpRaw, 'township');
      const cand = makeCandidate({
        unitName,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        rawName: nameRaw,
        printedTitle: roleRaw,
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/**
 * Parses Thomas County KS City Councils & Mayors HTML (`.../1226/City-Councils-Mayors`, 5 cities).
 * Reads one table per city (`Name | Position | Term Begin | Term End`, e.g. January 2028 / January 2030)
 * and strips appointed staff, addresses, phones, and emails.
 */
export function parseKsThomasCitiesHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];

  const parseThomasTerm = (raw: string): string | null => {
    const cleaned = words(raw);
    if (cleaned === '') return null;
    const parsed = parsePlainsTermEnd(cleaned);
    if (parsed !== null) return parsed;
    const janYear = /\bJan(?:uary)?\.?\s+(20\d{2})\b/iu.exec(cleaned);
    if (janYear?.[1]) return `${janYear[1]}-01`;
    const bare = /\b(20\d{2})\b/u.exec(cleaned);
    return bare?.[1] ? `${bare[1]}-01` : null;
  };

  $('table').each((_, tableEl) => {
    const $table = $(tableEl);
    const cityHeading = words(
      $table.find('caption').first().text() ||
        $table.prevAll('h1, h2, h3, h4, h5, p, strong').first().text(),
    );
    const cityMatch =
      /^(?:City\s+of\s+)?([A-Za-z][A-Za-z .'-]{1,28}?)(?:\s+(?:City\s+)?(?:Council|Officials|Mayors?))?$/iu.exec(
        cityHeading.replace(/\s*[-–—].*$/u, ''),
      );
    let currentCity = cityMatch?.[1] ? normalizePlainsUnitName(cityMatch[1], 'city') : '';

    $table.find('tr').each((__, tr) => {
      const cells = $(tr)
        .find('th, td')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length === 0) return;
      if (cells.length === 1 && cells[0]) {
        const single = /^(?:City\s+of\s+)?([A-Za-z][A-Za-z .'-]{1,28})$/iu.exec(cells[0]);
        if (single?.[1] && !/^(?:Name|Position|Term)$/iu.test(single[1])) {
          currentCity = normalizePlainsUnitName(single[1], 'city');
        }
        return;
      }
      const [c0 = '', c1 = '', c2 = '', c3 = ''] = cells;
      if (
        /^Name$/iu.test(c0) ||
        /^Position$/iu.test(c1) ||
        /^Title$/iu.test(c1) ||
        currentCity === ''
      ) {
        return;
      }
      if (
        /^(?:City\s+)?(?:Clerk|Treasurer|Attorney|Administrator|Manager|Police|Judge)/iu.test(c1)
      ) {
        return;
      }
      const isMayor = /\bMayor\b/iu.test(c1);
      const isCouncil = /\b(?:Council|Alderman|Ward|Commissioner)\b/iu.test(c1);
      if (!isMayor && !isCouncil) return;
      const wardMatch = /\bWard\s+([0-9A-Z]+)\b/iu.exec(c1);
      const seat = wardMatch?.[1] ? `Ward ${wardMatch[1]}` : null;
      const termStart = parseThomasTerm(c2);
      const termEnd = parseThomasTerm(c3);
      const cand = makeCandidate({
        unitName: currentCity,
        unitKind: 'city',
        officeTitle: isMayor ? 'Mayor' : 'Councilmember',
        bodyName: isMayor ? null : 'City Council',
        seat,
        rawName: c0,
        printedTitle: c1,
        termStart,
        termEnd,
      });
      if (cand !== null) out.push(cand);
    });
  });

  return out;
}

/** Parses Thomas County KS Township Officers HTML (13 townships across `.fr-view` columns). */
export function parseKsThomasTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';

  const blocks: string[] = [];
  $('.fr-view').each((_, el) => {
    const raw = ($(el).html() ?? '')
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/(<\/(?:p|div|li|h[1-6])>)/giu, '\n$1');
    const $b = load(raw);
    for (const line of $b('body')
      .text()
      .replace(/\u00a0/gu, ' ')
      .split('\n')) {
      const w = words(line);
      if (w !== '') blocks.push(w);
    }
  });

  for (const line of blocks) {
    if (/^Effective\s+January/iu.test(line)) continue;
    // Thomas County occasionally puts spaces + street address on the same line after ", Treasurer" / ", Trustee" / ", Clerk"
    const officerMatch = /^([^,\d]+?),\s*(Trustee|Treasurer|Clerk)\b/iu.exec(line);
    if (officerMatch?.[1] && officerMatch[2]) {
      if (currentTwp === '') continue;
      const office = classifyPlainsOffice(officerMatch[2], 'township', 'KS');
      if (office !== null) {
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          rawName: officerMatch[1],
          printedTitle: officerMatch[2],
        });
        if (cand !== null) out.push(cand);
      }
      continue;
    }
    if (/^(?:Phone:|Email|PO\s+Box)/iu.test(line) || /\d/u.test(line)) continue;
    if (/^[A-Za-z][A-Za-z .'-]{1,28}$/u.test(line) && !/,/u.test(line)) {
      currentTwp = normalizePlainsUnitName(line, 'township');
    }
  }
  return out;
}

// ============================================================================
// SOUTH DAKOTA — HTML & PDF DIRECTORIES
// ============================================================================

/** Parses Clay County SD Township Officers 2025 PDF (12 townships). */
export function parseSdClayTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const page of pages) {
    for (const line of page) {
      const left = words(rangeX(line, 20, 212));
      if (left === '' || /^CLAY COUNTY/iu.test(left)) continue;
      const twpMatch = /^(?:\d{1,2}\s*[-–—]\s*)?([A-Z][A-Z .'-]+?)\s+TOWNSHIP\*?$/u.exec(left);
      if (twpMatch?.[1]) {
        currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
        continue;
      }
      if (currentTwp === '') continue;
      const m = /^(CHM|SUPR|CLERK|TREAS|CONST\.?)\s*[-–—]+\s*(.+)$/iu.exec(left);
      if (!m?.[1] || !m[2]) continue;
      const roleCode = m[1].toUpperCase();
      if (roleCode.startsWith('CONST')) continue;
      const titleMap: Readonly<Record<string, string>> = {
        CHM: 'Chairman',
        SUPR: 'Supervisor',
        CLERK: 'Clerk',
        TREAS: 'Treasurer',
      };
      const mapped = titleMap[roleCode];
      if (!mapped) continue;
      const office = classifyPlainsOffice(mapped, 'township', 'SD');
      if (office === null) continue;
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        role: office.role,
        rawName: m[2],
        printedTitle: mapped,
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/** Parses Davison County SD Township Board Members HTML (7 tables, 12 townships). */
export function parseSdDavisonTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';

  $('table tr').each((_, tr) => {
    const col0 = words($(tr).children('td, th').first().text());
    if (col0 === '') return;
    const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(col0);
    if (twpMatch?.[1]) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      return;
    }
    if (currentTwp === '') return;
    // Handles "Joseph Brtna, Supervisor", "Sue Voeltz, Treas", "Ivan Bialas, Jr. Treasurer",
    // "Ron Moller, Vice-Chairman"
    const m =
      /^(.+?)(?:,\s*|\s+)(Vice-?Chairman|Chairman|Supervisor|Clerk|Treas(?:urer)?)\.?$/iu.exec(
        col0,
      );
    if (!m?.[1] || !m[2]) return;
    const roleRaw = m[2];
    const office = classifyPlainsOffice(roleRaw, 'township', 'SD');
    if (office === null) return;
    const cand = makeCandidate({
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      role: office.role,
      rawName: m[1].replace(/,\s*$/u, ''),
      printedTitle: roleRaw,
    });
    if (cand !== null) out.push(cand);
  });
  return out;
}

/**
 * Parses Deuel County SD 2026 Municipal Officials PDF (7 cities and towns: Astoria, Brandt,
 * Clear Lake, Gary, Goodwin, Toronto, Altamont). Table layout with office first (`Mayor`,
 * `President`, `Trustee`, `Council`, `Alderman`, `Ward ...`); skips appointed `Finance Officer`
 * rows and drops street addresses, phones, and emails.
 */
export function parseSdDeuelMunicipalPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentUnit = '';
  let currentKind: DirectoryUnitKind = 'town';

  const classifySdMunicipalOffice = (
    raw: string,
    kind: DirectoryUnitKind,
  ): {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
  } | null => {
    const t = words(raw);
    if (
      /\b(?:Finance\s+Officer|Clerk|Attorney|Auditor|Superintendent|Sheriff|Marshal)\b/iu.test(t)
    ) {
      return null;
    }
    if (/^Mayor$/iu.test(t)) {
      return { officeTitle: 'Mayor', bodyName: null, seat: null };
    }
    if (/^(?:Board\s+)?President$/iu.test(t)) {
      return {
        officeTitle: kind === 'city' ? 'Mayor' : 'President',
        bodyName: kind === 'city' ? null : 'Board of Trustees',
        seat: null,
      };
    }
    if (/^(?:Town\s+)?Trustee\b/iu.test(t) || /^Vice\s+President$/iu.test(t)) {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', seat: null };
    }
    const wardMatch = /\bWard\s+([0-9A-Z]+)\b/iu.exec(t);
    if (/\b(?:Alderman|Council(?:\s*Member)?|Ward)\b/iu.test(t)) {
      return {
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        seat: wardMatch?.[1] ? `Ward ${wardMatch[1]}` : null,
      };
    }
    return null;
  };

  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 0, 165));
      const col1 = words(rangeX(line, 165, 360));
      const full = words(rangeX(line, 0, 620));
      if (full === '' || /^20\d{2}\s+(?:CITY|MUNICIPAL|TOWN)|^DEUEL\s+COUNTY/iu.test(full)) {
        continue;
      }

      const cityHeading = /^(?:CITY\s+OF\s+([A-Za-z .'-]+)|([A-Za-z .'-]+)\s+CITY)$/iu.exec(full);
      if (cityHeading?.[1] || cityHeading?.[2]) {
        currentUnit = normalizePlainsUnitName(cityHeading[1] ?? cityHeading[2] ?? '', 'city');
        currentKind = 'city';
        continue;
      }
      const townHeading = /^(?:TOWN\s+OF\s+([A-Za-z .'-]+)|([A-Za-z .'-]+)\s+TOWN)$/iu.exec(full);
      if (townHeading?.[1] || townHeading?.[2]) {
        currentUnit = normalizePlainsUnitName(townHeading[1] ?? townHeading[2] ?? '', 'town');
        currentKind = 'town';
        continue;
      }

      if (currentUnit !== '' && col0 !== '' && col1 !== '') {
        const office = classifySdMunicipalOffice(col0, currentKind);
        if (office !== null) {
          const nameClean = words(
            col1
              .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
              .replace(/\bP\.?\s*O\.?\s*Box.*$/iu, '')
              .replace(/\b\d+\s+[A-Za-z].*$/u, ''),
          );
          const cand = makeCandidate({
            unitName: currentUnit,
            unitKind: currentKind,
            officeTitle: office.officeTitle,
            bodyName: office.bodyName,
            seat: office.seat,
            rawName: nameClean,
            printedTitle: col0,
          });
          if (cand !== null) out.push(cand);
          continue;
        }
      }

      // Single-line "Office: Name" or "Office  Name" fallback
      if (currentUnit !== '') {
        const inline =
          /^(Mayor|(?:Board\s+)?President|Vice\s+President|(?:Town\s+)?Trustee|Alderman(?:\s+Ward\s+\w+)?|Council(?:\s*Member)?(?:\s+Ward\s+\w+)?|Ward\s+\w+)\s*[:–—-]?\s+([A-Za-z][A-Za-z .'-]{2,40})$/iu.exec(
            full,
          );
        if (inline?.[1] && inline[2]) {
          const office = classifySdMunicipalOffice(inline[1], currentKind);
          if (office !== null) {
            const cand = makeCandidate({
              unitName: currentUnit,
              unitKind: currentKind,
              officeTitle: office.officeTitle,
              bodyName: office.bodyName,
              seat: office.seat,
              rawName: inline[2],
              printedTitle: inline[1],
            });
            if (cand !== null) out.push(cand);
          }
        }
      }
    }
  }
  return out;
}

/** Parses Deuel County SD 2026 Township Officers PDF (16 townships). */
export function parseSdDeuelTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 10, 128));
      const col1 = words(rangeX(line, 128, 308));
      if (col0 === '' || /^2026\s+Township/iu.test(col0)) continue;
      if (/^(?:CHAIRMAN|SUPERVISOR|CLERK|TREASURER|CLERK\/TREASURER|CONSTABLE)$/iu.test(col0)) {
        if (currentTwp === '' || col1 === '' || /^CONSTABLE$/iu.test(col0)) continue;
        const office = classifyPlainsOffice(col0, 'township', 'SD');
        if (office === null) continue;
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          role: office.role,
          rawName: col1,
          printedTitle: col0,
          ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
        if (cand !== null) out.push(cand);
      } else if (col1 === '' && /^[A-Z][A-Z .'-]{1,28}$/u.test(col0)) {
        currentTwp = normalizePlainsUnitName(col0, 'township');
      }
    }
  }
  return out;
}

/** Parses Grant County SD 2025 Revised Township Officers PDF (17 townships). */
export function parseSdGrantTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  let currentRole = '';
  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 70, 190));
      const col1 = words(rangeX(line, 190, 335));
      if (/GRANT COUNTY|OFFICE OF COUNTY AUDITOR/iu.test(col0)) continue;

      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/u.exec(col0);
      if (twpMatch?.[1]) {
        currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
        currentRole = '';
        continue;
      }
      if (currentTwp === '') continue;

      if (/^Supervisors?$/iu.test(col0)) {
        currentRole = 'Supervisor';
      } else if (/^(?:Clerk|Treasurer|Clerk\/Treasurer|Clerk-Treasurer)$/iu.test(col0)) {
        currentRole = col0;
      }
      if (currentRole === '' || col1 === '' || /\d/u.test(col1)) continue;

      const isChair = /,\s*Chairman\b/iu.test(col1);
      const nameClean = words(col1.replace(/,\s*Chairman\b/giu, ''));
      const effectiveRole = isChair ? 'Chairman' : currentRole;
      const office = classifyPlainsOffice(effectiveRole, 'township', 'SD');
      if (office === null) continue;
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        role: office.role,
        rawName: nameClean,
        printedTitle: effectiveRole,
        ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/** Parses Kingsbury County SD Townships HTML (13 townships). */
export function parseSdKingsburyTownshipsHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const line of lines) {
    const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1]) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      continue;
    }
    if (currentTwp === '') continue;
    const m =
      /^(Chairman|Supervisor|Clerk|Treasurer|Clerk\/Treasurer|Clerk-Treasurer)\s*[-–—:]\s*(.+)$/iu.exec(
        line,
      );
    if (!m?.[1] || !m[2]) continue;
    const office = classifyPlainsOffice(m[1], 'township', 'SD');
    if (office === null) continue;
    // Name sits before the next " - " or ", Box " or street digit
    const namePart = words(
      m[2].split(/\s+[-–—]\s+/u)[0]?.replace(/,\s*(?:PO\s+)?Box\b.*$/iu, '') ?? '',
    );
    const cand = makeCandidate({
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      role: office.role,
      rawName: namePart,
      printedTitle: m[1],
      ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    });
    if (cand !== null) out.push(cand);
  }
  return out;
}

/** Parses Lake County SD 2025-2026 Township Officer List PDF (16 townships across 7 pages). */
export function parseSdLakeTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  const isAddressOrContact = (s: string): boolean =>
    s === '' ||
    /\d/u.test(s) ||
    /@|Phone:|E-?mail:|,\s*SD\b|\bSD\s+\d|PO\s+Box|P\.?\s*O\.?\s*Box|Chairman|Supervisor|Clerk|Treasurer|Weed/iu.test(
      s,
    );

  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 750));
      if (/^Township Officer List|^Chairman\s+Supervisor/iu.test(full)) continue;
      const twpRaw = words(rangeX(line, 40, 124));
      if (twpRaw !== '' && !/\d/u.test(twpRaw) && /^[A-Za-z][A-Za-z .'-]{1,25}$/u.test(twpRaw)) {
        currentTwp = normalizePlainsUnitName(twpRaw, 'township');
      }
      if (currentTwp === '') continue;

      const cols: ReadonlyArray<
        readonly [number, number, string, string, string | null, string | null]
      > = [
        [124, 245, 'Chairman', 'Supervisor', 'Board of Supervisors', 'Chair'],
        [245, 405, 'Supervisor', 'Supervisor', 'Board of Supervisors', null],
        [405, 545, 'Clerk', 'Clerk', null, null],
        [545, 670, 'Treasurer', 'Treasurer', null, null],
      ];
      for (const [minX, maxX, printed, officeTitle, bodyName, role] of cols) {
        const cell = words(rangeX(line, minX, maxX));
        if (isAddressOrContact(cell)) continue;
        const cand = makeCandidate({
          unitName: currentTwp,
          unitKind: 'township',
          officeTitle,
          bodyName,
          role,
          rawName: cell,
          printedTitle: printed,
        });
        if (cand !== null) out.push(cand);
      }
    }
  }
  return out;
}

/**
 * Parses CivicPlus Mobile Staff Directory HTML (`/m/directory/department?did=NN`) used by
 * Lincoln County SD (`did=30`, 16 townships) and Ward County ND (`did=41`, townships & cities).
 */
export function parseCivicPlusStaffDirectoryHtml(
  html: string,
  state: 'SD' | 'ND',
): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];

  $('.accordion.directory-accordion').each((_, acc) => {
    const heading = words($(acc).find('a.directory-section-title').first().text());
    if (heading === '') return;

    let unitKind: DirectoryUnitKind | null = null;
    if (/\bTownship$/iu.test(heading)) {
      unitKind = 'township';
    } else if (/^City\s+of\s+|\bCity$/iu.test(heading)) {
      unitKind = 'city';
    } else {
      return;
    }
    const unitName = normalizePlainsUnitName(heading, unitKind);

    $(acc)
      .find('ul.category-staff li.list-group-item')
      .each((__, li) => {
        const nameRaw = words($(li).find('a.fw-bold').first().text());
        const titleRaw = words(
          $(li).find('div.d-sm-block').first().text() || $(li).find('div.d-sm-none').first().text(),
        );
        if (nameRaw === '' || titleRaw === '') return;

        // Lincoln SD prints "Superintendent" for the two non-chair township supervisors.
        // Ward ND has typos like "Treasuer" and "Chairman / Road".
        let normalizedTitle = titleRaw
          .replace(/\bTreasuer\b/giu, 'Treasurer')
          .replace(/\bChariman\b/giu, 'Chairman')
          .replace(/\s*\/\s*Road\b.*$/iu, '');
        if (
          state === 'SD' &&
          unitKind === 'township' &&
          /^Superintendent$/iu.test(normalizedTitle)
        ) {
          normalizedTitle = 'Supervisor';
        }

        const office = classifyPlainsOffice(normalizedTitle, unitKind, state);
        if (office === null) return;
        const cand = makeCandidate({
          unitName,
          unitKind,
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          role: office.role,
          rawName: nameRaw,
          printedTitle: titleRaw,
          ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
        if (cand !== null) out.push(cand);
      });
  });

  return out;
}

/** Parses McCook County SD 2026 Township Officers PDF (16 townships). */
export function parseSdMcCookTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const page of pages) {
    for (const line of page) {
      const full = words(rangeX(line, 0, 700));
      if (/^MCCOOK COUNTY|^\*=Weed|^TOWNSHIP\s+BOARD MEMBER/iu.test(full)) continue;
      const twpRaw = words(rangeX(line, 0, 54));
      if (twpRaw !== '' && /^[A-Z][A-Z .'-]{2,22}$/u.test(twpRaw)) {
        currentTwp = normalizePlainsUnitName(twpRaw, 'township');
      }
      if (currentTwp === '') continue;

      const roleRaw = words(rangeX(line, 54, 108)).replace(/:$/u, '');
      const nameRaw = words(rangeX(line, 108, 242).replace(/\*/gu, ' '));
      if (nameRaw === '' || /^Weed\s*Rep/iu.test(roleRaw)) continue;

      const effectiveRole = roleRaw === '' ? 'Supervisor' : roleRaw;
      const office = classifyPlainsOffice(effectiveRole, 'township', 'SD');
      if (office === null) continue;
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        role: office.role,
        rawName: nameRaw,
        printedTitle: effectiveRole,
        ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/** Parses Miner County SD 2026-2027 Township Officers HTML (16 townships). */
export function parseSdMinerTownshipsHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  for (const line of lines) {
    const twpMatch = /^([A-Z][A-Z .'-]{1,30}?)\s+TOWNSHIP$/u.exec(line);
    if (twpMatch?.[1]) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      continue;
    }
    if (currentTwp === '') continue;
    const m =
      /^(.+?)\s*[-–—]\s*(Chairman|Supervisor|Clerk|Treasurer|Treasurer\/Clerk|Clerk\/Treasurer)$/iu.exec(
        line,
      );
    if (!m?.[1] || !m[2]) continue;
    const roleRaw = m[2];
    const normalizedRole = /^Treasurer\/Clerk$/iu.test(roleRaw) ? 'Clerk/Treasurer' : roleRaw;
    const office = classifyPlainsOffice(normalizedRole, 'township', 'SD');
    if (office === null) continue;
    const cand = makeCandidate({
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      role: office.role,
      rawName: m[1],
      printedTitle: roleRaw,
      ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
    });
    if (cand !== null) out.push(cand);
  }
  return out;
}

// ============================================================================
// NORTH DAKOTA — HTML & PDF DIRECTORIES
// ============================================================================

const ND_BURKE_TWP_ALIASES: Readonly<Record<string, string>> = {
  'leaf mtn': 'Leaf Mountain',
};

/** Parses Burke County ND 2026-2027 Township Officer List PDF (29 townships). */
export function parseNdBurkeTownshipsPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  for (const page of pages) {
    for (const line of page) {
      const twpRaw = words(rangeX(line, 0, 72));
      const nameRaw = words(rangeX(line, 72, 200));
      const roleRaw = words(rangeX(line, 200, 285));
      if (twpRaw === '' || nameRaw === '' || roleRaw === '') continue;
      if (/^Township$/iu.test(twpRaw) || /^Position$/iu.test(roleRaw)) continue;
      if (/\bDEPUTY\b|\bASSESSOR\b/iu.test(roleRaw)) continue;

      const normTwp = normalizePlainsUnitName(twpRaw, 'township');
      const unitName = ND_BURKE_TWP_ALIASES[normTwp.toLowerCase()] ?? normTwp;
      const office = classifyPlainsOffice(roleRaw, 'township', 'ND');
      if (office === null) continue;
      const cand = makeCandidate({
        unitName,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        role: office.role,
        rawName: nameRaw,
        printedTitle: roleRaw,
        ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/** Parses Eddy County ND Township Boards HTML (18 townships under `<h2>... Township</h2>`). */
export function parseNdEddyTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];

  $('h2').each((_, h2) => {
    const heading = words($(h2).text());
    const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(heading);
    if (!twpMatch?.[1]) return;
    const unitName = normalizePlainsUnitName(twpMatch[1], 'township');

    // Walk following sibling `<p>` elements until the next `<header>` / `<h2>`.
    const startNode = $(h2).parent().is('header') ? $(h2).parent() : $(h2);
    let cursor = startNode.next();
    while (cursor.length > 0 && !cursor.is('header, h2, section')) {
      if (cursor.is('p')) {
        const pHtml = (cursor.html() ?? '').replace(/<br\s*\/?>/giu, '\n');
        const $p = load(pHtml);
        const firstLine = words(
          $p('body')
            .text()
            .replace(/\u00a0/gu, ' ')
            .split('\n')[0] ?? '',
        );
        const m = /^(.+?),\s*(.+)$/u.exec(firstLine);
        if (m?.[1] && m[2]) {
          // Repair fused CamelCase typo like "TylerLeichtman" only when single token
          let rawName = words(m[1]);
          if (/^[A-Z][a-z]+[A-Z][a-z]+$/u.test(rawName)) {
            rawName = rawName.replace(/([a-z])([A-Z])/u, '$1 $2');
          }
          const roleRaw = words(m[2])
            .replace(/\bChariman\b/giu, 'Chairman')
            .replace(/^Supervisor\s*[-–—]\s*(?:Chairman|Chm\.?)$/iu, 'Chairman')
            .replace(/^Clk\/?Treas(?:urer)?$/iu, 'Clerk/Treasurer');
          const office = classifyPlainsOffice(roleRaw, 'township', 'ND');
          if (office !== null) {
            const cand = makeCandidate({
              unitName,
              unitKind: 'township',
              officeTitle: office.officeTitle,
              bodyName: office.bodyName,
              role: office.role,
              rawName,
              printedTitle: words(m[2]),
              ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
            });
            if (cand !== null) out.push(cand);
          }
        }
      }
      cursor = cursor.next();
    }
  });
  return out;
}

/** Parses Renville County ND County Directory HTML (Table 1: 24 townships). */
export function parseNdRenvilleTownshipsHtml(html: string): CandidatePlainsRow[] {
  const $ = load(html);
  const out: CandidatePlainsRow[] = [];
  const tables = $('table').toArray();
  const twpTable = tables.find((t) => $(t).find('tr').length >= 10);
  if (!twpTable) return out;

  $(twpTable)
    .find('tr')
    .each((_, tr) => {
      const tds = $(tr).children('td');
      if (tds.length < 2) return;
      const unitRaw = words(tds.eq(0).text());
      if (unitRaw === '' || /County|School/iu.test(unitRaw)) return;
      const unitName = normalizePlainsUnitName(unitRaw, 'township');

      const cellHtml = (tds.eq(1).html() ?? '')
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<\/(?:p|div)>/giu, '\n');
      const $c = load(cellHtml);
      for (const rawLine of $c('body')
        .text()
        .replace(/\u00a0/gu, ' ')
        .split('\n')) {
        const line = words(rawLine);
        if (line === '' || /\bAssessor\b/iu.test(line)) continue;
        // Format: "Jim Thompson, Chrm - Sherwood" | "Corey Westerness - Sherwood" | "Alisha Smith, Clerk-Treas - Sherwood"
        const beforeCity = words(line.split(/\s+[-–—]\s+/u)[0] ?? '');
        if (beforeCity === '') continue;

        let rawName = beforeCity;
        let roleRaw = 'Supervisor';
        const roleMatch =
          /^(.+?),\s*(Chrm\.?|Chairman|Clerk-?Treas(?:urer)?|Clerk|Treasurer)$/iu.exec(beforeCity);
        if (roleMatch?.[1] && roleMatch[2]) {
          rawName = roleMatch[1];
          roleRaw = /^Chrm\.?$/iu.test(roleMatch[2]) ? 'Chairman' : roleMatch[2];
        }

        const office = classifyPlainsOffice(roleRaw, 'township', 'ND');
        if (office === null) continue;
        const cand = makeCandidate({
          unitName,
          unitKind: 'township',
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          role: office.role,
          rawName,
          printedTitle: roleRaw,
          ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
        });
        if (cand !== null) out.push(cand);
      }
    });
  return out;
}

/** Parses Towner County ND Township Officers HTML (28 townships). */
export function parseNdTownerTownshipsHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';
  let pendingRole: string | null = null;

  for (const line of lines) {
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,30}?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1] && !/Towner County|Please click/iu.test(twpMatch[1])) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      pendingRole = null;
      continue;
    }
    if (currentTwp === '') continue;

    if (/^(?:Assessor):?$/iu.test(line)) {
      pendingRole = 'SKIP';
      continue;
    }
    const roleHead =
      /^(Chairman|Chair|Supervisor|Clerk\/Treasurer|Clerk-Treasurer|Clerk|Treasurer):?$/iu.exec(
        line,
      );
    if (roleHead?.[1]) {
      pendingRole = roleHead[1];
      continue;
    }

    if (pendingRole === 'SKIP') continue;
    if (pendingRole !== null) {
      // Skip address/phone/email lines
      if (/\d|@|Email:|PO\s+Box|Hwy/iu.test(line)) continue;
      const office = classifyPlainsOffice(pendingRole, 'township', 'ND');
      const printed = pendingRole;
      pendingRole = null;
      if (office === null) continue;
      const cand = makeCandidate({
        unitName: currentTwp,
        unitKind: 'township',
        officeTitle: office.officeTitle,
        bodyName: office.bodyName,
        role: office.role,
        rawName: line,
        printedTitle: printed,
        ...(office.combinedClerkTreasurer ? { combinedClerkTreasurer: true } : {}),
      });
      if (cand !== null) out.push(cand);
    }
  }
  return out;
}

/** Parses Walsh County ND City Officials PDF (Mayor, Council, Park Board; skips appointed staff). */
export function parseNdWalshCitiesPdf(
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] {
  const out: CandidatePlainsRow[] = [];
  let currentCity = '';
  for (const page of pages) {
    for (const line of page) {
      const col0 = words(rangeX(line, 10, 142));
      const col1 = words(rangeX(line, 142, 240));
      if (/^Name$/iu.test(col0) && /^Title$/iu.test(col1)) continue;

      if (col0 !== '' && col1 === '' && /^[A-Z][A-Z .'-]{2,25}$/u.test(col0)) {
        currentCity = normalizePlainsUnitName(col0, 'city');
        continue;
      }
      if (currentCity === '' || col0 === '' || col1 === '') continue;
      if (/\*\*|Contracted|Vacant/iu.test(col0)) continue;
      if (
        /\b(?:Auditor|Coordinator|Administrator|Assessor|Attorney|Prosecutor|Chief|Supt\.?|Director|Dev\.?|Finacials?|Financials?|Judge)\b/iu.test(
          col1,
        )
      ) {
        continue;
      }

      const nameClean = words(col0.replace(/\(\s*20\d{2}\s*\)/gu, ''));
      if (/^(?:Acting\s+)?Mayor$/iu.test(col1)) {
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: 'Mayor',
          bodyName: null,
          rawName: nameClean,
          printedTitle: col1,
        });
        if (cand !== null) out.push(cand);
      } else if (/^Council\b/iu.test(col1)) {
        const wardMatch = /\b(Ward\s+\d+|At\s+Large)\b/iu.exec(col1);
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: 'Councilmember',
          bodyName: 'City Council',
          seat: wardMatch?.[1] ? words(wardMatch[1]) : null,
          rawName: nameClean,
          printedTitle: col1,
        });
        if (cand !== null) out.push(cand);
      } else if (/^Park\s+Board\b/iu.test(col1)) {
        const role = /\bVice\s+Pres/iu.test(col1)
          ? 'Vice President'
          : /\bPres/iu.test(col1)
            ? 'President'
            : null;
        const cand = makeCandidate({
          unitName: currentCity,
          unitKind: 'city',
          officeTitle: 'Park Board Commissioner',
          bodyName: 'Park Board',
          role,
          rawName: nameClean,
          printedTitle: col1,
        });
        if (cand !== null) out.push(cand);
      }
    }
  }
  return out;
}

// ============================================================================
// DISPATCH HELPERS FOR `plains-county-directories.ts`
// ============================================================================

export function parseMidwestPlainsPdf(
  directory: string,
  pages: readonly (readonly PdfLine[])[],
): CandidatePlainsRow[] | null {
  switch (directory) {
    case 'ks-ford-townships-directory':
      return parseKsFordTownshipsPdf(pages);
    case 'ks-nemaha-townships-directory':
      return parseKsNemahaTownshipsPdf(pages);
    case 'ks-nemaha-cities-directory':
      return parseKsNemahaCitiesPdf(pages);
    case 'ks-stafford-townships-directory':
      return parseKsStaffordTownshipsPdf(pages);
    case 'ks-sumner-townships-directory':
      return parseKsSumnerTownshipsPdf(pages);
    case 'ks-sumner-cities-directory':
      return parseKsSumnerCitiesPdf(pages);
    case 'sd-clay-townships-directory':
      return parseSdClayTownshipsPdf(pages);
    case 'sd-deuel-townships-directory':
      return parseSdDeuelTownshipsPdf(pages);
    case 'sd-deuel-municipal-directory':
      return parseSdDeuelMunicipalPdf(pages);
    case 'sd-grant-townships-directory':
      return parseSdGrantTownshipsPdf(pages);
    case 'sd-lake-townships-directory':
      return parseSdLakeTownshipsPdf(pages);
    case 'sd-mccook-townships-directory':
      return parseSdMcCookTownshipsPdf(pages);
    case 'nd-burke-townships-directory':
      return parseNdBurkeTownshipsPdf(pages);
    case 'nd-walsh-cities-directory':
      return parseNdWalshCitiesPdf(pages);
    default:
      return null;
  }
}

/**
 * Parses Shawnee County KS Township Officers HTML (stacked layout: `<Name> Township` heading,
 * then a title-only line `Trustee|Treasurer|Clerk|Supervisor`, then the officer name on the next
 * line; contact fields are discarded before parsing).
 */
export function parseKsShawneeTownshipsHtml(html: string): CandidatePlainsRow[] {
  const lines = htmlLines(html);
  const out: CandidatePlainsRow[] = [];
  let currentTwp = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,40}?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1] !== undefined && !/Shawnee\s+County|Fire\s+District/iu.test(line)) {
      currentTwp = normalizePlainsUnitName(twpMatch[1], 'township');
      continue;
    }
    if (currentTwp === '') continue;

    // Close township when a Fire District heading appears.
    if (/\bFire\s+District\b/iu.test(line)) {
      currentTwp = '';
      continue;
    }

    const titleMatch = /^(Trustee|Treasurer|Clerk|Supervisor)s?:?$/iu.exec(line);
    if (!titleMatch?.[1]) continue;

    const rawNext = (lines[i + 1] ?? '').replace(/\s*\|.*$/u, '').trim();
    if (rawNext === '') continue;
    const roleLabel = titleMatch[1].charAt(0).toUpperCase() + titleMatch[1].slice(1).toLowerCase();
    const office = classifyPlainsOffice(roleLabel, 'township', 'KS');
    if (office === null) continue;

    const cand = makeCandidate({
      unitName: currentTwp,
      unitKind: 'township',
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      role: office.role,
      rawName: rawNext,
      printedTitle: roleLabel,
    });
    if (cand !== null) {
      out.push(cand);
      i += 1;
    }
  }
  return out;
}

export function parseMidwestPlainsHtml(
  directory: string,
  html: string,
): CandidatePlainsRow[] | null {
  switch (directory) {
    case 'ks-barton-cities-directory':
      return parseKsBartonCitiesHtml(html);
    case 'ks-bourbon-local-directory':
      return parseKsBourbonLocalHtml(html);
    case 'ks-ellsworth-townships-directory':
      return parseKsEllsworthTownshipsHtml(html);
    case 'ks-franklin-townships-directory':
      return parseKsFranklinTownshipsHtml(html);
    case 'ks-pratt-local-directory':
      return parseKsPrattLocalHtml(html);
    case 'ks-shawnee-townships-directory':
      return parseKsShawneeTownshipsHtml(html);
    case 'ks-smith-townships-directory':
      return parseKsSmithTownshipsHtml(html);
    case 'ks-smith-cities-directory':
      return parseKsSmithCitiesHtml(html);
    case 'ks-thomas-townships-directory':
      return parseKsThomasTownshipsHtml(html);
    case 'ks-thomas-cities-directory':
      return parseKsThomasCitiesHtml(html);
    case 'sd-davison-townships-directory':
      return parseSdDavisonTownshipsHtml(html);
    case 'sd-kingsbury-townships-directory':
      return parseSdKingsburyTownshipsHtml(html);
    case 'sd-lincoln-townships-directory':
      return parseCivicPlusStaffDirectoryHtml(html, 'SD');
    case 'sd-miner-townships-directory':
      return parseSdMinerTownshipsHtml(html);
    case 'nd-eddy-townships-directory':
      return parseNdEddyTownshipsHtml(html);
    case 'nd-renville-townships-directory':
      return parseNdRenvilleTownshipsHtml(html);
    case 'nd-towner-townships-directory':
      return parseNdTownerTownshipsHtml(html);
    case 'nd-ward-local-directory':
      return parseCivicPlusStaffDirectoryHtml(html, 'ND');
    default:
      return null;
  }
}
