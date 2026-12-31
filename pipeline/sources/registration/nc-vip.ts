// North Carolina voter registration & open VIP ballot feed joiner and street-range lookup.
//
// Joins North Carolina State Board of Elections open VIP ballot feeds (2023-2026) with published
// aggregate precinct voter registration counts (`voter_stats_<yyyymmdd>.zip`):
// 1. Whole-precinct electorate counts: joins VIP `precinct.txt` `(locality, number)` to aggregate
//    `voter_stats` `(county_desc, precinct_abbrv)`. A district is emitted ONLY when every split
//    row of every precinct touching that district includes the district (zero split precincts).
//    Municipal / town / city / village / ward counts are explicitly REFUSED because in 114 of 132
//    NC town contests precinct sums overcount the town population (median 1.86x), and statewide or
//    county aggregates are never substituted for town counts.
// 2. Multi-year VIP feed merging (2023-2026) and street-range lookup: indexes `street_segment.txt`
//    ranges -> precinct parts -> electoral districts & contests across 2023-2026 election feeds.
//    Any lookup address passed to `lookupNcAddressDistricts` is parsed transiently and dropped
//    immediately after lookup — zero address retention in the returned object, index, or memory.
// 3. Voter-file prohibition: refuses any path referencing individual voter records (`ncvoter`,
//    `ncvhis`); only aggregate `voter_stats` counts and open VIP ballot feeds are read.
import { parse as parseCsv } from 'csv-parse/sync';
import { withZip } from '../state-results/read.ts';

export const SOURCE_IDS = ['nc-vip-feed', 'nc-voter-stats-files'] as const;

export const NC_VIP_FEED_YEARS = [2023, 2024, 2025, 2026] as const;
export type NcVipFeedYear = (typeof NC_VIP_FEED_YEARS)[number];

export const NC_VIP_FEED_URL_TEMPLATE =
  'https://s3.amazonaws.com/dl.ncsbe.gov/data/vipFeed/vipFeed-37-{yyyy}-{mm}-{dd}.zip';

const REFUSED_VOTER_FILE_PATH = /(?:^|[/\\_-])(?:ncvoter|ncvhis)/iu;

/** True when a URL or filename points to individual North Carolina voter records, which are never read. */
export function isRefusedNcVoterFilePath(urlOrPath: string): boolean {
  return REFUSED_VOTER_FILE_PATH.test(urlOrPath);
}

/** Normalized key for one North Carolina precinct: `<COUNTY>|<PRECINCT_ABBRV>`. */
export function ncPrecinctKey(county: string, precinctAbbrv: string): string {
  const cleanCounty = county
    .replace(/\s+COUNTY\s+BOARD\s+OF\s+ELECTIONS\s*$/iu, '')
    .replace(/\s+COUNTY\s*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .toUpperCase();
  const cleanPrecinct = precinctAbbrv.replace(/\s+/gu, ' ').trim().toUpperCase();
  return `${cleanCounty}|${cleanPrecinct}`;
}

export type NcVoterStatsTable = {
  readonly byPrecinct: ReadonlyMap<string, number>;
  readonly totalVoters: number;
  readonly rowCount: number;
};

/**
 * Parses an aggregate North Carolina `voter_stats` tab-delimited text file (counts only:
 * `county_desc`, `precinct_abbrv`, `total_voters`) into precinct totals. Refuses individual
 * voter-file headers (e.g. `ncid`, `voter_reg_num`, `res_street_address`).
 */
export function parseNcVoterStats(raw: Uint8Array | string): NcVoterStatsTable {
  const text =
    typeof raw === 'string'
      ? raw.replace(/^\uFEFF/u, '')
      : new TextDecoder('latin1').decode(raw).replace(/^\uFEFF/u, '');
  const firstLine = (text.split(/\r?\n/u)[0] ?? '').toLowerCase();
  if (
    /\b(?:ncid|voter_reg_num|res_street_address|full_phone_number|last_name)\b/u.test(firstLine)
  ) {
    throw new Error('nc-vip: individual voter records are forbidden; use aggregate voter_stats');
  }

  const records: Record<string, string>[] = parseCsv(text, {
    delimiter: '\t',
    columns: (headers: string[]) => headers.map((h) => h.trim().toLowerCase()),
    skip_empty_lines: true,
    relax_column_count: true,
    relax_quotes: true,
  });

  const byPrecinct = new Map<string, number>();
  let totalVoters = 0;
  let rowCount = 0;

  for (const row of records) {
    const county = (row['county_desc'] ?? '').trim();
    const precinct = (row['precinct_abbrv'] ?? '').trim();
    const countRaw = (row['total_voters'] ?? '').replaceAll(',', '').trim();
    if (county === '' || precinct === '' || !/^\d+$/u.test(countRaw)) continue;
    const count = Number(countRaw);
    const key = ncPrecinctKey(county, precinct);
    byPrecinct.set(key, (byPrecinct.get(key) ?? 0) + count);
    totalVoters += count;
    rowCount += 1;
  }

  return { byPrecinct, totalVoters, rowCount };
}

export type NcVipElectoralDistrict = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly otherType: string;
};

export type NcVipPrecinctRow = {
  readonly id: string;
  readonly precinctKey: string;
  readonly county: string;
  readonly precinctNumber: string;
  readonly electoralDistrictIds: readonly string[];
};

export type NcVipContest = {
  readonly id: string;
  readonly name: string;
  readonly electoralDistrictId: string;
  readonly year: number;
};

export type NcVipStreetSegment = {
  readonly startHouseNumber: number;
  readonly endHouseNumber: number;
  readonly oddEvenBoth: 'odd' | 'even' | 'both';
  readonly streetDirection: string;
  readonly streetName: string;
  readonly streetSuffix: string;
  readonly city: string;
  readonly zip: string;
  readonly precinctId: string;
};

export type NcVipFeed = {
  readonly year: number;
  readonly asOf: string;
  readonly sourceUrl: string;
  readonly localities: ReadonlyMap<string, string>;
  readonly districts: ReadonlyMap<string, NcVipElectoralDistrict>;
  readonly precinctRows: readonly NcVipPrecinctRow[];
  readonly contests: readonly NcVipContest[];
  readonly streetSegments: readonly NcVipStreetSegment[];
};

export type NcVipFeedTextFiles = {
  readonly year: number;
  readonly asOf: string;
  readonly sourceUrl: string;
  readonly localityTxt: string;
  readonly electoralDistrictTxt: string;
  readonly precinctTxt: string;
  readonly contestTxt?: string;
  readonly streetSegmentTxt?: string;
};

function parseCsvRecords(text: string): Record<string, string>[] {
  const cleaned = text.replace(/^\uFEFF/u, '').trim();
  if (cleaned === '') return [];
  return parseCsv(cleaned, {
    columns: (headers: string[]) => headers.map((h) => h.trim().toLowerCase()),
    skip_empty_lines: true,
    relax_column_count: true,
  });
}

function normalizeParity(raw: string | undefined): 'odd' | 'even' | 'both' {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'odd' || lower === 'o') return 'odd';
  if (lower === 'even' || lower === 'e') return 'even';
  return 'both';
}

function normalizeStreetToken(raw: string | undefined): string {
  return (raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, ' ')
    .trim();
}

const STREET_SUFFIX_MAP: Readonly<Record<string, string>> = Object.freeze({
  STREET: 'ST',
  STR: 'ST',
  ROAD: 'RD',
  AVENUE: 'AVE',
  AV: 'AVE',
  DRIVE: 'DR',
  LANE: 'LN',
  BOULEVARD: 'BLVD',
  COURT: 'CT',
  CIRCLE: 'CIR',
  PLACE: 'PL',
  TRAIL: 'TRL',
  TERRACE: 'TER',
  HIGHWAY: 'HWY',
  PARKWAY: 'PKWY',
  WAY: 'WAY',
});

const DIRECTION_MAP: Readonly<Record<string, string>> = Object.freeze({
  NORTH: 'N',
  SOUTH: 'S',
  EAST: 'E',
  WEST: 'W',
  NORTHEAST: 'NE',
  NORTHWEST: 'NW',
  SOUTHEAST: 'SE',
  SOUTHWEST: 'SW',
});

function canonicalDirection(raw: string | undefined): string {
  const norm = normalizeStreetToken(raw);
  return DIRECTION_MAP[norm] ?? norm;
}

function canonicalSuffix(raw: string | undefined): string {
  const norm = normalizeStreetToken(raw);
  return STREET_SUFFIX_MAP[norm] ?? norm;
}

/** Parses extracted North Carolina VIP CSV files into a typed in-memory feed structure. */
export function parseNcVipFeed(files: NcVipFeedTextFiles): NcVipFeed {
  if (isRefusedNcVoterFilePath(files.sourceUrl)) {
    throw new Error('nc-vip: individual voter files are forbidden');
  }
  if (!(NC_VIP_FEED_YEARS as readonly number[]).includes(files.year)) {
    throw new Error(`nc-vip: unsupported feed year ${String(files.year)}; expected 2023-2026`);
  }

  const localities = new Map<string, string>();
  for (const row of parseCsvRecords(files.localityTxt)) {
    const id = (row['id'] ?? '').trim();
    const name = (row['name'] ?? '')
      .replace(/\s+COUNTY\s+BOARD\s+OF\s+ELECTIONS\s*$/iu, '')
      .replace(/\s+COUNTY\s*$/iu, '')
      .trim()
      .toUpperCase();
    if (id !== '' && name !== '') localities.set(id, name);
  }

  const districts = new Map<string, NcVipElectoralDistrict>();
  for (const row of parseCsvRecords(files.electoralDistrictTxt)) {
    const id = (row['id'] ?? '').trim();
    const name = (row['name'] ?? '').replace(/\s+/gu, ' ').trim();
    const type = (row['type'] ?? '').trim().toLowerCase();
    const otherType = (row['other_type'] ?? '').trim().toLowerCase();
    if (id !== '' && name !== '') {
      districts.set(id, { id, name, type, otherType });
    }
  }

  const precinctRows: NcVipPrecinctRow[] = [];
  for (const row of parseCsvRecords(files.precinctTxt)) {
    const id = (row['id'] ?? '').trim();
    const localityId = (row['locality_id'] ?? '').trim();
    const county = localities.get(localityId) ?? '';
    const precinctNumber = (row['number'] ?? row['name'] ?? '').trim();
    const edIds = (row['electoral_district_ids'] ?? '')
      .split(/\s+/u)
      .map((token) => token.trim())
      .filter((token) => token !== '');
    if (id === '' || county === '' || precinctNumber === '') continue;
    precinctRows.push({
      id,
      precinctKey: ncPrecinctKey(county, precinctNumber),
      county,
      precinctNumber: precinctNumber.toUpperCase(),
      electoralDistrictIds: edIds,
    });
  }

  const contests: NcVipContest[] = [];
  if (files.contestTxt !== undefined && files.contestTxt.trim() !== '') {
    for (const row of parseCsvRecords(files.contestTxt)) {
      const id = (row['id'] ?? '').trim();
      const name = (row['name'] ?? row['office'] ?? '').replace(/\s+/gu, ' ').trim();
      const electoralDistrictId = (row['electoral_district_id'] ?? '').trim();
      if (id === '' || electoralDistrictId === '') continue;
      contests.push({ id, name, electoralDistrictId, year: files.year });
    }
  }

  const streetSegments: NcVipStreetSegment[] = [];
  if (files.streetSegmentTxt !== undefined && files.streetSegmentTxt.trim() !== '') {
    for (const row of parseCsvRecords(files.streetSegmentTxt)) {
      const startNum = Number((row['start_house_number'] ?? '').trim());
      const endNum = Number((row['end_house_number'] ?? '').trim());
      const streetName = normalizeStreetToken(row['street_name'] ?? row['address_street_name']);
      const precinctId = (row['precinct_id'] ?? row['precinct_split_id'] ?? '').trim();
      if (
        !Number.isInteger(startNum) ||
        !Number.isInteger(endNum) ||
        startNum <= 0 ||
        endNum < startNum ||
        streetName === '' ||
        precinctId === ''
      ) {
        continue;
      }
      streetSegments.push({
        startHouseNumber: startNum,
        endHouseNumber: endNum,
        oddEvenBoth: normalizeParity(row['odd_even_both']),
        streetDirection: canonicalDirection(row['street_direction'] ?? row['address_direction']),
        streetName,
        streetSuffix: canonicalSuffix(row['street_suffix'] ?? row['address_street_suffix']),
        city: normalizeStreetToken(row['city'] ?? row['address_city']),
        zip: (row['zip'] ?? row['address_zip'] ?? '').trim().slice(0, 5),
        precinctId,
      });
    }
  }

  return {
    year: files.year,
    asOf: files.asOf,
    sourceUrl: files.sourceUrl,
    localities,
    districts,
    precinctRows,
    contests,
    streetSegments,
  };
}

/** Parses an NC VIP feed `.zip` archive in memory. */
export async function parseNcVipZip(
  raw: Uint8Array,
  meta: { readonly year: number; readonly asOf: string; readonly sourceUrl: string },
): Promise<NcVipFeed> {
  if (isRefusedNcVoterFilePath(meta.sourceUrl)) {
    throw new Error('nc-vip: individual voter files are forbidden');
  }
  return withZip('nc-vip-feed', raw, async (zip) => {
    const readEntry = async (suffix: string): Promise<string | undefined> => {
      const name = zip.names.find((n) => n.toLowerCase().endsWith(suffix));
      if (name === undefined) return undefined;
      return new TextDecoder('utf-8').decode(await zip.read(name));
    };
    const localityTxt = (await readEntry('locality.txt')) ?? '';
    const electoralDistrictTxt = (await readEntry('electoral_district.txt')) ?? '';
    const precinctTxt = (await readEntry('precinct.txt')) ?? '';
    const contestTxt = await readEntry('contest.txt');
    const streetSegmentTxt = await readEntry('street_segment.txt');
    return parseNcVipFeed({
      ...meta,
      localityTxt,
      electoralDistrictTxt,
      precinctTxt,
      ...(contestTxt !== undefined ? { contestTxt } : {}),
      ...(streetSegmentTxt !== undefined ? { streetSegmentTxt } : {}),
    });
  });
}

// --- Whole-precinct-only electorate join & town-overcount guard ---

const MUNICIPAL_DISTRICT_TYPES: ReadonlySet<string> = new Set([
  'municipality',
  'municipal',
  'city',
  'town',
  'village',
  'borough',
  'ward',
  'city-council',
  'town-council',
]);

const MUNICIPAL_DISTRICT_NAME_RE =
  /\b(?:town\s+of|city\s+of|village\s+of|municipality|alderman|city\s+council|town\s+council|town\s+commissioner|town\s+board|mayor\b|ward\s+\d+)\b/iu;

const STATEWIDE_OR_COUNTY_AGGREGATE_TYPE: ReadonlySet<string> = new Set([
  'state',
  'statewide',
  'national',
]);

/**
 * True when an electoral district represents a North Carolina town, city, village, or municipal
 * ward. Precinct sums overcount 114 of 132 North Carolina towns (median 1.86x town population),
 * so municipal counts are ALWAYS refused from precinct joins and statewide/county aggregates.
 */
export function isNcMunicipalDistrict(
  district: Pick<NcVipElectoralDistrict, 'name' | 'type' | 'otherType'>,
): boolean {
  const typeLower = district.type.toLowerCase().trim();
  const otherLower = district.otherType.toLowerCase().trim();
  if (MUNICIPAL_DISTRICT_TYPES.has(typeLower) || MUNICIPAL_DISTRICT_TYPES.has(otherLower)) {
    return true;
  }
  return MUNICIPAL_DISTRICT_NAME_RE.test(district.name);
}

export type NcWholePrecinctElectorateRow = {
  readonly districtId: string;
  readonly districtName: string;
  readonly districtType: string;
  readonly otherType: string;
  readonly registered: number;
  readonly precinctCount: number;
  readonly wholePrecinctsOnly: true;
  readonly basis: 'whole_precincts';
  readonly asOf: string;
  readonly sourceUrl: string;
};

export type NcVipElectorateJoinResult = {
  readonly districts: readonly NcWholePrecinctElectorateRow[];
  readonly totalPrecincts: number;
  readonly unmatchedPrecincts: number;
  readonly splitPrecincts: number;
  readonly skippedMunicipal: number;
  readonly skippedSplitDistricts: number;
  readonly skippedStatewideAggregates: number;
};

/**
 * Joins a North Carolina VIP feed's precinct-to-district table with aggregate `voter_stats`
 * precinct counts.
 *
 * Strict accuracy guards:
 * - Writes ONLY districts whose precincts are 100% whole (every split row of every precinct
 *   touching the district carries that district; zero split precincts).
 * - NEVER writes town / city / village / municipal counts (which overcount 114 of 132 NC towns).
 * - NEVER substitutes statewide or county aggregates for town or split local districts.
 * - Deduplicates districts by canonical district name/type so mayor/council or duplicate contest
 *   references never emit duplicate rows for the same district.
 */
export function joinNcVipElectorate(
  feed: NcVipFeed,
  voterStats: NcVoterStatsTable,
): NcVipElectorateJoinResult {
  const splitRowsByPrecinct = new Map<string, Set<string>[]>();
  for (const row of feed.precinctRows) {
    const list = splitRowsByPrecinct.get(row.precinctKey) ?? [];
    list.push(new Set(row.electoralDistrictIds));
    splitRowsByPrecinct.set(row.precinctKey, list);
  }

  let unmatchedPrecincts = 0;
  let splitPrecincts = 0;
  const registeredByDistrict = new Map<string, number>();
  const precinctCountByDistrict = new Map<string, number>();
  const splitCountByDistrict = new Map<string, number>();

  for (const [precinctKey, splitRows] of splitRowsByPrecinct) {
    if (splitRows.length > 1) splitPrecincts += 1;
    const voters = voterStats.byPrecinct.get(precinctKey);
    if (voters === undefined) {
      unmatchedPrecincts += 1;
      continue;
    }
    const unionIds = new Set<string>();
    for (const s of splitRows) {
      for (const id of s) unionIds.add(id);
    }
    for (const edId of unionIds) {
      registeredByDistrict.set(edId, (registeredByDistrict.get(edId) ?? 0) + voters);
      precinctCountByDistrict.set(edId, (precinctCountByDistrict.get(edId) ?? 0) + 1);
      const isWholeInThisPrecinct = splitRows.every((s) => s.has(edId));
      if (!isWholeInThisPrecinct) {
        splitCountByDistrict.set(edId, (splitCountByDistrict.get(edId) ?? 0) + 1);
      }
    }
  }

  let skippedMunicipal = 0;
  let skippedSplitDistricts = 0;
  let skippedStatewideAggregates = 0;
  const emittedByName = new Map<string, NcWholePrecinctElectorateRow>();

  for (const [edId, district] of feed.districts) {
    const registered = registeredByDistrict.get(edId) ?? 0;
    const precinctCount = precinctCountByDistrict.get(edId) ?? 0;
    if (registered <= 0 || precinctCount <= 0) continue;

    if (STATEWIDE_OR_COUNTY_AGGREGATE_TYPE.has(district.type)) {
      skippedStatewideAggregates += 1;
      continue;
    }

    if (isNcMunicipalDistrict(district)) {
      skippedMunicipal += 1;
      continue;
    }

    const splitCount = splitCountByDistrict.get(edId) ?? 0;
    if (splitCount > 0) {
      skippedSplitDistricts += 1;
      continue;
    }

    const dedupeKey = `${district.type}|${district.otherType}|${district.name.toUpperCase()}`;
    if (!emittedByName.has(dedupeKey)) {
      emittedByName.set(dedupeKey, {
        districtId: edId,
        districtName: district.name,
        districtType: district.type,
        otherType: district.otherType,
        registered,
        precinctCount,
        wholePrecinctsOnly: true,
        basis: 'whole_precincts',
        asOf: feed.asOf,
        sourceUrl: feed.sourceUrl,
      });
    }
  }

  const districts = [...emittedByName.values()].sort(
    (a, b) =>
      a.districtType.localeCompare(b.districtType) || a.districtName.localeCompare(b.districtName),
  );

  return {
    districts,
    totalPrecincts: splitRowsByPrecinct.size,
    unmatchedPrecincts,
    splitPrecincts,
    skippedMunicipal,
    skippedSplitDistricts,
    skippedStatewideAggregates,
  };
}

// --- Multi-year (2023-2026) VIP feed street-range index & zero-retention lookup ---

export type NcLookupDistrict = {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly otherType: string;
  readonly years: readonly number[];
};

export type NcAddressLookupResult = {
  readonly matched: boolean;
  readonly precinctKeys: readonly string[];
  readonly districts: readonly NcLookupDistrict[];
  readonly contestIds: readonly string[];
};

type IndexedStreetRange = {
  readonly startHouseNumber: number;
  readonly endHouseNumber: number;
  readonly oddEvenBoth: 'odd' | 'even' | 'both';
  readonly streetDirection: string;
  readonly streetSuffix: string;
  readonly city: string;
  readonly zip: string;
  readonly precinctKey: string;
  readonly districtRefs: readonly { readonly year: number; readonly id: string }[];
  readonly contestIds: readonly string[];
};

export type NcStreetRangeIndex = {
  readonly years: readonly number[];
  readonly segmentCount: number;
  readonly byStreetName: ReadonlyMap<string, readonly IndexedStreetRange[]>;
  readonly districtsByYearId: ReadonlyMap<string, NcVipElectoralDistrict>;
};

/**
 * Merges North Carolina VIP ballot feeds from 2023-2026 into an in-memory street-range index
 * mapping street segments -> precinct parts -> electoral districts and contests across election
 * cycles. Holds only public street range bounds from the open VIP feed; never stores user queries.
 */
export function buildNcStreetRangeIndex(feeds: readonly NcVipFeed[]): NcStreetRangeIndex {
  const byStreetName = new Map<string, IndexedStreetRange[]>();
  const districtsByYearId = new Map<string, NcVipElectoralDistrict>();
  const years = new Set<number>();
  let segmentCount = 0;

  for (const feed of feeds) {
    years.add(feed.year);
    for (const [id, district] of feed.districts) {
      districtsByYearId.set(`${String(feed.year)}|${id}`, district);
    }

    const precinctById = new Map<string, NcVipPrecinctRow>();
    for (const row of feed.precinctRows) {
      precinctById.set(row.id, row);
    }

    const contestsByDistrictId = new Map<string, string[]>();
    for (const contest of feed.contests) {
      const list = contestsByDistrictId.get(contest.electoralDistrictId) ?? [];
      list.push(contest.id);
      contestsByDistrictId.set(contest.electoralDistrictId, list);
    }

    for (const seg of feed.streetSegments) {
      const precinct = precinctById.get(seg.precinctId);
      if (precinct === undefined) continue;
      const districtRefs = precinct.electoralDistrictIds
        .filter((id) => feed.districts.has(id))
        .map((id) => ({ year: feed.year, id }));
      const contestIds = new Set<string>();
      for (const ref of districtRefs) {
        for (const cid of contestsByDistrictId.get(ref.id) ?? []) {
          contestIds.add(cid);
        }
      }
      const entry: IndexedStreetRange = {
        startHouseNumber: seg.startHouseNumber,
        endHouseNumber: seg.endHouseNumber,
        oddEvenBoth: seg.oddEvenBoth,
        streetDirection: seg.streetDirection,
        streetSuffix: seg.streetSuffix,
        city: seg.city,
        zip: seg.zip,
        precinctKey: precinct.precinctKey,
        districtRefs,
        contestIds: [...contestIds].sort(),
      };
      const list = byStreetName.get(seg.streetName) ?? [];
      list.push(entry);
      byStreetName.set(seg.streetName, list);
      segmentCount += 1;
    }
  }

  return {
    years: [...years].sort((a, b) => a - b),
    segmentCount,
    byStreetName,
    districtsByYearId,
  };
}

function parseTransientLookupAddress(rawAddress: string): {
  readonly houseNumber: number;
  readonly direction: string;
  readonly streetName: string;
  readonly suffix: string;
  readonly city: string;
  readonly zip: string;
} | null {
  const trimmed = rawAddress.trim();
  if (trimmed === '') return null;
  const parts = trimmed.split(',').map((p) => p.trim());
  const streetPart = parts[0] ?? '';
  const cityPart = parts.length >= 2 ? normalizeStreetToken(parts[1]) : '';
  const tailPart = parts.slice(1).join(' ');
  const zipMatch = /\b(\d{5})(?:-\d{4})?\b/u.exec(tailPart);
  const zip = zipMatch?.[1] ?? '';

  const numMatch = /^(\d{1,7})\s+(.+)$/u.exec(streetPart);
  if (!numMatch?.[1] || !numMatch[2]) return null;
  const houseNumber = Number(numMatch[1]);
  if (!Number.isInteger(houseNumber) || houseNumber <= 0) return null;

  const tokens = normalizeStreetToken(numMatch[2]).split(' ').filter(Boolean);
  if (tokens.length === 0) return null;

  let direction = '';
  if (
    tokens.length > 1 &&
    tokens[0] !== undefined &&
    /^(?:N|S|E|W|NE|NW|SE|SW|NORTH|SOUTH|EAST|WEST)$/u.test(tokens[0])
  ) {
    direction = canonicalDirection(tokens.shift());
  }

  let suffix = '';
  const last = tokens[tokens.length - 1];
  if (
    tokens.length > 1 &&
    last !== undefined &&
    (last in STREET_SUFFIX_MAP || Object.values(STREET_SUFFIX_MAP).includes(last))
  ) {
    suffix = canonicalSuffix(tokens.pop());
  }

  const streetName = tokens.join(' ').trim();
  if (streetName === '') return null;
  return { houseNumber, direction, streetName, suffix, city: cityPart, zip };
}

function parityMatches(houseNumber: number, rule: 'odd' | 'even' | 'both'): boolean {
  if (rule === 'both') return true;
  return rule === 'odd' ? houseNumber % 2 === 1 : houseNumber % 2 === 0;
}

/**
 * Resolves a North Carolina residential address to its precinct part(s), electoral districts, and
 * ballot contests across 2023-2026 VIP feeds.
 *
 * Privacy invariant: the input `rawAddress` is parsed transiently into local variables and dropped
 * immediately upon return. The returned object contains ONLY public precinct keys, electoral
 * districts, and contest IDs — zero street address or house number retention.
 */
export function lookupNcAddressDistricts(
  index: NcStreetRangeIndex,
  rawAddress: string,
): NcAddressLookupResult {
  const parsed = parseTransientLookupAddress(rawAddress);
  if (parsed === null) {
    return { matched: false, precinctKeys: [], districts: [], contestIds: [] };
  }

  const candidates = index.byStreetName.get(parsed.streetName) ?? [];
  const precinctKeys = new Set<string>();
  const contestIds = new Set<string>();
  const districtsByKey = new Map<
    string,
    { id: string; name: string; type: string; otherType: string; years: Set<number> }
  >();

  for (const seg of candidates) {
    if (parsed.houseNumber < seg.startHouseNumber || parsed.houseNumber > seg.endHouseNumber) {
      continue;
    }
    if (!parityMatches(parsed.houseNumber, seg.oddEvenBoth)) continue;
    if (
      parsed.direction !== '' &&
      seg.streetDirection !== '' &&
      parsed.direction !== seg.streetDirection
    ) {
      continue;
    }
    if (parsed.suffix !== '' && seg.streetSuffix !== '' && parsed.suffix !== seg.streetSuffix) {
      continue;
    }
    if (parsed.zip !== '' && seg.zip !== '' && parsed.zip !== seg.zip) continue;
    if (parsed.city !== '' && seg.city !== '' && parsed.city !== seg.city) continue;

    precinctKeys.add(seg.precinctKey);
    for (const cid of seg.contestIds) contestIds.add(cid);
    for (const ref of seg.districtRefs) {
      const dist = index.districtsByYearId.get(`${String(ref.year)}|${ref.id}`);
      if (dist === undefined) continue;
      const dKey = `${dist.type}|${dist.otherType}|${dist.name.toUpperCase()}`;
      const existing = districtsByKey.get(dKey);
      if (existing === undefined) {
        districtsByKey.set(dKey, {
          id: dist.id,
          name: dist.name,
          type: dist.type,
          otherType: dist.otherType,
          years: new Set([ref.year]),
        });
      } else {
        existing.years.add(ref.year);
      }
    }
  }

  const districts: NcLookupDistrict[] = [...districtsByKey.values()]
    .map((d) => ({
      id: d.id,
      name: d.name,
      type: d.type,
      otherType: d.otherType,
      years: [...d.years].sort((a, b) => a - b),
    }))
    .sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));

  return {
    matched: precinctKeys.size > 0,
    precinctKeys: [...precinctKeys].sort(),
    districts,
    contestIds: [...contestIds].sort(),
  };
}
