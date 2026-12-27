// Maine sitting elected county officials and official county websites from the Maine County
// Commissioners Association (MCCA) annual Directory of Maine Counties PDF linked from
// `www.mainecounties.org/directory.html`. Under Me. Const. art. IX, § 10 and Me. Rev. Stat. tit.
// 30-A, Maine's 16 counties elect County Commissioners (by commissioner district), Sheriffs,
// Registers of Deeds (North and South in Aroostook), Judges of Probate, Registers of Probate,
// District Attorneys (by prosecutorial district), and (in non-charter counties) Treasurers.
//
// Reads only county headings, official county websites, commissioner district numbers/names/roles,
// and the elected county officeholder lines (excluding appointed managers/administrators and all
// deputy/assistant staff). Street addresses, P.O. boxes, phone/fax/cell numbers, and email
// addresses are never retained.
import { load } from 'cheerio';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['me-mcca-county-officials'] as const;

export const ME_MCCA_DIRECTORY_PAGE_URL = 'https://www.mainecounties.org/directory.html';
export const ME_COUNTY_COUNT = 16;

export const ME_MCCA_COUNTY_OFFICIALS: DirectorySource = {
  key: 'me-mcca-county-officials',
  state: 'ME',
  name: 'Maine County Commissioners Association Directory of Maine Counties',
  publisher: 'Maine County Commissioners Association',
  url: ME_MCCA_DIRECTORY_PAGE_URL,
  hosts: ['www.mainecounties.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite', 'asOf'],
  notes:
    'Official annual Directory of Maine Counties PDF published by MCCA covering all 16 Maine counties. Extracts sitting elected County Commissioners (by district), Sheriffs, Registers of Deeds, Judges of Probate, Registers of Probate, District Attorneys, Treasurers, and official county websites; strips all addresses, phones, faxes, emails, and appointed/deputy staff.',
};

const MAX_HTML_BYTES = 1_000_000;
const MAX_PDF_BYTES = 12_000_000;

const COUNTY_HEADING_RE = /(?:^\d+\s+)?([A-Z][A-Z]+)\s+COUNTY\s+Incorporated:/u;
const WEBSITE_RE = /\bWebsite:\s*([A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:\/[^\s]*)?)/iu;
const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'mainecounties.org',
  'maineregistryofdeeds.com',
  'maine.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
]);

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|county|deputy|assistant|director|manager|administrator)\b/iu;

const ELECTED_OFFICE_SPECS = [
  { label: 'Sheriff', officeTitle: 'Sheriff', seat: null },
  { label: 'Treasurer', officeTitle: 'County Treasurer', seat: null },
  { label: 'Register of Deeds North', officeTitle: 'Register of Deeds', seat: 'North' },
  { label: 'Register of Deeds South', officeTitle: 'Register of Deeds', seat: 'South' },
  { label: 'Register of Deeds', officeTitle: 'Register of Deeds', seat: null },
  { label: 'Judge of Probate', officeTitle: 'Judge of Probate', seat: null },
  { label: 'Register of Probate', officeTitle: 'Register of Probate', seat: null },
  { label: 'District Attorney', officeTitle: 'District Attorney', seat: null },
] as const;

const DISQUALIFYING_PREFIX_RE = /\b(?:deputy|assistant|chief|acting|interim|associate)\s*$/iu;

const IsoDateSchema = z.iso.date();

const PDF_DATE_RE = /^D:(\d{4})(\d{2})(\d{2})/u;
const TITLE_US_DATE_RE = /\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/u;
const URL_YEAR_RE = /\b(20\d{2})[_-]?directory/iu;

function validIsoDateNotAfter(candidate: string, maxDate: string): string | null {
  if (!IsoDateSchema.safeParse(candidate).success) return null;
  const [y, m, d] = candidate.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    return null;
  }
  return candidate <= maxDate ? candidate : null;
}

/**
 * Extracts the publication/edition date (`YYYY-MM-DD`) of the MCCA Directory PDF from PDF metadata
 * (`ModDate` or `CreationDate`, e.g. `D:20260309...` -> `2026-03-09`), falling back to an explicit
 * date in the PDF title or the edition year in the PDF filename.
 */
export function extractMeMccaPdfEditionDate(
  info: Readonly<Record<string, unknown>> | null | undefined,
  pdfUrl: string,
  readOn: string,
): string | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  if (info !== null && info !== undefined) {
    for (const key of ['ModDate', 'CreationDate'] as const) {
      const val = info[key];
      if (typeof val !== 'string') continue;
      const m = PDF_DATE_RE.exec(val.trim());
      if (m?.[1] && m[2] && m[3]) {
        const parsed = validIsoDateNotAfter(`${m[1]}-${m[2]}-${m[3]}`, readOn);
        if (parsed !== null) return parsed;
      }
    }
    const title = info['Title'];
    if (typeof title === 'string') {
      const m = TITLE_US_DATE_RE.exec(title);
      if (m?.[1] && m[2] && m[3]) {
        const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
        const parsed = validIsoDateNotAfter(iso, readOn);
        if (parsed !== null) return parsed;
      }
    }
  }
  const urlMatch = URL_YEAR_RE.exec(pdfUrl);
  if (urlMatch?.[1]) {
    return validIsoDateNotAfter(`${urlMatch[1]}-01-01`, readOn);
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseWord(raw: string): string {
  const lower = raw.toLowerCase();
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
}

function cleanHonorifics(raw: string): string {
  return words(raw)
    .replace(/,?\s*\b(?:Esq\.?|J\.?D\.?)\b\.?/giu, '')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();
}

function officialMeCountyUrl(raw: string): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${parsed.origin}/`;
}

/** Finds the latest Directory of Maine Counties PDF link on the MCCA directory page. */
export function findMeMccaPdfUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  const candidates: string[] = [];
  $('a[href]').each((_, el) => {
    const href = words($(el).attr('href') ?? '');
    const fileName = href.split('/').pop() ?? '';
    if (/directory.*\.pdf$/iu.test(fileName) && !/advert|sponsor|form/iu.test(fileName)) {
      try {
        candidates.push(new URL(href, baseUrl).toString());
      } catch {
        // Ignore malformed relative href.
      }
    }
  });
  const complete = candidates.find((u) => /complete\.pdf$/iu.test(u));
  return complete ?? candidates[0] ?? null;
}

/**
 * Parses the page texts of the MCCA Directory of Maine Counties PDF into `DirectoryRow` entries.
 * Each element of `pages` is the space-collapsed text of one PDF page in document order.
 */
export function parseMeMccaDirectoryPages(
  pages: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf?: string | null },
  minCounties: number = ME_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (pages.length === 0) return null;
  const asOf =
    source.asOf !== undefined && source.asOf !== null
      ? validIsoDateNotAfter(source.asOf, source.readOn)
      : null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (let idx = 0; idx < pages.length; idx += 1) {
    const page1 = words(pages[idx] ?? '');
    const headingMatch = COUNTY_HEADING_RE.exec(page1);
    if (headingMatch === null) continue;

    const countyTitle = `${titleCaseWord(headingMatch[1] ?? '')} County`;
    const countyKey = countyTitle.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    const page2 = words(pages[idx + 1] ?? '');

    // 1. Optional official county website
    const webMatch = WEBSITE_RE.exec(page1) ?? WEBSITE_RE.exec(page2);
    if (webMatch !== null) {
      const site = officialMeCountyUrl(webMatch[1] ?? '');
      if (site !== null) {
        rows.push(
          directoryRow({
            directory: ME_MCCA_COUNTY_OFFICIALS.key,
            unit: { state: 'ME', name: countyTitle, kind: 'county', county: null },
            unitSite: site,
            sourceUrl: source.sourceUrl,
            quote: `${countyTitle} — ${site}`,
            readOn: source.readOn,
          }),
        );
      }
    }

    // 2. County Commissioners by district on page 1
    const commIdx = page1.search(/\bCounty\s+Commissioners\b/iu);
    if (commIdx >= 0) {
      const commSection = page1.slice(commIdx);
      const commRe =
        /(?:District\s+|Email\s*:\s*\S+(?:\s+[A-Za-z .'-]{2,25}\s+\d{5}(?:-\d{4})?)?\s+)([1-9])\s+([A-Za-z][A-Za-z .,'’-]{2,60}?)(?=\s+(?:Tel|Cell|Home|Work|Office|Comm\.|Fax|Phone|Email|\d{2,}))/giu;
      const seenDistricts = new Set<string>();
      for (const m of commSection.matchAll(commRe)) {
        const distNum = m[1] ?? '';
        if (seenDistricts.has(distNum)) continue;
        let rawEntry = words(m[2] ?? '');
        let role: string | null = null;
        const roleMatch = /\s*,\s*(Vice[- ]?Chair|Chair(?:man|woman|person)?)\s*$/iu.exec(rawEntry);
        if (roleMatch !== null) {
          role = /vice/iu.test(roleMatch[1] ?? '') ? 'Vice-Chair' : 'Chair';
          rawEntry = words(rawEntry.slice(0, roleMatch.index));
        }
        const cleanedName = cleanHonorifics(rawEntry);
        if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
          unread.push(`${countyTitle} District ${distNum} | ${rawEntry}`);
          continue;
        }
        const holder = holderName(cleanedName);
        if (holder === null || hasUnsafeComma(cleanedName, holder)) {
          unread.push(`${countyTitle} District ${distNum} | ${rawEntry}`);
          continue;
        }
        seenDistricts.add(distNum);
        rows.push(
          directoryRow({
            directory: ME_MCCA_COUNTY_OFFICIALS.key,
            unit: { state: 'ME', name: countyTitle, kind: 'county', county: null },
            officeTitle: 'County Commissioner',
            bodyName: 'Board of County Commissioners',
            seat: `District ${distNum}`,
            holder,
            role,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${countyTitle} — County Commissioner District ${distNum}: ${holder.full}${role !== null ? ` (${role})` : ''}`,
            readOn: source.readOn,
            asOf,
          }),
        );
      }
    }

    // 3. Other elected county offices on page 2
    if (page2 !== '') {
      const seenOffices = new Set<string>();
      for (const spec of ELECTED_OFFICE_SPECS) {
        const officeKey = `${spec.officeTitle.toLowerCase()}|${(spec.seat ?? '').toLowerCase()}`;
        if (seenOffices.has(officeKey)) continue;
        // Skip generic "Register of Deeds" if North/South already captured for this county.
        if (
          spec.label === 'Register of Deeds' &&
          (seenOffices.has('register of deeds|north') || seenOffices.has('register of deeds|south'))
        ) {
          continue;
        }

        const labelEsc = spec.label.replace(/\s+/gu, '\\s+');
        const re = new RegExp(
          `(?:^|[\\s.])${labelEsc}\\s*:\\s*([A-Za-z][A-Za-z .,'’-]{2,60}?)(?=\\s+(?:Tel|Phone|Office|Fax|Email|Cell|Home|\\d{2,})|$)`,
          'giu',
        );
        for (const m of page2.matchAll(re)) {
          const matchStart = m.index;
          const prefix = page2.slice(Math.max(0, matchStart - 25), matchStart + 1);
          if (DISQUALIFYING_PREFIX_RE.test(prefix)) continue;

          const rawName = cleanHonorifics(m[1] ?? '');
          if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
            unread.push(`${countyTitle} ${spec.label} | ${m[1] ?? ''}`);
            break;
          }
          const holder = holderName(rawName);
          if (holder === null || hasUnsafeComma(rawName, holder)) {
            unread.push(`${countyTitle} ${spec.label} | ${m[1] ?? ''}`);
            break;
          }
          seenOffices.add(officeKey);
          rows.push(
            directoryRow({
              directory: ME_MCCA_COUNTY_OFFICIALS.key,
              unit: { state: 'ME', name: countyTitle, kind: 'county', county: null },
              officeTitle: spec.officeTitle,
              seat: spec.seat,
              holder,
              selection: 'elected',
              sourceUrl: source.sourceUrl,
              quote: `${countyTitle} — ${spec.label}: ${holder.full}`,
              readOn: source.readOn,
              asOf,
            }),
          );
          break;
        }
      }
    }
  }

  if (seenCounties.size < minCounties) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.seat ?? '').toLowerCase(), (b.seat ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads the MCCA Directory page and extracts the current Maine County Directory PDF. */
export async function readMeMccaCountyOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ME_MCCA_COUNTY_OFFICIALS.key;
  const dirPage = await fetchBody(ctx, ME_MCCA_DIRECTORY_PAGE_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'ME',
  });
  if (dirPage.kind !== 'ok') return readFailure(directory, dirPage);

  const html = new TextDecoder('utf-8').decode(dirPage.bytes);
  const pdfUrl = findMeMccaPdfUrl(html, dirPage.finalUrl);
  if (pdfUrl === null) {
    return { kind: 'format', directory, url: dirPage.finalUrl };
  }

  const pdfFile = await fetchBody(ctx, pdfUrl, {
    class: 'adapter',
    maxBytes: MAX_PDF_BYTES,
    state: 'ME',
  });
  if (pdfFile.kind !== 'ok') return readFailure(directory, pdfFile);

  const pdf = await getDocumentProxy(new Uint8Array(pdfFile.bytes));
  const meta = await pdf.getMetadata().catch(() => null);
  const info =
    meta !== null && typeof meta.info === 'object' ? (meta.info as Record<string, unknown>) : null;
  const asOf = extractMeMccaPdfEditionDate(info, pdfFile.finalUrl, ctx.today);
  const pages: string[] = [];
  for (let p = 1; p <= pdf.numPages; p += 1) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map((item) => ('str' in item ? item.str : '')).join(' ');
    pages.push(words(text));
  }

  const parsed = parseMeMccaDirectoryPages(pages, {
    sourceUrl: pdfFile.finalUrl,
    readOn: ctx.today,
    asOf,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: pdfFile.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
