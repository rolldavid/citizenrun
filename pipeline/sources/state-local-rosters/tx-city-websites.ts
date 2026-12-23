// Texas official municipal websites from the Texas Open Data Portal Socrata dataset
// `Local Hotel Occupancy Tax (HOT) Data` (`data.texas.gov/resource/vmy5-jctb.json`), published by
// the Texas Comptroller of Public Accounts.
//
// Queries only `local_government_type`, `muni_name`, and `www` for rows with non-null websites,
// filters strictly to Texas municipalities (`city` and `town`; Texas counties are read separately
// by `tx-websites.ts`), normalizes each city's deep report URL to its root origin (`https://<host>/`),
// and skips social-media or third-party hosts. Zero personal contact data exists in the dataset.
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

export const SOURCE_IDS = ['tx-municipal-websites'] as const;

export const TX_MUNICIPAL_DATASET_ID = 'vmy5-jctb';
export const TX_MUNICIPAL_WEBSITES_URL =
  `https://data.texas.gov/resource/${TX_MUNICIPAL_DATASET_ID}.json` +
  '?$select=local_government_type,muni_name,www&$where=www%20IS%20NOT%20NULL&$limit=5000';

export const TX_MUNICIPAL_WEBSITES: DirectorySource = {
  key: 'tx-municipal-websites',
  state: 'TX',
  name: 'Texas Open Data Portal — Local Hotel Occupancy Tax Municipal Websites',
  publisher: 'Texas Comptroller of Public Accounts',
  url: TX_MUNICIPAL_WEBSITES_URL,
  hosts: ['data.texas.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://dir.texas.gov/site-policies',
    sentence:
      'Public open-data dataset published by the Texas Comptroller on data.texas.gov; Texas DIR site policies state no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['unitSite'],
  notes:
    'Extracts official Texas city and town root website origins from the Comptroller Local Hotel Occupancy Tax Socrata dataset; excludes county rows (covered by tx-websites) and third-party hosts. Zero personal data.',
};

const MAX_BYTES = 2_000_000;
const MIN_EXPECTED_CITIES = 90;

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
  'dropbox.com',
  'drive.google.com',
  'box.com',
  'texas.gov',
  'comptroller.texas.gov',
  'data.texas.gov',
  'civicplus.com',
  'municode.com',
  'ecode360.com',
  'revize.com',
]);

const RawTxHotRowSchema = z.object({
  local_government_type: z.string().optional(),
  muni_name: z.string().optional(),
  www: z
    .union([
      z.string(),
      z.object({
        url: z.string().optional(),
      }),
    ])
    .optional(),
});

const RawTxHotListSchema = z.array(RawTxHotRowSchema);
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseWord(word: string): string {
  if (/^[a-z]/u.test(word) || !/[A-Z]{2,}/u.test(word)) return word;
  return word
    .split('-')
    .map((part) => (part === '' ? '' : part.charAt(0).toUpperCase() + part.slice(1).toLowerCase()))
    .join('-');
}

/** Strips repeated `City of ` / `Town of ` / `Village of ` prefixes and normalizes ALL-CAPS names. */
export function normalizeTxMuniName(raw: string): string {
  let name = words(raw);
  // Some rows contain duplicated prefixes like "City of City of Hallsville".
  while (/^(?:City|Town|Village)\s+of\s+/iu.test(name)) {
    name = words(name.replace(/^(?:City|Town|Village)\s+of\s+/iu, ''));
  }
  if (name === '') return '';
  if (name === name.toUpperCase()) {
    name = name
      .split(' ')
      .map((token) => titleCaseWord(token))
      .join(' ');
  }
  return name;
}

/** Normalizes a Texas municipal report URL to its root origin (`https://<host>/`), rejecting third-party hosts. */
export function normalizeTxMuniRootUrl(raw: string): string | null {
  const normalized = officialUrl(raw);
  if (normalized === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return `https://${host}/`;
}

function muniKindOf(rawType: string): DirectoryUnitKind | null {
  const lower = rawType.toLowerCase();
  if (lower === 'city' || lower === 'municipality') return 'city';
  if (lower === 'town') return 'town';
  if (lower === 'village') return 'village';
  return null;
}

/**
 * Parses the Texas Socrata `vmy5-jctb` JSON payload into deduplicated municipal website
 * `DirectoryRow` entries. Returns null if invalid or below `minExpected`.
 */
export function parseTxMunicipalWebsitesJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MIN_EXPECTED_CITIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const checked = RawTxHotListSchema.safeParse(parsedJson);
  if (!checked.success || checked.data.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const record of checked.data) {
    const kind = muniKindOf(words(record.local_government_type ?? ''));
    if (kind === null) continue;

    const name = normalizeTxMuniName(record.muni_name ?? '');
    if (name === '') continue;

    const rawUrl =
      typeof record.www === 'string' ? words(record.www) : words(record.www?.url ?? '');
    if (rawUrl === '') continue;

    const unitSite = normalizeTxMuniRootUrl(rawUrl);
    if (unitSite === null) {
      unread.push(`${name} -> ${rawUrl}`);
      continue;
    }

    const dedupeKey = `${kind}|${name.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: TX_MUNICIPAL_WEBSITES.key,
        unit: { state: 'TX', name, kind, county: null },
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${name} (${kind}) -> ${unitSite}`,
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

/** Reads the Texas municipal websites Socrata JSON feed through the fetcher. */
export async function readTxMunicipalWebsites(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_MUNICIPAL_WEBSITES.key;
  const file = await fetchBody(ctx, TX_MUNICIPAL_WEBSITES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TX',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const jsonText = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseTxMunicipalWebsitesJson(jsonText, {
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
