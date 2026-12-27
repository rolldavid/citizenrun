// Minnesota city mayor and council verified term-length loader and derivation rules.
//
// Loads `data/mn-city-terms.csv` (712 city councils and 706 mayors across Minnesota cities)
// and implements the ballot-verified term-length rules under Minn. Stat. § 412.02:
// - Mayor voted in 2022, 2024, and 2026 -> 2-year term.
// - Mayor voted in 2022 and 2026 only -> 4-year term.
// - City council -> 4-year term when `seats(2024) + seats(2026) === bodySize`; returns `null`
//   when the two ballots do not add up to the board size.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { dataDir } from '../../lib/paths.ts';

export type MnCityOfficeType = 'mayor' | 'city-council';

export type MnCityTermRow = {
  readonly officeSlug: string;
  readonly placeCode: string;
  readonly city: string;
  readonly officeType: MnCityOfficeType;
  readonly termYears: 2 | 4;
  readonly contestsSeen: string;
};

let cachedBySlug: ReadonlyMap<string, MnCityTermRow> | null = null;
let cachedByPlaceAndType: ReadonlyMap<string, MnCityTermRow> | null = null;

/**
 * Derives a Minnesota city mayor's term length from the regular even-year ballots where the office
 * appeared:
 * - Present in 2022, 2024, and 2026 -> 2-year term.
 * - Present in 2022 and 2026 (and absent in 2024) -> 4-year term.
 * - Otherwise `null` (insufficient or conflicting ballot evidence).
 */
export function deriveMnMayorTermYears(electionYears: readonly number[]): 2 | 4 | null {
  const years = new Set(electionYears.filter((y) => Number.isInteger(y)));
  const has2022 = years.has(2022);
  const has2024 = years.has(2024);
  const has2026 = years.has(2026);
  if (has2022 && has2024 && has2026) return 2;
  if (has2022 && !has2024 && has2026) return 4;
  return null;
}

/**
 * Derives a Minnesota city council's term length using the two-ballot add-up test:
 * returns `4` when the regular seats elected in 2024 plus the regular seats elected in 2026 equal
 * the council's total seat count (`bodySize`), and `null` when they do not add up.
 */
export function deriveMnCouncilTermYears(
  seats2024: number,
  seats2026: number,
  bodySize: number,
): 4 | null {
  if (
    !Number.isInteger(seats2024) ||
    !Number.isInteger(seats2026) ||
    !Number.isInteger(bodySize) ||
    seats2024 < 0 ||
    seats2026 < 0 ||
    bodySize < 1
  ) {
    return null;
  }
  return seats2024 + seats2026 === bodySize ? 4 : null;
}

/** Parses `data/mn-city-terms.csv` into validated term-length rows. */
export function parseMnCityTermsCsv(text: string): readonly MnCityTermRow[] {
  const records = parseCsv(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const rows: MnCityTermRow[] = [];
  for (const rec of records) {
    const officeSlug = (rec['office_slug'] ?? '').trim();
    const placeCode = (rec['place_code'] ?? '').trim();
    const city = (rec['city'] ?? '').trim();
    const officeTypeRaw = (rec['office_type'] ?? '').trim();
    const termYearsNum = Number(rec['term_years']);
    const contestsSeen = (rec['contests_seen'] ?? '').trim();

    if (
      officeSlug === '' ||
      placeCode === '' ||
      city === '' ||
      (officeTypeRaw !== 'mayor' && officeTypeRaw !== 'city-council') ||
      (termYearsNum !== 2 && termYearsNum !== 4)
    ) {
      throw new Error(`mn-city-terms: malformed row for ${officeSlug || city}`);
    }

    rows.push({
      officeSlug,
      placeCode,
      city,
      officeType: officeTypeRaw,
      termYears: termYearsNum,
      contestsSeen,
    });
  }

  return rows;
}

function ensureLoaded(dir: string = dataDir()): {
  readonly bySlug: ReadonlyMap<string, MnCityTermRow>;
  readonly byPlaceAndType: ReadonlyMap<string, MnCityTermRow>;
} {
  if (dir === dataDir() && cachedBySlug !== null && cachedByPlaceAndType !== null) {
    return { bySlug: cachedBySlug, byPlaceAndType: cachedByPlaceAndType };
  }
  const text = readFileSync(join(dir, 'mn-city-terms.csv'), 'utf8');
  const rows = parseMnCityTermsCsv(text);
  const bySlug = new Map<string, MnCityTermRow>();
  const byPlaceAndType = new Map<string, MnCityTermRow>();
  for (const row of rows) {
    bySlug.set(row.officeSlug, row);
    byPlaceAndType.set(`${row.placeCode}|${row.officeType}`, row);
  }
  if (dir === dataDir()) {
    cachedBySlug = bySlug;
    cachedByPlaceAndType = byPlaceAndType;
  }
  return { bySlug, byPlaceAndType };
}

/** Loads all verified Minnesota city term rows from `data/mn-city-terms.csv`. */
export function loadMnCityTerms(dir: string = dataDir()): readonly MnCityTermRow[] {
  return [...ensureLoaded(dir).bySlug.values()];
}

/**
 * Looks up the verified Minnesota city mayor or council term years for an office when its
 * template does not already carry a fixed statutory/charter term length.
 * Matches by exact `slug` first, then by TIGER place code (`tiger:place:27<5-digit>` or
 * `ward:27<5-digit>:...`) + `officeTypeId`.
 */
export function mnCityTermYearsForOffice(
  office: {
    readonly state?: string;
    readonly slug?: string | null;
    readonly districtKey?: string | null;
    readonly officeTypeId: string;
  },
  fallbackTermYears: number | null,
  dir: string = dataDir(),
): number | null {
  if (fallbackTermYears !== null) return fallbackTermYears;
  if (office.state !== undefined && office.state !== 'MN') return null;
  if (office.officeTypeId !== 'mayor' && office.officeTypeId !== 'city-council') {
    return null;
  }

  const { bySlug, byPlaceAndType } = ensureLoaded(dir);
  if (office.slug) {
    const direct = bySlug.get(office.slug);
    if (direct !== undefined) return direct.termYears;
  }

  if (office.districtKey) {
    const placeMatch = /^(?:tiger:place|ward):27(\d{5})(?:$|:)/u.exec(office.districtKey);
    const placeCode = placeMatch?.[1];
    if (placeCode !== undefined) {
      const byPlace = byPlaceAndType.get(`${placeCode}|${office.officeTypeId}`);
      if (byPlace !== undefined) return byPlace.termYears;
    }
  }

  return null;
}
