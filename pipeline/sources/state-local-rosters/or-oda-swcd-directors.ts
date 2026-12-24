// Oregon sitting elected Soil & Water Conservation District (SWCD) directors and official SWCD
// websites from the Oregon Department of Agriculture's public ArcGIS MapServer
// (`maps.oda.oregon.gov/arcgis/rest/services/Framework/ODA_AdminBnds_SoilWaterConservationDistrictBoundary/MapServer/0`).
//
// Under ORS 568.560, each Oregon SWCD is governed by an elected board of 5 or 7 directors (Zone
// seats plus 2 At-Large seats). Contact columns (`Address`, `Phone_Number`, `General_Contact_Email`)
// are excluded from the `outFields` query parameter so contact PII is never requested or retained
// (D-084).
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['or-oda-swcd-directors'] as const;

const OUT_FIELDS = [
  'OBJECTID',
  'SWCD_Name',
  'Web_Page',
  'Zone_1',
  'Zone1_Term',
  'Zone_2',
  'Zone2_Term',
  'Zone_3',
  'Zone3_Term',
  'Zone_4',
  'Zone4_Term',
  'Zone_5',
  'Zone5_Term',
  'At_Large_1',
  'At_Large1_Term',
  'At_Large_2',
  'At_Large2_Term',
].join(',');

export const OR_ODA_SWCD_QUERY_URL = `https://maps.oda.oregon.gov/arcgis/rest/services/Framework/ODA_AdminBnds_SoilWaterConservationDistrictBoundary/MapServer/0/query?where=1%3D1&outFields=${OUT_FIELDS}&returnGeometry=false&f=json`;

export const OR_ODA_SWCD_DIRECTORS: DirectorySource = {
  key: 'or-oda-swcd-directors',
  state: 'OR',
  name: 'Oregon Department of Agriculture SWCD Directors & Websites Directory',
  publisher: 'Oregon Department of Agriculture',
  url: OR_ODA_SWCD_QUERY_URL,
  hosts: ['maps.oda.oregon.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.arcgis.com/home/item.html?id=d198d4e425c046eaa948841c395c2d76',
    sentence: 'Published by the state government itself; the item licence reads "Public".',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection', 'unitSite'],
  notes:
    'Official Oregon Department of Agriculture ArcGIS layer listing all Oregon Soil & Water Conservation Districts, sitting elected Zone 1-5 and At-Large 1-2 directors with term expiration years, and official district websites. Address, phone, and email columns are omitted from outFields.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const SEAT_SPECS = [
  { nameField: 'Zone_1', termField: 'Zone1_Term', seatLabel: 'Zone 1' },
  { nameField: 'Zone_2', termField: 'Zone2_Term', seatLabel: 'Zone 2' },
  { nameField: 'Zone_3', termField: 'Zone3_Term', seatLabel: 'Zone 3' },
  { nameField: 'Zone_4', termField: 'Zone4_Term', seatLabel: 'Zone 4' },
  { nameField: 'Zone_5', termField: 'Zone5_Term', seatLabel: 'Zone 5' },
  { nameField: 'At_Large_1', termField: 'At_Large1_Term', seatLabel: 'At-Large 1' },
  { nameField: 'At_Large_2', termField: 'At_Large2_Term', seatLabel: 'At-Large 2' },
] as const;

const NullableText = z.union([z.string(), z.number()]).nullable().optional();

const AttributesSchema = z.object({
  SWCD_Name: z.string().nullable().optional(),
  Web_Page: z.string().nullable().optional(),
  Zone_1: z.string().nullable().optional(),
  Zone1_Term: NullableText,
  Zone_2: z.string().nullable().optional(),
  Zone2_Term: NullableText,
  Zone_3: z.string().nullable().optional(),
  Zone3_Term: NullableText,
  Zone_4: z.string().nullable().optional(),
  Zone4_Term: NullableText,
  Zone_5: z.string().nullable().optional(),
  Zone5_Term: NullableText,
  At_Large_1: z.string().nullable().optional(),
  At_Large1_Term: NullableText,
  At_Large_2: z.string().nullable().optional(),
  At_Large2_Term: NullableText,
});

const ResponseSchema = z.object({
  error: z.never().optional(),
  features: z.array(z.object({ attributes: AttributesSchema })).min(1),
});

const VACANT_OR_BLOCKED =
  /\b(?:vacant|vacancy|open|unfilled|tbd|pending|unknown|none|n\/a|interim|acting|expired)\b/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'oregon.gov',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeDistrictName(raw: string): string {
  const clean = words(raw)
    .replace(/\bClastop\b/giu, 'Clatsop')
    .replace(/\bFork\s+Rock\b/giu, 'Fort Rock');
  if (/\bSWCD$/u.test(clean)) {
    return clean.replace(/\bSWCD$/u, 'Soil and Water Conservation District');
  }
  if (/Conservation\s+District$/iu.test(clean)) return clean;
  return `${clean} Soil and Water Conservation District`;
}

function parseTermYear(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(String(raw));
  const match = /\b(20\d{2})\b/u.exec(text);
  return match?.[1] ?? null;
}

function cleanDirectorName(raw: string): string {
  // Strip parenthetical geographic sub-region notes like "(West)" or multi-word nicknames
  const stripped = words(
    raw.replace(/\s*\((?:North|South|East|West|Chair|Vice[- ]?Chair|Sec\.?|Treas\.?)\)\s*$/iu, ''),
  );
  if (holderName(stripped) !== null) return stripped;
  return words(stripped.replace(/\s*\([^)]+\)\s*/gu, ' '));
}

function officialSwcdSite(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  try {
    const host = new URL(url).hostname.toLowerCase();
    for (const blocked of BLOCKED_SITE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `https://${host}/`;
  } catch {
    return null;
  }
}

/**
 * Parses the Oregon ODA ArcGIS SWCD JSON payload into sitting director and district-website rows.
 * Returns null if the JSON is malformed, missing features, or `readOn` is invalid.
 */
export function parseOrOdaSwcdJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  let rawData: unknown;
  try {
    rawData = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const parsed = ResponseSchema.safeParse(rawData);
  if (!parsed.success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenSites = new Set<string>();
  const seenHolders = new Set<string>();

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    const rawDistrict = words(attrs.SWCD_Name ?? '');
    if (rawDistrict === '') continue;

    const districtName = normalizeDistrictName(rawDistrict);
    const distKey = districtName.toLowerCase();

    const unitSite = officialSwcdSite(attrs.Web_Page);
    if (unitSite !== null && !seenSites.has(distKey)) {
      seenSites.add(distKey);
      rows.push(
        directoryRow({
          directory: OR_ODA_SWCD_DIRECTORS.key,
          unit: { state: 'OR', name: districtName, kind: 'special_district', county: null },
          bodyName: 'Board of Directors',
          unitSite,
          sourceUrl: source.sourceUrl,
          quote: `${rawDistrict} | ${unitSite}`,
          readOn: source.readOn,
        }),
      );
    }

    for (const spec of SEAT_SPECS) {
      const rawValue = words(attrs[spec.nameField] ?? '');
      if (rawValue === '' || VACANT_OR_BLOCKED.test(rawValue)) continue;

      const cleaned = cleanDirectorName(rawValue);
      const holder = holderName(cleaned);
      if (holder === null || hasUnsafeComma(cleaned, holder)) {
        unread.push(`${rawDistrict} | ${spec.seatLabel} | ${rawValue}`);
        continue;
      }

      const termEnd = parseTermYear(attrs[spec.termField]);
      const hKey = `${distKey}|${spec.seatLabel}|${holder.full.toLowerCase()}`;
      if (seenHolders.has(hKey)) continue;
      seenHolders.add(hKey);

      rows.push(
        directoryRow({
          directory: OR_ODA_SWCD_DIRECTORS.key,
          unit: { state: 'OR', name: districtName, kind: 'special_district', county: null },
          officeTitle: 'Director',
          bodyName: 'Board of Directors',
          seat: spec.seatLabel,
          holder,
          termEnd,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${rawDistrict} | ${spec.seatLabel} | ${holder.full}${termEnd ? ` | Term ${termEnd}` : ''}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.seat ?? ''}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.seat ?? ''}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads the Oregon ODA ArcGIS SWCD directory JSON through the fetcher. */
export async function readOrOdaSwcdDirectors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_ODA_SWCD_DIRECTORS.key;
  const file = await fetchBody(ctx, OR_ODA_SWCD_QUERY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const text = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOrOdaSwcdJson(text, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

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
