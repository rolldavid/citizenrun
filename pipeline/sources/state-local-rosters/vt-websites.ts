// Vermont official municipal websites from the State of Vermont Open Data Portal Socrata dataset
// `Vermont Municipalities` (`data.vermont.gov/resource/pb3d-fw8g.json`).
//
// Uses `$select=town_name,county,type,url` so clerk names, mailing/physical addresses, phone
// numbers, fax numbers, and email addresses are never requested or parsed. Only active Vermont
// towns and cities with validated official website URLs are emitted; unincorporated gores/grants
// and placeholder `NULL` values are skipped.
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['vt-municipal-websites'] as const;

export const VT_MUNICIPAL_DATASET_ID = 'pb3d-fw8g';
export const VT_MUNICIPAL_WEBSITES_URL =
  `https://data.vermont.gov/resource/${VT_MUNICIPAL_DATASET_ID}.json` +
  '?$select=town_name,county,type,url&$limit=1000';

export const VT_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'vt-municipal-websites',
  state: 'VT',
  name: 'Vermont Open Data Portal — Vermont Municipalities (Websites)',
  publisher: 'State of Vermont',
  url: VT_MUNICIPAL_WEBSITES_URL,
  hosts: ['data.vermont.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.vermont.gov/policies',
    sentence:
      'Public municipal dataset on the State of Vermont Open Data Portal; Vermont state portal policies place no restriction on reading or reusing public records.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Official Vermont municipalities dataset queried strictly with $select=town_name,county,type,url so all clerk contact fields (phone, fax, email, street addresses) are omitted at the API query level.',
};

const MAX_BYTES = 1_000_000;
const MIN_EXPECTED_WEBSITES = 150;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'youtube.com',
  'linkedin.com',
  'wikipedia.org',
  'google.com',
]);

const BLOCKED_EXACT_HOSTS: ReadonlySet<string> = new Set([
  'vermont.gov',
  'www.vermont.gov',
  'data.vermont.gov',
]);

const RawVtMuniRowSchema = z.object({
  town_name: z.string().optional(),
  county: z.string().optional(),
  type: z.string().optional(),
  url: z.string().optional(),
});

const RawVtMuniListSchema = z.array(RawVtMuniRowSchema);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function unitKindOf(rawType: string): DirectoryUnitKind | null {
  const lower = rawType.toLowerCase();
  if (lower === 'city') return 'city';
  if (lower === 'town') return 'town';
  if (lower === 'village') return 'village';
  return null;
}

function isBlockedHost(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (BLOCKED_EXACT_HOSTS.has(host)) return true;
    for (const blocked of BLOCKED_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * Parses the Vermont Socrata `pb3d-fw8g` JSON payload into site-candidate `DirectoryRow` entries.
 * Returns null if JSON or schema is invalid or yields fewer than `minExpected` valid websites.
 */
export function parseVtMunicipalWebsitesJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MIN_EXPECTED_WEBSITES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const checked = RawVtMuniListSchema.safeParse(parsedJson);
  if (!checked.success || checked.data.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const record of checked.data) {
    const name = words(record.town_name ?? '');
    const rawType = words(record.type ?? '');
    const rawCounty = words(record.county ?? '');
    const rawUrl = words(record.url ?? '');

    if (name === '' || name.toUpperCase() === 'NULL') continue;
    const kind = unitKindOf(rawType);
    if (kind === null) continue;
    if (rawUrl === '' || rawUrl.toUpperCase() === 'NULL') continue;

    const unitSite = officialUrl(rawUrl);
    if (unitSite === null || isBlockedHost(unitSite)) {
      unread.push(`${name} (${rawType}) -> ${rawUrl}`);
      continue;
    }

    const dedupeKey = `${kind}|${name.toLowerCase()}|${rawCounty.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const county =
      rawCounty !== '' && rawCounty.toUpperCase() !== 'NULL'
        ? rawCounty.endsWith('County')
          ? rawCounty
          : `${rawCounty} County`
        : null;

    rows.push(
      directoryRow({
        directory: VT_MUNICIPAL_WEBSITES.key,
        unit: { state: 'VT', name, kind, county },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${name} (${rawType}) -> ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder(a.unit.kind ?? '', b.unit.kind ?? ''),
  );
  return { rows, unread };
}

/** Reads the Vermont Municipalities Socrata JSON feed through the fetcher. */
export async function readVtMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VT_MUNICIPAL_WEBSITES.key;
  const file = await fetchBody(ctx, VT_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VT',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const jsonText = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseVtMunicipalWebsitesJson(jsonText, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
