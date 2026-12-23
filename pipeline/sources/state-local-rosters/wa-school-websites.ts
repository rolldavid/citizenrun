// Official Washington public school district websites from the Washington Office of
// Superintendent of Public Instruction (OSPI) Websites and Contact Info directory
// (`ospi.k12.wa.us/about-ospi/about-school-districts/websites-and-contact-info`).
//
// Reads all paginated HTML table pages (`?page=0`..`?page=N`) and selects ONLY regular public
// school districts assigned a three-digit numeric Educational Service District (ESD) code,
// excluding charter schools, tribal compacts, state schools, and ESDs. Street addresses in the
// third column are never parsed or retained (D-084).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-ospi-school-websites'] as const;

export const WA_OSPI_SCHOOL_WEBSITES_URL =
  'https://ospi.k12.wa.us/about-ospi/about-school-districts/websites-and-contact-info';

export const WA_OSPI_SCHOOL_WEBSITES: DirectorySource = {
  key: 'wa-ospi-school-websites',
  state: 'WA',
  name: 'Washington OSPI Public School Districts Websites Directory',
  publisher: 'Washington Office of Superintendent of Public Instruction',
  url: WA_OSPI_SCHOOL_WEBSITES_URL,
  hosts: ['ospi.k12.wa.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ospi.k12.wa.us/privacy-policy',
    sentence:
      'Official Washington OSPI public school district directory published with no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Paginated HTML directory of all 295 Washington public school districts on ospi.k12.wa.us (7 pages). Selects only regular public school districts with a 3-digit numeric ESD code and validated official website; excludes charter/tribal/state schools and drops street addresses at parse.',
};

const MAX_BYTES = 1_500_000;
const MAX_PAGES = 15;
const NUMERIC_ESD = /^\d{3}$/u;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ospi.k12.wa.us',
  'wa.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'google.com',
]);

const BLOCKED_EXACT_HOSTS: ReadonlySet<string> = new Set(['k12.wa.us', 'www.k12.wa.us']);

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  if (BLOCKED_EXACT_HOSTS.has(host)) return true;
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates and normalizes an official Washington school district website URL. */
export function officialWaSchoolUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return `https://${host}/`;
}

function normalizeDistrictName(raw: string): string {
  const cleaned = words(raw);
  if (/\bSchool\s+District$/iu.test(cleaned) || /\bPublic\s+Schools$/iu.test(cleaned)) {
    return cleaned;
  }
  return `${cleaned} School District`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one page of the OSPI school district directory HTML, returning validated public school
 * district `DirectoryRow` entries and the highest pager page index observed.
 */
export function parseWaOspiSchoolPage(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly maxPage: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const table = $('table').first();
  if (table.length === 0) return null;

  const headerTexts = table
    .find('thead tr')
    .first()
    .children('th,td')
    .map((_, el) => words($(el).text()).toLowerCase())
    .get();
  if (
    headerTexts.length < 2 ||
    !(headerTexts[0] ?? '').includes('district') ||
    !(headerTexts[1] ?? '').includes('esd')
  ) {
    return null;
  }

  let maxPage = 0;
  for (const a of $('a[href*="page="]').toArray()) {
    const href = $(a).attr('href') ?? '';
    const m = /[?&]page=(\d+)/u.exec(href);
    if (m !== null) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > maxPage && n < MAX_PAGES) maxPage = n;
    }
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const tr of table.find('tbody tr').toArray()) {
    const cells = $(tr).children('td');
    if (cells.length < 2) continue;

    const firstCell = cells.eq(0);
    const esd = words(cells.eq(1).text());
    if (!NUMERIC_ESD.test(esd)) continue;

    const rawName = words(firstCell.text());
    if (rawName === '') continue;

    const href = words(firstCell.find('a[href]').first().attr('href') ?? '');
    if (href === '') continue;

    const site = officialWaSchoolUrl(href);
    if (site === null) {
      unread.push(`${rawName} | ${href}`);
      continue;
    }

    const districtName = normalizeDistrictName(rawName);
    rows.push(
      directoryRow({
        directory: WA_OSPI_SCHOOL_WEBSITES.key,
        unit: {
          state: 'WA',
          name: districtName,
          kind: 'school_district',
          county: null,
        },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${rawName} | ESD ${esd} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread, maxPage };
}

/** Reads all pages of the Washington OSPI school district directory through the fetcher. */
export async function readWaOspiSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_OSPI_SCHOOL_WEBSITES.key;
  const firstUrl = `${WA_OSPI_SCHOOL_WEBSITES_URL}?page=0`;
  const firstFile = await fetchBody(ctx, firstUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (firstFile.kind !== 'ok') return readFailure(directory, firstFile);

  const decoder = new TextDecoder('utf-8');
  const firstParsed = parseWaOspiSchoolPage(decoder.decode(firstFile.bytes), {
    sourceUrl: firstFile.finalUrl,
    readOn: ctx.today,
  });
  if (firstParsed === null) {
    return { kind: 'format', directory, url: firstFile.finalUrl };
  }

  const allRows: DirectoryRow[] = [...firstParsed.rows];
  const allUnread: string[] = [...firstParsed.unread];
  let documents = 1;
  const refused: string[] = [];
  const failed: string[] = [];

  for (let page = 1; page <= firstParsed.maxPage; page++) {
    const pageUrl = `${WA_OSPI_SCHOOL_WEBSITES_URL}?page=${String(page)}`;
    const file = await fetchBody(ctx, pageUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'WA',
    });
    if (file.kind !== 'ok') {
      if (file.kind === 'refused') refused.push(pageUrl);
      else failed.push(pageUrl);
      continue;
    }
    documents += 1;
    const parsed = parseWaOspiSchoolPage(decoder.decode(file.bytes), {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      allRows.push(...parsed.rows);
      allUnread.push(...parsed.unread);
    }
  }

  const seen = new Set<string>();
  const deduped: DirectoryRow[] = [];
  for (const row of allRows) {
    const key = row.unit.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(row);
  }
  deduped.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));

  if (deduped.length === 0) {
    return { kind: 'format', directory, url: WA_OSPI_SCHOOL_WEBSITES_URL };
  }

  const clean = cleanRows(deduped);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
