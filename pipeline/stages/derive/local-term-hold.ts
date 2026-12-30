// How long a holder whose term end has passed is still named while no successor is read: one rule for
// the rows of a run and for those taken back from an older edition.

/** Days past a printed or statutory term end during which a local holder is kept with `termEndedOn`. */
export const LOCAL_TERM_END_HOLD_DAYS = 60;

/**
 * Lists whose ended terms are never held, by directory, with the address their rows are from. These
 * Arizona boards print the last day of each term, and who was elected in November sits from the next
 * day on (for the schools A.R.S. § 15-424(B)): the class of 2022 is over after 2026-12-31.
 */
export const NO_HOLD_PAST_TERM_END: Readonly<Record<string, string>> = Object.freeze({
  'az-maricopa-school-boards': 'https://schoolsup.org/governing-board-directory',
  'az-mohave-school-boards':
    'https://www.mohave.gov/departments/school-superintendent/documents/governing-board-members/',
  'az-lapaz-district-boards':
    'https://www.lapaz.gov/DocumentCenter/View/9352/SPECIAL-DIST-BOARD-MEMBERS--rev-9-2025',
  'il-cook-clerk-officials': 'https://www.cookcountyclerkil.gov/api/ElectedOfficial/GetOfficials',
  'az-unopposed-boards':
    'https://public.destinyhosted.com/agenda_publish.cfm?mt=ALL&id=92827&get_month=8&get_year=2026',
  'az-precinct-officers':
    'https://github.com/openelections/openelections-data-az/tree/master/2026/counties',
  'ks-ike-lab-county-officers': 'https://www.ike-lab.com/complete_elex_2024_gen_cotwp_list.html',
});

/** How many days a holder of this directory is kept past the end of the term. */
export function termEndHoldDays(directory: string): number {
  return Object.hasOwn(NO_HOLD_PAST_TERM_END, directory) ? 0 : LOCAL_TERM_END_HOLD_DAYS;
}

const addressOf = (url: string): string => {
  const { hostname, pathname } = new URL(url);
  return `${hostname.replace(/^www\./u, '')}${pathname.replace(/\/$/u, '')}`;
};
const NO_HOLD_ADDRESSES: ReadonlySet<string> = new Set(
  Object.values(NO_HOLD_PAST_TERM_END).map(addressOf),
);

/** The same (`termEndHoldDays`) for a written row, which keeps the address of its proof only. */
export function termEndHoldDaysOfSource(sourceUrl: string | null): number {
  return sourceUrl !== null &&
    URL.canParse(sourceUrl) &&
    NO_HOLD_ADDRESSES.has(addressOf(sourceUrl))
    ? 0
    : LOCAL_TERM_END_HOLD_DAYS;
}

export type LocalTermHoldResult =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

/**
 * Parses a slash-delimited or ISO term-end string into normalized written precision
 * (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`). Recognizes `MM/YYYY` (e.g. `11/2024` -> `2024-11`)
 * and `M/D/YYYY` (`12/11/2026` -> `2026-12-11`) in addition to ISO forms.
 */
export function normalizeTermEndWritten(termEnd: string): string | null {
  const trimmed = termEnd.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    const year = Number(trimmed.slice(0, 4));
    const month = Number(trimmed.slice(5, 7));
    const day = Number(trimmed.slice(8, 10));
    if (month < 1 || month > 12 || day < 1) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return day <= maxDay ? trimmed : null;
  }
  const isoYm = /^(\d{4})-(\d{2})$/u.exec(trimmed);
  if (isoYm !== null) {
    const month = Number(isoYm[2]);
    return month >= 1 && month <= 12 ? trimmed : null;
  }
  const slashMdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (slashMdy !== null) {
    const month = Number(slashMdy[1]);
    const day = Number(slashMdy[2]);
    const year = Number(slashMdy[3]);
    if (month < 1 || month > 12 || day < 1) return null;
    const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day > maxDay) return null;
    return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const slashMy = /^(\d{1,2})\/(\d{4})$/u.exec(trimmed);
  if (slashMy !== null) {
    const month = Number(slashMy[1]);
    const year = Number(slashMy[2]);
    if (month < 1 || month > 12) return null;
    return `${String(year)}-${String(month).padStart(2, '0')}`;
  }
  if (/^\d{4}$/u.test(trimmed)) return trimmed;
  return null;
}

export type BareYearTermContext = {
  readonly state?: string;
  readonly unitKind?: string | null;
  /** Optional explicit MM-DD last day configured for this list and body kind (e.g. `05-31`). */
  readonly termEndDay?: string | null;
};

/** Computes the Nth occurrence (1-indexed) of `weekday` (0=Sun..5=Fri..6=Sat) in `year`-`month` (1..12). */
function nthWeekdayOfMonthIso(year: number, month: number, weekday: number, nth: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function clampMonthDayIso(year: number, mmDd: string): string | null {
  const m = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/u.exec(mmDd.trim());
  if (m?.[1] === undefined || m[2] === undefined) return null;
  const month = Number(m[1]);
  const rawDay = Number(m[2]);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(rawDay, maxDay);
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves a bare 4-digit term-end year to its statutory last-day ISO date (`YYYY-MM-DD`) using an
 * explicit `MM-DD` override or the state and body-kind turnover rule. Returns null when no rule
 * applies so callers can preserve the bare year instead of assuming December 31.
 */
export function resolveBareYearTermEndIso(
  year: number,
  state?: string,
  unitKind?: string | null,
  termEndDay?: string | null,
): string | null {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  if (termEndDay !== undefined && termEndDay !== null && termEndDay !== '') {
    return clampMonthDayIso(year, termEndDay);
  }
  const st = state?.toUpperCase();
  if (!st) return null;
  const kind = unitKind ?? null;

  switch (st) {
    case 'CA':
      if (kind === 'school_district') return nthWeekdayOfMonthIso(year, 12, 5, 2);
      if (kind === 'special_district') return nthWeekdayOfMonthIso(year, 12, 5, 1);
      return nthWeekdayOfMonthIso(year, 12, 5, 2);
    case 'CO':
      if (kind === 'special_district') return `${String(year)}-05-31`;
      if (kind === 'school_district') return `${String(year)}-11-30`;
      return null;
    case 'TX':
      if (
        kind === 'city' ||
        kind === 'town' ||
        kind === 'village' ||
        kind === 'municipality' ||
        kind === 'school_district' ||
        kind === 'special_district'
      ) {
        return `${String(year)}-05-31`;
      }
      return null;
    case 'NJ':
      if (
        kind === 'city' ||
        kind === 'borough' ||
        kind === 'town' ||
        kind === 'township' ||
        kind === 'village' ||
        kind === 'municipality' ||
        kind === 'school_district'
      ) {
        return `${String(year)}-01-07`;
      }
      return null;
    case 'WI':
      if (
        kind === 'town' ||
        kind === 'village' ||
        kind === 'city' ||
        kind === 'municipality' ||
        kind === 'county'
      ) {
        return nthWeekdayOfMonthIso(year, 4, 2, 3);
      }
      return null;
    case 'MN':
      // Minnesota town general elections fall on the second Tuesday in March (Minn. Stat. 205.075);
      // city council/mayoral terms turn over on the first Monday in January (Minn. Stat. 412.02).
      if (kind === 'township' || kind === 'town') return nthWeekdayOfMonthIso(year, 3, 2, 2);
      if (kind === 'city') return nthWeekdayOfMonthIso(year, 1, 1, 1);
      return null;
    case 'MI':
      // Michigan township terms begin and end November 20 at noon (MCL 168.362).
      if (kind === 'township') return `${String(year)}-11-20`;
      return null;
    case 'IL':
      // Illinois township terms begin the third Monday in May (60 ILCS 1/50-15); municipal,
      // school, and special district terms follow the April consolidated election (first Monday in May).
      if (kind === 'township') return nthWeekdayOfMonthIso(year, 5, 1, 3);
      if (
        kind === 'city' ||
        kind === 'village' ||
        kind === 'town' ||
        kind === 'municipality' ||
        kind === 'school_district' ||
        kind === 'special_district'
      ) {
        return nthWeekdayOfMonthIso(year, 5, 1, 1);
      }
      return null;
    case 'NY':
      if (kind === 'school_district') return `${String(year)}-06-30`;
      if (kind === 'village') return nthWeekdayOfMonthIso(year, 4, 1, 1);
      if (kind === 'town' || kind === 'city' || kind === 'county') return `${String(year)}-12-31`;
      return null;
    case 'OR':
      if (kind === 'school_district' || kind === 'special_district') return `${String(year)}-06-30`;
      if (kind === 'city' || kind === 'town') return `${String(year)}-12-31`;
      return null;
    case 'MT':
      if (kind === 'school_district' || kind === 'special_district') return `${String(year)}-05-31`;
      if (kind === 'city' || kind === 'town') return `${String(year)}-12-31`;
      return null;
    case 'MA':
      // Massachusetts annual town meetings and town elections are held in February–June
      // (M.G.L. c. 39, § 9; c. 41, § 1), so a bare town term-end year closes by June 30;
      // city municipal terms run through the calendar year (M.G.L. c. 43).
      if (kind === 'town' || kind === 'township') return `${String(year)}-06-30`;
      if (kind === 'city') return `${String(year)}-12-31`;
      return null;
    case 'WA':
    case 'VA':
    case 'AZ':
    case 'GA':
    case 'ID':
    case 'SC':
    case 'WY':
      return `${String(year)}-12-31`;
    default:
      return null;
  }
}

export function normalizeTermEndIso(termEnd: string, context?: BareYearTermContext): string | null {
  const written = normalizeTermEndWritten(termEnd);
  if (written === null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(written)) return written;
  const ym = /^(\d{4})-(\d{2})$/u.exec(written);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }
    return null;
  }
  if (/^\d{4}$/u.test(written)) {
    if (context !== undefined) {
      const resolved = resolveBareYearTermEndIso(
        Number(written),
        context.state,
        context.unitKind,
        context.termEndDay,
      );
      if (resolved !== null) return resolved;
    }
    return `${written}-12-31`;
  }
  return null;
}

/**
 * Returns the ISO date exactly one year before `readOn` (clamping Feb 29 to Feb 28).
 * Readers must never drop a holder whose term ended within one year of `readOn`, so downstream
 * turnover-hold logic can retain recent outgoing terms during handover windows.
 */
export function readerTermEndFloor(readOn: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(readOn.trim());
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return readOn;
  const year = Number(m[1]) - 1;
  const month = Number(m[2]);
  const maxDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(Number(m[3]), maxDay);
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * True when `termEnd` is absent or falls on or after the one-year reader floor before `readOn`.
 * False only when a term ended strictly more than one year before `readOn`.
 */
export function isTermEndBeyondReaderFloor(
  termEnd: string | null,
  readOn: string,
  context?: BareYearTermContext,
): boolean {
  if (termEnd === null) return true;
  const floor = readerTermEndFloor(readOn);
  const endedOn = normalizeTermEndIso(termEnd, context);
  if (endedOn === null) {
    return termEnd >= floor.slice(0, termEnd.length);
  }
  return endedOn >= floor;
}

/**
 * Evaluates whether a local holder's printed or statutory term end is still current,
 * within the shared 60-day turnover hold (setting `termEndedOn`), or expired.
 */
export function evaluateLocalTermHold(
  termEnd: string | null,
  today: string,
  holdDays: number = LOCAL_TERM_END_HOLD_DAYS,
  context?: BareYearTermContext,
): LocalTermHoldResult {
  if (termEnd === null) return { status: 'current' };
  const endedOn = normalizeTermEndIso(termEnd, context);
  if (endedOn === null) {
    return termEnd < today.slice(0, termEnd.length) ? { status: 'expired' } : { status: 'current' };
  }
  if (endedOn >= today) return { status: 'current' };
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${endedOn}T00:00:00.000Z`)) / 86_400_000;
  if (elapsed <= holdDays) {
    return { status: 'held', termEndedOn: endedOn };
  }
  return { status: 'expired' };
}
