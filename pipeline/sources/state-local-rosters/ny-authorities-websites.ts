// New York official public authority and special-purpose local authority websites from Open NY
// (`data.ny.gov`, dataset `4vym-q77x`, "Directory of Public Authorities"), published by the New
// York State Authorities Budget Office. Covers local authorities, industrial development agencies
// (IDAs), and local development corporations (LDCs) across New York State while excluding state
// authorities.
//
// Only public authority names, types, and validated official website URLs are requested via SoQL
// `$select`; mailing addresses and geographic coordinates are never fetched, and every output row
// passes strict official-host validation and `cleanRows`.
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

export const SOURCE_IDS = ['ny-public-authorities-websites'] as const;

export const NY_AUTHORITIES_DATASET = '4vym-q77x';
export const NY_AUTHORITIES_SOURCE_PAGE = `https://data.ny.gov/d/${NY_AUTHORITIES_DATASET}`;
export const NY_AUTHORITIES_URL =
  `https://data.ny.gov/resource/${NY_AUTHORITIES_DATASET}.json` +
  '?$select=public_authority_name,public_authority_type,website' +
  '&$where=website%20IS%20NOT%20NULL' +
  '&$order=public_authority_name' +
  '&$limit=2000';

export const NY_PUBLIC_AUTHORITIES_WEBSITES: DirectorySource = {
  key: 'ny-public-authorities-websites',
  state: 'NY',
  name: 'New York Directory of Public Authorities Websites',
  publisher: 'New York State Authorities Budget Office',
  url: NY_AUTHORITIES_URL,
  hosts: ['data.ny.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://data.ny.gov/dataset/OPEN-NY-Terms-Of-Use/77gx-ii52',
    sentence: 'OPEN NY data is made available for public use under the OPEN NY Terms of Use.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Official websites for New York local public authorities, industrial development agencies, and local development corporations from Open NY dataset 4vym-q77x; excludes State authorities and never requests mailing addresses or coordinates.',
};

const MAX_BYTES = 5_000_000;
const LOCAL_AUTHORITY_TYPES: ReadonlySet<string> = new Set(['Local', 'IDA', 'LDC']);

const WebsiteFieldSchema = z.union([z.string(), z.object({ url: z.string() })]).nullish();

const RawRowSchema = z.object({
  public_authority_name: z.string().optional(),
  public_authority_type: z.string().optional(),
  website: WebsiteFieldSchema,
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
  'tiktok.com',
  'wikipedia.org',
  'wikidata.org',
  'yelp.com',
  'google.com',
  'bit.ly',
  'tinyurl.com',
  'goo.gl',
  't.co',
  'lnkd.in',
  'ny.gov',
  'state.ny.us',
  'usa.gov',
]);

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function rawWebsiteUrl(field: z.infer<typeof WebsiteFieldSchema>): string | null {
  if (typeof field === 'string') return field;
  if (field !== null && field !== undefined && typeof field.url === 'string') return field.url;
  return null;
}

/** Validates an official New York public authority website URL and normalizes it to HTTPS. */
export function officialNyAuthorityUrl(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = words(raw);
  if (trimmed === '' || /^(?:none|n\/a|na|tbd|null|-)$/iu.test(trimmed)) return null;
  const candidate = /^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = officialUrl(candidate);
  if (valid === null) return null;
  const parsed = new URL(valid);
  const host = parsed.hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return parsed.toString();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Open NY `4vym-q77x` JSON rows into deduplicated `DirectoryRow` website candidates. */
export function parseNyAuthoritiesWebsites(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!/^20\d\d-\d\d-\d\d$/u.test(source.readOn)) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const item of parsed) {
    const check = RawRowSchema.safeParse(item);
    if (!check.success) return null;
    const rawName = words(check.data.public_authority_name ?? '');
    const rawType = words(check.data.public_authority_type ?? '');
    if (rawName === '' || !LOCAL_AUTHORITY_TYPES.has(rawType)) continue;

    const website = officialNyAuthorityUrl(rawWebsiteUrl(check.data.website));
    if (website === null) {
      unread.push(`${rawName} (${rawType})`);
      continue;
    }

    const dedupeKey = rawName.toLowerCase();
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: NY_PUBLIC_AUTHORITIES_WEBSITES.key,
        unit: {
          state: 'NY',
          name: rawName,
          kind: 'special_district',
          county: null,
        },
        unitSite: website,
        sourceUrl: source.sourceUrl,
        quote: `${rawName} (${rawType}) — ${website}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

export async function readNyAuthoritiesWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NY_PUBLIC_AUTHORITIES_WEBSITES.key;
  const res = await fetchBody(ctx, NY_AUTHORITIES_URL, {
    class: 'api',
    state: 'NY',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(res.bytes);
  } catch {
    return { kind: 'format', directory, url: NY_AUTHORITIES_URL };
  }

  const parsed = parseNyAuthoritiesWebsites(text, {
    sourceUrl: NY_AUTHORITIES_SOURCE_PAGE,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: NY_AUTHORITIES_URL };
  }

  const { rows, droppedContact } = cleanRows(parsed.rows);
  if (rows.length === 0) return { kind: 'format', directory, url: NY_AUTHORITIES_URL };

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
