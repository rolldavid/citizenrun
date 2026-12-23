// Official Montana County Websites from the Montana Association of Counties (MACo)
// directory (`https://www.mtcounties.org/counties/county-websites/`).
//
// Reads all 56 Montana counties (including the consolidated city-county governments of
// Anaconda-Deer Lodge and Butte-Silver Bow) in a single HTML request. Contains no personal
// contact fields; every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const MT_MACO_WEBSITES_URL = 'https://www.mtcounties.org/counties/county-websites/';

export const MT_MACO_COUNTY_WEBSITES: DirectorySource = {
  key: 'mt-maco-county-websites',
  state: 'MT',
  name: 'Montana Association of Counties County Websites Directory',
  publisher: 'Montana Association of Counties',
  url: MT_MACO_WEBSITES_URL,
  hosts: ['www.mtcounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mtcounties.org/privacy-policy/',
    sentence:
      'Public directory of official Montana county government websites; the privacy policy states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Official county root websites for all 56 Montana counties from the Montana Association of Counties directory in one HTML request.',
};

const MAX_HTML_BYTES = 1_000_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'mtcounties.org',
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

/** Consolidated city-county governments whose Census names drop the "County" suffix. */
const CONSOLIDATED_MT: Readonly<Record<string, string>> = {
  'anaconda-deer lodge': 'Deer Lodge County',
  'butte-silver bow': 'Silver Bow County',
};

function canonicalCountySite(raw: string | null | undefined): string | null {
  const safe = officialUrl(raw);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `${parsed.origin}/`;
}

/** Normalizes a Montana county name from MACo into canonical `<Name> County`. */
export function normalizeMtCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || /^County$/iu.test(cleaned)) return null;
  const consolidated = CONSOLIDATED_MT[cleaned.toLowerCase()];
  if (consolidated !== undefined) return consolidated;
  if (!/^[A-Za-z][A-Za-z .&'-]{1,40}$/u.test(cleaned)) return null;
  const normalized = cleaned.replace(/\s*&\s*/gu, ' and ');
  return `${normalized} County`;
}

/** Parses the MACo County Websites HTML table into `DirectoryRow` records. */
export function parseMtMacoCountyWebsites(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const $ = load(html);
  const trs = $('table tbody tr, table tr');
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  trs.each((_, tr) => {
    const cells = $(tr).find('td');
    if (cells.length < 2) return;

    const rawName = words($(cells[0]).text());
    if (rawName === '' || /^County$/iu.test(rawName)) return;

    const county = normalizeMtCounty(rawName);
    if (county === null) {
      unread += 1;
      return;
    }

    const href = $(cells[1]).find('a[href]').first().attr('href') ?? words($(cells[1]).text());
    const site = canonicalCountySite(href);
    if (site === null) {
      unread += 1;
      return;
    }

    const key = county.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rawRows.push(
      directoryRow({
        directory: MT_MACO_COUNTY_WEBSITES.key,
        unit: { state: 'MT', name: county, kind: 'county', county: null },
        unitSite: site,
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${site}`,
        readOn: opts.readOn,
      }),
    );
  });

  if (rawRows.length === 0) return null;
  rawRows.sort((a, b) => a.unit.name.localeCompare(b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses all Montana county official websites from MACo. */
export async function readMtMacoCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MT_MACO_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, MT_MACO_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'MT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMtMacoCountyWebsites(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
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
