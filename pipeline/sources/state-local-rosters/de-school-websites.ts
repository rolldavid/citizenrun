// Delaware public and vocational-technical school district official websites from the Delaware
// Open Data Portal (`data.delaware.gov`, datasets `npnf-wkvs` "DOE School Districts" and
// `st6q-2kmy` "DOE VoTech School Districts"), published by the Delaware Department of Education.
//
// Requests only district identifier, name/shortname, and `dist_url` via SoQL `$select` so street
// addresses, administrator names, and polygon geometries are never fetched. Every emitted row
// passes official-host validation and `cleanRows`.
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

export const SOURCE_IDS = ['de-doe-school-websites'] as const;

export const DE_SCHOOL_DISTRICTS_DATASET = 'npnf-wkvs';
export const DE_VOTECH_DISTRICTS_DATASET = 'st6q-2kmy';
export const DE_SCHOOL_DISTRICTS_SOURCE_PAGE = `https://data.delaware.gov/d/${DE_SCHOOL_DISTRICTS_DATASET}`;
export const DE_VOTECH_DISTRICTS_SOURCE_PAGE = `https://data.delaware.gov/d/${DE_VOTECH_DISTRICTS_DATASET}`;

export const DE_SCHOOL_DISTRICTS_URL =
  `https://data.delaware.gov/resource/${DE_SCHOOL_DISTRICTS_DATASET}.json` +
  '?$select=name,shortname,dist_id,dist_url&$order=shortname&$limit=100';
export const DE_VOTECH_DISTRICTS_URL =
  `https://data.delaware.gov/resource/${DE_VOTECH_DISTRICTS_DATASET}.json` +
  '?$select=shortname,dist_id,dist_url&$order=shortname&$limit=50';

export const DE_SCHOOL_WEBSITES: DirectorySource = {
  key: 'de-doe-school-websites',
  state: 'DE',
  name: 'Delaware DOE Public and VoTech School Districts Websites',
  publisher: 'Delaware Department of Education',
  url: DE_SCHOOL_DISTRICTS_URL,
  hosts: ['data.delaware.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://opendatacouncil.delaware.gov/open-data-portal-terms-of-service/',
    sentence:
      'Published data made available on the Delaware Open Data Portal has been provided by the State of Delaware as a public service to enhance open government, transparency, and accountability.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Official websites for all Delaware public and vocational-technical school districts from Delaware Open Data Socrata datasets npnf-wkvs and st6q-2kmy; requests only district name/shortname, dist_id, and dist_url with zero personal data.',
};

const MAX_BYTES = 1_000_000;

const RawDistrictRowSchema = z.object({
  name: z.string().optional(),
  shortname: z.string().optional(),
  dist_id: z.union([z.string(), z.number()]).optional(),
  dist_url: z.union([z.string(), z.object({ url: z.string() })]).nullish(),
});

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'wikipedia.org',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'delaware.gov',
]);

const CANONICAL_SHORTNAMES: Readonly<Record<string, string>> = Object.freeze({
  'NCC VOTECH': 'New Castle County Vocational-Technical School District',
  POLYTECH: 'POLYTECH School District',
  'SUSSEX TECH': 'Sussex Technical School District',
});

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

/** Normalizes Delaware school district labels while preserving canonical VoTech names. */
export function normalizeDeSchoolDistrictName(
  name: string | undefined,
  shortname: string | undefined,
): string | null {
  const full = words(name ?? '');
  if (full !== '') {
    if (/[a-z]/u.test(full)) return full;
    return full
      .toLowerCase()
      .replace(/\b[a-z]/gu, (c) => c.toUpperCase())
      .replace(/\bOf\b/gu, 'of');
  }

  const short = words(shortname ?? '');
  if (short === '') return null;
  const mapped = CANONICAL_SHORTNAMES[short.toUpperCase()];
  if (mapped !== undefined) return mapped;
  const titled = short.toLowerCase().replace(/\b[a-z]/gu, (c) => c.toUpperCase());
  return /\bschool\s+district$/iu.test(titled) ? titled : `${titled} School District`;
}

/** Validates an official Delaware school district website URL and normalizes it to root origin. */
export function officialDeSchoolUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = words(raw);
  if (trimmed === '' || /^(?:none|n\/a|na|null|-)$/iu.test(trimmed)) return null;
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = officialUrl(candidate);
  if (valid === null) return null;
  const parsed = new URL(valid);
  if (isBlockedHost(parsed.hostname.toLowerCase())) return null;
  return `${parsed.origin}/`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseDatasetRows(
  jsonText: string,
  sourceUrl: string,
  readOn: string,
  seen: Set<string>,
): { readonly rows: DirectoryRow[]; readonly unread: string[] } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed) {
    const check = RawDistrictRowSchema.safeParse(item);
    if (!check.success) return null;
    const distName = normalizeDeSchoolDistrictName(check.data.name, check.data.shortname);
    if (distName === null) continue;

    const rawUrl =
      typeof check.data.dist_url === 'string'
        ? check.data.dist_url
        : (check.data.dist_url?.url ?? null);
    const website = officialDeSchoolUrl(rawUrl);
    if (website === null) {
      unread.push(distName);
      continue;
    }

    const dedupeKey = distName.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: DE_SCHOOL_WEBSITES.key,
        unit: {
          state: 'DE',
          name: distName,
          kind: 'school_district',
          county: null,
        },
        unitSite: website,
        sourceUrl,
        quote: `${distName} — ${website}`,
        readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Parses both Delaware DOE school district datasets into clean `DirectoryRow` website entries. */
export function parseDeSchoolWebsites(
  regularJson: string,
  votechJson: string | null,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!/^20\d\d-\d\d-\d\d$/u.test(readOn)) return null;
  const seen = new Set<string>();
  const regular = parseDatasetRows(regularJson, DE_SCHOOL_DISTRICTS_SOURCE_PAGE, readOn, seen);
  if (regular === null) return null;

  const rows = [...regular.rows];
  const unread = [...regular.unread];

  if (votechJson !== null) {
    const votech = parseDatasetRows(votechJson, DE_VOTECH_DISTRICTS_SOURCE_PAGE, readOn, seen);
    if (votech === null) return null;
    rows.push(...votech.rows);
    unread.push(...votech.unread);
  }

  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

export async function readDeSchoolWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = DE_SCHOOL_WEBSITES.key;
  const [regularRes, votechRes] = await Promise.all([
    fetchBody(ctx, DE_SCHOOL_DISTRICTS_URL, { class: 'api', state: 'DE', maxBytes: MAX_BYTES }),
    fetchBody(ctx, DE_VOTECH_DISTRICTS_URL, { class: 'api', state: 'DE', maxBytes: MAX_BYTES }),
  ]);
  if (regularRes.kind !== 'ok') return readFailure(directory, regularRes);

  const decoder = new TextDecoder('utf-8', { fatal: true });
  let regularText: string;
  let votechText: string | null = null;
  try {
    regularText = decoder.decode(regularRes.bytes);
    if (votechRes.kind === 'ok') {
      votechText = decoder.decode(votechRes.bytes);
    }
  } catch {
    return { kind: 'format', directory, url: DE_SCHOOL_DISTRICTS_URL };
  }

  const parsed = parseDeSchoolWebsites(regularText, votechText, ctx.today);
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: DE_SCHOOL_DISTRICTS_URL };
  }

  const { rows, droppedContact } = cleanRows(parsed.rows);
  if (rows.length === 0) return { kind: 'format', directory, url: DE_SCHOOL_DISTRICTS_URL };

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, votechText === null ? 1 : 2, droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
