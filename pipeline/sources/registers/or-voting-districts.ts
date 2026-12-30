// Oregon Secretary of State Voting Districts register reader (`or-voting-districts`).
// Reads distinct district names and types from `https://data.oregon.gov/resource/r7vb-b9k4.json`,
// strips county numbers and parenthetical notes, excludes zones, subdistricts, county parts, and
// county-commissioner service districts, matches against existing Oregon Census units, and
// surfaces verified voter-elected special districts absent from the Census listing.
import { z } from 'zod';
import type { AddedUnitEntry } from '../../lib/data-files-added-units.ts';
import type { RunContext } from '../../lib/runner.ts';

export const SOURCE_IDS = ['or-voting-districts'] as const;

export const OR_VOTING_DISTRICTS_URL = 'https://data.oregon.gov/resource/r7vb-b9k4.json';
export const OR_VOTING_DISTRICTS_QUERY = `${OR_VOTING_DISTRICTS_URL}?$select=district_name,district_type,county&$limit=50000`;

const MAX_BYTES = 12_000_000;

/** Verified cap on newly opened Oregon special-district units missing from Census. */
export const OR_MISSING_DISTRICTS_CAP = 32;

const RawOrVotingDistrictRowSchema = z.looseObject({
  district_name: z.string().trim().min(1).max(200).optional(),
  district: z.string().trim().min(1).max(200).optional(),
  district_type: z.string().trim().max(120).optional(),
  type: z.string().trim().max(120).optional(),
  county: z.string().trim().max(80).optional(),
});

export type OrVotingDistrictRow = {
  readonly rawName: string;
  readonly cleanName: string;
  readonly districtType: string;
  readonly county: string | null;
};

const ZONE_OR_PART_RE =
  /\b(?:zone\s*\d*[a-z]?|sub[\s-]*district\s*\d*|position\s*#?\d+|ward\s*\d+|precinct\s*\d+|county\s+part|part\s+of\b|portion\s+of\b|director\s+zone|division\s*\d+)\b/iu;

const NON_INDEPENDENT_TYPE_RE =
  /\b(?:city|county|state|federal|congressional|legislative|house|senate|judicial|precinct|school|education\s+service|esd|port\s+zone|soil\s+and\s+water\s+zone)\b/iu;

const COUNTY_SERVICE_OR_MUNICIPAL_RE =
  /\b(?:county\s+service\s+district|co\.?\s+road\s+service\s+district|library\s+service\s+district|water\s*&\s*electric\s+board)\b/iu;

const VOTER_ELECTED_OR_TYPES_RE =
  /\b(?:fire|rfpd|road|cemetery|sanitary|sewer|wastewater|park|recreation|water|ambulance|library|health|hospital|vector|lighting|domestic\s+water)\b/iu;

/** Strips county prefix numbers, parenthetical notes, and trailing district zone markers. */
export function cleanOregonDistrictName(raw: string): string {
  return raw
    .replace(/\bTillamok\b/gu, 'Tillamook')
    .replace(/\bDistrist\b/gu, 'District')
    .replace(/\s*\([^)]*\)/gu, ' ')
    .replace(/^\s*\d{1,2}\s*[-:]\s*/u, '')
    .replace(/\s*(?:,\s*\d+|#\d+[a-z]{0,2})\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Normalizes an Oregon district name for two-pass deduplication against Census units. */
export function oregonDistrictKey(name: string): string {
  return cleanOregonDistrictName(name)
    .toLowerCase()
    .replace(/\bfire\s+rfpd\b|\brfpd\b/gu, 'rural fire protection district')
    .replace(/\bw\.?\s*c\.?\s*d\.?\b/gu, 'water control district')
    .replace(/\bw\.?\s*d\.?\b/gu, 'water district')
    .replace(/\brec\.?\s*dist\.?\b/gu, 'recreation district')
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\bco\.?\b/gu, 'county')
    .replace(/\b(?:no\.?|#)\s*/gu, '')
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function oregonDistrictCoreKey(name: string): string {
  return oregonDistrictKey(name)
    .replace(
      /\b(?:rural\s+fire\s+protection\s+district|rural\s+fire\s+district|fire\s+and\s+rescue\s+district|fire\s+and\s+rescue|fire\s+district|special\s+road\s+district|road\s+district|cemetery\s+district|sanitary\s+district|sewer\s+district|water\s+control\s+district|water\s+district|parks?\s+and\s+recreation\s+district|recreation\s+district|ambulance\s+service\s+district|ambulance\s+service|library\s+district|health\s+district)\b/gu,
      '',
    )
    .replace(/\s+/gu, '');
}

/** Returns true when a register row represents a zone, subdistrict, or county part rather than a unit. */
export function isOregonZoneOrSubunit(rawName: string, districtType: string): boolean {
  return ZONE_OR_PART_RE.test(rawName) || ZONE_OR_PART_RE.test(districtType);
}

/**
 * Parses Oregon SoS voting-district JSON rows into distinct, cleaned voter-elected special
 * districts, dropping zones, county parts, non-special-district rows, and county-commissioner
 * service districts.
 */
export function parseOrVotingDistrictsJson(raw: unknown): readonly OrVotingDistrictRow[] {
  const parsed = z.array(RawOrVotingDistrictRowSchema).safeParse(raw);
  if (!parsed.success) return [];

  const distinct = new Map<string, OrVotingDistrictRow>();
  for (const item of parsed.data) {
    const rawName = (item.district_name ?? item.district ?? '').trim();
    const districtType = (item.district_type ?? item.type ?? '').trim();
    if (rawName === '') continue;
    if (isOregonZoneOrSubunit(rawName, districtType)) continue;
    if (NON_INDEPENDENT_TYPE_RE.test(districtType)) continue;
    if (COUNTY_SERVICE_OR_MUNICIPAL_RE.test(rawName)) continue;
    if (!VOTER_ELECTED_OR_TYPES_RE.test(`${districtType} ${rawName}`)) continue;

    const cleanName = cleanOregonDistrictName(rawName);
    if (cleanName === '') continue;
    const key = oregonDistrictKey(cleanName);
    if (key === '' || distinct.has(key)) continue;

    const countyRaw = item.county?.trim() ?? '';
    distinct.set(key, {
      rawName,
      cleanName,
      districtType: districtType || 'Special District',
      county: countyRaw !== '' ? countyRaw : null,
    });
  }

  return [...distinct.values()].sort((a, b) => a.cleanName.localeCompare(b.cleanName));
}

function slugOf(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
    .slice(0, 72);
}

/**
 * Matches distinct Oregon voting districts against existing Oregon Census units (two passes:
 * normalized name key, then kind-stripped core key) and returns verified missing districts as
 * `AddedUnitEntry` rows, capped at `OR_MISSING_DISTRICTS_CAP` (32).
 */
export function findMissingOregonVotingDistricts(
  registerRows: readonly OrVotingDistrictRow[],
  existingUnitNames: readonly string[],
  cap: number = OR_MISSING_DISTRICTS_CAP,
): readonly AddedUnitEntry[] {
  const existingExact = new Set(existingUnitNames.map(oregonDistrictKey).filter((k) => k !== ''));
  const existingCore = new Set(
    existingUnitNames.map(oregonDistrictCoreKey).filter((k) => k.length >= 4),
  );

  const missing: AddedUnitEntry[] = [];
  const seenSlugs = new Set<string>();
  const seenCores = new Set<string>();

  for (const row of registerRows) {
    const exact = oregonDistrictKey(row.cleanName);
    const core = oregonDistrictCoreKey(row.cleanName);
    if (exact === '' || existingExact.has(exact)) continue;
    if (core.length >= 4 && (existingCore.has(core) || seenCores.has(core))) continue;

    const slug = slugOf(row.cleanName);
    if (slug === '' || seenSlugs.has(slug)) continue;
    seenSlugs.add(slug);
    if (core.length >= 4) seenCores.add(core);

    missing.push({
      key: `or_sos:${slug}`,
      state: 'OR',
      state_register_id: slug,
      name: row.cleanName,
      kind: 'special_district',
      district_type: row.districtType,
      county_geoid: null,
      county_name: row.county !== null ? `${row.county.replace(/\s+County$/iu, '')} County` : null,
      board_size: 5,
      selection: 'elected',
      status_basis: 'state_register_active',
      source_url: OR_VOTING_DISTRICTS_URL,
      statute: 'ORS ch. 198 / ch. 255',
    });
    if (missing.length >= cap) break;
  }

  return missing;
}

/** Fetches the Oregon Secretary of State voting districts Socrata register in memory. */
export async function loadOrVotingDistricts(
  ctx: Pick<RunContext, 'fetcher'>,
): Promise<readonly OrVotingDistrictRow[] | null> {
  const chunks: Uint8Array[] = [];
  const streamed = await ctx.fetcher.stream(
    {
      url: OR_VOTING_DISTRICTS_QUERY,
      state: 'OR',
      class: 'api',
      transientStream: true,
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (!/^application\/json(?:;|$)/iu.test(meta.contentType ?? '')) return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (streamed.kind !== 'streamed' || streamed.aborted || streamed.status !== 200) {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parseOrVotingDistrictsJson(raw);
  } catch {
    return null;
  }
}
