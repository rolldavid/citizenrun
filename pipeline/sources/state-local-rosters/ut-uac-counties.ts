// Utah Association of Counties (UAC) public county officers directory reader.
//
// Reads public Utah county directory pages (`https://www.uacnet.org/`), extracting elected
// County Commissioners / Council Members, County Mayor, County Attorney, Assessor, Auditor,
// Clerk, Clerk/Auditor, Recorder, Sheriff, Surveyor, and Treasurer across Utah's 29 counties
// while excluding appointed county managers, deputies, directors, and all contact PII.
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

export const SOURCE_IDS = ['ut-uac-counties'] as const;

export const UT_UAC_DIRECTORY_URL = 'https://www.uacnet.org/county-directory/';

export const UT_UAC_COUNTIES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'UT',
  name: 'Utah Association of Counties Directory',
  publisher: 'Utah Association of Counties',
  url: UT_UAC_DIRECTORY_URL,
  hosts: ['www.uacnet.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'party',
    'termEnd',
    'selection',
    'unitSite',
  ],
  notes:
    'Reads public Utah Association of Counties directory pages for elected county commissioners, council members, and statutory county officers across Utah counties while excluding appointed county managers, deputies, and all contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'uacnet.org',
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
  /\b(?:county\s+manager|county\s+administrator|deputy\s+(?:clerk|auditor|assessor|recorder|treasurer|sheriff|attorney|surveyor|mayor)|chief\s+deputy|assistant\s+(?:attorney|county|clerk|auditor|manager|administrator)|finance\s+director|hr\s+director|human\s+resources|it\s+director|public\s+works|planning\s+director|economic\s+development|administrative\s+assistant|executive\s+assistant|secretary|office\s+manager|staff|director\s+of|justice\s+court\s+judge)\b/iu;

const SEAT_RE = /\b((?:District|Seat|Position)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Commissioner|Council(?:member|man|woman)|Sheriff|Mayor|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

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

function normalizeUtCountyName(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s*[|–—-]\s*Utah\s+Association\s+of\s+Counties.*$/iu, '')
    .replace(/,\s*(?:UT|Utah)$/iu, '')
    .trim();
  if (cleaned === '') return '';
  return /\bCounty$/iu.test(cleaned) ? cleaned : `${cleaned} County`;
}

type ClassifiedUtTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies a Utah statutory elected county officer title, rejecting appointed staff and deputies. */
export function classifyUtUacTitle(rawTitle: string): ClassifiedUtTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;

  if (/\bCounty\s+Mayor\b/iu.test(title)) {
    return { officeTitle: 'County Mayor', bodyName: null, role: null, seat: null };
  }
  if (
    /\bCounty\s+Council(?:\s*(?:Member|Chair|Vice\s+Chair))?\b|\bCouncil\s*Member\b/iu.test(title)
  ) {
    let role: string | null = null;
    if (/\bVice[- ]?Chair/iu.test(title)) role = 'Vice Chair';
    else if (/\bChair/iu.test(title)) role = 'Chair';
    return {
      officeTitle: 'County Council Member',
      bodyName: 'County Council',
      role,
      seat,
    };
  }
  if (/\b(?:County\s+)?Commissioner\b/iu.test(title)) {
    let role: string | null = null;
    if (/\bVice[- ]?Chair/iu.test(title)) role = 'Vice Chair';
    else if (/\bChair/iu.test(title)) role = 'Chair';
    return {
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
      role,
      seat,
    };
  }
  if (/\bClerk\s*[-/&]\s*Auditor\b|\bClerk\s+and\s+Auditor\b/iu.test(title)) {
    return { officeTitle: 'County Clerk/Auditor', bodyName: null, role: null, seat: null };
  }
  if (/\bRecorder\s*[-/&]\s*Surveyor\b|\bRecorder\s+and\s+Surveyor\b/iu.test(title)) {
    return { officeTitle: 'County Recorder/Surveyor', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Attorney\b/iu.test(title)) {
    return { officeTitle: 'County Attorney', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Assessor\b/iu.test(title)) {
    return { officeTitle: 'County Assessor', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Auditor\b/iu.test(title)) {
    return { officeTitle: 'County Auditor', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Clerk\b/iu.test(title)) {
    return { officeTitle: 'County Clerk', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Recorder\b/iu.test(title)) {
    return { officeTitle: 'County Recorder', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Sheriff\b/iu.test(title)) {
    return { officeTitle: 'County Sheriff', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Surveyor\b/iu.test(title)) {
    return { officeTitle: 'County Surveyor', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:County\s+)?Treasurer\b/iu.test(title)) {
    return { officeTitle: 'County Treasurer', bodyName: null, role: null, seat: null };
  }
  return null;
}

/** Extracts public UAC county profile URLs from an index page. */
export function extractUtUacCountyUrls(html: string, baseUrl = UT_UAC_DIRECTORY_URL): string[] {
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
    if (host !== 'www.uacnet.org' && host !== 'uacnet.org') continue;
    if (/\/(?:login|signin|portal|members-only|account)\b/iu.test(resolved.pathname)) continue;
    if (
      !/\/(?:county-directory|counties|county)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(resolved.pathname)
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
 * Parses Utah Association of Counties public directory HTML (single county or multi-county table)
 * into clean `DirectoryRow`s.
 */
export function parseUtUacCountyHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly countyName?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript').remove();

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const sections = $('.county-card, .uac-county, section.county').toArray();
  const blocks = sections.length > 0 ? sections : [$.root()[0]];

  for (const block of blocks) {
    if (!block) continue;
    const container = $(block);
    const countyHeading =
      sections.length > 0
        ? words(container.find('h2, h3, .county-name').first().text())
        : (opts.countyName ??
          (words(container.find('h1').first().text()) || words($('title').first().text())));
    const pageCounty = normalizeUtCountyName(countyHeading);

    let unitSite: string | null = null;
    for (const a of container.find('a[href]').toArray()) {
      const label = words($(a).text());
      if (/\b(?:website|county\s+site|official\s+site|homepage)\b/iu.test(label)) {
        unitSite = cleanOfficialSite($(a).attr('href'));
        if (unitSite !== null) break;
      }
    }

    const pushOfficer = (
      countyRaw: string,
      rawTitle: string,
      rawName: string,
      rawParty: string | null,
      rawTerm: string | null,
    ) => {
      const county = normalizeUtCountyName(countyRaw);
      if (county === '' || looksPersonal(county)) return;
      const classified = classifyUtUacTitle(rawTitle);
      if (classified === null) return;

      const party =
        rawParty &&
        /^(?:R|D|Republican|Democrat(?:ic)?|Independent|Nonpartisan|Unaffiliated)$/iu.test(
          words(rawParty),
        )
          ? words(rawParty)
          : null;
      const termMatch = rawTerm ? /\b(20\d{2})\b/u.exec(rawTerm) : null;
      const termEnd = termMatch?.[1] ?? null;

      if (isExplicitVacancyText(rawName)) {
        const vacKey = `${county.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
        if (seen.has(vacKey)) return;
        seen.add(vacKey);
        rawRows.push(
          directoryRow({
            directory: UT_UAC_COUNTIES.key,
            unit: { state: 'UT', name: county, kind: 'county', county: null },
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: classified.seat,
            holder: null,
            role: classified.role,
            party,
            termEnd,
            selection: 'elected',
            unitSite,
            sourceUrl: opts.sourceUrl,
            quote: words(`${county} | ${rawTitle} | Vacant`),
            readOn: opts.readOn,
            vacant: true,
          }),
        );
        return;
      }

      const cleanName = words(rawName.replace(HONORIFIC_RE, ''));
      if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
        unread.push(`UT ${county}: skipped non-person ${classified.officeTitle}`);
        return;
      }

      const holder = holderName(cleanName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanName, holder)
      ) {
        unread.push(`UT ${county}: unparsed ${classified.officeTitle} name`);
        return;
      }

      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupKey = `${county.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: UT_UAC_COUNTIES.key,
          unit: { state: 'UT', name: county, kind: 'county', county: null },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder,
          role: classified.role,
          party,
          termEnd,
          selection: 'elected',
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${county} | ${rawTitle} | ${holder.full}`),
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
      const countyIdx = headers.findIndex((h) => /\bcounty\b/iu.test(h));
      const titleIdx = headers.findIndex((h) => /\b(?:office|title|position|role)\b/iu.test(h));
      const nameIdx = headers.findIndex((h) => /\b(?:name|official|officer)\b/iu.test(h));
      const partyIdx = headers.findIndex((h) => /\bparty\b/iu.test(h));
      const termIdx = headers.findIndex((h) => /\b(?:term|expir|ends?)\b/iu.test(h));

      if (titleIdx < 0 || nameIdx < 0) continue;
      for (const tr of $(table).find('tr').slice(1).toArray()) {
        const tds = $(tr).find('td').toArray();
        const cell = (idx: number): string => {
          if (idx < 0 || !tds[idx]) return '';
          const clone = $(tds[idx]).clone();
          clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
          return words(clone.text());
        };
        const county = countyIdx >= 0 ? cell(countyIdx) : pageCounty;
        const title = cell(titleIdx);
        const name = cell(nameIdx);
        if (county === '' || title === '' || name === '') continue;
        pushOfficer(
          county,
          title,
          name,
          partyIdx >= 0 ? cell(partyIdx) || null : null,
          termIdx >= 0 ? cell(termIdx) || null : null,
        );
      }
    }

    for (const card of container.find('.official-card, .uac-official, dl dt').toArray()) {
      const el = $(card);
      if (card.tagName.toLowerCase() === 'dt') {
        const dd = el.next('dd');
        if (dd.length > 0 && pageCounty !== '') {
          const clone = dd.clone();
          clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
          pushOfficer(pageCounty, words(el.text()), words(clone.text()), null, null);
        }
        continue;
      }
      const clone = el.clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
      const title = words(clone.find('.title, .office, .position, strong').first().text());
      const name = words(clone.find('.name, .official-name').first().text());
      const party = words(clone.find('.party').first().text()) || null;
      const term = words(clone.find('.term').first().text()) || null;
      if (pageCounty !== '' && title !== '' && name !== '') {
        pushOfficer(pageCounty, title, name, party, term);
      }
    }
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

export type UtUacOptions = {
  /** Optional cap on county profile pages fetched. */
  readonly maxCounties?: number;
};

/** Fetches the public Utah Association of Counties directory via `ctx.fetcher`. */
export async function readUtUacCounties(
  ctx: RunContext,
  options: UtUacOptions = {},
): Promise<DirectoryRead> {
  const directory = UT_UAC_COUNTIES.key;
  const indexRes = await fetchBody(ctx, UT_UAC_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'UT',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const inlineParsed = parseUtUacCountyHtml(indexHtml, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (inlineParsed !== null) {
    rawRows.push(...inlineParsed.rows);
    unreadLines.push(...inlineParsed.unread);
  }

  const urls = extractUtUacCountyUrls(indexHtml, indexRes.finalUrl);
  const targets = options.maxCounties !== undefined ? urls.slice(0, options.maxCounties) : urls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'UT',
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
    const parsed = parseUtUacCountyHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? UT_UAC_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: UT_UAC_DIRECTORY_URL };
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
