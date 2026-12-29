// Alabama verified seats, term lengths, election cycles, and certified winner seating rules.
//
// Loads `data/al-seats-and-cycles.csv` (county commissions, county school boards, elected
// superintendents, circuit judge places, district judge places, district attorneys, coroners,
// and tax/license offices), expands whole-board multi-seat rows (Chilton commission, Chilton
// school board, Calhoun school board), and enforces Alabama statutory guards:
// - Barbour, Bullock, and Perry county commissions and the Morgan County Commission Chair serve
//   six-year terms (never four-year).
// - Butler, Clarke, Cullman, Montgomery, and Winston county school boards serve four-year terms
//   (all other county school boards serve six-year terms under Ala. Code § 16-8-2).
// - Vacancy elections held out of turn keep the seat's existing regular cycle end year.
// - Alabama judges elected in November take office on the first Monday after the second Tuesday
//   in January next after their election (Ala. Code § 36-3-2; `2027-01-18` for November 2026)
//   and are never seated early. No contact information is ever stored for a judge.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { firstWeekdayOnOrAfter, novemberElectionDay } from '@citizenrun/rules';
import { dataDir } from '../../lib/paths.ts';

export type AlSeatFamily =
  | 'county commission'
  | 'county school board'
  | 'superintendent'
  | 'circuit judge'
  | 'district judge'
  | 'district attorney'
  | 'coroner'
  | 'revenue commissioner'
  | 'tax assessor'
  | 'tax collector'
  | 'license commissioner';

export type AlSeatCycleRow = {
  readonly family: AlSeatFamily;
  readonly countyOrCircuit: string;
  readonly seat: string;
  readonly votesSeen: readonly number[];
  readonly lastVote: number;
  readonly termYears: number;
  readonly termBasis: string;
  readonly nextVote: number;
  readonly winnerPrinted: boolean;
  readonly startRule: string;
  readonly isVacancyCycle: boolean;
};

export type AlCertifiedWinnerInput = {
  readonly family: AlSeatFamily;
  readonly countyOrCircuit: string;
  readonly seat: string;
  readonly electionDate: string;
  readonly winnerName: string;
  readonly party?: string | null;
  readonly votes?: number | null;
  readonly isVacancyVote?: boolean;
  readonly sourceUrl: string;
  /** Optional contact text on raw input; always rejected/stripped for judicial rows. */
  readonly contact?: string | null;
};

export type AlSchoolBookOverride = {
  readonly county: string;
  readonly seat: string;
  readonly holderName: string;
  readonly sourceUrl: string;
};

export type AlSeatedWinner = {
  readonly seatKey: string;
  readonly family: AlSeatFamily;
  readonly countyOrCircuit: string;
  readonly seat: string;
  readonly seatLabel: string;
  readonly holderName: string;
  readonly party: string | null;
  readonly votes: number | null;
  readonly electionDate: string;
  readonly lastVoteYear: number;
  readonly termYears: number;
  readonly nextVoteYear: number;
  readonly termStartDate: string | null;
  readonly termEndDate: string | null;
  readonly status: 'seated' | 'elect' | 'held_unknown_start';
  readonly takesOfficeOn: string | null;
  readonly source: 'certified_result' | 'school_book_override';
  readonly sourceUrl: string;
};

/** Counties whose county commission serves six-year terms (Ala. Secretary of State chart). */
export const AL_SIX_YEAR_COMMISSION_COUNTIES: ReadonlySet<string> = new Set([
  'BARBOUR',
  'BULLOCK',
  'PERRY',
]);

/** County school boards verified on ballots as serving four-year terms rather than six-year. */
export const AL_FOUR_YEAR_SCHOOL_BOARDS: ReadonlySet<string> = new Set([
  'BUTLER',
  'CLARKE',
  'CULLMAN',
  'MONTGOMERY',
  'WINSTON',
]);

/** Statutory term-start date for Alabama judges elected on 2026-11-03 (Ala. Code § 36-3-2). */
export const AL_JUDICIAL_TERM_START_2026 = '2027-01-18';

const WHOLE_BOARD_EXPANSIONS: ReadonlyMap<string, number> = new Map([
  ['county commission|CHILTON|all', 7],
  ['county school board|CHILTON|all', 7],
  ['county school board|CALHOUN|all', 7],
]);

const VALID_FAMILIES: ReadonlySet<string> = new Set<AlSeatFamily>([
  'county commission',
  'county school board',
  'superintendent',
  'circuit judge',
  'district judge',
  'district attorney',
  'coroner',
  'revenue commissioner',
  'tax assessor',
  'tax collector',
  'license commissioner',
]);

const JUDICIAL_FAMILIES: ReadonlySet<AlSeatFamily> = new Set(['circuit judge', 'district judge']);

const CONTACT_RE =
  /(?:\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|\bP\.?\s*O\.?\s*Box\s+\d+\b)/iu;

let cachedRows: Promise<readonly AlSeatCycleRow[]> | null = null;
let cachedSyncMap: ReadonlyMap<string, AlSeatCycleRow> | null = null;

function normalizePlaceKey(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/\bCOUNTY\b/gu, '')
    .replace(/[^A-Z0-9]+/gu, '')
    .trim();
}

function normalizeSeatToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^place\s*(?:no\.?\s*)?/iu, '')
    .replace(/^district\s*(?:no\.?\s*)?/iu, '')
    .replace(/\s+/gu, ' ');
}

export function alSeatLookupKey(
  family: AlSeatFamily,
  countyOrCircuit: string,
  seat: string,
): string {
  return `${family}|${normalizePlaceKey(countyOrCircuit)}|${normalizeSeatToken(seat)}`;
}

/** Statutory/verified term length for an Alabama county commission seat (6 for Barbour/Bullock/Perry and Morgan chair; 4 otherwise). */
export function alCommissionTermYears(county: string, seat: string): 4 | 6 {
  const normCounty = normalizePlaceKey(county);
  if (AL_SIX_YEAR_COMMISSION_COUNTIES.has(normCounty)) {
    return 6;
  }
  if (normCounty === 'MORGAN' && normalizeSeatToken(seat) === 'chair') {
    return 6;
  }
  return 4;
}

/** Statutory/verified term length for an Alabama county school board seat (4 for the five verified counties; 6 otherwise). */
export function alSchoolBoardTermYears(county: string): 4 | 6 {
  return AL_FOUR_YEAR_SCHOOL_BOARDS.has(normalizePlaceKey(county)) ? 4 : 6;
}

/**
 * Computes the statutory term-start date for an Alabama judicial office elected in `electionYear`:
 * the first Monday after the second Tuesday in January next after the election (Ala. Code § 36-3-2).
 * For 2026 (`2026-11-03`), returns `2027-01-18`.
 */
export function alJudicialTermStart(electionYear: number): string {
  // First Monday on or after January 14 is always the Monday after the second Tuesday in January.
  const nextYear = electionYear + 1;
  return firstWeekdayOnOrAfter(`${String(nextYear)}-01-14`, 1);
}

/**
 * Computes the second Wednesday after the November general election (Ala. Code § 11-3-1(d)) for
 * Alabama county commissions (`2026-11-11` for 2026).
 */
export function alCommissionTermStart(electionYear: number): string {
  const electionDay = novemberElectionDay(electionYear);
  const dt = new Date(`${electionDay}T00:00:00Z`);
  // Election day is Tuesday; +1 day is the first Wednesday, +8 days is the second Wednesday.
  dt.setUTCDate(dt.getUTCDate() + 8);
  return dt.toISOString().slice(0, 10);
}

/**
 * Statutory term-start date for an Alabama seat family elected in `electionYear`, or `null` when
 * Alabama statute sets no fixed start day (e.g. county school boards under Ala. Code § 16-8-2).
 */
export function alTermStartDate(family: AlSeatFamily, electionYear: number): string | null {
  switch (family) {
    case 'circuit judge':
    case 'district judge':
    case 'district attorney':
    case 'coroner':
      return alJudicialTermStart(electionYear);
    case 'county commission':
      return alCommissionTermStart(electionYear);
    case 'superintendent':
      return `${String(electionYear + 1)}-01-01`;
    case 'revenue commissioner':
    case 'tax assessor':
    case 'tax collector':
      return `${String(electionYear + 1)}-10-01`;
    case 'county school board':
    case 'license commissioner':
      return null;
  }
}

/**
 * Resolves the next regular election year for a seat given a cycle row and an election year,
 * preserving the existing cycle when the vote fills a mid-term vacancy out of turn.
 */
export function resolveAlNextRegularVote(
  row: Pick<AlSeatCycleRow, 'lastVote' | 'termYears' | 'nextVote' | 'isVacancyCycle'>,
  electionYear: number,
  isVacancyVote = false,
): number {
  const regularAnchor = row.nextVote;
  if (isVacancyVote) {
    // Vacancy votes keep the existing regular term end on the seat's established cycle.
    let target = regularAnchor;
    while (target <= electionYear) {
      target += row.termYears;
    }
    return target;
  }
  const remainder =
    (((electionYear - regularAnchor) % row.termYears) + row.termYears) % row.termYears;
  if (remainder !== 0) {
    // Out-of-turn vote: treat as a vacancy vote and keep the established regular cycle end.
    let target = regularAnchor;
    while (target <= electionYear) {
      target += row.termYears;
    }
    return target;
  }
  return electionYear + row.termYears;
}

/**
 * Parses `data/al-seats-and-cycles.csv`, expanding whole-board `all` rows (Chilton commission,
 * Chilton school board, Calhoun school board) into individual seat rows and validating all
 * term-length invariants.
 */
export function parseAlSeatsAndCyclesCsv(text: string): readonly AlSeatCycleRow[] {
  const rawRecords = parseCsv(text, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const rows: AlSeatCycleRow[] = [];
  for (const rec of rawRecords) {
    const familyRaw = (rec['family'] ?? '').trim();
    if (!VALID_FAMILIES.has(familyRaw)) {
      throw new Error(`al-seats-and-cycles: unknown family "${familyRaw}"`);
    }
    const family = familyRaw as AlSeatFamily;
    const countyOrCircuit = (rec['county_or_circuit'] ?? '').trim();
    const seatRaw = (rec['seat'] ?? '').trim();
    const votesSeen = (rec['votes_seen'] ?? '')
      .split('/')
      .map((part) => Number(part.trim()))
      .filter((year) => Number.isInteger(year) && year >= 1990 && year <= 2100);
    const lastVote = Number(rec['last_vote']);
    const parsedTermYears = Number(rec['term_years']);
    const nextVote = Number(rec['next_vote']);
    const termBasis = (rec['term_basis'] ?? '').trim();
    const winnerPrinted = (rec['winner_printed'] ?? '').trim().toLowerCase() === 'yes';
    const startRule = (rec['start_rule'] ?? '').trim();

    if (
      countyOrCircuit === '' ||
      !Number.isInteger(lastVote) ||
      !Number.isInteger(parsedTermYears) ||
      !Number.isInteger(nextVote)
    ) {
      throw new Error(
        `al-seats-and-cycles: malformed row for ${family} ${countyOrCircuit} ${seatRaw}`,
      );
    }

    // Enforce verified Alabama statutory/ballot term-length guards.
    let termYears = parsedTermYears;
    if (family === 'county commission') {
      termYears = alCommissionTermYears(countyOrCircuit, seatRaw);
    } else if (family === 'county school board') {
      termYears = alSchoolBoardTermYears(countyOrCircuit);
    }

    const isVacancyCycle = /vacancy/iu.test(termBasis);
    const expansionKey = `${family}|${normalizePlaceKey(countyOrCircuit)}|${seatRaw.toLowerCase()}`;
    const expandCount = WHOLE_BOARD_EXPANSIONS.get(expansionKey);

    if (expandCount !== undefined) {
      for (let i = 1; i <= expandCount; i += 1) {
        rows.push({
          family,
          countyOrCircuit,
          seat: String(i),
          votesSeen,
          lastVote,
          termYears,
          termBasis,
          nextVote,
          winnerPrinted,
          startRule,
          isVacancyCycle,
        });
      }
      continue;
    }

    rows.push({
      family,
      countyOrCircuit,
      seat: seatRaw,
      votesSeen,
      lastVote,
      termYears,
      termBasis,
      nextVote,
      winnerPrinted,
      startRule,
      isVacancyCycle,
    });
  }

  return rows;
}

/** Loads and caches the expanded Alabama seats-and-cycles table from `data/al-seats-and-cycles.csv`. */
export function loadAlSeatsAndCycles(dir: string = dataDir()): Promise<readonly AlSeatCycleRow[]> {
  if (dir === dataDir() && cachedRows !== null) {
    return cachedRows;
  }
  const promise = readFile(join(dir, 'al-seats-and-cycles.csv'), 'utf8').then((text) =>
    parseAlSeatsAndCyclesCsv(text),
  );
  if (dir === dataDir()) {
    cachedRows = promise;
  }
  return promise;
}

function loadAlSeatsAndCyclesSyncMap(dir: string = dataDir()): ReadonlyMap<string, AlSeatCycleRow> {
  if (dir === dataDir() && cachedSyncMap !== null) {
    return cachedSyncMap;
  }
  const text = readFileSync(join(dir, 'al-seats-and-cycles.csv'), 'utf8');
  const rows = parseAlSeatsAndCyclesCsv(text);
  const byKey = new Map<string, AlSeatCycleRow>();
  for (const row of rows) {
    byKey.set(alSeatLookupKey(row.family, row.countyOrCircuit, row.seat), row);
  }
  if (dir === dataDir()) {
    cachedSyncMap = byKey;
  }
  return byKey;
}

function formatSeatLabel(family: AlSeatFamily, seat: string): string {
  const cleaned = seat.trim();
  if (cleaned === '') return 'At Large';
  if (JUDICIAL_FAMILIES.has(family)) {
    return /^\d+$/u.test(cleaned) ? `Place ${cleaned}` : cleaned;
  }
  if (/^chair$/iu.test(cleaned)) return 'Chair';
  if (/^at[- ]large$/iu.test(cleaned)) return 'At Large';
  if (/^\d+$/u.test(cleaned)) return `District ${cleaned}`;
  return cleaned;
}

function isContactFreeJudgeName(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed === '') return false;
  if (looksPersonal(trimmed) || CONTACT_RE.test(trimmed)) return false;
  return true;
}

/**
 * Seats the last certified regular-election winner for each Alabama seat using the verified
 * `seats-and-cycles` rules, enforcing:
 * - Barbour/Bullock/Perry & Morgan chair 6-year commission terms
 * - Butler/Clarke/Cullman/Montgomery/Winston 4-year school board terms
 * - Vacancy election cycle preservation (keeping the prior regular term end)
 * - Judicial term-start hold until `2027-01-18` for November 2026 winners
 * - School board 2026 hold when a new member won in November 2026 (no statutory start day)
 * - Optional school-book override when a seat was not voted in 2026 and the book names a newer holder
 * - Zero contact PII stored for judges
 */
export function seatAlCertifiedWinners(input: {
  readonly cycles: readonly AlSeatCycleRow[];
  readonly winners: readonly AlCertifiedWinnerInput[];
  readonly today: string;
  readonly schoolBookOverrides?: readonly AlSchoolBookOverride[];
  readonly priorSchoolHolders?: ReadonlyMap<string, string>;
}): readonly AlSeatedWinner[] {
  const cycleByKey = new Map<string, AlSeatCycleRow>();
  for (const row of input.cycles) {
    cycleByKey.set(alSeatLookupKey(row.family, row.countyOrCircuit, row.seat), row);
  }

  const schoolBookByKey = new Map<string, AlSchoolBookOverride>();
  for (const override of input.schoolBookOverrides ?? []) {
    schoolBookByKey.set(
      alSeatLookupKey('county school board', override.county, override.seat),
      override,
    );
  }

  // Group certified winners per seat key and pick the newest election date <= today.
  const winnersBySeat = new Map<string, AlCertifiedWinnerInput[]>();
  for (const w of input.winners) {
    if (w.electionDate > input.today) continue;
    const key = alSeatLookupKey(w.family, w.countyOrCircuit, w.seat);
    const list = winnersBySeat.get(key) ?? [];
    list.push(w);
    winnersBySeat.set(key, list);
  }

  const seated: AlSeatedWinner[] = [];
  for (const [seatKey, list] of winnersBySeat.entries()) {
    const cycle = cycleByKey.get(seatKey);
    if (cycle === undefined) continue;

    const sorted = [...list].sort((a, b) =>
      a.electionDate !== b.electionDate ? (a.electionDate < b.electionDate ? 1 : -1) : 0,
    );
    const latest = sorted[0];
    if (latest === undefined) continue;

    // Never store any contact information for a judge.
    if (JUDICIAL_FAMILIES.has(cycle.family)) {
      if (!isContactFreeJudgeName(latest.winnerName)) continue;
    }

    const electionYear = Number(latest.electionDate.slice(0, 4));
    if (!Number.isInteger(electionYear)) continue;

    const nextVoteYear = resolveAlNextRegularVote(
      cycle,
      electionYear,
      latest.isVacancyVote === true,
    );
    const termStartDate = alTermStartDate(cycle.family, electionYear);
    const termEndDate = alTermStartDate(cycle.family, nextVoteYear);

    // Check school book override for seats not voted in 2026.
    const schoolOverride =
      cycle.family === 'county school board' && electionYear < 2026
        ? schoolBookByKey.get(seatKey)
        : undefined;

    if (
      schoolOverride !== undefined &&
      schoolOverride.holderName.trim().toLowerCase() !== latest.winnerName.trim().toLowerCase()
    ) {
      seated.push({
        seatKey,
        family: cycle.family,
        countyOrCircuit: cycle.countyOrCircuit,
        seat: cycle.seat,
        seatLabel: formatSeatLabel(cycle.family, cycle.seat),
        holderName: schoolOverride.holderName.trim(),
        party: null,
        votes: null,
        electionDate: latest.electionDate,
        lastVoteYear: electionYear,
        termYears: cycle.termYears,
        nextVoteYear,
        termStartDate,
        termEndDate,
        status: 'seated',
        takesOfficeOn: null,
        source: 'school_book_override',
        sourceUrl: schoolOverride.sourceUrl,
      });
      continue;
    }

    let status: AlSeatedWinner['status'] = 'seated';
    let takesOfficeOn: string | null = null;

    if (termStartDate !== null && input.today < termStartDate) {
      status = 'elect';
      takesOfficeOn = termStartDate;
    } else if (cycle.family === 'county school board' && electionYear === 2026) {
      // Ala. Code § 16-8-2 states no start day: hold newly elected November 2026 school board
      // members until the board confirms their seating date, while keeping re-elected incumbents.
      const priorHolder = input.priorSchoolHolders?.get(seatKey);
      const isReelected =
        priorHolder !== undefined &&
        priorHolder.trim().toLowerCase() === latest.winnerName.trim().toLowerCase();
      if (!isReelected) {
        status = 'held_unknown_start';
      }
    }

    seated.push({
      seatKey,
      family: cycle.family,
      countyOrCircuit: cycle.countyOrCircuit,
      seat: cycle.seat,
      seatLabel: formatSeatLabel(cycle.family, cycle.seat),
      holderName: latest.winnerName.trim(),
      party: latest.party ?? null,
      votes: latest.votes ?? null,
      electionDate: latest.electionDate,
      lastVoteYear: electionYear,
      termYears: cycle.termYears,
      nextVoteYear,
      termStartDate,
      termEndDate,
      status,
      takesOfficeOn,
      source: 'certified_result',
      sourceUrl: latest.sourceUrl,
    });
  }

  return seated.sort((a, b) => (a.seatKey < b.seatKey ? -1 : a.seatKey > b.seatKey ? 1 : 0));
}

/**
 * Resolves the verified Alabama seats-and-cycles entry for an expanded Alabama office, matching
 * county commissions, county school boards, superintendents, circuit/district judges, district
 * attorneys, coroners, and tax/revenue/license offices by family, county/circuit, and seat token.
 */
export function alSeatCycleForOffice(
  office: {
    readonly state?: string;
    readonly officeTypeId: string;
    readonly title?: string | null;
    readonly slug?: string | null;
    readonly districtKey?: string | null;
  },
  cyclesByKey?: ReadonlyMap<string, AlSeatCycleRow>,
  dir: string = dataDir(),
): AlSeatCycleRow | null {
  if (office.state !== undefined && office.state !== 'AL') {
    return null;
  }
  const title = (office.title ?? '').trim();
  const slug = (office.slug ?? '').trim();
  if (title === '' && slug === '') return null;

  const lookup = cyclesByKey ?? loadAlSeatsAndCyclesSyncMap(dir);

  const extractSeat = (): string => {
    if (/\b(?:chair|chairman|president)\b/iu.test(`${title} ${slug}`)) return 'chair';
    if (/\bat[- ]large\b/iu.test(`${title} ${slug}`)) return 'at large';
    const seatMatch =
      /\b(?:district|place|seat)\s*(?:no\.?\s*)?(\d+[a-z]?)\b/iu.exec(title) ??
      /-(?:district|place|seat)-(\d+[a-z]?)(?:$|-)/iu.exec(slug);
    return seatMatch?.[1] ?? '';
  };

  const extractCounty = (): string | null => {
    const titleMatch =
      /^([A-Za-z .'-]+?)\s+County\b/iu.exec(title) ??
      /\bof\s+([A-Za-z .'-]+?)\s+County\b/iu.exec(title) ??
      /,\s*([A-Za-z .'-]+?)\s+County\b/iu.exec(title);
    if (titleMatch?.[1]) return titleMatch[1];
    const slugMatch = /^al-([a-z-]+?)-county-/iu.exec(slug);
    return slugMatch?.[1] ? slugMatch[1].replace(/-/gu, ' ') : null;
  };

  const extractCircuit = (): string | null => {
    const match =
      /\b(\d+)(?:st|nd|rd|th)?\s+Judicial\s+Circuit\b/iu.exec(title) ??
      /\bCircuit\s+(?:Court\s+)?(?:No\.?\s*)?(\d+)\b/iu.exec(title) ??
      /-(\d+)(?:st|nd|rd|th)-judicial-circuit\b/iu.exec(slug);
    return match?.[1] ?? null;
  };

  let family: AlSeatFamily | null = null;
  let countyOrCircuit: string | null = null;
  let seat = '';

  if (office.officeTypeId === 'county-commission') {
    family = 'county commission';
    countyOrCircuit = extractCounty();
    seat = extractSeat();
  } else if (office.officeTypeId === 'school-board') {
    family = 'county school board';
    countyOrCircuit = extractCounty();
    seat = extractSeat();
  } else if (office.officeTypeId === 'school-superintendent') {
    family = 'superintendent';
    countyOrCircuit = extractCounty();
  } else if (office.officeTypeId === 'trial-judge') {
    if (/\bCircuit\s+Judge\b|\bJudicial\s+Circuit\b/iu.test(`${title} ${slug}`)) {
      family = 'circuit judge';
      countyOrCircuit = extractCircuit();
      seat = extractSeat();
    } else if (/\bDistrict\s+(?:Court\s+)?Judge\b/iu.test(`${title} ${slug}`)) {
      family = 'district judge';
      countyOrCircuit = extractCounty();
      seat = extractSeat();
    }
  } else if (office.officeTypeId === 'district-attorney') {
    family = 'district attorney';
    countyOrCircuit = extractCircuit();
  } else if (office.officeTypeId === 'coroner') {
    family = 'coroner';
    countyOrCircuit = extractCounty();
  } else {
    const combined = `${title} ${slug}`;
    if (/\brevenue\s+commissioner\b/iu.test(combined)) {
      family = 'revenue commissioner';
      countyOrCircuit = extractCounty();
    } else if (/\btax\s+assessor\b/iu.test(combined)) {
      family = 'tax assessor';
      countyOrCircuit = extractCounty();
    } else if (/\btax\s+collector\b/iu.test(combined)) {
      family = 'tax collector';
      countyOrCircuit = extractCounty();
    } else if (/\blicense\s+commissioner\b/iu.test(combined)) {
      family = 'license commissioner';
      countyOrCircuit = extractCounty();
    }
  }

  if (family === null || countyOrCircuit === null) return null;
  return lookup.get(alSeatLookupKey(family, countyOrCircuit, seat)) ?? null;
}

/**
 * Resolves the next regular general election date for an Alabama seat from `data/al-seats-and-cycles.csv`
 * using the vacancy/unexpired-term rule (`resolveAlNextRegularVote`), returning `null` when the seat
 * is not in the Alabama table. When an election occurred out of turn to fill a mid-term vacancy, the
 * returned date caps the derived term end to the seat's established regular cycle end instead of
 * granting a full new term.
 */
export function alSeatNextRegularElectionDate(
  office: {
    readonly state?: string;
    readonly officeTypeId: string;
    readonly title?: string | null;
    readonly slug?: string | null;
    readonly districtKey?: string | null;
  },
  electionYear: number,
  isVacancyVote = false,
  cyclesByKey?: ReadonlyMap<string, AlSeatCycleRow>,
  dir: string = dataDir(),
): string | null {
  if (!Number.isInteger(electionYear)) return null;
  const cycle = alSeatCycleForOffice(office, cyclesByKey, dir);
  if (cycle === null) return null;
  const nextVoteYear = resolveAlNextRegularVote(cycle, electionYear, isVacancyVote);
  if (nextVoteYear <= electionYear) return null;
  return novemberElectionDay(nextVoteYear);
}

/**
 * Resolves verified Alabama term years for Stage 10a (`deriveHolders`) when an office lacks a
 * template-level `term_years` or carries a county-specific statutory override:
 * - County commissions: 6 years in Barbour, Bullock, Perry, and Morgan County Chair; 4 otherwise.
 * - County school boards: 4 years in Butler, Clarke, Cullman, Montgomery, and Winston; 6 otherwise.
 */
export function alSeatTermYearsForOffice(
  office: {
    readonly state?: string;
    readonly officeTypeId: string;
    readonly title?: string | null;
    readonly slug?: string | null;
  },
  fallbackTermYears: number | null,
): number | null {
  if (office.state !== undefined && office.state !== 'AL') {
    return fallbackTermYears;
  }
  const title = (office.title ?? '').trim();
  const slug = (office.slug ?? '').trim();

  if (office.officeTypeId === 'county-commission') {
    const countyMatch = /^([A-Za-z .'-]+?)\s+County\b/iu.exec(title);
    const county = countyMatch?.[1];
    if (county !== undefined) {
      const isChair = /\b(?:chair|chairman|president)\b/iu.test(`${title} ${slug}`);
      return alCommissionTermYears(county, isChair ? 'chair' : '');
    }
  }

  if (office.officeTypeId === 'school-board') {
    const countyMatch = /^([A-Za-z .'-]+?)\s+County\b/iu.exec(title);
    const county = countyMatch?.[1];
    if (county !== undefined) {
      return alSchoolBoardTermYears(county);
    }
  }

  return fallbackTermYears;
}
