// Official Idaho county government websites from the Idaho Association of Counties (IAC)
// Idaho's Counties directory (`idcounties.org/idahos-counties/`).
//
// Reads only the county heading (`<h4 class="ugb-expand__title">`) and validated official county
// website link inside `.ugb-expand__less-text` across Idaho's 44 counties. Status notes and any
// third-party or social media links are ignored at parse (D-084).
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

export const SOURCE_IDS = ['id-iac-county-websites'] as const;

export const ID_IAC_COUNTY_WEBSITES_URL = 'https://idcounties.org/idahos-counties/';
export const ID_COUNTY_COUNT = 44;

export const ID_IAC_COUNTY_WEBSITES: DirectorySource = {
  key: 'id-iac-county-websites',
  state: 'ID',
  name: 'Idaho Association of Counties County Websites Directory',
  publisher: 'Idaho Association of Counties (IAC)',
  url: ID_IAC_COUNTY_WEBSITES_URL,
  hosts: ['idcounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://idcounties.org/iac-terms-and-conditions/',
    sentence:
      'The IAC Terms and Conditions state no restriction on automated reading or reuse of public county website listings.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single-page Idaho Association of Counties directory covering Idaho counties; extracts only county headings and validated official county website root origins.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_TOKEN_RE = /^[A-Z][A-Za-z.' -]{1,35}$/u;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'idcounties.org',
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

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function officialIdCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

/**
 * Parses the IAC Idaho's Counties HTML page into official county website `DirectoryRow` entries.
 * Returns null if no county blocks are found or `readOn` is invalid.
 */
export function parseIdIacCountyWebsitesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const headings = $('h4.ugb-expand__title').toArray();
  if (headings.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const h4El of headings) {
    const rawCounty = words($(h4El).text()).replace(/\s+County$/iu, '');
    if (rawCounty === '' || !COUNTY_TOKEN_RE.test(rawCounty)) continue;

    const block = $(h4El).closest('.ugb-block-content');
    const lessAnchor = block.find('.ugb-expand__less-text a[href]').first();
    const fallbackAnchor =
      lessAnchor.length > 0
        ? lessAnchor
        : block
            .find('a[href]')
            .filter((_i, a) => {
              const href = words($(a).attr('href') ?? '');
              return href !== '' && href !== '#' && !href.startsWith('mailto:');
            })
            .first();

    const rawHref = words(fallbackAnchor.attr('href') ?? '');
    if (rawHref === '' || rawHref === '#') continue;

    const unitSite = officialIdCountyUrl(rawHref);
    if (unitSite === null) {
      unread.push(`${rawCounty} County -> ${rawHref}`);
      continue;
    }

    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: ID_IAC_COUNTY_WEBSITES.key,
        unit: { state: 'ID', name: countyName, kind: 'county', county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} -> ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Idaho Association of Counties directory page through the fetcher. */
export async function readIdIacCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_IAC_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, ID_IAC_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIdIacCountyWebsitesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
