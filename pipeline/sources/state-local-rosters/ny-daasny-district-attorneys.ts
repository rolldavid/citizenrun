// New York sitting elected County District Attorneys across all 62 counties (57 upstate counties
// plus the 5 counties/boroughs of New York City) from the District Attorneys Association of the
// State of New York (DAASNY) statewide roster (`www.daasny.com/?page_id=184`). Under N.Y. Const.
// art. XIII, § 13(a), every New York county elects a District Attorney for a four-year term.
//
// Reads only the county heading line and prosecutor name line inside each directory paragraph,
// skipping Acting/Interim/Vacant entries and the non-county NYC Special Narcotics Prosecutor.
// Street addresses, phone numbers, fax numbers, and email addresses are never retained.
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
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-daasny-district-attorneys'] as const;

export const NY_DAASNY_ROSTER_URL = 'https://www.daasny.com/?page_id=184';

export const NY_DAASNY_DISTRICT_ATTORNEYS: DirectorySource = {
  key: 'ny-daasny-district-attorneys',
  state: 'NY',
  name: 'District Attorneys Association of the State of New York Directory',
  publisher: 'District Attorneys Association of the State of New York',
  url: NY_DAASNY_ROSTER_URL,
  hosts: ['www.daasny.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence: 'No restrictive terms of use or privacy policy are published on www.daasny.com.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page statewide directory covering all 62 New York County District Attorneys (including the five NYC boroughs mapped to New York city). Skips Acting/Interim/Vacant entries and drops addresses, phones, faxes, and emails at parse.',
};

const MAX_BYTES = 1_500_000;
const MIN_COUNTIES = 50;

const SPECIAL_NY_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'ST. LAWRENCE': 'St. Lawrence',
  'ST LAWRENCE': 'St. Lawrence',
  'SAINT LAWRENCE': 'St. Lawrence',
  'NEW YORK': 'New York',
});

const NYC_BOROUGH_COUNTIES: ReadonlySet<string> = new Set([
  'Bronx County',
  'Kings County',
  'New York County',
  'Queens County',
  'Richmond County',
]);

const COUNTY_LINE_RE = /^([A-Z][A-Z .'-]{1,40})\s+COUNTY$/u;
const HONORIFIC_RE = /^(?:Hon\.?|Honorable)\s+/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|district\s+attorney|prosecutor|narcotics|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Normalizes an uppercase NY county heading into canonical Title Case (`St. Lawrence County`). */
export function normalizeNyCountyName(rawHeading: string): string | null {
  const cleaned = words(rawHeading).toUpperCase();
  const match = COUNTY_LINE_RE.exec(cleaned);
  if (match === null) return null;
  const stem = words(match[1] ?? '');
  const special = SPECIAL_NY_COUNTIES[stem];
  if (special !== undefined) return `${special} County`;
  const titled = stem
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  return `${titled} County`;
}

/** Maps a New York DAASNY row to its canonical NY county or NYC borough DA template title. */
export function nyDaasnyDistrictAttorneyTitle(unitName: string, role: string): string | null {
  if (unitName === 'New York city') {
    const match = /^(Bronx|Kings|New York|Queens|Richmond) County District Attorney$/u.exec(role);
    return match === null ? null : role;
  }
  if (role !== 'District Attorney') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} District Attorney`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the DAASNY District Attorneys HTML into sitting elected `DirectoryRow` entries.
 * Returns null on invalid date, insufficient county entries, or duplicate counties.
 */
export function parseNyDaasnyHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCounties = MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of $('p').toArray()) {
    const rawHtml = $(el).html() ?? '';
    if (!/COUNTY/i.test(rawHtml) || rawHtml.length > 4_000) continue;
    const lines = rawHtml
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(part).text()))
      .filter((line) => line !== '');
    if (lines.length < 2) continue;

    const countyName = normalizeNyCountyName(lines[0] ?? '');
    if (countyName === null) continue;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawNameLine = lines[1] ?? '';
    const stripped = words(rawNameLine.replace(HONORIFIC_RE, ''));
    if (stripped === '' || BLOCKED_NAME_RE.test(stripped)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }
    const holder = holderName(stripped);
    if (holder === null || hasUnsafeComma(stripped, holder)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    const isNyc = NYC_BOROUGH_COUNTIES.has(countyName);
    rows.push(
      directoryRow({
        directory: NY_DAASNY_DISTRICT_ATTORNEYS.key,
        unit: isNyc
          ? { state: 'NY', name: 'New York city', kind: 'city', county: null }
          : { state: 'NY', name: countyName, kind: 'county', county: null },
        officeTitle: isNyc ? `${countyName} District Attorney` : 'District Attorney',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | District Attorney | ${stripped}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minCounties) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${(a.officeTitle ?? '').toLowerCase()}`,
      `${b.unit.name.toLowerCase()}|${(b.officeTitle ?? '').toLowerCase()}`,
    ),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the New York DAASNY District Attorneys directory through the fetcher. */
export async function readNyDaasnyDistrictAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_DAASNY_DISTRICT_ATTORNEYS.key;
  const file = await fetchBody(ctx, NY_DAASNY_ROSTER_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NY',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNyDaasnyHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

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
