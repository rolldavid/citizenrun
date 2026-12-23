// Virginia sitting elected Commonwealth's Attorneys from the Commonwealth's Attorneys' Services
// Council (CASC), an agency of the Commonwealth of Virginia (`www.cas.state.va.us/attorney-search/`).
// Under Va. Const. art. VII, § 4, Virginia counties and independent cities elect a Commonwealth's
// Attorney for a four-year term (some smaller cities share a Commonwealth's Attorney with an
// adjacent county).
//
// Reads only the Name, Jurisdiction County, Jurisdiction City, and Website rows from each CASC
// attorney table; street addresses, P.O. boxes, phone numbers, fax numbers, and email addresses
// are never retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['va-casc-attorneys'] as const;

export const VA_CASC_SEARCH_PAGE = 'https://www.cas.state.va.us/attorney-search/';
export const VA_CASC_AJAX_URL =
  'https://www.cas.state.va.us/wp-content/themes/cas/ajax-functions.php';

export const VA_CASC_ATTORNEYS: DirectorySource = {
  key: 'va-casc-attorneys',
  state: 'VA',
  name: "Virginia Commonwealth's Attorneys' Services Council Directory",
  publisher: "Commonwealth's Attorneys' Services Council (Virginia)",
  url: VA_CASC_SEARCH_PAGE,
  hosts: ['www.cas.state.va.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.cas.state.va.us/web-policy/',
    sentence:
      'The CASC Web Policy states that the site exists to promote public service by expanding citizen access to government information, with no limit on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    "Official .state.va.us directory of sitting elected Commonwealth's Attorneys across Virginia counties and independent cities. Street addresses, P.O. boxes, phones, faxes, and emails are dropped at parse.",
};

const MAX_BYTES = 1_500_000;

const AjaxResponseSchema = z.object({
  code: z.number().optional(),
  data: z.string(),
});

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|attorney|n\/a)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'cas.state.va.us',
  'facebook.com',
  'twitter.com',
  'x.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

/** Normalizes a Virginia county or independent city label from CASC. */
export function normalizeVaJurisdiction(
  raw: string,
  expectedKind: 'county' | 'city',
): { readonly name: string; readonly kind: 'county' | 'city' } | null {
  const cleaned = words(raw);
  if (cleaned === '' || /^n\/a$/iu.test(cleaned)) return null;
  if (expectedKind === 'county') {
    const base = cleaned.replace(/\s+County$/iu, '').trim();
    if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(base)) return null;
    return { name: `${base} County`, kind: 'county' };
  }
  const base = cleaned
    .replace(/^City\s+of\s+/iu, '')
    .replace(/\s+City$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(base)) return null;
  return { name: base, kind: 'city' };
}

/** Maps a Virginia CASC Commonwealth's Attorney row to its canonical template office title. */
export function vaCascAttorneyTitle(unitName: string, role: string): string | null {
  if (role !== "Commonwealth's Attorney") return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40}$/u.test(unitName)) return null;
  return `${unitName} Commonwealth's Attorney`;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const cleaned = words(raw);
  if (cleaned === '' || /^none$/iu.test(cleaned)) return null;
  const url = officialUrl(cleaned);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the HTML fragment returned by CASC's `searchAttorneys` AJAX response into `DirectoryRow`
 * entries. Emits one row per county or independent city served by each sitting Commonwealth's
 * Attorney.
 */
export function parseVaCascAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minRows = 100,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table').toArray();
  if (tables.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const table of tables) {
    const fields = new Map<string, string>();
    for (const tr of $(table).find('tr').toArray()) {
      const key = words($(tr).find('th').first().text()).toLowerCase();
      const val = words($(tr).find('td').first().text());
      if (key !== '') fields.set(key, val);
    }

    const rawName = (fields.get('name') ?? '')
      .replace(/^(?:hon\.?|honorable)\s+/iu, '')
      .replace(/\s+,/gu, ',')
      .trim();
    const rawCounty = fields.get('jurisdiction county') ?? '';
    const rawCity = fields.get('jurisdiction city') ?? '';
    const officePage = validatedOfficeUrl(fields.get('website'));

    const units: { readonly name: string; readonly kind: 'county' | 'city' }[] = [];
    for (const part of rawCounty.split(/[,/]/u)) {
      const u = normalizeVaJurisdiction(part, 'county');
      if (u !== null) units.push(u);
    }
    for (const part of rawCity.split(/[,/]/u)) {
      const u = normalizeVaJurisdiction(part, 'city');
      if (u !== null) units.push(u);
    }
    if (units.length === 0) {
      unread.push(`missing_jurisdiction:${rawName}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${units[0]?.name ?? ''} | ${rawName}`);
      continue;
    }

    for (const unit of units) {
      const key = `${unit.kind}|${unit.name.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: VA_CASC_ATTORNEYS.key,
          unit: { state: 'VA', name: unit.name, kind: unit.kind, county: null },
          officeTitle: "Commonwealth's Attorney",
          holder,
          officePage,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(`${unit.name} | Commonwealth's Attorney | ${rawName}`),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length < minRows) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? ''),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the Virginia CASC Commonwealth's Attorneys directory through the fetcher. */
export async function readVaCascAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_CASC_ATTORNEYS.key;
  const format = { kind: 'format', directory, url: VA_CASC_SEARCH_PAGE } as const;

  const result = await ctx.fetcher.fetch({
    url: VA_CASC_AJAX_URL,
    method: 'POST',
    body: new TextEncoder().encode('action=searchAttorneys&locality=&lastName=&firstName='),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (result.kind === 'not_modified') {
    return { kind: 'fetch_error', directory, url: VA_CASC_AJAX_URL };
  }
  if (result.kind !== 'ok') return readFailure(directory, failureOf(VA_CASC_AJAX_URL, result));

  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) return { kind: 'fetch_error', directory, url: VA_CASC_AJAX_URL };

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch {
    return format;
  }

  const envelope = AjaxResponseSchema.safeParse(json);
  if (!envelope.success) return format;

  const parsed = parseVaCascAttorneysHtml(envelope.data.data, {
    sourceUrl: VA_CASC_SEARCH_PAGE,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
