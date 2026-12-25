// Florida special-district voter-seat notices (all 67 counties via Division of Elections general
// election notices) and Florida Commission on Ethics public filers JSON reader for all-voter-seat
// Community Development Districts and elected special districts.
//
// Strictly isolates voter-elected seats from landowner-elected seats: mixed districts are held
// rather than published, boards exceeding their verified voter-seat count are held, and all
// personal contact fields (address, email, phone) in Ethics Commission JSON are dropped on read.
import { cleanRows, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRow } from './types.ts';

export const SOURCE_IDS = ['fl-ethics-special-districts', 'fl-dos-election-notices'] as const;

export const FL_ETHICS_DISTRICTS_KEY = 'fl-ethics-special-districts';
export const FL_ETHICS_API_BASE =
  'https://disclosure.floridaethics.gov/api/PublicFiling/SearchPublicFilers';
export const FL_DOS_NOTICES_INDEX_URL =
  'https://dos.fl.gov/elections/for-voters/notices-of-general-election/';

/** Builds the public JSON search URL for Florida Ethics Commission special-district filers. */
export function flEthicsFilersUrl(formYear: number, pageNumber: number, pageSize = 1000): string {
  const params = new URLSearchParams({
    filterByFormYear: String(formYear),
    filterByOrganizationTypeId: '5',
    pageSize: String(pageSize),
    pageNumber: String(pageNumber),
    isExportExcel: 'false',
  });
  return `${FL_ETHICS_API_BASE}?${params.toString()}`;
}

/** Normalizes a Florida special-district name for joining county election notices to Ethics filers. */
export function normalizeFlDistrictName(raw: string): string {
  return raw
    .normalize('NFC')
    .toLowerCase()
    .replace(/\bcdd\b/gu, 'community development district')
    .replace(/\bswcd\b/gu, 'soil and water conservation district')
    .replace(/&/gu, ' and ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

// --- Division of Elections county general-election notice PDF parser ------------------------

export type FlDistrictFamily = 'cdd' | 'fire' | 'mosquito' | 'soil' | 'water' | 'other';

export type FlNoticeDistrictSeats = {
  readonly district: string;
  readonly normalizedName: string;
  readonly family: FlDistrictFamily;
  readonly county: string;
  readonly cycleYear: number;
  readonly seats: readonly number[];
  readonly seatCountOnly: number | null;
  readonly quote: string;
};

export type FlMergedVoterDistrict = {
  readonly district: string;
  readonly normalizedName: string;
  readonly family: FlDistrictFamily;
  readonly counties: readonly string[];
  readonly seatsByYear: Readonly<Record<string, readonly number[]>>;
  readonly voterSeats: readonly number[];
  readonly allFiveVoterSeats: boolean;
};

const FL_DISTRICT_SUFFIX =
  /\b(?:Community\s+Development\s+District|CDD|Fire(?:\s+Protection)?(?:\s+and\s+Rescue)?(?:\s+Control)?(?:\s+Service)?\s+District|Soil\s+and\s+Water\s+Conservation\s+District|Mosquito\s+Control\s+District|Water\s+Control\s+District|Improvement\s+District|Stewardship\s+District|Hospital\s+District|Airport\s+Authority|Port\s+Authority)\b/iu;

function classifyFlFamily(name: string): FlDistrictFamily {
  if (/community\s+development\s+district|\bcdd\b/iu.test(name)) return 'cdd';
  if (/\bfire\b/iu.test(name)) return 'fire';
  if (/\bmosquito\b/iu.test(name)) return 'mosquito';
  if (/\bsoil\b/iu.test(name)) return 'soil';
  if (/\bwater\b/iu.test(name)) return 'water';
  return 'other';
}

function extractSeatNumbers(text: string): number[] {
  const seats = new Set<number>();
  const prefixMatch =
    /\b(?:seats?|groups?|districts?|subdistricts?|positions?)\s*[:#-]?\s*([0-9,\s&and]+)/iu.exec(
      text,
    );
  const target = prefixMatch?.[1] ?? '';
  for (const numMatch of target.matchAll(/\b(\d{1,2})\b/gu)) {
    const n = Number(numMatch[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 15) {
      seats.add(n);
    }
  }
  return [...seats].sort((a, b) => a - b);
}

/**
 * Parses a Florida county's Division of Elections Notice of General Election text into
 * voter-elected special-district seat entries.
 */
export function parseFlGeneralElectionNotice(
  text: string,
  county: string,
  cycleYear: number,
): FlNoticeDistrictSeats[] {
  const out: FlNoticeDistrictSeats[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = words(rawLine);
    if (line === '' || !FL_DISTRICT_SUFFIX.test(line)) continue;

    // Split "District Name - Seats 1, 3, and 5" or "District Name, Districts 2 and 4"
    const splitMatch =
      /^(.+?)(?:\s*[-–—:,]\s*|\s+)(?=(?:(?:seats?|groups?|subdistricts?|positions?)\b|districts?\s*(?:no\.?\s*)?#?\s*\d|\d+\s+seats?\b))(.+)$/iu.exec(
        line,
      );
    const districtName = words(splitMatch?.[1] ?? line).replace(/[,:;–—-]+$/u, '');
    const seatSpec = splitMatch?.[2] ?? '';
    if (!FL_DISTRICT_SUFFIX.test(districtName)) continue;

    const seats = extractSeatNumbers(seatSpec);
    const countMatch = /\b(\d{1,2})\s+(?:seats?|members?|supervisors?)\b/iu.exec(seatSpec);
    const seatCountOnly = seats.length === 0 && countMatch !== null ? Number(countMatch[1]) : null;
    if (seats.length === 0 && seatCountOnly === null) continue;

    const normalizedName = normalizeFlDistrictName(districtName);
    const dedupeKey = `${normalizedName}|${String(cycleYear)}|${seats.join(',')}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    out.push({
      district: districtName,
      normalizedName,
      family: classifyFlFamily(districtName),
      county: words(county),
      cycleYear,
      seats,
      seatCountOnly,
      quote: line,
    });
  }

  return out;
}

/**
 * Joins two consecutive even-year county notices (for example 2024 and 2026) to determine which
 * special districts have all five seats elected by voters on the general-election ballot.
 */
export function mergeFlNoticeCycles(
  entries: readonly FlNoticeDistrictSeats[],
): FlMergedVoterDistrict[] {
  const byName = new Map<
    string,
    {
      district: string;
      family: FlDistrictFamily;
      counties: Set<string>;
      byYear: Map<number, Set<number>>;
      allSeats: Set<number>;
    }
  >();

  for (const entry of entries) {
    let acc = byName.get(entry.normalizedName);
    if (acc === undefined) {
      acc = {
        district: entry.district,
        family: entry.family,
        counties: new Set<string>(),
        byYear: new Map<number, Set<number>>(),
        allSeats: new Set<number>(),
      };
      byName.set(entry.normalizedName, acc);
    }
    acc.counties.add(entry.county);
    let yearSeats = acc.byYear.get(entry.cycleYear);
    if (yearSeats === undefined) {
      yearSeats = new Set<number>();
      acc.byYear.set(entry.cycleYear, yearSeats);
    }
    for (const s of entry.seats) {
      yearSeats.add(s);
      acc.allSeats.add(s);
    }
  }

  const out: FlMergedVoterDistrict[] = [];
  for (const [normalizedName, acc] of byName.entries()) {
    const seatsByYear: Record<string, readonly number[]> = {};
    for (const [year, set] of [...acc.byYear.entries()].sort((a, b) => a[0] - b[0])) {
      seatsByYear[String(year)] = [...set].sort((a, b) => a - b);
    }
    const voterSeats = [...acc.allSeats].sort((a, b) => a - b);
    const allFiveVoterSeats =
      voterSeats.length === 5 &&
      voterSeats[0] === 1 &&
      voterSeats[1] === 2 &&
      voterSeats[2] === 3 &&
      voterSeats[3] === 4 &&
      voterSeats[4] === 5;
    out.push({
      district: acc.district,
      normalizedName,
      family: acc.family,
      counties: [...acc.counties].sort((a, b) => a.localeCompare(b)),
      seatsByYear,
      voterSeats,
      allFiveVoterSeats,
    });
  }

  return out.sort((a, b) => a.district.localeCompare(b.district));
}

// --- Florida Commission on Ethics public filers JSON reader ---------------------------------

export type FlEthicsRawFiler = {
  readonly firstName?: string | null;
  readonly middleName?: string | null;
  readonly lastName?: string | null;
  readonly fullName?: string | null;
  readonly filerName?: string | null;
  readonly organizationName?: string | null;
  readonly agencyName?: string | null;
  readonly positionName?: string | null;
  readonly title?: string | null;
  readonly countyName?: string | null;
  readonly county?: string | null;
  readonly formYear?: number | string | null;
};

export type FlEthicsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly heldMixedBoards: number;
  readonly heldOverSeatCap: number;
  readonly skippedNonBoard: number;
  readonly unmatchedDistricts: number;
};

function extractRawItems(payload: unknown): readonly FlEthicsRawFiler[] {
  if (Array.isArray(payload)) return payload as readonly FlEthicsRawFiler[];
  if (typeof payload !== 'object' || payload === null) return [];
  const obj = payload as Record<string, unknown>;
  for (const key of ['data', 'items', 'results', 'filers', 'records']) {
    if (Array.isArray(obj[key])) return obj[key] as readonly FlEthicsRawFiler[];
  }
  return [];
}

function rawString(value: unknown): string {
  return typeof value === 'string' ? words(value) : '';
}

function buildFilerName(item: FlEthicsRawFiler): string {
  const full = rawString(item.fullName ?? item.filerName);
  if (full !== '') {
    // Handle "Last, First Middle" format returned by Ethics search endpoints.
    const comma = /^([^,]+),\s*(.+)$/u.exec(full);
    return comma !== null ? words(`${comma[2] ?? ''} ${comma[1] ?? ''}`) : full;
  }
  return words(
    [rawString(item.firstName), rawString(item.middleName), rawString(item.lastName)]
      .filter((p) => p !== '')
      .join(' '),
  );
}

/**
 * Parses Florida Commission on Ethics public filer search JSON for special districts and joins
 * each board to verified all-voter-seat districts. Only boards whose five seats are all voter-
 * elected and whose filer count does not exceed five are published; mixed landowner/voter boards
 * and over-cap boards are held. Personal contact properties in the JSON are never read.
 */
export function parseFlEthicsSpecialDistrictFilers(
  payload: unknown,
  verifiedDistricts: readonly FlMergedVoterDistrict[],
  options: {
    readonly formYear: number;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): FlEthicsParseResult {
  const byDistrict = new Map<string, FlMergedVoterDistrict>();
  for (const d of verifiedDistricts) {
    byDistrict.set(d.normalizedName, d);
  }

  const grouped = new Map<
    string,
    {
      readonly district: FlMergedVoterDistrict;
      readonly entries: {
        readonly name: string;
        readonly position: string;
        readonly county: string | null;
      }[];
    }
  >();

  let skippedNonBoard = 0;
  let unmatchedDistricts = 0;
  let heldMixedBoards = 0;
  const countedMixed = new Set<string>();

  for (const item of extractRawItems(payload)) {
    const position = rawString(item.positionName ?? item.title);
    if (!/\bboard\s+of\b/iu.test(position)) {
      skippedNonBoard += 1;
      continue;
    }

    const org = rawString(item.organizationName ?? item.agencyName);
    if (org === '') {
      unmatchedDistricts += 1;
      continue;
    }

    const normOrg = normalizeFlDistrictName(org);
    const verified = byDistrict.get(normOrg);
    if (verified === undefined) {
      unmatchedDistricts += 1;
      continue;
    }

    if (!verified.allFiveVoterSeats) {
      if (!countedMixed.has(normOrg)) {
        countedMixed.add(normOrg);
        heldMixedBoards += 1;
      }
      continue;
    }

    const name = buildFilerName(item);
    if (name === '') continue;

    const county = rawString(item.countyName ?? item.county) || verified.counties[0] || null;
    let bucket = grouped.get(normOrg);
    if (bucket === undefined) {
      bucket = { district: verified, entries: [] };
      grouped.set(normOrg, bucket);
    }
    // Deduplicate same person filing twice in one board within the same form year.
    const lowerName = name.toLowerCase();
    if (!bucket.entries.some((e) => e.name.toLowerCase() === lowerName)) {
      bucket.entries.push({ name, position, county });
    }
  }

  const rows: DirectoryRow[] = [];
  let heldOverSeatCap = 0;
  const asOf = `${String(options.formYear)}-12-31`;

  for (const { district, entries } of grouped.values()) {
    if (entries.length === 0) continue;
    if (entries.length > 5) {
      heldOverSeatCap += 1;
      continue;
    }
    const electionYears = Object.keys(district.seatsByYear)
      .map((y) => Number(y))
      .filter((y) => Number.isInteger(y))
      .sort((a, b) => a - b);

    for (const entry of entries) {
      const holder = holderName(entry.name);
      if (holder === null) continue;
      rows.push(
        directoryRow({
          directory: FL_ETHICS_DISTRICTS_KEY,
          unit: {
            state: 'FL',
            name: district.district,
            kind: 'special_district',
            county: entry.county,
          },
          officeTitle: entry.position,
          bodyName: entry.position,
          holder,
          selection: 'elected',
          bodySize: 5,
          electionYears,
          sourceUrl: options.sourceUrl,
          quote: `${district.district} | ${entry.position} | ${entry.name}`,
          readOn: options.readOn,
          asOf,
        }),
      );
    }
  }

  return {
    rows: cleanRows(rows).rows,
    heldMixedBoards,
    heldOverSeatCap,
    skippedNonBoard,
    unmatchedDistricts,
  };
}
