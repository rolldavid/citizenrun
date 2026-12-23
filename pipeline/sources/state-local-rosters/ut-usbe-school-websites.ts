// Official Utah public school district websites from the Utah State Board of Education (USBE)
// public Schools Directory API (`cactus.schools.utah.gov/api/legacy/schools`).
//
// Reads only open, non-charter, non-private public school district LEA names and derives each
// district's validated root official website origin (`unitSite`); principal names, emails, street
// addresses, phone numbers, and fax numbers in the payload are never parsed or retained.
import { z } from 'zod';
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

export const SOURCE_IDS = ['ut-usbe-school-websites'] as const;

export const UT_USBE_SCHOOLS_API_URL = 'https://cactus.schools.utah.gov/api/legacy/schools';
export const UT_PUBLIC_DISTRICT_MIN = 38;

export const UT_USBE_SCHOOL_WEBSITES: DirectorySource = {
  key: 'ut-usbe-school-websites',
  state: 'UT',
  name: 'Utah State Board of Education Schools Directory API (Public School District Websites)',
  publisher: 'Utah State Board of Education',
  url: UT_USBE_SCHOOLS_API_URL,
  hosts: ['cactus.schools.utah.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://schools.utah.gov/policy/index',
    sentence:
      'Utah State Board of Education web policies place no restriction on automated reading or reuse of published public school directory records.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Official Utah State Board of Education JSON directory endpoint listing Utah public school districts and official district domains in one HTTP request. Excludes closed, charter, and private schools and never parses principal names, emails, phones, or street addresses.',
};

const MAX_BYTES = 5_000_000;
const IsoDateSchema = z.iso.date();

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'utah.gov',
  'schools.utah.gov',
  'google.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'youtube.com',
  'youtu.be',
  'linkedin.com',
  'wixsite.com',
  'weebly.com',
  'wordpress.com',
  'blogspot.com',
  'edlio.com',
  'finalsite.com',
  'schoolloop.com',
  'instructure.com',
]);

const SchoolItemSchema = z.object({
  leaName: z.string().nullable().optional(),
  isClosed: z.union([z.string(), z.boolean()]).nullable().optional(),
  isCharter: z.boolean().nullable().optional(),
  isPrivate: z.boolean().nullable().optional(),
  url: z.string().nullable().optional(),
});

const SchoolsPayloadSchema = z.object({
  schools: z.array(SchoolItemSchema),
});

function hostMatchesBlocked(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Extracts and validates the canonical Utah public school district root website origin from a
 * school URL in the USBE payload (collapsing school subdomains like `bhs.davis.k12.ut.us` or
 * `midvale.canyonsdistrict.org` to their district root origin).
 */
export function officialUtSchoolDistrictUrl(raw: string | null | undefined): string | null {
  const normalized = officialUrl(raw);
  if (normalized === null) return null;
  const parsed = new URL(normalized);
  const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
  if (host === '' || host.startsWith('.') || host.endsWith('.') || !host.includes('.')) {
    return null;
  }
  if (hostMatchesBlocked(host)) return null;

  const labels = host.split('.').filter(Boolean);
  if (labels.length < 2) return null;

  let rootHost: string;
  if (
    labels.length >= 4 &&
    labels.at(-1) === 'us' &&
    labels.at(-2) === 'ut' &&
    labels.at(-3) === 'k12'
  ) {
    rootHost = labels.slice(-4).join('.');
  } else if (labels.length >= 3 && labels.at(-1) === 'us' && labels.at(-2) === 'ut') {
    rootHost = labels.slice(-3).join('.');
  } else {
    rootHost = labels.slice(-2).join('.');
  }

  if (hostMatchesBlocked(rootHost)) return null;
  return `https://${rootHost}/`;
}

/** Normalizes a USBE LEA name like `Alpine District` to `Alpine School District`. */
export function normalizeUtDistrictName(raw: string): string | null {
  const text = words(raw);
  if (text === '') return null;
  if (/School\s+District$/iu.test(text)) return text;
  const match = /^([A-Za-z][A-Za-z .'-]{1,40})\s+District$/iu.exec(text);
  if (match === null) return null;
  return `${words(match[1] ?? '')} School District`;
}

/**
 * Parses the USBE Schools Directory JSON payload into official Utah public school district
 * website rows (`unitSite`).
 */
export function parseUtUsbeSchoolWebsitesJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = UT_PUBLIC_DISTRICT_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const parsed = SchoolsPayloadSchema.safeParse(raw);
  if (!parsed.success || parsed.data.schools.length === 0) return null;

  const countsByDistrict = new Map<string, Map<string, number>>();
  const seenDistricts = new Set<string>();

  for (const school of parsed.data.schools) {
    if (school.isClosed === true || school.isClosed === 'Y') continue;
    if (school.isCharter === true || school.isPrivate === true) continue;

    const districtName = normalizeUtDistrictName(school.leaName ?? '');
    if (districtName === null) continue;
    seenDistricts.add(districtName);

    const site = officialUtSchoolDistrictUrl(school.url);
    if (site === null) continue;

    let siteCounts = countsByDistrict.get(districtName);
    if (siteCounts === undefined) {
      siteCounts = new Map<string, number>();
      countsByDistrict.set(districtName, siteCounts);
    }
    siteCounts.set(site, (siteCounts.get(site) ?? 0) + 1);
  }

  if (seenDistricts.size === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const districtName of [...seenDistricts].sort(byteOrder)) {
    const siteCounts = countsByDistrict.get(districtName);
    if (siteCounts === undefined || siteCounts.size === 0) {
      unread.push(`missing_site:${districtName}`);
      continue;
    }
    const ranked = [...siteCounts.entries()].sort((a, b) =>
      b[1] !== a[1] ? b[1] - a[1] : byteOrder(a[0], b[0]),
    );
    const topSite = ranked[0]?.[0];
    if (topSite === undefined) {
      unread.push(`missing_site:${districtName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: UT_USBE_SCHOOL_WEBSITES.key,
        unit: { state: 'UT', name: districtName, kind: 'school_district', county: null },
        unitSite: topSite,
        sourceUrl: source.sourceUrl,
        quote: `${districtName} — ${topSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  return { rows, unread };
}

/** Reads the Utah State Board of Education Schools Directory JSON API through the fetcher. */
export async function readUtUsbeSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = UT_USBE_SCHOOL_WEBSITES.key;
  const file = await fetchBody(ctx, UT_USBE_SCHOOLS_API_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'UT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const jsonText = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseUtUsbeSchoolWebsitesJson(jsonText, {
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
