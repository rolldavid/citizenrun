// Missouri sitting elected county sheriffs from the Missouri Open Data Portal
// (`data.mo.gov`, dataset `cgbu-k38b`, "Missouri Law Enforcement Agencies", published by the
// Missouri Department of Public Safety Peace Officer Standards and Training under Public Domain).
// Requests only `name`, `ceo_name`, `ceo_title`, `county_name`, and `agency_type` via SoQL
// `$select` so street addresses, phone numbers, and fax numbers are never fetched or stored.
// Restricts strictly to county sheriff offices (`agency_type === 'County'`, `ceo_title === 'Sheriff'`)
// covering Missouri's 114 counties and the independent City of St. Louis.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-dps-county-sheriffs'] as const;

export const MO_DPS_DATASET = 'cgbu-k38b';
export const MO_DPS_SOURCE_PAGE = `https://data.mo.gov/d/${MO_DPS_DATASET}`;
export const MO_DPS_METADATA_URL = `https://data.mo.gov/api/views/${MO_DPS_DATASET}.json`;
export const MO_DPS_RESOURCE_URL =
  `https://data.mo.gov/resource/${MO_DPS_DATASET}.json` +
  "?$select=name,ceo_name,ceo_title,county_name,agency_type&$where=agency_type='County'&$order=county_name&$limit=500";

export const MO_DPS_SHERIFFS: DirectorySource = {
  key: 'mo-dps-county-sheriffs',
  state: 'MO',
  name: 'Missouri Law Enforcement Agencies (County Sheriffs)',
  publisher: 'Missouri Department of Public Safety (POST)',
  url: MO_DPS_RESOURCE_URL,
  hosts: ['data.mo.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mo.gov/data-policy',
    sentence: 'The dataset metadata specifies licenseId PUBLIC_DOMAIN.',
    readOn: '2026-12-21',
  },
  fields: ['officeTitle', 'holder', 'selection', 'asOf'],
  notes:
    'Public Domain Socrata dataset from Missouri DPS POST filtered to county sheriff offices only. Requests only agency name, CEO name, CEO title, county name and agency type; street addresses, phones and faxes are never requested.',
};

const MAX_BYTES = 2_000_000;

const MetadataSchema = z.object({
  id: z.literal(MO_DPS_DATASET),
  licenseId: z.literal('PUBLIC_DOMAIN'),
  rowsUpdatedAt: z.number().int().positive(),
});

const RawRowSchema = z.object({
  name: z.string().optional(),
  ceo_name: z.string().optional(),
  ceo_title: z.string().optional(),
  county_name: z.string().optional(),
  agency_type: z.string().optional(),
});

const SPECIAL_MO_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  DEKALB: 'DeKalb',
  'DE KALB': 'DeKalb',
  MCDONALD: 'McDonald',
  'ST CHARLES': 'St. Charles',
  'ST. CHARLES': 'St. Charles',
  'ST CLAIR': 'St. Clair',
  'ST. CLAIR': 'St. Clair',
  'ST FRANCOIS': 'St. Francois',
  'ST. FRANCOIS': 'St. Francois',
  'ST LOUIS': 'St. Louis',
  'ST. LOUIS': 'St. Louis',
  'STE GENEVIEVE': 'Ste. Genevieve',
  'STE. GENEVIEVE': 'Ste. Genevieve',
  'SAINTE GENEVIEVE': 'Ste. Genevieve',
});

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|sheriff|county|department)\b/iu;

const IsoDateSchema = z.iso.date();

/** Normalizes an uppercase Missouri county label into canonical county or independent-city form. */
export function normalizeMoJurisdiction(
  rawCounty: string,
): { readonly name: string; readonly kind: 'county' | 'city' } | null {
  const cleaned = words(rawCounty).toUpperCase();
  if (cleaned === '') return null;
  if (
    cleaned === 'ST. LOUIS CITY' ||
    cleaned === 'ST LOUIS CITY' ||
    cleaned === 'SAINT LOUIS CITY'
  ) {
    return { name: 'St. Louis', kind: 'city' };
  }
  const stripped = cleaned.replace(/\s+COUNTY$/u, '');
  if (!/^[A-Z][A-Z .'-]*$/u.test(stripped)) return null;
  const special = SPECIAL_MO_COUNTIES[stripped];
  if (special !== undefined) return { name: `${special} County`, kind: 'county' };
  const titled = stripped
    .toLowerCase()
    .replace(/(^|[\s-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`);
  return { name: `${titled} County`, kind: 'county' };
}

/** Maps a Missouri DPS Sheriff directory row to its canonical template office title. */
export function moDpsSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (unitName === 'St. Louis') return 'St. Louis Sheriff';
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function cleanSheriffName(raw: string): string {
  // Trim trailing decorative punctuation (e.g., stray trailing apostrophe on an accented surname).
  return words(raw)
    .replace(/['’]+$/u, '')
    .trim();
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses Missouri DPS `cgbu-k38b` JSON rows into sitting County Sheriff `DirectoryRow` entries.
 * Returns null on schema mismatch, invalid date, or duplicate sheriff claims for the same unit.
 */
export function parseMoDpsSheriffs(
  json: unknown,
  source: { readonly sourceUrl: string; readonly readOn: string; readonly asOf: string | null },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (source.asOf !== null && !IsoDateSchema.safeParse(source.asOf).success) return null;
  if (!Array.isArray(json)) return null;

  const byUnit = new Map<string, DirectoryRow | null>();
  const unread: string[] = [];

  for (const item of json) {
    const parsed = RawRowSchema.safeParse(item);
    if (!parsed.success) return null;
    const agencyType = words(parsed.data.agency_type ?? '');
    const title = words(parsed.data.ceo_title ?? '');
    const agencyName = words(parsed.data.name ?? '');
    if (agencyType !== 'County' || title !== 'Sheriff') continue;
    if (!/\bsheriff/iu.test(agencyName)) continue;

    const unit = normalizeMoJurisdiction(parsed.data.county_name ?? '');
    if (unit === null) {
      unread.push(`${agencyName} | ${words(parsed.data.county_name ?? '')}`);
      continue;
    }
    const rawName = cleanSheriffName(parsed.data.ceo_name ?? '');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${unit.name} | ${agencyName} | ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${unit.name} | ${agencyName} | ${rawName}`);
      continue;
    }

    const unitKey = `${unit.kind}|${unit.name.toLowerCase()}`;
    if (byUnit.has(unitKey)) {
      // Conflicting sheriff entries for the same jurisdiction fail closed by dropping the unit.
      byUnit.set(unitKey, null);
      continue;
    }
    byUnit.set(
      unitKey,
      directoryRow({
        directory: MO_DPS_SHERIFFS.key,
        unit: { state: 'MO', name: unit.name, kind: unit.kind, county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          `${agencyName} | ${title} | ${rawName} | ${words(parsed.data.county_name ?? '')}`,
        ),
        readOn: source.readOn,
        asOf: source.asOf,
      }),
    );
  }

  const rows = [...byUnit.values()]
    .filter((row): row is DirectoryRow => row !== null)
    .sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));

  return { rows, unread };
}

/** Reads Missouri DPS POST metadata and sitting County Sheriffs through the fetcher. */
export async function readMoDpsSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_DPS_SHERIFFS.key;
  const format = { kind: 'format', directory, url: MO_DPS_SOURCE_PAGE } as const;

  const metaFile = await fetchBody(ctx, MO_DPS_METADATA_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (metaFile.kind !== 'ok') return readFailure(directory, metaFile);

  let asOf: string;
  try {
    const meta = MetadataSchema.parse(JSON.parse(new TextDecoder().decode(metaFile.bytes)));
    asOf = new Date(meta.rowsUpdatedAt * 1000).toISOString().slice(0, 10);
  } catch {
    return format;
  }

  const dataFile = await fetchBody(ctx, MO_DPS_RESOURCE_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (dataFile.kind !== 'ok') return readFailure(directory, dataFile);

  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(dataFile.bytes));
  } catch {
    return format;
  }

  const parsed = parseMoDpsSheriffs(json, {
    sourceUrl: MO_DPS_SOURCE_PAGE,
    readOn: ctx.today,
    asOf,
  });
  if (parsed === null || parsed.rows.length === 0) return format;

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
