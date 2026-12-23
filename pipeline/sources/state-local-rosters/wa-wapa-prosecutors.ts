// Washington sitting elected County Prosecuting Attorneys and official office websites from
// the Washington Association of Prosecuting Attorneys (WAPA) public GeoJSON county directory
// (`https://waprosecutors.org/wp-content/uploads/south_sound/counties.geojson`).
//
// Under Wash. Const. art. XI, § 5 and RCW 36.27.005, each of Washington's 39 counties elects
// a Prosecuting Attorney to a four-year term. Reads only the county `name`, `county_prosecutor`,
// and validated `county_website` properties; street addresses, descriptions, phone numbers, email
// addresses, and image URLs are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wa-wapa-prosecutors'] as const;

export const WA_WAPA_PROSECUTORS_URL =
  'https://waprosecutors.org/wp-content/uploads/south_sound/counties.geojson';

export const WA_WAPA_PROSECUTORS: DirectorySource = {
  key: 'wa-wapa-prosecutors',
  state: 'WA',
  name: 'Washington Association of Prosecuting Attorneys County Prosecutors Directory',
  publisher: 'Washington Association of Prosecuting Attorneys',
  url: WA_WAPA_PROSECUTORS_URL,
  hosts: ['waprosecutors.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'unitSite'],
  notes:
    'Public GeoJSON directory of sitting elected Washington County Prosecuting Attorneys across all 39 counties published by the Washington Association of Prosecuting Attorneys. Reads only county name, prosecuting attorney name, and validated official website; phones, emails, and street addresses are never retained.',
};

const MAX_BYTES = 15_000_000;
const IsoDateSchema = z.iso.date();

const FeatureSchema = z.object({
  properties: z
    .object({
      name: z.string().optional(),
      county_prosecutor: z.string().nullable().optional(),
      county_website: z.string().nullable().optional(),
    })
    .optional(),
});

const GeoJsonSchema = z.object({
  type: z.literal('FeatureCollection'),
  features: z.array(FeatureSchema),
});

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|none|n\/a|unknown)\b/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'waprosecutors.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'google.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function canonicalOfficeSite(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const safe = officialUrl(trimmed);
  if (safe === null) return null;
  try {
    const parsed = new URL(safe);
    const host = parsed.hostname.toLowerCase();
    for (const blocked of BLOCKED_SITE_HOSTS) {
      if (host === blocked || host.endsWith(`.${blocked}`)) return null;
    }
    return `${parsed.origin}/`;
  } catch {
    return null;
  }
}

/** Maps a WAPA prosecuting attorney row to `{jurisdiction} Prosecuting Attorney` in `wa.yaml`. */
export function waWapaProsecutorTitle(unitName: string, role: string): string | null {
  if (role !== 'Prosecuting Attorney' || !unitName.endsWith(' County')) return null;
  return `${unitName} Prosecuting Attorney`;
}

/** Parses WAPA county prosecutors GeoJSON text into `DirectoryRow` entries. */
export function parseWaWapaProsecutorsJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }

  const parsed = GeoJsonSchema.safeParse(raw);
  if (!parsed.success || parsed.data.features.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenCounties = new Set<string>();

  for (const feature of parsed.data.features) {
    const props = feature.properties;
    const rawCounty = words(props?.name ?? '');
    if (rawCounty === '') continue;

    const countyName = /\bCounty$/iu.test(rawCounty) ? rawCounty : `${rawCounty} County`;
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) continue;
    seenCounties.add(countyKey);

    const rawName = words(props?.county_prosecutor ?? '');
    const unitSite = canonicalOfficeSite(props?.county_website);

    if (rawName === '' || NON_INCUMBENT.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: WA_WAPA_PROSECUTORS.key,
        unit: { state: 'WA', name: countyName, kind: 'county', county: null },
        officeTitle: 'Prosecuting Attorney',
        holder,
        selection: 'elected',
        unitSite,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} Prosecuting Attorney — ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

/** Reads the WAPA Washington County Prosecuting Attorneys GeoJSON directory through the fetcher. */
export async function readWaWapaProsecutors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_WAPA_PROSECUTORS.key;
  const file = await fetchBody(ctx, WA_WAPA_PROSECUTORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const text = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseWaWapaProsecutorsJson(text, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 30 || parsed.rows.length > 39) {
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
