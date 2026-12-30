// Michigan Municipal League (MML) public municipal directory reader.
//
// Reads public Michigan Municipal League directory pages (`https://www.mml.org/`),
// covering Michigan's cities and villages. Extracts official municipal websites,
// elected Mayor / Village President, Council / Commission / Trustee names, and charter
// board sizes while dropping appointed city/village managers, clerks, treasurers, and
// other staff, and stripping all contact PII.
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

export const SOURCE_IDS = ['mi-mml-websites'] as const;

export const MI_MML_DIRECTORY_URL = 'https://www.mml.org/resources/information/mi-municipalities/';

export const MI_MML_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Michigan Municipal League Municipal Directory',
  publisher: 'Michigan Municipal League',
  url: MI_MML_DIRECTORY_URL,
  hosts: ['www.mml.org'],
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
    'bodySize',
    'formOfGovernment',
    'unitSite',
  ],
  notes:
    'Reads public Michigan Municipal League city and village directory pages for official municipal websites, elected Mayor / Village President, Council / Trustee names, and charter board sizes while dropping appointed managers and clerks.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'mml.org',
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

const STAFF_TITLE_RE =
  /\b(?:city\s+manager|village\s+manager|manager|administrator|superintendent|clerk|deputy\s+clerk|treasurer|finance\s+director|assessor|attorney|counsel|police\s+chief|fire\s+chief|public\s+safety|dpw|public\s+works|zoning|planner|engineer|building\s+inspector|secretary|assistant\s+(?:manager|clerk|treasurer|administrator)|staff|hr\s+director)\b/iu;

const SEAT_RE = /\b((?:Ward|District|Precinct|Seat)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|President|Council(?:member|man|woman|or)|Commissioner|Trustee|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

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

function parseUnitNameAndKind(raw: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
} {
  const cleaned = words(raw)
    .replace(/\s*[|–—-]\s*Michigan\s+Municipal\s+League.*$/iu, '')
    .replace(/,\s*(?:MI|Michigan)$/iu, '')
    .trim();
  if (/^City\s+of\s+/iu.test(cleaned) || /\bCity$/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/^City\s+of\s+/iu, '').replace(/\s+City$/iu, '')),
      kind: 'city',
    };
  }
  if (/^Village\s+of\s+/iu.test(cleaned) || /\bVillage$/iu.test(cleaned)) {
    return {
      name: words(cleaned.replace(/^Village\s+of\s+/iu, '').replace(/\s+Village$/iu, '')),
      kind: 'village',
    };
  }
  return { name: cleaned, kind: 'municipality' };
}

type ClassifiedMiTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies a Michigan Municipal League title, dropping appointed managers and clerks. */
export function classifyMiMmlTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind = 'municipality',
): ClassifiedMiTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;
  const defaultBody = unitKind === 'village' ? 'Village Council' : 'City Council';

  if (
    /\b(?:Mayor\s+Pro\s+Tem(?:pore)?|President\s+Pro\s+Tem(?:pore)?|Vice\s+Mayor)\b/iu.test(title)
  ) {
    const role = /\bPresident\s+Pro\s+Tem/iu.test(title)
      ? 'President Pro Tem'
      : /\bVice\s+Mayor\b/iu.test(title)
        ? 'Vice Mayor'
        : 'Mayor Pro Tem';
    return {
      officeTitle: unitKind === 'village' ? 'Village Trustee' : 'Council Member',
      bodyName: defaultBody,
      role,
      seat,
    };
  }

  if (
    /\bVillage\s+President\b/iu.test(title) ||
    (unitKind === 'village' && /^President$/iu.test(title))
  ) {
    return { officeTitle: 'Village President', bodyName: null, role: null, seat: null };
  }

  if (/\bMayor\b/iu.test(title)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null, seat: null };
  }

  if (/\bTrustee\b/iu.test(title)) {
    return { officeTitle: 'Village Trustee', bodyName: 'Village Council', role: null, seat };
  }

  if (/\b(?:City\s+)?Commissioner\b/iu.test(title)) {
    return { officeTitle: 'City Commissioner', bodyName: 'City Commission', role: null, seat };
  }

  if (
    /\b(?:Council\s*(?:Member|man|woman|person|or)|City\s+Council|Village\s+Council|Alder(?:man|woman|person))\b/iu.test(
      title,
    )
  ) {
    return {
      officeTitle: unitKind === 'village' ? 'Village Trustee' : 'Council Member',
      bodyName: defaultBody,
      role: null,
      seat,
    };
  }

  return null;
}

/** Extracts public MML profile URLs from an index page. */
export function extractMiMmlProfileUrls(html: string, baseUrl = MI_MML_DIRECTORY_URL): string[] {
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
    if (host !== 'www.mml.org' && host !== 'mml.org') continue;
    if (/\/(?:login|signin|portal|members-only|account)\b/iu.test(resolved.pathname)) continue;
    if (
      !/\/(?:municipality|municipalities|mi-municipalities|directory)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(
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

function parseCharterBodySize(text: string): number | null {
  const m =
    /\b(?:Charter\s+)?(?:Council|Commission|Board)\s+Size\s*:\s*(\d{1,2})\b|\b(\d{1,2})[- ]member\s+(?:city\s+council|village\s+council|city\s+commission)\b/iu.exec(
      text,
    );
  const raw = m?.[1] ?? m?.[2];
  if (!raw) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 3 && n <= 25 ? n : null;
}

/**
 * Parses a Michigan Municipal League directory table (websites, counties, charter council sizes,
 * and optional Mayor/Village President column) into `DirectoryRow`s.
 */
export function parseMiMmlDirectoryHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript').remove();

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenUnits = new Set<string>();

  for (const table of $('table').toArray()) {
    const headerCells = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const muniIdx = headerCells.findIndex((h) =>
      /\b(?:municipality|city|village|community|name)\b/iu.test(h),
    );
    if (muniIdx < 0) continue;
    const typeIdx = headerCells.findIndex((h) => /\b(?:type|kind|class)\b/iu.test(h));
    const countyIdx = headerCells.findIndex((h) => /\bcounty\b/iu.test(h));
    const siteIdx = headerCells.findIndex((h) => /\b(?:website|url|web)\b/iu.test(h));
    const sizeIdx = headerCells.findIndex((h) =>
      /\b(?:council\s+size|board\s+size|seats?)\b/iu.test(h),
    );
    const execIdx = headerCells.findIndex((h) => /\b(?:mayor|president)\b/iu.test(h));

    for (const tr of $(table).find('tr').slice(1).toArray()) {
      const tds = $(tr).find('td').toArray();
      if (tds.length <= muniIdx) continue;
      const muniTd = $(tds[muniIdx]);
      const rawMuni = words(muniTd.text());
      if (rawMuni === '' || looksPersonal(rawMuni)) continue;

      const parsedUnit = parseUnitNameAndKind(rawMuni);
      let unitKind = parsedUnit.kind;
      if (typeIdx >= 0 && tds[typeIdx]) {
        const t = words($(tds[typeIdx]).text()).toLowerCase();
        if (t.includes('city')) unitKind = 'city';
        else if (t.includes('village')) unitKind = 'village';
      }

      const county =
        countyIdx >= 0 && tds[countyIdx]
          ? words(
              $(tds[countyIdx])
                .text()
                .replace(/\s+County$/iu, ''),
            ) || null
          : null;

      let unitSite: string | null = null;
      if (siteIdx >= 0 && tds[siteIdx]) {
        const tdEl = $(tds[siteIdx]);
        unitSite = cleanOfficialSite(tdEl.find('a[href]').first().attr('href') ?? tdEl.text());
      } else {
        unitSite = cleanOfficialSite(muniTd.find('a[href]').first().attr('href'));
      }

      let bodySize: number | null = null;
      if (sizeIdx >= 0 && tds[sizeIdx]) {
        const n = Number(words($(tds[sizeIdx]).text()));
        if (Number.isSafeInteger(n) && n >= 3 && n <= 25) bodySize = n;
      }

      const unitKey = `${parsedUnit.name.toLowerCase()}|${unitKind}`;
      if (seenUnits.has(unitKey)) continue;
      seenUnits.add(unitKey);

      if (execIdx >= 0 && tds[execIdx]) {
        const rawExec = words($(tds[execIdx]).text().replace(HONORIFIC_RE, ''));
        if (rawExec !== '' && !isNonPersonDirectoryPhrase(rawExec) && !looksPersonal(rawExec)) {
          const holder = holderName(rawExec);
          if (holder !== null && !hasUnsafeComma(rawExec, holder)) {
            const officeTitle = unitKind === 'village' ? 'Village President' : 'Mayor';
            rawRows.push(
              directoryRow({
                directory: MI_MML_WEBSITES.key,
                unit: { state: 'MI', name: parsedUnit.name, kind: unitKind, county },
                officeTitle,
                bodyName: null,
                holder,
                selection: 'elected',
                bodySize,
                unitSite,
                sourceUrl: opts.sourceUrl,
                quote: words(`${parsedUnit.name} | ${officeTitle} | ${holder.full}`),
                readOn: opts.readOn,
              }),
            );
            continue;
          }
          unread.push(`MI ${parsedUnit.name}: unparsed executive name`);
        }
      }

      if (unitSite !== null || bodySize !== null) {
        rawRows.push(
          directoryRow({
            directory: MI_MML_WEBSITES.key,
            unit: { state: 'MI', name: parsedUnit.name, kind: unitKind, county },
            bodySize,
            unitSite,
            sourceUrl: opts.sourceUrl,
            quote: words(
              `${parsedUnit.name}${unitSite ? ` | ${unitSite}` : ''}${bodySize !== null ? ` | Council Size: ${String(bodySize)}` : ''}`,
            ),
            readOn: opts.readOn,
          }),
        );
      }
    }
  }

  rawRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, unread: withoutContact(unread) };
}

/**
 * Parses one Michigan Municipal League municipality profile HTML page into `DirectoryRow`s.
 */
export function parseMiMmlProfileHtml(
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
    (words($('h1, .municipality-name').first().text()) || words($('title').first().text()));
  const unitInfo = parseUnitNameAndKind(heading);
  if (unitInfo.name === '' || looksPersonal(unitInfo.name)) return null;

  const fullText = words($.root().text());
  let county: string | null = null;
  for (const el of $('p, li, dd, td, div').toArray()) {
    const line = words($(el).text());
    if (line.length > 120) continue;
    const m = /^County\s*:\s*([A-Z][A-Za-z.\s'-]{1,28}?)(?:\s+County)?$/u.exec(line);
    if (m?.[1] && !looksPersonal(m[1])) {
      county = words(m[1]);
      break;
    }
  }
  const bodySize = parseCharterBodySize(fullText);

  let unitSite: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const label = words($(a).text());
    if (/\b(?:website|official\s+site|homepage)\b/iu.test(label) || $(a).hasClass('muni-website')) {
      unitSite = cleanOfficialSite($(a).attr('href'));
      if (unitSite !== null) break;
    }
  }

  const pairs: { readonly title: string; readonly name: string }[] = [];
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
    if (classifyMiMmlTitle(c0, unitInfo.kind) !== null) pairs.push({ title: c0, name: c1 });
    else if (classifyMiMmlTitle(c1, unitInfo.kind) !== null) pairs.push({ title: c1, name: c0 });
  }

  for (const card of $('.official-card, .mml-official, dl dt').toArray()) {
    const el = $(card);
    if (card.tagName.toLowerCase() === 'dt') {
      const dd = el.next('dd');
      if (dd.length > 0) {
        const clone = dd.clone();
        clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
        pairs.push({ title: words(el.text()), name: words(clone.text()) });
      }
      continue;
    }
    const clone = el.clone();
    clone.find('a[href^="mailto:"], a[href^="tel:"], .email, .phone, .address').remove();
    const title = words(clone.find('.title, .role, .office, strong').first().text());
    const name = words(clone.find('.name, .official-name').first().text());
    if (title !== '' && name !== '') pairs.push({ title, name });
  }

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const pair of pairs) {
    const classified = classifyMiMmlTitle(pair.title, unitInfo.kind);
    if (classified === null) continue;

    if (isExplicitVacancyText(pair.name)) {
      const vacKey = `${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      rawRows.push(
        directoryRow({
          directory: MI_MML_WEBSITES.key,
          unit: { state: 'MI', name: unitInfo.name, kind: unitInfo.kind, county },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder: null,
          role: classified.role,
          selection: 'elected',
          bodySize,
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
      unread.push(`MI ${unitInfo.name}: skipped non-person ${classified.officeTitle}`);
      continue;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`MI ${unitInfo.name}: unparsed ${classified.officeTitle} name`);
      continue;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupKey = `${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: MI_MML_WEBSITES.key,
        unit: { state: 'MI', name: unitInfo.name, kind: unitInfo.kind, county },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        role: classified.role,
        selection: 'elected',
        bodySize,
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

export type MiMmlOptions = {
  /** Optional cap on profile page fetches. */
  readonly maxProfiles?: number;
};

/** Fetches the Michigan Municipal League directory and public municipality profiles via `ctx.fetcher`. */
export async function readMiMmlWebsites(
  ctx: RunContext,
  options: MiMmlOptions = {},
): Promise<DirectoryRead> {
  const directory = MI_MML_WEBSITES.key;
  const indexRes = await fetchBody(ctx, MI_MML_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'MI',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const tableParsed = parseMiMmlDirectoryHtml(indexHtml, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (tableParsed !== null) {
    rawRows.push(...tableParsed.rows);
    unreadLines.push(...tableParsed.unread);
  }

  const profileUrls = extractMiMmlProfileUrls(indexHtml, indexRes.finalUrl);
  const targets =
    options.maxProfiles !== undefined ? profileUrls.slice(0, options.maxProfiles) : profileUrls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'MI',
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
    const parsed = parseMiMmlProfileHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? MI_MML_DIRECTORY_URL, status: 403 }
      : { kind: 'format', directory, url: MI_MML_DIRECTORY_URL };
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
