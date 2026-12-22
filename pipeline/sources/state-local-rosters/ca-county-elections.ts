// California Secretary of State County Elections Offices directory
// (`www.sos.ca.gov/elections/voting-resources/county-elections-offices`).
// Lists all 58 California counties with their official elections office website and chief
// election official. Emits official elections office links (`officePage` and root county
// `unitSite` when on the county's primary domain) for all 58 counties, plus sitting elected
// County Clerks / County Clerk-Recorders (explicitly skipping appointed-only Registrars of
// Voters, Directors of Elections, Los Angeles County's appointed clerk, and acting officials).
// All street addresses, PO boxes, telephone/fax numbers, and emails are discarded at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const CA_COUNTY_ELECTIONS_URL =
  'https://www.sos.ca.gov/elections/voting-resources/county-elections-offices';

export const CA_COUNTY_ELECTIONS: DirectorySource = {
  key: 'ca-sos-county-elections',
  state: 'CA',
  name: 'California Secretary of State County Elections Offices',
  publisher: 'California Secretary of State',
  url: CA_COUNTY_ELECTIONS_URL,
  hosts: ['www.sos.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.ca.gov/administration/privacy-policy/',
    sentence:
      'Public records of the Secretary of State; the privacy policy allows viewing and downloading electronic public records with no reuse restriction.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'unitSite'],
  notes:
    'All 58 California county elections offices from sos.ca.gov; extracts elected County Clerks / Clerk-Recorders (excluding appointed-only Registrars of Voters and Los Angeles County) plus official county/elections links, discarding all street addresses, phones, faxes and emails.',
};

const MAX_PAGE_BYTES = 2_000_000;

const CA_COUNTIES: ReadonlySet<string> = new Set([
  'Alameda',
  'Alpine',
  'Amador',
  'Butte',
  'Calaveras',
  'Colusa',
  'Contra Costa',
  'Del Norte',
  'El Dorado',
  'Fresno',
  'Glenn',
  'Humboldt',
  'Imperial',
  'Inyo',
  'Kern',
  'Kings',
  'Lake',
  'Lassen',
  'Los Angeles',
  'Madera',
  'Marin',
  'Mariposa',
  'Mendocino',
  'Merced',
  'Modoc',
  'Mono',
  'Monterey',
  'Napa',
  'Nevada',
  'Orange',
  'Placer',
  'Plumas',
  'Riverside',
  'Sacramento',
  'San Benito',
  'San Bernardino',
  'San Diego',
  'San Francisco',
  'San Joaquin',
  'San Luis Obispo',
  'San Mateo',
  'Santa Barbara',
  'Santa Clara',
  'Santa Cruz',
  'Shasta',
  'Sierra',
  'Siskiyou',
  'Solano',
  'Sonoma',
  'Stanislaus',
  'Sutter',
  'Tehama',
  'Trinity',
  'Tulare',
  'Tuolumne',
  'Ventura',
  'Yolo',
  'Yuba',
]);

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|tbd|pending|unknown|assistant|deputy)\b/iu;

/** Counties whose County Clerk / Registrar is appointed under charter (never placed as elected Clerk). */
const APPOINTED_CLERK_COUNTIES: ReadonlySet<string> = new Set(['Los Angeles', 'San Francisco']);

/** Maps a California County Elections row to the exact canonical title in `ca/counties.yaml`. */
export function caCountyClerkTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || role !== 'County Clerk') return null;
  const county = unitName.slice(0, -' County'.length);
  if (!CA_COUNTIES.has(county) || APPOINTED_CLERK_COUNTIES.has(county)) return null;
  return `${unitName} Clerk`;
}

/**
 * Extracts a county's primary root website when the elections URL lives on the county's main
 * portal host (rather than an elections-only subdomain or standalone vote domain).
 */
function countyRootSite(electionsUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(electionsUrl);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (
    /(?:^|\.)(?:elections?|vote|votescount|ocvote|sdvote|lavote|stanvote|kernvote|buttevotes|votemadera|acvote|voteinfo|contracostavote|clerkrecorder|smcacre|yoloelections|placercountyelections)\b/iu.test(
      host,
    )
  ) {
    return null;
  }
  if (host.endsWith('.sos.ca.gov') || host === 'sos.ca.gov') return null;
  return `${parsed.origin}/`;
}

function parseClerkLine(line: string, county: string): HolderName | null {
  if (APPOINTED_CLERK_COUNTIES.has(county)) return null;
  const commaIdx = line.indexOf(',');
  if (commaIdx <= 0) return null;
  const rawName = words(line.slice(0, commaIdx));
  const rawTitle = words(line.slice(commaIdx + 1));
  if (rawName === '' || rawTitle === '') return null;
  if (NON_INCUMBENT.test(rawName) || NON_INCUMBENT.test(rawTitle)) return null;
  // Require an explicit Clerk title (County Clerk, Clerk-Recorder, Clerk/Recorder, etc.).
  // Appointed-only Registrars of Voters ("Registrar of Voters", "ROV", "Director of Elections")
  // are intentionally excluded.
  if (!/\bclerk\b/iu.test(rawTitle)) return null;
  const parsed = holderName(rawName);
  if (!parsed || parsed.first === null || parsed.last === null) return null;
  return parsed;
}

/** Parses the California Secretary of State County Elections Offices HTML page. */
export function parseCaCountyElectionsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const $ = load(html);
  const rawRows: DirectoryRow[] = [];
  const seenCounties = new Set<string>();
  let unread = 0;

  $('h2').each((_, heading) => {
    const countyName = words($(heading).text());
    if (!CA_COUNTIES.has(countyName) || seenCounties.has(countyName)) return;

    const paragraph = $(heading).next('p');
    if (paragraph.length === 0) return;
    seenCounties.add(countyName);

    // Prefer heading link, then first non-mailto https/http link in the paragraph.
    let rawHref = $(heading).find('a[href]').first().attr('href') ?? null;
    if (!rawHref || /^mailto:/iu.test(rawHref)) {
      paragraph.find('a[href]').each((__, anchor) => {
        if (rawHref && !/^mailto:/iu.test(rawHref)) return;
        const href = $(anchor).attr('href') ?? '';
        if (/^https?:\/\//iu.test(href)) rawHref = href;
      });
    }

    const officePage = officialUrl(rawHref);
    const unitSite = officePage !== null ? countyRootSite(officePage) : null;

    const pHtml = paragraph.html() ?? '';
    const firstSegment = pHtml.split(/<br\s*\/?>/iu)[0] ?? '';
    const firstLine = words(load(firstSegment).text());
    const holder = parseClerkLine(firstLine, countyName);

    if (holder === null && officePage === null) {
      unread += 1;
      return;
    }

    const quoteParts = [`${countyName} County`];
    if (holder !== null) quoteParts.push(`County Clerk: ${holder.full}`);
    if (officePage !== null) quoteParts.push(`Elections Office: ${officePage}`);

    rawRows.push(
      directoryRow({
        directory: CA_COUNTY_ELECTIONS.key,
        unit: {
          state: 'CA',
          name: `${countyName} County`,
          kind: 'county',
          county: null,
        },
        officeTitle: holder !== null ? 'County Clerk' : null,
        holder,
        officePage,
        unitSite,
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' … '),
        readOn: opts.readOn,
      }),
    );
  });

  if (seenCounties.size < 50) return null;
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses all 58 California county elections offices from `www.sos.ca.gov`. */
export async function readCaCountyElections(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_COUNTY_ELECTIONS.key;
  const fetched = await fetchBody(ctx, CA_COUNTY_ELECTIONS_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: MAX_PAGE_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(directory, fetched);

  const parsed = parseCaCountyElectionsHtml(Buffer.from(fetched.bytes).toString('utf8'), {
    sourceUrl: CA_COUNTY_ELECTIONS_URL,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory, url: CA_COUNTY_ELECTIONS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
