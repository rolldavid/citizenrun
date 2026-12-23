// Official Texas Independent School District websites from the Texas Open Data Portal Socrata
// dataset `hzek-udky` (Texas Education Agency AskTED Directory,
// `data.texas.gov/resource/hzek-udky.json`).
//
// Uses a SoQL `$select` + `$group` query that fetches ONLY `district_name`, `county_name`,
// `district_type`, and `district_web_page_address` for `INDEPENDENT` school districts so zero
// personal contact fields (emails, phones, faxes, street addresses, or staff names) ever cross
// the wire (D-084).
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

export const SOURCE_IDS = ['tx-askted-school-websites'] as const;

export const TX_SCHOOL_WEBSITES_DATASET = 'hzek-udky';
export const TX_SCHOOL_WEBSITES_PAGE_URL = `https://data.texas.gov/d/${TX_SCHOOL_WEBSITES_DATASET}`;
export const TX_SCHOOL_WEBSITES_API_URL =
  `https://data.texas.gov/resource/${TX_SCHOOL_WEBSITES_DATASET}.json` +
  '?$select=district_name,county_name,district_type,district_web_page_address' +
  "&$where=district_type='INDEPENDENT'" +
  '&$group=district_name,county_name,district_type,district_web_page_address' +
  '&$order=district_name+ASC&$limit=5000';

export const TX_ASKTED_SCHOOL_WEBSITES: DirectorySource = {
  key: 'tx-askted-school-websites',
  state: 'TX',
  name: 'Texas TEA AskTED Public School Districts Websites Directory',
  publisher: 'Texas Education Agency (Texas Open Data Portal)',
  url: TX_SCHOOL_WEBSITES_API_URL,
  hosts: ['data.texas.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://data.texas.gov/',
    sentence:
      'Public open data published by the Texas Education Agency on the Texas Open Data Portal with no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['unitSite'],
  notes:
    'Single SoQL-grouped JSON query against Texas Open Data dataset hzek-udky covering all ~1,019 Texas Independent School Districts with official district websites. Selects only district name, county, type, and website URL; zero contact columns are fetched.',
};

const MAX_BYTES = 5_000_000;

const RawRowSchema = z.object({
  district_name: z.string(),
  county_name: z.string().nullish(),
  district_type: z.string().nullish(),
  district_web_page_address: z.string().nullish(),
});

const ResponseSchema = z.array(RawRowSchema);

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'texas.gov',
  'tea.texas.gov',
  'state.tx.us',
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

const IsoDateSchema = z.iso.date();

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Validates and normalizes an official Texas school district URL to its root origin. */
export function officialTxSchoolUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return `https://${host}/`;
}

function titleCaseWord(word: string): string {
  if (/^(?:ISD|CISD|MSD|CSD|I\.S\.D\.)$/iu.test(word)) return word.toUpperCase();
  if (/^(?:OF|AND|DE|LA|DEL|EL|LOS|LAS)$/iu.test(word)) return word.toLowerCase();
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function normalizeDistrictName(raw: string): string {
  return words(raw)
    .split(' ')
    .map((part, idx) => {
      if (part.includes('-')) {
        return part
          .split('-')
          .map((sub) => titleCaseWord(sub))
          .join('-');
      }
      const titled = titleCaseWord(part);
      return idx === 0 ? titled.charAt(0).toUpperCase() + titled.slice(1) : titled;
    })
    .join(' ');
}

function normalizeCountyName(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = words(raw).replace(/\s+COUNTY$/iu, '');
  if (cleaned === '' || !/^[A-Za-z][A-Za-z .'-]*$/u.test(cleaned)) return null;
  const titled = cleaned
    .split(' ')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
  return `${titled} County`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses grouped Texas Open Data `hzek-udky` JSON rows into `school_district` `unitSite`
 * `DirectoryRow` entries.
 */
export function parseTxSchoolWebsitesJson(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const parsed = ResponseSchema.safeParse(json);
  if (!parsed.success || parsed.data.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed.data) {
    if (item.district_type !== undefined && item.district_type !== null) {
      if (words(item.district_type).toUpperCase() !== 'INDEPENDENT') continue;
    }
    const rawDistrict = words(item.district_name);
    if (rawDistrict === '') continue;

    const rawUrl = words(item.district_web_page_address ?? '');
    if (rawUrl === '') continue;

    const site = officialTxSchoolUrl(rawUrl);
    if (site === null) {
      unread.push(`${rawDistrict} | ${rawUrl}`);
      continue;
    }

    const districtName = normalizeDistrictName(rawDistrict);
    const county = normalizeCountyName(item.county_name);
    const dedupKey = `${districtName.toLowerCase()}|${(county ?? '').toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: TX_ASKTED_SCHOOL_WEBSITES.key,
        unit: {
          state: 'TX',
          name: districtName,
          kind: 'school_district',
          county,
        },
        unitSite: site,
        sourceUrl: source.sourceUrl,
        quote: words(`${rawDistrict}${county === null ? '' : ` | ${county}`} | ${site}`),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.unit.county ?? '').toLowerCase(), (b.unit.county ?? '').toLowerCase()),
  );
  return { rows, unread };
}

/** Reads Texas Independent School District official websites from Open Data dataset `hzek-udky`. */
export async function readTxSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_ASKTED_SCHOOL_WEBSITES.key;
  const format = { kind: 'format', directory, url: TX_SCHOOL_WEBSITES_PAGE_URL } as const;

  const file = await fetchBody(ctx, TX_SCHOOL_WEBSITES_API_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
  } catch {
    return format;
  }

  const parsed = parseTxSchoolWebsitesJson(json, {
    sourceUrl: TX_SCHOOL_WEBSITES_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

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
