// New Jersey School Boards Association (NJSBA) public board-of-education directory reader.
//
// Reads public NJ board-of-education directory pages (`https://www.njsba.org/`), extracting
// elected Board of Education members, district names, roles (President / Vice President),
// and term-expiration years while strictly excluding appointed superintendents, school
// business administrators, board secretaries, attorneys, and all contact PII.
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
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nj-njsba'] as const;

export const NJ_NJSBA_DIRECTORY_URL =
  'https://www.njsba.org/about/membership/school-board-directory/';

export const NJ_NJSBA: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'New Jersey School Boards Association Public Board Directory',
  publisher: 'New Jersey School Boards Association',
  url: NJ_NJSBA_DIRECTORY_URL,
  hosts: ['www.njsba.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Reads public New Jersey School Boards Association directory pages for elected Board of Education members, district names, and term-expiration years while strictly excluding appointed superintendents, business administrators, and board secretaries.',
};

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const STAFF_TITLE_RE =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|interim\s+superintendent|chief\s+school\s+administrator|business\s+administrator|school\s+business\s+administrator|sba\b|board\s+secretary|secretary\s+to\s+the\s+board|recording\s+secretary|board\s+attorney|board\s+counsel|general\s+counsel|solicitor|treasurer\s+of\s+school\s+monies|school\s+treasurer|principal|vice\s+principal|director\s+of|supervisor\s+of|coordinator|administrative\s+assistant|executive\s+assistant|student\s+rep(?:resentative)?|student\s+liaison|ex[- ]?officio|staff)\b/iu;

const BOARD_MEMBER_TITLE_RE =
  /\b(?:board\s+(?:member|president|vice\s+president|trustee)|(?:vice\s+)?president|boe\s+member|trustee|member|sending\s+district\s+rep(?:resentative)?)\b/iu;

const HONORIFIC_RE = /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const SEAT_RE = /\b((?:Ward|District|Region|Seat|Sending\s+District)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeTermEnd(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(text);
  if (iso?.[1]) return iso[1];
  const year = /\b(20\d{2})\b/u.exec(text);
  return year?.[1] ?? null;
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .replace(/\s*[|–—-]\s*New\s+Jersey\s+School\s+Boards\s+Association.*$/iu, '')
    .replace(/\s+Board\s+of\s+Education$/iu, '')
    .trim();
}

function classifyNjBoardRole(rawTitle: string): {
  readonly role: string | null;
  readonly seat: string | null;
} | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;
  if (!BOARD_MEMBER_TITLE_RE.test(title)) return null;

  let role: string | null = null;
  if (/\bVice[- ]?President\b/iu.test(title)) role = 'Vice President';
  else if (/\bPresident\b/iu.test(title)) role = 'President';

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;
  return { role, seat };
}

/** Extracts public NJSBA district profile URLs from an index page. */
export function extractNjNjsbaDistrictUrls(
  html: string,
  baseUrl = NJ_NJSBA_DIRECTORY_URL,
): string[] {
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
    if (host !== 'www.njsba.org' && host !== 'njsba.org') continue;
    if (/\/(?:login|signin|portal|members-only|account)\b/iu.test(resolved.pathname)) continue;
    if (
      !/\/(?:school-board-directory|district|districts|board)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(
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

const NjsbaMemberJsonSchema = z.object({
  district: z.string().min(1),
  county: z.string().nullable().optional(),
  name: z.string().min(1),
  title: z.string().min(1),
  seat: z.string().nullable().optional(),
  termEnd: z.union([z.string(), z.number()]).nullable().optional(),
});

const NjsbaDirectoryJsonSchema = z.object({
  members: z.array(NjsbaMemberJsonSchema),
});

/**
 * Parses an NJSBA public directory JSON payload into clean `DirectoryRow`s,
 * rejecting superintendents, business administrators, board secretaries, and PII.
 */
export function parseNjNjsbaDirectoryJson(
  payload: unknown,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const parsed = NjsbaDirectoryJsonSchema.safeParse(payload);
  if (!parsed.success) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const item of parsed.data.members) {
    const district = normalizeDistrictName(item.district);
    if (district === '' || looksPersonal(district)) continue;
    const classified = classifyNjBoardRole(item.title);
    if (classified === null) continue;

    const county =
      item.county && !looksPersonal(item.county)
        ? words(item.county.replace(/\s+County$/iu, ''))
        : null;
    const seat = item.seat && !looksPersonal(item.seat) ? words(item.seat) : classified.seat;
    const termEnd = normalizeTermEnd(item.termEnd != null ? String(item.termEnd) : null);

    if (isExplicitVacancyText(item.name)) {
      const vacKey = `${district.toLowerCase()}|${seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      rawRows.push(
        directoryRow({
          directory: NJ_NJSBA.key,
          unit: { state: 'NJ', name: district, kind: 'school_district', county },
          officeTitle: 'Board of Education Member',
          bodyName: 'Board of Education',
          seat,
          holder: null,
          role: classified.role,
          termEnd,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: words(`${district} | ${item.title} | Vacant`),
          readOn: opts.readOn,
          vacant: true,
        }),
      );
      continue;
    }

    const cleanName = words(item.name.replace(HONORIFIC_RE, ''));
    if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
      unread.push(`NJ ${district}: skipped non-person board entry`);
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`NJ ${district}: unparsed board member name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupKey = `${district.toLowerCase()}|${personId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: NJ_NJSBA.key,
        unit: { state: 'NJ', name: district, kind: 'school_district', county },
        officeTitle: 'Board of Education Member',
        bodyName: 'Board of Education',
        seat,
        holder,
        role: classified.role,
        termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${district} | ${item.title} | ${holder.full}${termEnd ? ` | Term Expires: ${termEnd}` : ''}`,
        ),
        readOn: opts.readOn,
      }),
    );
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

/**
 * Parses an NJSBA public HTML directory page (single-district profile or multi-district table)
 * into clean `DirectoryRow`s.
 */
export function parseNjNjsbaDirectoryHtml(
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

  const pageDistrict = normalizeDistrictName(
    opts.districtName ??
      (words($('h1, .district-name').first().text()) || words($('title').first().text())),
  );
  const countyMatch =
    /\bCounty\s*:\s*([A-Z][A-Za-z.\s'-]{1,28}?)(?:\s+County)?(?:\s*\||$|\n)/u.exec(
      words($.root().text()),
    );
  const pageCounty =
    countyMatch?.[1] && !looksPersonal(countyMatch[1]) ? words(countyMatch[1]) : null;

  const members: z.infer<typeof NjsbaMemberJsonSchema>[] = [];

  for (const table of $('table').toArray()) {
    const headers = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const distIdx = headers.findIndex((h) => /\b(?:district|school\s+district|board)\b/iu.test(h));
    const countyIdx = headers.findIndex((h) => /\bcounty\b/iu.test(h));
    const nameIdx = headers.findIndex((h) => /\b(?:name|member|official)\b/iu.test(h));
    const titleIdx = headers.findIndex((h) => /\b(?:title|role|office|position)\b/iu.test(h));
    const termIdx = headers.findIndex((h) => /\b(?:term|expir|ends?)\b/iu.test(h));
    const seatIdx = headers.findIndex((h) => /\b(?:seat|ward|sending|region)\b/iu.test(h));

    if (nameIdx < 0 || titleIdx < 0) continue;

    for (const tr of $(table).find('tr').slice(1).toArray()) {
      const tds = $(tr).find('td').toArray();
      if (tds.length <= Math.max(nameIdx, titleIdx)) continue;
      const cleanCell = (idx: number): string => {
        if (idx < 0 || !tds[idx]) return '';
        const clone = $(tds[idx]).clone();
        clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
        return words(clone.text());
      };

      const district = distIdx >= 0 ? cleanCell(distIdx) : pageDistrict;
      const name = cleanCell(nameIdx);
      const title = cleanCell(titleIdx);
      if (district === '' || name === '' || title === '') continue;

      members.push({
        district,
        county: countyIdx >= 0 ? cleanCell(countyIdx) || null : pageCounty,
        name,
        title,
        seat: seatIdx >= 0 ? cleanCell(seatIdx) || null : null,
        termEnd: termIdx >= 0 ? cleanCell(termIdx) || null : null,
      });
    }
  }

  for (const card of $('.board-member, .njsba-member, .boe-member').toArray()) {
    const clone = $(card).clone();
    clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
    const district = words(clone.find('.district, .district-name').first().text()) || pageDistrict;
    const name = words(clone.find('.name, .member-name, h3, h4').first().text());
    const title = words(clone.find('.title, .role, .position').first().text()) || 'Board Member';
    const termText = words(clone.find('.term, .term-end').first().text());
    const seatText = words(clone.find('.seat, .ward').first().text());
    if (district !== '' && name !== '') {
      members.push({
        district,
        county: pageCounty,
        name,
        title,
        seat: seatText || null,
        termEnd: termText || null,
      });
    }
  }

  if (members.length === 0) return { rows: [], unread: [] };
  return parseNjNjsbaDirectoryJson({ members }, opts);
}

export type NjNjsbaOptions = {
  /** Optional cap on district pages fetched. */
  readonly maxDistricts?: number;
};

/** Fetches the public NJSBA directory via `ctx.fetcher` and parses elected BOE members. */
export async function readNjNjsba(
  ctx: RunContext,
  options: NjNjsbaOptions = {},
): Promise<DirectoryRead> {
  const directory = NJ_NJSBA.key;
  const indexRes = await fetchBody(ctx, NJ_NJSBA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NJ',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const text = new TextDecoder('utf-8').decode(indexRes.bytes);
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const json: unknown = JSON.parse(trimmed);
      const parsed = parseNjNjsbaDirectoryJson(json, {
        sourceUrl: indexRes.finalUrl,
        readOn: ctx.today,
      });
      if (parsed === null || parsed.rows.length === 0) {
        return { kind: 'format', directory, url: indexRes.finalUrl };
      }
      return {
        kind: 'ok',
        directory,
        rows: parsed.rows,
        counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
        refused: [],
        failed: [],
        unreadLines: parsed.unread,
      };
    } catch {
      return { kind: 'format', directory, url: indexRes.finalUrl };
    }
  }

  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const inlineParsed = parseNjNjsbaDirectoryHtml(text, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (inlineParsed !== null) {
    rawRows.push(...inlineParsed.rows);
    unreadLines.push(...inlineParsed.unread);
  }

  const districtUrls = extractNjNjsbaDistrictUrls(text, indexRes.finalUrl);
  const targets =
    options.maxDistricts !== undefined ? districtUrls.slice(0, options.maxDistricts) : districtUrls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'NJ',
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
    const parsed = parseNjNjsbaDirectoryHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? NJ_NJSBA_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: NJ_NJSBA_DIRECTORY_URL };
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
