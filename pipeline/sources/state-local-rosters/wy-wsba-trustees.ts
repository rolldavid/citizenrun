// Wyoming School Boards Association (WSBA) public school district trustee directory reader.
//
// Reads public Wyoming school board trustee directory pages (`https://www.wsba-wy.org/`),
// extracting elected Board of Trustees members (Chairman, Vice Chairman, Clerk, Treasurer,
// and Trustee per Wyo. Stat. § 21-3-105), trustee areas, and term-end years while strictly
// excluding appointed superintendents, business managers, executive secretaries, and all PII.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isNonPersonDirectoryPhrase,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wy-wsba-trustees'] as const;

export const WY_WSBA_DIRECTORY_URL = 'https://www.wsba-wy.org/school-districts/';

export const WY_WSBA_TRUSTEES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WY',
  name: 'Wyoming School Boards Association Trustee Directory',
  publisher: 'Wyoming School Boards Association',
  url: WY_WSBA_DIRECTORY_URL,
  hosts: ['www.wsba-wy.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Reads public Wyoming School Boards Association directory pages for elected school district trustees and board officers across Wyoming school districts while excluding superintendents, business managers, and all contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'wsba-wy.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
]);

const STAFF_TITLE_RE =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|interim\s+superintendent|business\s+manager|business\s+director|finance\s+director|cfo\b|administrative\s+assistant|executive\s+assistant|executive\s+secretary|board\s+secretary|secretary\s+to\s+the\s+board|recording\s+secretary|attorney|counsel|principal|director\s+of|coordinator|hr\s+director|student\s+rep(?:resentative)?|staff)\b/iu;

const TRUSTEE_TITLE_RE =
  /\b(?:trustee|board\s+member|(?:vice[- ]?)?chair(?:man|woman|person)?|clerk|treasurer|member)\b/iu;

const SEAT_RE =
  /\b((?:Trustee\s+Area|Area|Sub-?District|District|Zone|Seat)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Trustee|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanOfficialSite(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .replace(/\s*[|–—-]\s*Wyoming\s+School\s+Boards\s+Association.*$/iu, '')
    .replace(/\s+Board\s+of\s+Trustees$/iu, '')
    .trim();
}

function extractWyCountyFromDistrict(name: string): string | null {
  const m = /^([A-Z][A-Za-z.\s'-]{1,24}?)\s+County\s+School\s+District/u.exec(name);
  return m?.[1] ? words(m[1]) : null;
}

function classifyWyTrusteeTitle(rawTitle: string): {
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;
  if (!TRUSTEE_TITLE_RE.test(title)) return null;

  let role: string | null = null;
  if (/\bVice[- ]?Chair(?:man|woman|person)?\b/iu.test(title)) role = 'Vice Chair';
  else if (/\bChair(?:man|woman|person)?\b/iu.test(title)) role = 'Chair';
  else if (/\bClerk\b/iu.test(title)) role = 'Clerk';
  else if (/\bTreasurer\b/iu.test(title)) role = 'Treasurer';

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;
  return { role, seat };
}

/** Extracts public WSBA district profile URLs from an index page. */
export function extractWyWsbaDistrictUrls(html: string, baseUrl = WY_WSBA_DIRECTORY_URL): string[] {
  const $ = load(html);
  const urls = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href')?.trim();
    if (!href || /^(?:mailto|tel|javascript):/iu.test(href)) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol === 'http:') resolved.protocol = 'https:';
    if (resolved.protocol !== 'https:') continue;
    const host = resolved.hostname.toLowerCase();
    if (host !== 'www.wsba-wy.org' && host !== 'wsba-wy.org') continue;
    if (/\/(?:login|signin|portal|members-only|account)\b/iu.test(resolved.pathname)) continue;
    if (
      !/\/(?:school-districts|districts|trustees)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(
        resolved.pathname,
      )
    ) {
      continue;
    }
    resolved.hash = '';
    resolved.search = '';
    urls.add(resolved.href);
  }
  return [...urls].sort(byteOrder);
}

/**
 * Parses Wyoming School Boards Association trustee directory HTML (multi-district or single-district)
 * into clean `DirectoryRow`s.
 */
export function parseWyWsbaTrusteesHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly districtName?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript').remove();

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const sections = $('.district-card, .wsba-district, section.district').toArray();
  const blocks = sections.length > 0 ? sections : [$.root()[0]];

  for (const block of blocks) {
    if (!block) continue;
    const container = $(block);
    const districtHeading =
      sections.length > 0
        ? words(container.find('h2, h3, .district-name').first().text())
        : (opts.districtName ??
          (words(container.find('h1').first().text()) || words($('title').first().text())));
    const pageDistrict = normalizeDistrictName(districtHeading);

    let unitSite: string | null = null;
    for (const a of container.find('a[href]').toArray()) {
      const label = words($(a).text());
      if (
        /\b(?:website|district\s+site|homepage)\b/iu.test(label) ||
        $(a).hasClass('district-site')
      ) {
        unitSite = cleanOfficialSite($(a).attr('href'));
        if (unitSite !== null) break;
      }
    }

    const pushTrustee = (
      districtRaw: string,
      rawTitle: string,
      rawName: string,
      rawSeat: string | null,
      rawTerm: string | null,
    ) => {
      const district = normalizeDistrictName(districtRaw);
      if (district === '' || looksPersonal(district)) return;
      const classified = classifyWyTrusteeTitle(rawTitle);
      if (classified === null) return;

      const county = extractWyCountyFromDistrict(district);
      const seat = rawSeat && !looksPersonal(rawSeat) ? words(rawSeat) : classified.seat;
      const termMatch = rawTerm ? /\b(20\d{2})\b/u.exec(rawTerm) : null;
      const termEnd = termMatch?.[1] ?? null;

      if (isExplicitVacancyText(rawName)) {
        const vacKey = `${district.toLowerCase()}|${seat ?? ''}|vacant`;
        if (seen.has(vacKey)) return;
        seen.add(vacKey);
        rawRows.push(
          directoryRow({
            directory: WY_WSBA_TRUSTEES.key,
            unit: { state: 'WY', name: district, kind: 'school_district', county },
            officeTitle: 'School Board Trustee',
            bodyName: 'Board of Trustees',
            seat,
            holder: null,
            role: classified.role,
            termEnd,
            selection: 'elected',
            unitSite,
            sourceUrl: opts.sourceUrl,
            quote: words(`${district} | ${rawTitle} | Vacant`),
            readOn: opts.readOn,
            vacant: true,
          }),
        );
        return;
      }

      const cleanName = words(rawName.replace(HONORIFIC_RE, ''));
      if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
        unread.push(`WY ${district}: skipped non-person trustee`);
        return;
      }

      const holder = holderName(cleanName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanName, holder)
      ) {
        unread.push(`WY ${district}: unparsed trustee name`);
        return;
      }

      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupKey = `${district.toLowerCase()}|${personId}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: WY_WSBA_TRUSTEES.key,
          unit: { state: 'WY', name: district, kind: 'school_district', county },
          officeTitle: 'School Board Trustee',
          bodyName: 'Board of Trustees',
          seat,
          holder,
          role: classified.role,
          termEnd,
          selection: 'elected',
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(
            `${district} | ${rawTitle} | ${holder.full}${termEnd ? ` | Term Expires: ${termEnd}` : ''}`,
          ),
          readOn: opts.readOn,
        }),
      );
    };

    for (const table of container.find('table').toArray()) {
      const headers = $(table)
        .find('tr')
        .first()
        .find('th, td')
        .toArray()
        .map((cell) => words($(cell).text()).toLowerCase());
      const distIdx = headers.findIndex((h) => /\b(?:district|school\s+district)\b/iu.test(h));
      const nameIdx = headers.findIndex((h) => /\b(?:name|trustee|member)\b/iu.test(h));
      const titleIdx = headers.findIndex((h) => /\b(?:title|role|office|position)\b/iu.test(h));
      const seatIdx = headers.findIndex((h) => /\b(?:area|zone|seat|sub-?district)\b/iu.test(h));
      const termIdx = headers.findIndex((h) => /\b(?:term|expir|ends?)\b/iu.test(h));

      if (nameIdx < 0) continue;
      for (const tr of $(table).find('tr').slice(1).toArray()) {
        const tds = $(tr).find('td').toArray();
        const cell = (idx: number): string => {
          if (idx < 0 || !tds[idx]) return '';
          const clone = $(tds[idx]).clone();
          clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
          return words(clone.text());
        };
        const district = distIdx >= 0 ? cell(distIdx) : pageDistrict;
        const name = cell(nameIdx);
        const title = titleIdx >= 0 ? cell(titleIdx) : 'Trustee';
        if (district === '' || name === '') continue;
        pushTrustee(
          district,
          title,
          name,
          seatIdx >= 0 ? cell(seatIdx) || null : null,
          termIdx >= 0 ? cell(termIdx) || null : null,
        );
      }
    }

    for (const card of container.find('.trustee-card, .board-member, li.trustee').toArray()) {
      const clone = $(card).clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
      const name = words(clone.find('.name, .trustee-name, strong, h4').first().text());
      const title = words(clone.find('.title, .role, .office').first().text()) || 'Trustee';
      const seat = words(clone.find('.area, .seat, .zone').first().text()) || null;
      const term = words(clone.find('.term, .term-end').first().text()) || null;
      if (pageDistrict !== '' && name !== '') {
        pushTrustee(pageDistrict, title, name, seat, term);
      }
    }
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full ?? ''}`,
    ),
  );

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

export type WyWsbaOptions = {
  /** Optional cap on district profile pages fetched. */
  readonly maxDistricts?: number;
};

/** Fetches the public WSBA school-district trustee directory via `ctx.fetcher`. */
export async function readWyWsbaTrustees(
  ctx: RunContext,
  options: WyWsbaOptions = {},
): Promise<DirectoryRead> {
  const directory = WY_WSBA_TRUSTEES.key;
  const indexRes = await fetchBody(ctx, WY_WSBA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'WY',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const inlineParsed = parseWyWsbaTrusteesHtml(indexHtml, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (inlineParsed !== null) {
    rawRows.push(...inlineParsed.rows);
    unreadLines.push(...inlineParsed.unread);
  }

  const urls = extractWyWsbaDistrictUrls(indexHtml, indexRes.finalUrl);
  const targets = options.maxDistricts !== undefined ? urls.slice(0, options.maxDistricts) : urls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'WY',
    });
    if (page.kind === 'refused') {
      refused.push(url);
      break;
    }
    if (page.kind === 'deferred') break;
    if (page.kind === 'fetch_error') {
      failed.push(url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseWyWsbaTrusteesHtml(html, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(url);
      continue;
    }
    rawRows.push(...parsed.rows);
    unreadLines.push(...parsed.unread);
  }

  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return refused.length > 0
      ? { kind: 'refused', directory, url: refused[0] ?? WY_WSBA_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: WY_WSBA_DIRECTORY_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines: withoutContact(unreadLines),
  };
}
