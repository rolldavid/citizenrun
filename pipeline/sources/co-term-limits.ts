// Colorado General Assembly term-limit publication parser and assembly-edition guards.
// Reads extracted text rows from the Senate and House term-limit PDFs published on
// `content.leg.colorado.gov`, enforcing:
//   1. Stale-assembly rejection: files for an earlier General Assembly are ignored once a new
//      General Assembly convenes until the state publishes the replacement edition.
//   2. Vacancy star handling: a star (`*`) marking an empty seat is never parsed as a member
//      name, and a star marking a vacancy appointment flags partial-term evaluation under the
//      half-or-more constitutional rule (Colo. Const. art. V, sec. 3(2)).
import type { SessionStartEntry } from '../lib/data-files-term-limits.ts';

export const CO_SENATE_TERM_LIMITS_URL =
  'https://content.leg.colorado.gov/publications/senate-term-limits';
export const CO_HOUSE_TERM_LIMITS_URL =
  'https://content.leg.colorado.gov/publications/house-term-limits';

export const CO_LEGISLATURE_TERM_LIMIT_CITATION = 'Colo. Const. art. V, sec. 3(2)';
export const CO_EXECUTIVE_TERM_LIMIT_CITATION = 'Colo. Const. art. IV, sec. 1(2)';

/** Verified Colorado General Assembly convening dates (election year -> sworn-in start day). */
export const CO_DEFAULT_SESSION_STARTS: readonly SessionStartEntry[] = Object.freeze([
  {
    assembly: 72,
    election_year: 2018,
    sworn_in: '2019-01-04',
    source_url: CO_SENATE_TERM_LIMITS_URL,
  },
  {
    assembly: 73,
    election_year: 2020,
    sworn_in: '2021-01-13',
    source_url: CO_SENATE_TERM_LIMITS_URL,
  },
  {
    assembly: 74,
    election_year: 2022,
    sworn_in: '2023-01-09',
    source_url: CO_SENATE_TERM_LIMITS_URL,
  },
  {
    assembly: 75,
    election_year: 2024,
    sworn_in: '2025-01-08',
    source_url: CO_SENATE_TERM_LIMITS_URL,
  },
  {
    assembly: 76,
    election_year: 2026,
    sworn_in: '2027-01-11',
    source_url: 'https://leg.colorado.gov/bills/hjr26-1031',
  },
]);

export type ColoradoChamber = 'upper' | 'lower';

/** One district row parsed from the Colorado Senate or House term-limits table. */
export type ColoradoTermLimitRow = {
  readonly chamber: ColoradoChamber;
  /** District number as written (`1`..`35` for Senate, `1`..`65` for House). */
  readonly district: string;
  /**
   * Member name stripped of trailing/leading stars, held in memory for matching against Open
   * States only; null when the row marks a vacant seat.
   */
  readonly memberName: string | null;
  /** ISO date sworn into the chamber (`YYYY-MM-DD`), or null when vacant/unparseable. */
  readonly swornIn: string | null;
  /** Four-digit calendar year the member reaches the constitutional term limit, or null. */
  readonly termLimitYear: number | null;
  /** Four-digit next regular election year of the district (Senate file), or null. */
  readonly nextElectionYear: number | null;
  /** True when the row marks an empty seat (`Vacant`, `Vacant*`, or `*` with no member). */
  readonly vacant: boolean;
  /**
   * True when a seated member's row carries a star (`*`) noting a vacancy appointment or
   * partial term (which counts toward the consecutive limit only if at least half a term).
   */
  readonly vacancyFill: boolean;
  readonly sourceUrl: string;
};

/** Parsed Colorado term-limits publication for one or both chambers of an assembly. */
export type ColoradoTermLimitsData = {
  /** General Assembly number read from the publication header (e.g. `75`, `76`), or null. */
  readonly assembly: number | null;
  readonly rows: readonly ColoradoTermLimitRow[];
};

const MAX_DISTRICT: Readonly<Record<ColoradoChamber, number>> = {
  upper: 35,
  lower: 65,
};

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const MS_PER_DAY = 86_400_000;

function validIsoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Parses `YYYY-MM-DD`, `M/D/YYYY`, `M/D/YY`, or `Month D, YYYY` (ignoring leading/trailing `*`). */
export function parseColoradoDate(raw: string): string | null {
  const cleaned = raw.replace(/^\*+|\*+$/g, '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(cleaned);
  if (iso !== null) {
    return validIsoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(cleaned);
  if (slash !== null) {
    const rawYear = Number(slash[3]);
    const year = rawYear < 100 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    return validIsoDate(year, Number(slash[1]), Number(slash[2]));
  }
  const named = /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(cleaned);
  if (named !== null) {
    const month = MONTHS[(named[1] ?? '').toLowerCase()];
    if (month === undefined) return null;
    return validIsoDate(Number(named[3]), Number(month), Number(named[2]));
  }
  return null;
}

/** Extracts the Colorado General Assembly number from header text (e.g. `75th General Assembly`). */
export function parseColoradoAssemblyNumber(text: string): number | null {
  const explicit = /\b(\d{2,3})(?:st|nd|rd|th)\s+General\s+Assembly\b/i.exec(text);
  if (explicit !== null) {
    return Number(explicit[1]);
  }
  const span = /\b(20\d{2})\s*[-–]\s*(20\d{2})\b/.exec(text);
  if (span !== null) {
    const startYear = Number(span[1]);
    const endYear = Number(span[2]);
    if (endYear === startYear + 1 && startYear >= 2019 && startYear % 2 === 1) {
      // 72nd General Assembly convened in 2019 (2019-2020).
      return 72 + Math.floor((startYear - 2019) / 2);
    }
  }
  return null;
}

/**
 * The active Colorado General Assembly number on `today` (`YYYY-MM-DD`), using the verified
 * session convening dates. Before `2027-01-11` returns `75`; on or after `2027-01-11` returns `76`.
 */
export function coloradoAssemblyOn(
  today: string,
  sessionStarts: readonly SessionStartEntry[] = CO_DEFAULT_SESSION_STARTS,
): number | null {
  const ordered = [...sessionStarts].sort((a, b) =>
    a.sworn_in < b.sworn_in ? -1 : a.sworn_in > b.sworn_in ? 1 : 0,
  );
  let active: number | null = null;
  for (const entry of ordered) {
    if (entry.sworn_in <= today) {
      active = entry.assembly;
    }
  }
  return active;
}

/**
 * True only when `doc.assembly` is known and matches (or is newer than) the General Assembly in
 * session on `today`. Prevents a previous General Assembly's term-limit PDF from being applied
 * to newly seated members before the state replaces the publication.
 */
export function isColoradoTermLimitsCurrent(
  doc: Pick<ColoradoTermLimitsData, 'assembly'>,
  today: string,
  sessionStarts: readonly SessionStartEntry[] = CO_DEFAULT_SESSION_STARTS,
): boolean {
  if (doc.assembly === null) return false;
  const active = coloradoAssemblyOn(today, sessionStarts);
  if (active === null) return false;
  return doc.assembly >= active;
}

/**
 * Evaluates Colorado's constitutional partial-term rule (Colo. Const. art. V, sec. 3(2)):
 * a vacancy fill counts as a full term toward the consecutive term limit only if the member
 * served at least one-half of the term (at least 2 years of a 4-year Senate term, or at least
 * 1 year of a 2-year House term). Returns null when either date is absent or invalid.
 */
export function evaluateColoradoHalfTerm(
  chamber: ColoradoChamber,
  swornIn: string | null,
  termEnd: string | null,
): boolean | null {
  if (swornIn === null || termEnd === null) return null;
  const startMs = Date.parse(`${swornIn}T00:00:00.000Z`);
  const endMs = Date.parse(`${termEnd}T00:00:00.000Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) {
    return null;
  }
  const servedDays = (endMs - startMs) / MS_PER_DAY;
  const halfTermDays = chamber === 'upper' ? 730 : 365;
  return servedDays >= halfTermDays;
}

const VACANT_TOKEN = /^(?:\*+|vacant\*?|\*+vacant\*?|vacancy\*?|\*+vacancy\*?|-+|—+)$/i;

function isVacantMemberCell(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === '') return true;
  return VACANT_TOKEN.test(trimmed);
}

function splitColumns(line: string): string[] {
  if (line.includes('\t')) {
    return line
      .split('\t')
      .map((cell) => cell.trim())
      .filter((cell) => cell !== '');
  }
  if (line.includes('|')) {
    return line
      .split('|')
      .map((cell) => cell.trim())
      .filter((cell) => cell !== '');
  }
  return line
    .trim()
    .split(/\s{2,}/)
    .map((cell) => cell.trim())
    .filter((cell) => cell !== '');
}

function parseYearToken(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = raw.replace(/^\*+|\*+$/g, '').trim();
  if (!/^(20\d{2})$/.test(cleaned)) return null;
  return Number(cleaned);
}

function parseDistrictToken(raw: string, chamber: ColoradoChamber): string | null {
  const cleaned = raw.replace(/^\*+|\*+$/g, '').trim();
  const match = /^(?:(?:SD|HD|District)\s*)?0*([1-9]\d?)$/i.exec(cleaned);
  if (match === null) return null;
  const num = Number(match[1]);
  if (num < 1 || num > MAX_DISTRICT[chamber]) return null;
  return String(num);
}

function normalizeMemberName(raw: string): string {
  return raw.replace(/\*/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Parses extracted table text from Colorado's official Senate or House term-limits PDF.
 * Handles both multi-space/tab/pipe separated columns in either `<District> <Name> ...` or
 * `<Name> <District> ...` column order.
 *
 * Rules enforced:
 * - A row whose member cell is `Vacant`, `Vacant*`, `*`, or blank with a star is emitted with
 *   `vacant: true`, `memberName: null`, `swornIn: null`, `termLimitYear: null`.
 * - A seated member whose name, sworn-in date, or limit year carries a star (`*`) is emitted
 *   with `vacancyFill: true` and the star stripped from `memberName`.
 */
export function parseColoradoTermLimitsTable(
  text: string,
  chamber: ColoradoChamber,
  sourceUrl: string = chamber === 'upper' ? CO_SENATE_TERM_LIMITS_URL : CO_HOUSE_TERM_LIMITS_URL,
): ColoradoTermLimitsData {
  const assembly = parseColoradoAssemblyNumber(text);
  const rows: ColoradoTermLimitRow[] = [];
  const seen = new Set<string>();

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '') continue;
    // Skip footnotes and column headers.
    if (/^\*\s+[A-Za-z]{3,}/.test(line) && !/\b(?:vacant|district)\b/i.test(line)) continue;
    if (/^(?:district|senator|representative|member)\b/i.test(line) && /term\s*limit/i.test(line)) {
      continue;
    }

    const cols = splitColumns(line);
    if (cols.length < 2) continue;

    // Locate district column: either column 0 (District, Member, ...) or column 1 (Member, District, ...).
    let district: string | null = null;
    let memberCell: string | null = null;
    let rest: string[] = [];

    const col0Dist = parseDistrictToken(cols[0] ?? '', chamber);
    const col1Dist = parseDistrictToken(cols[1] ?? '', chamber);

    if (col0Dist !== null) {
      district = col0Dist;
      memberCell = cols[1] ?? '';
      rest = cols.slice(2);
    } else if (col1Dist !== null) {
      district = col1Dist;
      memberCell = cols[0] ?? '';
      rest = cols.slice(2);
    } else {
      continue;
    }

    if (seen.has(district)) continue;

    const lineHasStar = line.includes('*');

    // Empty seat: explicit Vacant / Vacant* / lone `*` in member column.
    if (isVacantMemberCell(memberCell)) {
      // Only treat a row as a valid vacant seat when it explicitly says vacant/vacancy or carries a star.
      if (!/vacan/i.test(memberCell) && !memberCell.includes('*')) {
        continue;
      }
      let nextElectionYear: number | null = null;
      if (chamber === 'upper') {
        const years = rest
          .map((token) => parseYearToken(token))
          .filter((year): year is number => year !== null);
        if (years.length > 0) {
          nextElectionYear = years[years.length - 1] ?? null;
        }
      }
      seen.add(district);
      rows.push({
        chamber,
        district,
        memberName: null,
        swornIn: null,
        termLimitYear: null,
        nextElectionYear,
        vacant: true,
        vacancyFill: false,
        sourceUrl,
      });
      continue;
    }

    let swornIn: string | null = null;
    const years: number[] = [];
    for (const token of rest) {
      // Skip party markers (D, R, U) or lone stars.
      if (/^[DRU]$/i.test(token) || token === '*') continue;
      if (swornIn === null) {
        const parsedDate = parseColoradoDate(token);
        if (parsedDate !== null) {
          swornIn = parsedDate;
          continue;
        }
      }
      const year = parseYearToken(token);
      if (year !== null) {
        years.push(year);
      }
    }

    // Require at least a sworn-in date or a term-limit year so stray prose lines are never mistaken for rows.
    if (swornIn === null && years.length === 0) continue;

    const termLimitYear = years[0] ?? null;
    const nextElectionYear = chamber === 'upper' ? (years[1] ?? null) : null;
    const memberName = normalizeMemberName(memberCell);
    if (memberName === '') continue;

    seen.add(district);
    rows.push({
      chamber,
      district,
      memberName,
      swornIn,
      termLimitYear,
      nextElectionYear,
      vacant: false,
      vacancyFill: lineHasStar,
      sourceUrl,
    });
  }

  rows.sort((a, b) => Number(a.district) - Number(b.district));
  return { assembly, rows };
}
