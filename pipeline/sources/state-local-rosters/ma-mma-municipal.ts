// Massachusetts Municipal Association (MMA) public community profile directory reader.
//
// Reads public Massachusetts community profile pages (`https://www.mma.org/community/`),
// covering all 351 Massachusetts cities and towns. Extracts elected Mayor, City/Town Council,
// Select Board / Board of Selectmen, form of government, and official municipal website URLs
// while strictly excluding appointed Town Managers, Town Administrators, City Managers, and
// other appointed staff, and stripping all contact PII.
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ma-mma-municipal'] as const;

export const MA_MMA_COMMUNITY_URL = 'https://www.mma.org/community/';

export const MA_MMA_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MA',
  name: 'Massachusetts Municipal Association Community Directory',
  publisher: 'Massachusetts Municipal Association',
  url: MA_MMA_COMMUNITY_URL,
  hosts: ['www.mma.org'],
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
    'selection',
    'formOfGovernment',
    'unitSite',
  ],
  notes:
    'Reads public Massachusetts Municipal Association community profiles across 351 cities and towns for elected Mayor, City/Town Council, Select Board / Board of Selectmen, and official municipal websites while excluding appointed Town Managers and Administrators.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'mma.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'wikipedia.org',
]);

const APPOINTED_STAFF_RE =
  /\b(?:town\s+manager|city\s+manager|town\s+administrator|city\s+administrator|executive\s+secretary|chief\s+administrative\s+officer|cao\b|assistant\s+(?:town|city)\s+(?:manager|administrator)|deputy\s+(?:town|city)\s+manager|finance\s+director|treasurer|collector|town\s+clerk|city\s+clerk|assessor|town\s+counsel|city\s+solicitor|attorney|solicitor|police\s+chief|fire\s+chief|superintendent|planner|planning\s+director|dpw|public\s+works|health\s+director|building\s+(?:inspector|commissioner)|procurement|human\s+resources|staff|secretary\s+to)\b/iu;

const SEAT_RE = /\b((?:Ward|District|Precinct)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|Councilor|Councillor|Select(?:man|woman|person)|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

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

function normalizeMaCommunityName(raw: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
} {
  const cleaned = words(raw)
    .replace(/\s*[|–—-]\s*Massachusetts\s+Municipal\s+Association.*$/iu, '')
    .replace(/,\s*(?:MA|Massachusetts)$/iu, '')
    .trim();
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^City\s+of\s+/iu, '')), kind: 'city' };
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^Town\s+of\s+/iu, '')), kind: 'town' };
  }
  return { name: cleaned, kind: 'municipality' };
}

type ClassifiedMaTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies an MMA elected official role, excluding appointed managers and staff. */
export function classifyMaMmaTitle(rawTitle: string): ClassifiedMaTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || APPOINTED_STAFF_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;

  if (/\b(?:Select\s*Board|Board\s+of\s+Selectmen|Select(?:man|woman|person))\b/iu.test(title)) {
    let role: string | null = null;
    if (/\bVice[- ]?Chair/iu.test(title)) role = 'Vice Chair';
    else if (/\bChair(?:man|woman|person)?\b/iu.test(title)) role = 'Chair';
    else if (/\bClerk\b/iu.test(title)) role = 'Clerk';
    return {
      officeTitle: 'Select Board Member',
      bodyName: 'Select Board',
      role,
      seat,
    };
  }

  if (/\b(?:Vice\s+Mayor|Mayor\s+Pro\s+Tem(?:pore)?)\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      role: /\bVice\s+Mayor\b/iu.test(title) ? 'Vice Mayor' : 'Mayor Pro Tem',
      seat,
    };
  }

  if (/\bMayor\b/iu.test(title)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null, seat: null };
  }

  if (
    /\b(?:City\s+Council(?:or|lor|member|man|woman|person)?|Town\s+Council(?:or|lor|member|man|woman|person)?|Council(?:or|lor|\s*member))\b/iu.test(
      title,
    )
  ) {
    let role: string | null = null;
    if (/\bVice\s+President\b/iu.test(title)) role = 'Vice President';
    else if (/\bPresident\b/iu.test(title)) role = 'President';
    const isTown = /\bTown\s+Council/iu.test(title);
    return {
      officeTitle: isTown ? 'Town Councilor' : 'City Councilor',
      bodyName: isTown ? 'Town Council' : 'City Council',
      role,
      seat,
    };
  }

  return null;
}

/** Extracts unique public MMA community profile URLs under `/community/<slug>/`. */
export function extractMaMmaCommunityUrls(html: string, baseUrl = MA_MMA_COMMUNITY_URL): string[] {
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
    if (host !== 'www.mma.org' && host !== 'mma.org') continue;
    if (!/^\/community\/[a-z0-9][a-z0-9-]*\/?$/iu.test(resolved.pathname)) continue;
    resolved.hash = '';
    resolved.search = '';
    urls.add(resolved.href);
  }
  return [...urls].sort(byteOrder);
}

/**
 * Parses one Massachusetts Municipal Association community profile HTML page into `DirectoryRow`s.
 */
export function parseMaMmaCommunityHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly municipalityName?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript').remove();

  const heading =
    opts.municipalityName ??
    (words($('h1, .community-title').first().text()) || words($('title').first().text()));
  const unitInfo = normalizeMaCommunityName(heading);
  if (unitInfo.name === '' || looksPersonal(unitInfo.name)) return null;

  let county: string | null = null;
  let formOfGovernment: string | null = null;
  for (const el of $('p, li, dd, td, div').toArray()) {
    const line = words($(el).text());
    if (line.length > 160) continue;
    if (county === null) {
      const m = /^County\s*:\s*([A-Z][A-Za-z.\s'-]{1,28}?)(?:\s+County)?$/u.exec(line);
      if (m?.[1] && !looksPersonal(m[1])) county = words(m[1]);
    }
    if (formOfGovernment === null) {
      const m = /^Form\s+of\s+Government\s*:\s*([A-Za-z][A-Za-z\s/-]{2,60})$/iu.exec(line);
      if (m?.[1] && !looksPersonal(m[1])) formOfGovernment = words(m[1]);
    }
  }

  let unitSite: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const label = words($(a).text());
    const href = $(a).attr('href');
    if (
      /\b(?:website|official\s+website|municipal\s+website|visit\s+website)\b/iu.test(label) ||
      $(a).hasClass('community-website')
    ) {
      unitSite = cleanOfficialSite(href);
      if (unitSite !== null) break;
    }
  }

  let unitKind: DirectoryUnitKind = unitInfo.kind;
  if (unitKind === 'municipality' && formOfGovernment !== null) {
    if (/\bTown\b/iu.test(formOfGovernment)) unitKind = 'town';
    else if (/\bMayor|City\b/iu.test(formOfGovernment)) unitKind = 'city';
  }

  type RawEntry = { readonly title: string; readonly name: string };
  const entries: RawEntry[] = [];

  for (const tr of $('table tr').toArray()) {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => {
        const clone = $(td).clone();
        clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
        return words(clone.text());
      });
    if (cells.length < 2) continue;
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    if (classifyMaMmaTitle(c0) !== null) entries.push({ title: c0, name: c1 });
    else if (classifyMaMmaTitle(c1) !== null) entries.push({ title: c1, name: c0 });
  }

  for (const item of $('.official-item, .mma-official, .elected-official, dl dt').toArray()) {
    const el = $(item);
    if (item.tagName.toLowerCase() === 'dt') {
      const title = words(el.text());
      const dd = el.next('dd');
      if (dd.length > 0) {
        const clone = dd.clone();
        clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
        entries.push({ title, name: words(clone.text()) });
      }
      continue;
    }
    const clone = el.clone();
    clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
    const title = words(clone.find('.title, .role, .office, strong').first().text());
    const name = words(clone.find('.name, .official-name').first().text());
    if (title !== '' && name !== '') {
      entries.push({ title, name });
    }
  }

  // Also check section-scoped lists under "Select Board" / "City Council" / "Town Council".
  for (const headingEl of $('h2, h3, h4').toArray()) {
    const hText = words($(headingEl).text());
    const sectionClass = classifyMaMmaTitle(hText);
    if (sectionClass === null) continue;
    const list = $(headingEl).next('ul, ol');
    if (list.length === 0) continue;
    for (const li of list.find('li').toArray()) {
      const clone = $(li).clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
      const rawLine = words(clone.text());
      if (rawLine === '') continue;
      const split = /^([^,–—-]+?)\s*(?:,|[-–—])\s*(.+)$/u.exec(rawLine);
      if (split?.[1] && split[2] && !APPOINTED_STAFF_RE.test(split[2])) {
        const combinedTitle = `${hText} ${split[2]}`;
        entries.push({ title: combinedTitle, name: split[1] });
      } else {
        entries.push({ title: hText, name: rawLine });
      }
    }
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    const classified = classifyMaMmaTitle(entry.title);
    if (classified === null) continue;

    if (isExplicitVacancyText(entry.name)) {
      const vacKey = `${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      rawRows.push(
        directoryRow({
          directory: MA_MMA_MUNICIPAL.key,
          unit: { state: 'MA', name: unitInfo.name, kind: unitKind, county },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder: null,
          role: classified.role,
          selection: 'elected',
          formOfGovernment,
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${unitInfo.name} | ${entry.title} | Vacant`),
          readOn: opts.readOn,
          vacant: true,
        }),
      );
      continue;
    }

    const cleanName = words(entry.name.replace(HONORIFIC_RE, ''));
    if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
      unread.push(`MA ${unitInfo.name}: skipped non-person ${classified.officeTitle}`);
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`MA ${unitInfo.name}: unparsed ${classified.officeTitle} name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupKey = `${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: MA_MMA_MUNICIPAL.key,
        unit: { state: 'MA', name: unitInfo.name, kind: unitKind, county },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        role: classified.role,
        selection: 'elected',
        formOfGovernment,
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: words(`${unitInfo.name} | ${entry.title} | ${holder.full}`),
        readOn: opts.readOn,
      }),
    );
  }

  // Emit a unit-level website/form-of-government row if a community page has a valid website but no roster rows.
  if (rawRows.length === 0 && unitSite !== null) {
    rawRows.push(
      directoryRow({
        directory: MA_MMA_MUNICIPAL.key,
        unit: { state: 'MA', name: unitInfo.name, kind: unitKind, county },
        formOfGovernment,
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: words(`${unitInfo.name} | ${unitSite}`),
        readOn: opts.readOn,
      }),
    );
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

export type MaMmaOptions = {
  /** Optional cap on community profile fetches for bounded runs or tests. */
  readonly maxCommunities?: number;
};

/** Fetches the MMA community index and public community profile pages via `ctx.fetcher`. */
export async function readMaMmaMunicipal(
  ctx: RunContext,
  options: MaMmaOptions = {},
): Promise<DirectoryRead> {
  const directory = MA_MMA_MUNICIPAL.key;
  const indexRes = await fetchBody(ctx, MA_MMA_COMMUNITY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'MA',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const urls = extractMaMmaCommunityUrls(indexHtml, indexRes.finalUrl);
  if (urls.length === 0) {
    return { kind: 'format', directory, url: indexRes.finalUrl };
  }

  const targets =
    options.maxCommunities !== undefined ? urls.slice(0, options.maxCommunities) : urls;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'MA',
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
    const parsed = parseMaMmaCommunityHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? MA_MMA_COMMUNITY_URL, status: 403 }
      : { kind: 'format', directory, url: MA_MMA_COMMUNITY_URL };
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
