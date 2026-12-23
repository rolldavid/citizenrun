// Nevada official county school district websites from the Nevada Department
// of Education School and District Information page
// (`https://doe.nv.gov/school-and-district-information`).
//
// Covers all 17 Nevada county school districts in a single HTTP request. Only
// public school district names and validated official district website URLs are
// read; zero personal contact data exists in the rows and every output row
// passes `cleanRows`.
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

export const SOURCE_IDS = ['nv-doe-school-websites'] as const;

export const NV_SCHOOL_WEBSITES_URL = 'https://doe.nv.gov/school-and-district-information';

export const NV_SCHOOL_WEBSITES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NV',
  name: 'Nevada Department of Education County School Districts Websites',
  publisher: 'Nevada Department of Education',
  url: NV_SCHOOL_WEBSITES_URL,
  hosts: ['doe.nv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://doe.nv.gov/privacy-policy',
    sentence:
      'State of Nevada web portal privacy policy states information provided on state websites provides public access with no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Single-page Nevada Department of Education directory listing all 17 Nevada county school districts and their official websites in one HTTP request; zero personal data.',
};

const MAX_PAGE_BYTES = 1_500_000;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'doe.nv.gov',
  'nv.gov',
  'nevadareportcard.nv.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
]);

function hostBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function normalizeDistrictName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s*\(external link\)\s*$/iu, '')
    .trim();
  if (!/^[A-Z][A-Za-z.' -]{2,60} School District$/u.test(cleaned)) return null;
  return cleaned;
}

function countyFromDistrict(districtName: string): string | null {
  const match = /^([A-Z][A-Za-z.' -]{1,30}) County School District$/u.exec(districtName);
  if (match) return `${words(match[1] ?? '')} County`;
  if (districtName === 'Carson City School District') return 'Carson City';
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Validates an official Nevada school district website URL and normalizes it to its root origin. */
export function officialNvSchoolUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  const host = parsed.hostname.toLowerCase();
  if (hostBlocked(host)) return null;
  return `${parsed.origin}/`;
}

/** Parses the County School Districts Websites list on `doe.nv.gov`. */
export function parseNvSchoolWebsites(html: string, readOn: string): DirectoryRead {
  const $ = load(html);
  const heading = $('*')
    .toArray()
    .find(
      (el) =>
        $(el).children().length === 0 &&
        words($(el).text()).toLowerCase() === 'county school districts websites',
    );
  if (heading === undefined) {
    return { kind: 'format', directory: NV_SCHOOL_WEBSITES.key, url: NV_SCHOOL_WEBSITES_URL };
  }

  const container = $(heading).parent();
  const seen = new Set<string>();
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  container.find('li a[href]').each((_, el) => {
    const districtName = normalizeDistrictName($(el).text());
    if (districtName === null || seen.has(districtName)) {
      if (districtName === null) unread += 1;
      return;
    }
    const site = officialNvSchoolUrl($(el).attr('href'));
    if (site === null) {
      unread += 1;
      return;
    }
    seen.add(districtName);
    rawRows.push(
      directoryRow({
        directory: NV_SCHOOL_WEBSITES.key,
        unit: {
          state: 'NV',
          name: districtName,
          kind: 'school_district',
          county: countyFromDistrict(districtName),
        },
        unitSite: site,
        sourceUrl: NV_SCHOOL_WEBSITES_URL,
        quote: `${districtName} — ${site}`,
        readOn,
      }),
    );
  });

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: NV_SCHOOL_WEBSITES.key, url: NV_SCHOOL_WEBSITES_URL };
  }

  return {
    kind: 'ok',
    directory: NV_SCHOOL_WEBSITES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches the Nevada Department of Education school district websites page through the fetcher. */
export async function readNvSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, NV_SCHOOL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'NV',
  });
  if (res.kind !== 'ok') return readFailure(NV_SCHOOL_WEBSITES.key, res);
  const html = Buffer.from(res.bytes).toString('utf8');
  return parseNvSchoolWebsites(html, ctx.today);
}
