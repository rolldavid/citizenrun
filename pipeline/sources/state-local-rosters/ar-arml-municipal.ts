// Arkansas Municipal League (ARML) public city directory reader.
//
// Reads public Arkansas municipal directory pages (`https://local.arml.org/` and
// `https://www.arml.org/`), extracting elected Mayor, City Council / Aldermen,
// City Clerk / Treasurer, and Recorder / Treasurer per Arkansas municipality while
// dropping appointed staff (city attorneys, police/fire chiefs, managers, public works)
// and stripping all contact PII.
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

export const SOURCE_IDS = ['ar-arml-municipal'] as const;

export const AR_ARML_DIRECTORY_URL = 'https://local.arml.org/';

export const AR_ARML_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AR',
  name: 'Arkansas Municipal League Public City Directory',
  publisher: 'Arkansas Municipal League',
  url: AR_ARML_DIRECTORY_URL,
  hosts: ['local.arml.org', 'www.arml.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection', 'unitSite'],
  notes:
    'Reads public Arkansas Municipal League city directory pages for elected Mayor, City Council / Aldermen, City Clerk / Treasurer, and Recorder / Treasurer while excluding appointed staff and all contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const ALLOWED_DIRECTORY_HOSTS: ReadonlySet<string> = new Set([
  'local.arml.org',
  'www.arml.org',
  'arml.org',
]);

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'arml.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
  'maps.google.com',
]);

const LOGIN_OR_PORTAL_PATH_RE =
  /\/(?:login|signin|sign-in|portal|members-only|account|register|cart|checkout)\b/iu;

const STAFF_TITLE_RE =
  /\b(?:city\s+attorney|town\s+attorney|attorney|lawyer|counsel|prosecut(?:or|ing)|police\s+chief|chief\s+of\s+police|fire\s+chief|chief\s+of\s+fire|city\s+manager|town\s+manager|city\s+administrator|town\s+administrator|administrator|public\s+works|street\s+superintendent|water\s+(?:superintendent|manager|operator|director)|sewer\s+(?:superintendent|manager|operator)|wastewater|sanitation|parks?\s+(?:and\s+rec(?:reation)?\s+)?director|building\s+inspector|code\s+enforcement|planning\s+director|planner|engineer|finance\s+director|human\s+resources|it\s+director|librarian|judge|district\s+judge|magistrate|court\s+clerk|deputy\s+(?:clerk|treasurer|recorder|chief)|assistant\s+(?:city|town|clerk|treasurer|chief|director|attorney)|secretary|receptionist|administrative\s+assistant|staff|dispatch|coordinator)\b/iu;

const SEAT_RE =
  /\b((?:Ward|Position|Pos\.?|District|Dist\.?|Seat|Place)\s+[A-Z0-9-]+(?:\s*,?\s*(?:Position|Pos\.?|Seat|Place)\s+[A-Z0-9-]+)?|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|Alderman|Alderwoman|Alderperson|Councilmember|Council\s+Member|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const CITY_LINK_PATH_RE =
  /\/(?:cities|city|towns|town|municipalities|municipality|local-government|directory)\/[a-z0-9][a-z0-9_-]*\/?$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeArMunicipality(raw: string): {
  readonly name: string;
  readonly kind: 'city' | 'town' | 'municipality';
} {
  const cleaned = words(raw)
    .replace(/\s*\|\s*Arkansas\s+Municipal\s+League.*$/iu, '')
    .replace(/,\s*(?:AR|Arkansas)$/iu, '')
    .trim();
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^City\s+of\s+/iu, '')), kind: 'city' };
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^Town\s+of\s+/iu, '')), kind: 'town' };
  }
  return { name: cleaned, kind: 'municipality' };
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

type ClassifiedArTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies an Arkansas Municipal League official title, returning null for appointed staff. */
export function classifyArArmlTitle(rawTitle: string): ClassifiedArTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1].replace(/\bPos\.?\s+/iu, 'Position ')) : null;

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
  if (/\bRecorder\s*[-/&]\s*Treasurer\b|\bRecorder\s+and\s+Treasurer\b/iu.test(title)) {
    return { officeTitle: 'Recorder/Treasurer', bodyName: null, role: null, seat: null };
  }
  if (
    /\b(?:City\s+|Town\s+)?Clerk\s*[-/&]\s*Treasurer\b|\bClerk\s+and\s+Treasurer\b/iu.test(title)
  ) {
    return { officeTitle: 'Clerk/Treasurer', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:City\s+|Town\s+)?Recorder\b/iu.test(title)) {
    return { officeTitle: 'City Recorder', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:City\s+|Town\s+)?Clerk\b/iu.test(title)) {
    return { officeTitle: 'City Clerk', bodyName: null, role: null, seat: null };
  }
  if (/\b(?:City\s+|Town\s+)?Treasurer\b/iu.test(title)) {
    return { officeTitle: 'City Treasurer', bodyName: null, role: null, seat: null };
  }
  if (
    /\b(?:Alder(?:man|woman|person)|Council\s*(?:Member|man|woman|person|or)|City\s+Council|Town\s+Council|Board\s+of\s+Directors|City\s+Director|Ward\s+\d+|Position\s+\d+)\b/iu.test(
      title,
    )
  ) {
    return {
      officeTitle: /\bAlder/iu.test(title) ? 'Alderman' : 'Council Member',
      bodyName: 'City Council',
      role: null,
      seat,
    };
  }
  return null;
}

/** Extracts unique public ARML municipality directory URLs from an index page. */
export function extractArArmlCityUrls(html: string, baseUrl = AR_ARML_DIRECTORY_URL): string[] {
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
    if (!ALLOWED_DIRECTORY_HOSTS.has(host)) continue;
    if (LOGIN_OR_PORTAL_PATH_RE.test(resolved.pathname)) continue;
    if (!CITY_LINK_PATH_RE.test(resolved.pathname)) continue;
    resolved.hash = '';
    resolved.search = '';
    urls.add(resolved.href);
  }
  return [...urls].sort(byteOrder);
}

type RawOfficialPair = {
  readonly title: string;
  readonly name: string;
};

function extractOfficialPairs($: ReturnType<typeof load>): RawOfficialPair[] {
  const pairs: RawOfficialPair[] = [];

  for (const tr of $('table tr').toArray()) {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => {
        const clone = $(td).clone();
        clone.find('a[href^="mailto:"], a[href^="tel:"], script, style').remove();
        return words(clone.text());
      });
    if (cells.length < 2) continue;
    const c0 = cells[0] ?? '';
    const c1 = cells[1] ?? '';
    if (classifyArArmlTitle(c0) !== null) {
      pairs.push({ title: c0, name: c1 });
    } else if (classifyArArmlTitle(c1) !== null) {
      pairs.push({ title: c1, name: c0 });
    }
  }

  for (const dl of $('dl').toArray()) {
    const children = $(dl).children('dt, dd').toArray();
    let currentTitle = '';
    for (const child of children) {
      const tag = child.tagName.toLowerCase();
      const clone = $(child).clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
      const text = words(clone.text());
      if (tag === 'dt') {
        currentTitle = text;
      } else if (tag === 'dd' && currentTitle !== '') {
        pairs.push({ title: currentTitle, name: text });
      }
    }
  }

  for (const card of $(
    '.official-card, .arml-official, .elected-official, li.official, div.official',
  ).toArray()) {
    const clone = $(card).clone();
    clone.find('a[href^="mailto:"], a[href^="tel:"], .contact, .email, .phone, .address').remove();
    const titleText = words(
      clone.find('.title, .office, .position, .role, strong, h3, h4').first().text(),
    );
    const nameText = words(clone.find('.name, .official-name, span.person').first().text());
    if (titleText !== '' && nameText !== '') {
      pairs.push({ title: titleText, name: nameText });
      continue;
    }
    const line = words(clone.text());
    const sep = /^([^:–—-]+?)\s*(?::|[-–—])\s*(.+)$/u.exec(line);
    if (sep?.[1] && sep[2]) {
      if (classifyArArmlTitle(sep[1]) !== null) {
        pairs.push({ title: sep[1], name: sep[2] });
      } else if (classifyArArmlTitle(sep[2]) !== null) {
        pairs.push({ title: sep[2], name: sep[1] });
      }
    }
  }

  return pairs;
}

/**
 * Parses one Arkansas Municipal League public city directory HTML page into clean `DirectoryRow`s.
 */
export function parseArArmlCityHtml(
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

  const rawHeading =
    opts.municipalityName ??
    (words($('h1, .city-name, .municipality-name').first().text()) ||
      words($('title').first().text()));
  const unitInfo = normalizeArMunicipality(rawHeading);
  if (unitInfo.name === '' || looksPersonal(unitInfo.name)) return null;

  let county: string | null = null;
  for (const el of $('p, li, dd, td, div').toArray()) {
    const line = words($(el).text());
    if (line.length > 120) continue;
    const m = /^County\s*:\s*([A-Z][A-Za-z.\s'-]{1,30}?)(?:\s+County)?$/u.exec(line);
    if (m?.[1] && !looksPersonal(m[1])) {
      county = words(m[1]);
      break;
    }
  }

  let unitSite: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const label = words($(a).text());
    const href = $(a).attr('href');
    if (/\b(?:website|official\s+site|city\s+web|town\s+web|homepage)\b/iu.test(label)) {
      unitSite = cleanOfficialSite(href);
      if (unitSite !== null) break;
    }
  }

  const pairs = extractOfficialPairs($);
  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const pair of pairs) {
    const classified = classifyArArmlTitle(pair.title);
    if (classified === null) continue;

    if (isExplicitVacancyText(pair.name)) {
      const vacKey = `${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      rawRows.push(
        directoryRow({
          directory: AR_ARML_MUNICIPAL.key,
          unit: { state: 'AR', name: unitInfo.name, kind: unitInfo.kind, county },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder: null,
          role: classified.role,
          selection: 'elected',
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${unitInfo.name} | ${pair.title} | Vacant`),
          readOn: opts.readOn,
          vacant: true,
        }),
      );
      continue;
    }

    const cleanName = words(pair.name.replace(HONORIFIC_RE, ''));
    if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
      unread.push(`AR ${unitInfo.name}: skipped non-person ${classified.officeTitle}`);
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`AR ${unitInfo.name}: unparsed ${classified.officeTitle} name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupKey = `${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: AR_ARML_MUNICIPAL.key,
        unit: { state: 'AR', name: unitInfo.name, kind: unitInfo.kind, county },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        role: classified.role,
        selection: 'elected',
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: words(`${unitInfo.name} | ${pair.title} | ${holder.full}`),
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

export type ArArmlOptions = {
  /** Optional cap on city directory pages read in one run. */
  readonly maxCities?: number;
};

/** Fetches the Arkansas Municipal League index and public city directory pages via `ctx.fetcher`. */
export async function readArArmlMunicipal(
  ctx: RunContext,
  options: ArArmlOptions = {},
): Promise<DirectoryRead> {
  const directory = AR_ARML_MUNICIPAL.key;
  const indexRes = await fetchBody(ctx, AR_ARML_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AR',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const cityUrls = extractArArmlCityUrls(indexHtml, indexRes.finalUrl);
  if (cityUrls.length === 0) {
    return { kind: 'format', directory, url: indexRes.finalUrl };
  }

  const targets = options.maxCities !== undefined ? cityUrls.slice(0, options.maxCities) : cityUrls;
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'AR',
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
    const parsed = parseArArmlCityHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? AR_ARML_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: AR_ARML_DIRECTORY_URL };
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
