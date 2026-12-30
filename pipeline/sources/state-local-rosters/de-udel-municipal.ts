// University of Delaware Institute for Public Administration (IPA) public municipal directory reader.
//
// Reads Delaware's public local-government municipal directory (`https://www.ipa.udel.edu/`),
// extracting elected Mayor and Council / Commissioner / Alderman rosters across Delaware's
// 57 incorporated municipalities while excluding county panels, appointed town/city managers,
// clerks, solicitors, police chiefs, and all contact PII.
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

export const SOURCE_IDS = ['de-udel-municipal'] as const;

export const DE_UDEL_IPA_URL = 'https://www.ipa.udel.edu/local-government/municipal-directory/';

export const DE_UDEL_MUNICIPAL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'DE',
  name: 'University of Delaware IPA Municipal Directory',
  publisher: 'University of Delaware Institute for Public Administration',
  url: DE_UDEL_IPA_URL,
  hosts: ['www.ipa.udel.edu'],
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
    'Reads public University of Delaware Institute for Public Administration Delaware municipal directory pages for elected Mayor and Council / Commissioner rosters across Delaware municipalities while excluding appointed staff and all contact fields.',
};

const MAX_HTML_BYTES = 4_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'udel.edu',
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
  /\b(?:town\s+manager|city\s+manager|village\s+manager|manager|administrator|solicitor|town\s+attorney|city\s+attorney|attorney|counsel|chief\s+of\s+police|police\s+chief|fire\s+chief|town\s+clerk|city\s+clerk|clerk\s+of\s+council|finance\s+director|treasurer|building\s+inspector|code\s+enforcement|engineer|planner|planning\s+commission|board\s+of\s+adjustment|zoning|secretary|administrative\s+assistant|public\s+works|staff|superintendent|tax\s+collector|assessor)\b/iu;

const SEAT_RE = /\b((?:District|Ward|Zone|Seat)\s+[A-Z0-9-]+|At[- ]Large)\b/iu;

const HONORIFIC_RE =
  /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Mayor|Council(?:member|man|woman|or)|Commissioner|Alderman|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

const DE_COUNTIES: ReadonlySet<string> = new Set(['New Castle', 'Kent', 'Sussex']);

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

function parseDeUnitHeading(raw: string): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
} | null {
  const cleaned = words(raw)
    .replace(/\s*[|–—-]\s*(?:University\s+of\s+Delaware|IPA).*$/iu, '')
    .replace(/,\s*(?:DE|Delaware)$/iu, '')
    .trim();
  if (cleaned === '' || /\bCounty$/iu.test(cleaned)) return null;
  if (/^City\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^City\s+of\s+/iu, '')), kind: 'city' };
  }
  if (/^Town\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^Town\s+of\s+/iu, '')), kind: 'town' };
  }
  if (/^Village\s+of\s+/iu.test(cleaned)) {
    return { name: words(cleaned.replace(/^Village\s+of\s+/iu, '')), kind: 'village' };
  }
  return { name: cleaned, kind: 'municipality' };
}

function extractDeCounty(text: string): string | null {
  const m = /\bCounty\s*:\s*(New\s+Castle|Kent|Sussex)\b/iu.exec(text);
  if (!m?.[1]) return null;
  const lower = words(m[1]).toLowerCase();
  for (const c of DE_COUNTIES) {
    if (c.toLowerCase() === lower) return c;
  }
  return null;
}

type ClassifiedDeTitle = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly seat: string | null;
};

/** Classifies a Delaware municipal title, dropping appointed staff and commissions. */
export function classifyDeUdelTitle(
  rawTitle: string,
  unitKind: DirectoryUnitKind = 'municipality',
): ClassifiedDeTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title) || STAFF_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]) : null;
  const defaultBody = unitKind === 'city' ? 'City Council' : 'Town Council';

  if (/\b(?:Vice\s+Mayor|Deputy\s+Mayor|Mayor\s+Pro\s+Tem(?:pore)?)\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: defaultBody,
      role: /\bVice\s+Mayor\b/iu.test(title)
        ? 'Vice Mayor'
        : /\bDeputy\s+Mayor\b/iu.test(title)
          ? 'Deputy Mayor'
          : 'Mayor Pro Tem',
      seat,
    };
  }

  if (/\bMayor\b/iu.test(title)) {
    return { officeTitle: 'Mayor', bodyName: null, role: null, seat: null };
  }

  if (/\b(?:Town\s+|Board\s+of\s+)?Commissioner\b/iu.test(title)) {
    let role: string | null = null;
    if (/\bVice\s+President\b/iu.test(title)) role = 'Vice President';
    else if (/\bPresident\b/iu.test(title)) role = 'President';
    return {
      officeTitle: 'Commissioner',
      bodyName: 'Board of Commissioners',
      role,
      seat,
    };
  }

  if (
    /\b(?:Council\s*(?:Member|man|woman|person|or|President)?|City\s+Council|Town\s+Council|Alder(?:man|woman|person)|Trustee)\b/iu.test(
      title,
    )
  ) {
    let role: string | null = null;
    if (/\bVice\s+President\b/iu.test(title)) role = 'Vice President';
    else if (/\bPresident\b/iu.test(title)) role = 'President';
    return {
      officeTitle: 'Council Member',
      bodyName: defaultBody,
      role,
      seat,
    };
  }

  return null;
}

/** Extracts public IPA municipality directory profile URLs from an index page. */
export function extractDeUdelMunicipalityUrls(html: string, baseUrl = DE_UDEL_IPA_URL): string[] {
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
    if (host !== 'www.ipa.udel.edu' && host !== 'ipa.udel.edu') continue;
    if (
      !/\/(?:municipal-directory|municipalities|local-government\/municipalities)\/[a-z0-9][a-z0-9_-]*\/?$/iu.test(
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
 * Parses University of Delaware IPA municipal directory HTML (multi-municipality panels/sections
 * or single-municipality profile pages) into clean `DirectoryRow`s.
 */
export function parseDeUdelMunicipalHtml(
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

  const pushOfficial = (
    unit: {
      readonly name: string;
      readonly kind: DirectoryUnitKind;
      readonly county: string | null;
    },
    unitSite: string | null,
    rawTitle: string,
    rawName: string,
    rawTerm: string | null,
  ) => {
    const classified = classifyDeUdelTitle(rawTitle, unit.kind);
    if (classified === null) return;

    const termMatch = rawTerm ? /\b(20\d{2})\b/u.exec(rawTerm) : null;
    const termEnd = termMatch?.[1] ?? null;

    if (isExplicitVacancyText(rawName)) {
      const vacKey = `${unit.name.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|vacant`;
      if (seen.has(vacKey)) return;
      seen.add(vacKey);
      rawRows.push(
        directoryRow({
          directory: DE_UDEL_MUNICIPAL.key,
          unit: { state: 'DE', name: unit.name, kind: unit.kind, county: unit.county },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder: null,
          role: classified.role,
          termEnd,
          selection: 'elected',
          unitSite,
          sourceUrl: opts.sourceUrl,
          quote: words(`${unit.name} | ${rawTitle} | Vacant`),
          readOn: opts.readOn,
          vacant: true,
        }),
      );
      return;
    }

    const cleanName = words(rawName.replace(HONORIFIC_RE, ''));
    if (isNonPersonDirectoryPhrase(cleanName) || looksPersonal(cleanName)) {
      unread.push(`DE ${unit.name}: skipped non-person ${classified.officeTitle}`);
      return;
    }

    const holder = holderName(cleanName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanName, holder)
    ) {
      unread.push(`DE ${unit.name}: unparsed ${classified.officeTitle} name`);
      return;
    }

    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupKey = `${unit.name.toLowerCase()}|${classified.officeTitle}|${classified.seat ?? ''}|${personId}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: DE_UDEL_MUNICIPAL.key,
        unit: { state: 'DE', name: unit.name, kind: unit.kind, county: unit.county },
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: classified.seat,
        holder,
        role: classified.role,
        termEnd,
        selection: 'elected',
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: words(`${unit.name} | ${rawTitle} | ${holder.full}`),
        readOn: opts.readOn,
      }),
    );
  };

  const panels = $('.panel, .municipality-card, section.municipality').toArray();
  const blocks = panels.length > 0 ? panels : [$.root()[0]];

  for (const block of blocks) {
    if (!block) continue;
    const container = $(block);
    const headingText =
      panels.length > 0
        ? words(container.find('.panel-heading, h2, h3').first().text())
        : (opts.municipalityName ??
          (words(container.find('h1').first().text()) || words($('title').first().text())));
    const unitParsed = parseDeUnitHeading(headingText);
    if (unitParsed === null || looksPersonal(unitParsed.name)) continue;

    const containerText = words(container.text());
    const county = extractDeCounty(containerText);

    let unitSite: string | null = null;
    for (const a of container.find('a[href]').toArray()) {
      const label = words($(a).text());
      if (/\b(?:website|official\s+site|homepage)\b/iu.test(label) || $(a).hasClass('muni-site')) {
        unitSite = cleanOfficialSite($(a).attr('href'));
        if (unitSite !== null) break;
      }
    }

    const unit = { name: unitParsed.name, kind: unitParsed.kind, county };

    for (const tr of container.find('table tr').toArray()) {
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
      const c2 = cells[2] ?? null;
      if (classifyDeUdelTitle(c0, unit.kind) !== null) {
        pushOfficial(unit, unitSite, c0, c1, c2);
      } else if (classifyDeUdelTitle(c1, unit.kind) !== null) {
        pushOfficial(unit, unitSite, c1, c0, c2);
      }
    }

    for (const p of container.find('p, li').toArray()) {
      const clone = $(p).clone();
      clone.find('a[href^="mailto:"], a[href^="tel:"]').remove();
      clone.find('br').replaceWith('\n');
      const firstLine = words((clone.text().split('\n')[0] ?? '').trim());
      if (
        firstLine === '' ||
        /^(?:phone|email|fax|address|county|website|date\s+of)/iu.test(firstLine)
      ) {
        continue;
      }
      const commaSplit =
        /^([^,–—:-]+(?:,\s*(?:Jr\.?|Sr\.?|II|III|IV))?)\s*(?:,|[-–—:])\s*(.+)$/u.exec(firstLine);
      if (!commaSplit?.[1] || !commaSplit[2]) continue;
      const left = words(commaSplit[1]);
      const right = words(commaSplit[2]);
      if (classifyDeUdelTitle(right, unit.kind) !== null) {
        pushOfficial(unit, unitSite, right, left, null);
      } else if (classifyDeUdelTitle(left, unit.kind) !== null) {
        pushOfficial(unit, unitSite, left, right, null);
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

export type DeUdelOptions = {
  /** Optional cap on sub-pages fetched. */
  readonly maxMunicipalities?: number;
};

/** Fetches the public University of Delaware IPA municipal directory via `ctx.fetcher`. */
export async function readDeUdelMunicipal(
  ctx: RunContext,
  options: DeUdelOptions = {},
): Promise<DirectoryRead> {
  const directory = DE_UDEL_MUNICIPAL.key;
  const indexRes = await fetchBody(ctx, DE_UDEL_IPA_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'DE',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const indexHtml = new TextDecoder('utf-8').decode(indexRes.bytes);
  const rawRows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  const inlineParsed = parseDeUdelMunicipalHtml(indexHtml, {
    sourceUrl: indexRes.finalUrl,
    readOn: ctx.today,
  });
  if (inlineParsed !== null) {
    rawRows.push(...inlineParsed.rows);
    unreadLines.push(...inlineParsed.unread);
  }

  const subUrls = extractDeUdelMunicipalityUrls(indexHtml, indexRes.finalUrl);
  const targets =
    options.maxMunicipalities !== undefined ? subUrls.slice(0, options.maxMunicipalities) : subUrls;

  for (const url of targets) {
    const page = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'DE',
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
    const parsed = parseDeUdelMunicipalHtml(html, {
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
      ? { kind: 'refused', directory, url: refused[0] ?? DE_UDEL_IPA_URL, status: 403 }
      : { kind: 'format', directory, url: DE_UDEL_IPA_URL };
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
