// Association of Washington Cities (AWC) public city and town profiles directory reader.
//
// Reads public AWC city/town profiles (`https://wacities.org/`), covering Washington's
// 281 cities and towns. Extracts elected Mayors, Deputy Mayors / Mayors Pro Tem, and
// Councilmembers, along with form of government and official municipal website URLs while
// strictly excluding appointed City Managers, Administrators, Clerks, Attorneys, Chiefs,
// and all contact PII.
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

export const SOURCE_IDS = ['wa-awc-municipal'] as const;

export const WA_AWC_DIRECTORY_URL = 'https://wacities.org/data-resources/city-town-profiles';

export const WA_AWC_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WA',
  name: 'Association of Washington Cities City and Town Profiles',
  publisher: 'Association of Washington Cities',
  url: WA_AWC_DIRECTORY_URL,
  hosts: ['wacities.org'],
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
    'termEnd',
    'selection',
    'formOfGovernment',
    'unitSite',
  ],
  notes:
    'Reads public Association of Washington Cities city and town profiles for elected Mayors, Councilmembers, form of government, and official municipal websites while strictly excluding appointed managers, clerks, attorneys, and all contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'wacities.org',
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
  /\b(?:city\s+manager|town\s+manager|city\s+administrator|town\s+administrator|assistant\s+(?:city|town)\s+(?:manager|administrator)|city\s+clerk|town\s+clerk|clerk[- ]treasurer|deputy\s+clerk|finance\s+director|treasurer|city\s+attorney|town\s+attorney|attorney|counsel|police\s+chief|fire\s+chief|public\s+works|planning\s+director|planner|building\s+official|engineer|hr\s+director|human\s+resources|parks?\s+director|administrative\s+assistant|secretary|staff|judge)\b/iu;

const SEAT_RE = /\b((?:Position|Pos\.?|District|Dist\.?|Ward|Seat)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|Council(?:member|man|woman|or)|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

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

function parseWaUnitName(raw: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
} {
  const cleaned = words(raw)
    .replace(/\s*[|–—-]\s*(?:Association\s+of\s+Washington\s+Cities|AWC).*$/iu, '')
    .replace(/,\s*(?:WA|Washington)$/iu, '')
    .trim();
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^City\s+of\s+/iu, '')), kind: 'city' };
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^Town\s+of\s+/iu, '')), kind: 'town' };
  }
  return { name: cleaned, kind: 'municipality' };
}

type ClassifiedWaTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies a Washington municipal elected title, rejecting appointed managers, clerks, and staff. */
export function classifyWaAwcTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind = 'municipality',
): ClassifiedWaTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1].replace(/\bPos\.?\s+/iu, 'Position ')) : null;
  const bodyName = unitKind === 'town' ? 'Town Council' : 'City Council';

  if (/\b(?:Deputy\s+Mayor|Mayor\s+Pro\s+Tem(?:pore)?|Vice\s+Mayor)\b/iu.test(title)) {
    const role = /\bDeputy\s+Mayor\b/iu.test(title)
      ? 'Deputy Mayor'
      : /\bVice\s+Mayor\b/iu.test(title)
        ? 'Vice Mayor'
        : 'Mayor Pro Tem';
    return {
      officeTitle: 'Councilmember',
      bodyName,
      role,
      seat,
    };
  }

  if (/\bMayor\b/iu.test(title)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null, seat: null };
  }

  if (
    /\b(?:Council\s*(?:member|man|woman|person|or|president)|City\s+Council|Town\s+Council)\b/iu.test(
      title,
    )
  ) {
    const role = /\bPresident\b/iu.test(title) ? 'Council President' : null;
    return {
      officeTitle: 'Councilmember',
      bodyName,
      role,
      seat,
    };
  }

  return null;
}

/** Extracts public AWC city/town profile URLs from an index page. */
export function extractWaAwcCityUrls(html: string, baseUrl = WA_AWC_DIRECTORY_URL): string[] {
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
    if (host !== 'wacities.org' && host !== 'www.wacities.org') continue;
    if (/\/(?:login|signin|portal|members-only|account)\b/iu.test(resolved.pathname)) continue;
    if (
      !/\/(?:city-town-profiles|city-profile|cities)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(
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
 * Parses Association of Washington Cities directory HTML (multi-city table or single city profile)
 * into clean `DirectoryRow`s.
 */
export function parseWaAwcCityHtml(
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

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const sections = $('.city-profile, .awc-city, section.city').toArray();
  const blocks = sections.length > 0 ? sections : [$.root()[0]];

  for (const block of blocks) {
    if (!block) continue;
    const container = $(block);
    const heading =
      sections.length > 0
        ? words(container.find('h2, h3, .city-name').first().text())
        : (opts.municipalityName ??
          (words(container.find('h1').first().text()) || words($('title').first().text())));
    const unitInfo = parseWaUnitName(heading);
    let pageCounty: string | null = null;
    let pageForm: string | null = null;
    for (const el of container.find('p, li, dd, td, div').toArray()) {
      const line = words($(el).text());
      if (line.length > 160) continue;
      if (pageCounty === null) {
        const m = /^County\s*:\s*([A-Z][A-Za-z.\s'-]{1,28}?)(?:\s+County)?$/u.exec(line);
        if (m?.[1] && !looksPersonal(m[1])) pageCounty = words(m[1]);
      }
      if (pageForm === null) {
        const m = /^Form\s+of\s+Government\s*:\s*([A-Za-z][A-Za-z\s/-]{2,50})$/iu.exec(line);
        if (m?.[1] && !looksPersonal(m[1])) pageForm = words(m[1]);
      }
    }

    let pageSite: string | null = null;
    for (const a of container.find('a[href]').toArray()) {
      const label = words($(a).text());
      if (/\b(?:website|official\s+site|city\s+site|homepage)\b/iu.test(label)) {
        pageSite = cleanOfficialSite($(a).attr('href'));
        if (pageSite !== null) break;
      }
    }

    const pushOfficial = (
      unitNameRaw: string,
      explicitKind: DirectoryUnitKind | null,
      county: string | null,
      unitSite: string | null,
      formOfGovernment: string | null,
      rawTitle: string,
      rawName: string,
      rawTerm: string | null,
    ) => {
      const unitParsed = parseWaUnitName(unitNameRaw);
      const unitKind =
        unitParsed.kind !== 'municipality' ? unitParsed.kind : (explicitKind ?? 'municipality');
      if (unitParsed.name === '' || looksPersonal(unitParsed.name)) return;
      const classified = classifyWaAwcTitle(rawTitle, unitKind);
      if (classified === null) return;

      const termMatch = rawTerm ? /\b(20\d{2})\b/u.exec(rawTerm) : null;
      const termEnd = termMatch?.[1] ?? null;

      if (isExplicitVacancyText(rawName)) {
        const vacKey = `${unitParsed.name.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
        if (seen.has(vacKey)) return;
        seen.add(vacKey);
        rawRows.push(
          directoryRow({
            directory: WA_AWC_MUNICIPAL.key,
            unit: { state: 'WA', name: unitParsed.name, kind: unitKind, county },
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: classified.seat,
            holder: null,
            role: classified.role,
            termEnd,
            selection: 'elected',
            formOfGovernment,
            unitSite,
            sourceUrl: opts.sourceUrl,
            quote: words(`${unitParsed.name} | ${rawTitle} | Vacant`),
            readOn: opts.readOn,
            vacant: true,
          }),
        );
        return;
      }

      const cleanName = words(rawName.replace(HONORIFIC_RE, ''));
      if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
        unread.push(`WA ${unitParsed.name}: skipped non-person ${classified.officeTitle}`);
        return;
      }

      const holder = holderName(cleanName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanName, holder)
      ) {
        unread.push(`WA ${unitParsed.name}: unparsed ${classified.officeTitle} name`);
        return;
      }

      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupKey = `${unitParsed.name.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);

      rawRows.push(
        directoryRow({
          directory: WA_AWC_MUNICIPAL.key,
          unit: { state: 'WA', name: unitParsed.name, kind: unitKind, county },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder,
          role: classified.role,
          termEnd,
          selection: 'elected',
          formOfGovernment,
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${unitParsed.name} | ${rawTitle} | ${holder.full}`),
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
      const cityIdx = headers.findIndex((h) => /\b(?:city|town|municipality)\b/iu.test(h));
      const countyIdx = headers.findIndex((h) => /\bcounty\b/iu.test(h));
      const titleIdx = headers.findIndex((h) => /\b(?:title|office|position|role)\b/iu.test(h));
      const nameIdx = headers.findIndex((h) => /\b(?:name|official|mayor)\b/iu.test(h));
      const siteIdx = headers.findIndex((h) => /\b(?:website|url)\b/iu.test(h));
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
        const unitName = cityIdx >= 0 ? cell(cityIdx) : unitInfo.name;
        const county =
          countyIdx >= 0 ? cell(countyIdx).replace(/\s+County$/iu, '') || null : pageCounty;
        const site =
          siteIdx >= 0 && tds[siteIdx]
            ? cleanOfficialSite(
                $(tds[siteIdx]).find('a[href]').first().attr('href') ?? cell(siteIdx),
              )
            : pageSite;
        const name = cell(nameIdx);
        const title =
          titleIdx >= 0 ? cell(titleIdx) : headers[nameIdx]?.includes('mayor') ? 'Mayor' : '';
        if (unitName === '' || name === '' || title === '') continue;
        pushOfficial(
          unitName,
          cityIdx >= 0 ? null : unitInfo.kind,
          county,
          site,
          pageForm,
          title,
          name,
          termIdx >= 0 ? cell(termIdx) || null : null,
        );
      }
    }

    for (const card of container.find('.official-card, .awc-official, dl dt').toArray()) {
      const el = $(card);
      if (card.tagName.toLowerCase() === 'dt') {
        const dd = el.next('dd');
        if (dd.length > 0 && unitInfo.name !== '') {
          const clone = dd.clone();
          clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
          pushOfficial(
            unitInfo.name,
            unitInfo.kind,
            pageCounty,
            pageSite,
            pageForm,
            words(el.text()),
            words(clone.text()),
            null,
          );
        }
        continue;
      }
      const clone = el.clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
      const title = words(clone.find('.title, .office, .position, strong').first().text());
      const name = words(clone.find('.name, .official-name').first().text());
      const term = words(clone.find('.term').first().text()) || null;
      if (unitInfo.name !== '' && title !== '' && name !== '') {
        pushOfficial(
          unitInfo.name,
          unitInfo.kind,
          pageCounty,
          pageSite,
          pageForm,
          title,
          name,
          term,
        );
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

export type WaAwcOptions = {
  /** Optional cap on city profile pages fetched. */
  readonly maxCities?: number;
};

/** Fetches the public Association of Washington Cities profiles via `ctx.fetcher`. */
export async function readWaAwcMunicipal(
  ctx: RunContext,
  options: WaAwcOptions = {},
): Promise<DirectoryRead> {
  const directory = WA_AWC_MUNICIPAL.key;
  const indexRes = await fetchBody(ctx, WA_AWC_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'WA',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const inlineParsed = parseWaAwcCityHtml(indexHtml, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (inlineParsed !== null) {
    rawRows.push(...inlineParsed.rows);
    unreadLines.push(...inlineParsed.unread);
  }

  const urls = extractWaAwcCityUrls(indexHtml, indexRes.finalUrl);
  const targets = options.maxCities !== undefined ? urls.slice(0, options.maxCities) : urls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'WA',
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
    const parsed = parseWaAwcCityHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? WA_AWC_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: WA_AWC_DIRECTORY_URL };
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
