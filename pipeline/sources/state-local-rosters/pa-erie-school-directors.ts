// Erie County, Pennsylvania ArcGIS school director table reader (`pa-erie-school-directors`):
// reads all 13 Erie County nine-member Boards of School Directors (117 seats) from the public
// Erie County ElectionGeography ArcGIS FeatureServer layer. Requests strictly name, district, and
// election-year fields (`outFields` omits all email, phone, and address fields; `returnGeometry=false`)
// and streams strictly in memory (`transientStream: true`).
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { isPaMunicipalLabelWinner } from '../state-results/contest-maps/pa.ts';
import { isPaSchoolTermExpired, PA_SCHOOL_BOARD_SEATS } from './pa-school-directors.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-erie-school-directors'] as const;

export const PA_ERIE_ARCGIS_LAYER_URL =
  'https://services8.arcgis.com/15sffEBrvVwNdaNA/arcgis/rest/services/ElectionGeography_public_38611594b4cf42ab8961883f0b8d1282/FeatureServer/2';

export const PA_ERIE_ARCGIS_METADATA_URL = `${PA_ERIE_ARCGIS_LAYER_URL}?f=json`;

/**
 * Explicitly enumerates ONLY district, office, representative name (`repname1`..`repname9`), and
 * election-year (`electyr1`..`electyr9`) fields so email, phone, and street-address columns are
 * never requested over the wire.
 */
export const PA_ERIE_ARCGIS_OUT_FIELDS = [
  'electedoffice',
  'name',
  'districtid',
  'repname1',
  'repname2',
  'repname3',
  'repname4',
  'repname5',
  'repname6',
  'repname7',
  'repname8',
  'repname9',
  'electyr1',
  'electyr2',
  'electyr3',
  'electyr4',
  'electyr5',
  'electyr6',
  'electyr7',
  'electyr8',
  'electyr9',
] as const;

export const PA_ERIE_ARCGIS_QUERY_URL = `${PA_ERIE_ARCGIS_LAYER_URL}/query?where=1%3D1&outFields=${PA_ERIE_ARCGIS_OUT_FIELDS.join(',')}&returnGeometry=false&f=json`;

export const PA_ERIE_SCHOOL_DIRECTORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Erie County Election Geography School Directors Table',
  publisher: 'Erie County Department of Planning and GIS',
  url: PA_ERIE_ARCGIS_LAYER_URL,
  hosts: ['services8.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Erie County ArcGIS FeatureServer table of elected school directors across all 13 Erie County school districts; requests only district, name, and election-year fields in memory.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termStart', 'termEnd', 'bodySize', 'asOf'],
  notes:
    'Streams the Erie County ElectionGeography FeatureServer/2 table strictly in memory using explicit outFields (name and election-year fields only, never emails or phones) to extract all 13 Erie County nine-member Boards of School Directors.',
};

const MAX_JSON_BYTES = 5_000_000;

/** Canonical Erie County PA school district names (all 13 districts). */
const ERIE_SCHOOL_DISTRICT_CANONICAL: Readonly<Record<string, string>> = {
  corry: 'Corry Area School District',
  'corry area': 'Corry Area School District',
  erie: 'Erie City School District',
  'erie city': 'Erie City School District',
  'city of erie': 'Erie City School District',
  fairview: 'Fairview School District',
  'fort leboeuf': 'Fort Leboeuf School District',
  'general mclane': 'General Mc Lane School District',
  'general mc lane': 'General Mc Lane School District',
  girard: 'Girard School District',
  'harbor creek': 'Harbor Creek School District',
  harborcreek: 'Harbor Creek School District',
  iroquois: 'Iroquois School District',
  millcreek: 'Millcreek Township School District',
  'millcreek township': 'Millcreek Township School District',
  'north east': 'North East School District',
  northwestern: 'Northwestern School District',
  'union city': 'Union City Area School District',
  'union city area': 'Union City Area School District',
  wattsburg: 'Wattsburg Area School District',
  'wattsburg area': 'Wattsburg Area School District',
};

const SCHOOL_OFFICE_RE = /\bschool\s+(?:board|director|district)\b/iu;
const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|open\s+seat|unfilled|tbd|tba|none|n\/a|unknown|interim|receiver|solicitor|superintendent)\b/iu;
const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;
const TRAILING_ROLE_RE =
  /\s*(?:[-–—,/]\s*|\s*\()(?:(?:board\s+)?(?:president|vice[- ]?president|secretary|treasurer|director|member|school\s+director))\)?$/iu;

const ArcgisMetadataSchema = z.object({
  editingInfo: z
    .object({
      lastEditDate: z.number().nullable().optional(),
      dataLastEditDate: z.number().nullable().optional(),
    })
    .optional(),
});

const ArcgisQuerySchema = z.object({
  features: z
    .array(
      z.object({
        attributes: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses `editingInfo.lastEditDate` from an ArcGIS FeatureServer metadata payload into `YYYY-MM-DD`. */
export function parseErieArcgisEditDate(metadataJson: unknown): string | null {
  const parsed = ArcgisMetadataSchema.safeParse(metadataJson);
  if (!parsed.success) return null;
  const epochMs =
    parsed.data.editingInfo?.dataLastEditDate ?? parsed.data.editingInfo?.lastEditDate ?? null;
  if (epochMs === null || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  const d = new Date(epochMs);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** Normalizes an Erie County ArcGIS school district label into its canonical Census unit name. */
export function canonicalErieSchoolDistrictName(raw: string): string | null {
  const cleaned = words(raw)
    .toLowerCase()
    .replace(/\b(?:area\s+)?school\s+district\b/gu, '')
    .replace(/\b(?:board\s+of\s+school\s+directors|school\s+board|school\s+directors?)\b/gu, '')
    .replace(/\b(?:region|district|ward)\s+[a-z0-9-]+\b/gu, '')
    .replace(/[^a-z\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return null;
  const exact = ERIE_SCHOOL_DISTRICT_CANONICAL[cleaned];
  if (exact !== undefined) return exact;
  for (const [key, canonical] of Object.entries(ERIE_SCHOOL_DISTRICT_CANONICAL)) {
    if (cleaned.includes(key)) return canonical;
  }
  return null;
}

function parseElectionYear(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    return raw >= 2020 && raw <= 2040 ? raw : null;
  }
  if (typeof raw === 'string') {
    const m = /\b(20[2-4]\d)\b/u.exec(raw.trim());
    if (m?.[1] !== undefined) {
      const year = Number(m[1]);
      return year >= 2020 && year <= 2040 ? year : null;
    }
  }
  return null;
}

function cleanRepName(raw: string): string {
  return words(raw)
    .replace(TRAILING_ROLE_RE, '')
    .replace(HONORIFIC_RE, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

export type ParseErieSchoolDirectorsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly districtsCovered: number;
};

/**
 * Parses features from the Erie County ElectionGeography FeatureServer/2 table into county-qualified
 * `DirectoryRow` records for all 13 Erie County nine-member Boards of School Directors.
 * Uses `electyr1..9` as the year of the next vote (term end year) under 24 P.S. § 3-303(a).
 */
export function parseErieArcgisSchoolDirectors(
  queryJson: unknown,
  opts: {
    readonly readOn: string;
    readonly editDate?: string | null;
    readonly sourceUrl?: string;
  },
): ParseErieSchoolDirectorsResult {
  const parsed = ArcgisQuerySchema.safeParse(queryJson);
  if (!parsed.success || parsed.data.features === undefined) {
    return {
      rows: [],
      unread: ['Erie County ArcGIS school directors payload invalid'],
      districtsCovered: 0,
    };
  }

  const sourceUrl = opts.sourceUrl ?? PA_ERIE_ARCGIS_LAYER_URL;
  const unread: string[] = [];
  const byDistrict = new Map<string, Map<string, DirectoryRow>>();

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    if (attrs === undefined) continue;

    const rawOffice =
      typeof attrs['electedoffice'] === 'string' ? words(attrs['electedoffice']) : '';
    const rawName = typeof attrs['name'] === 'string' ? words(attrs['name']) : '';
    const combinedLabel = `${rawOffice} ${rawName}`.trim();
    if (!SCHOOL_OFFICE_RE.test(combinedLabel)) continue;

    const districtName =
      canonicalErieSchoolDistrictName(rawName) ?? canonicalErieSchoolDistrictName(rawOffice);
    if (districtName === null) {
      unread.push(
        `Erie County ArcGIS unrecognized school district: ${words(rawName || rawOffice)}`,
      );
      continue;
    }

    let members = byDistrict.get(districtName);
    if (members === undefined) {
      members = new Map<string, DirectoryRow>();
      byDistrict.set(districtName, members);
    }

    for (let slot = 1; slot <= PA_SCHOOL_BOARD_SEATS; slot += 1) {
      const rawRep = attrs[`repname${String(slot)}`];
      if (typeof rawRep !== 'string') continue;
      const cleanedRep = cleanRepName(rawRep);
      if (cleanedRep === '' || VACANT_OR_PLACEHOLDER_RE.test(cleanedRep)) continue;
      if (looksPersonal(cleanedRep) || isPaMunicipalLabelWinner(cleanedRep)) {
        unread.push(`Erie County ArcGIS skipped non-person/contact label in ${districtName}`);
        continue;
      }

      const holder = holderName(cleanedRep);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedRep, holder)
      ) {
        unread.push(`Erie County ArcGIS unparsed name in ${districtName}`);
        continue;
      }

      const nextVoteYear = parseElectionYear(attrs[`electyr${String(slot)}`]);
      if (nextVoteYear !== null && isPaSchoolTermExpired(nextVoteYear, opts.readOn)) {
        unread.push(
          `Erie County ArcGIS expired school director term ending ${String(nextVoteYear)} in ${districtName}`,
        );
        continue;
      }

      const termEnd = nextVoteYear !== null ? String(nextVoteYear) : null;
      const termStart = nextVoteYear !== null ? String(nextVoteYear - 4) : null;
      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      if (members.has(personId)) continue;

      const termSuffix = termEnd !== null ? ` | next vote ${termEnd}` : '';
      const editSuffix = opts.editDate ? ` | edit ${opts.editDate}` : '';
      members.set(
        personId,
        directoryRow({
          directory: PA_ERIE_SCHOOL_DIRECTORS.key,
          unit: {
            state: 'PA',
            name: districtName,
            kind: 'school_district',
            county: 'Erie County',
          },
          officeTitle: 'School Director',
          bodyName: 'Board of School Directors',
          holder,
          termStart,
          termEnd,
          bodySize: PA_SCHOOL_BOARD_SEATS,
          selection: 'elected',
          sourceUrl,
          quote: words(
            `${districtName} (Erie County) | School Director | ${holder.full}${termSuffix}${editSuffix}`,
          ),
          readOn: opts.readOn,
          asOf: opts.editDate ?? null,
        }),
      );
    }
  }

  const out: DirectoryRow[] = [];
  let districtsCovered = 0;
  for (const [districtName, members] of byDistrict) {
    if (members.size === 0) continue;
    if (members.size > PA_SCHOOL_BOARD_SEATS) {
      unread.push(
        `Erie County ArcGIS held oversized school board (${String(members.size)} > ${String(PA_SCHOOL_BOARD_SEATS)}): ${districtName}`,
      );
      continue;
    }
    districtsCovered += 1;
    for (const row of members.values()) {
      out.push(row);
    }
  }

  out.sort((a, b) =>
    byteOrder(`${a.unit.name}|${a.holder?.full ?? ''}`, `${b.unit.name}|${b.holder?.full ?? ''}`),
  );
  const cleaned = cleanRows(out);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    districtsCovered,
  };
}

async function streamJson(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly ok: true; readonly json: unknown }
  | { readonly ok: false; readonly formatError: true; readonly url: string }
  | {
      readonly ok: false;
      readonly formatError: false;
      readonly failure: ReturnType<typeof failureOf>;
    }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_JSON_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { ok: false, formatError: false, failure: failureOf(url, result) };
  }
  if (result.aborted || result.status !== 200) {
    return { ok: false, formatError: false, failure: { kind: 'fetch_error', url } };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return { ok: true, json: JSON.parse(new TextDecoder('utf-8').decode(merged)) };
  } catch {
    return { ok: false, formatError: true, url };
  }
}

/**
 * Reads all 13 Erie County school boards from the Erie County ArcGIS ElectionGeography layer,
 * requesting strictly district, representative-name, and election-year fields in memory.
 */
export async function readPaErieSchoolDirectors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_ERIE_SCHOOL_DIRECTORS.key;
  let editDate: string | null = null;
  let documents = 0;

  const metaRes = await streamJson(ctx, PA_ERIE_ARCGIS_METADATA_URL);
  if (metaRes.ok) {
    documents += 1;
    editDate = parseErieArcgisEditDate(metaRes.json);
  }

  const queryRes = await streamJson(ctx, PA_ERIE_ARCGIS_QUERY_URL);
  if (!queryRes.ok) {
    return queryRes.formatError
      ? { kind: 'format', directory, url: queryRes.url }
      : readFailure(directory, queryRes.failure);
  }
  documents += 1;

  const parsed = parseErieArcgisSchoolDirectors(queryRes.json, {
    readOn: ctx.today,
    editDate,
    sourceUrl: PA_ERIE_ARCGIS_LAYER_URL,
  });

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, documents, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
