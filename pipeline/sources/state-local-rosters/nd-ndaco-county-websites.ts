// Official North Dakota county government websites from the North Dakota Association of Counties
// (NDACo) County Profiles endpoint (`www.ndaco.org/components/form/jsforms.php?...`, explicitly
// permitted by robots.txt rule `Allow: /components/*/js*.php`).
//
// Extracts only the county heading (`<h1 id="countyName">`) and validated official county website
// link (`<a href="...">` inside `.conty_info`); courthouse street addresses, hours, and images are
// ignored at parse and every output row passes `cleanRows` (D-084).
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

export const SOURCE_IDS = ['nd-ndaco-county-websites'] as const;

export const ND_NDACO_COUNTY_WEBSITES_URL =
  'https://www.ndaco.org/components/form/jsforms.php?template_id=2186&maxrows=999&ormode=0';

export const ND_NDACO_COUNTY_WEBSITES: DirectorySource = {
  key: 'nd-ndaco-county-websites',
  state: 'ND',
  name: 'North Dakota Association of Counties County Websites Directory',
  publisher: 'North Dakota Association of Counties (NDACo)',
  url: ND_NDACO_COUNTY_WEBSITES_URL,
  hosts: ['www.ndaco.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ndaco.org/disclaimer/',
    sentence:
      'The NDACo disclaimer states no restriction on automated reading or reuse of published county directory links.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single-request NDACo county profiles directory covering North Dakota counties; extracts only validated official county websites and drops courthouse addresses and hours at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;
const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ndaco.org',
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

function isOfficialNdCountyUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return parsed.pathname && parsed.pathname !== '/'
      ? `https://${host}${parsed.pathname.replace(/\/+$/u, '')}`
      : `https://${host}/`;
  } catch {
    return null;
  }
}

/** Unwraps `document.write('...')` JS wrapper returned by NDACo `jsforms.php` into plain HTML. */
export function unwrapNdacoDocumentWrite(payload: string): string {
  const parts: string[] = [];
  const pattern = /document\.write\('((?:\\.|[^'\\])*)'\);?/gu;
  for (const match of payload.matchAll(pattern)) {
    const inner = match[1];
    if (inner !== undefined) {
      parts.push(
        inner
          .replace(/\\'/gu, "'")
          .replace(/\\"/gu, '"')
          .replace(/\\\//gu, '/')
          .replace(/\\n/gu, '\n')
          .replace(/\\r/gu, '\r')
          .replace(/\\t/gu, '\t')
          .replace(/\\\\/gu, '\\'),
      );
    }
  }
  return parts.length > 0 ? parts.join('\n') : payload;
}

/**
 * Parses NDACo's `jsforms.php` county-profile payload into `DirectoryRow` website candidates.
 * Returns null if no counties are found or `readOn` is invalid.
 */
export function parseNdNdacoCountyWebsites(
  payload: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const html = unwrapNdacoDocumentWrite(payload);
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const headingEl of $('h1#countyName').toArray()) {
    const countyName = words($(headingEl).text());
    if (!COUNTY_HEADING_RE.test(countyName)) continue;

    const detail = $(headingEl).next('article.cdetail');
    if (detail.length === 0) continue;

    const anchor = detail.find('.conty_info a[href]').first();
    const rawHref = words(anchor.attr('href') ?? '');
    if (rawHref === '' || rawHref.startsWith('mailto:') || rawHref.startsWith('tel:')) continue;

    const unitSite = isOfficialNdCountyUrl(rawHref);
    if (unitSite === null) {
      unread.push(`${countyName} -> ${rawHref}`);
      continue;
    }

    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: ND_NDACO_COUNTY_WEBSITES.key,
        unit: { state: 'ND', name: countyName, kind: 'county', county: null },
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

/** Reads the NDACo county websites directory through the fetcher. */
export async function readNdNdacoCountyWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ND_NDACO_COUNTY_WEBSITES.key;
  const file = await fetchBody(ctx, ND_NDACO_COUNTY_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ND',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const text = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNdNdacoCountyWebsites(text, {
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
