// Delaware charter municipal filing rules under 15 Del. C. Chapter 75 Subchapter IV:
// - 15 Del. C. § 7550(d): when a filing deadline falls on a Saturday, Sunday, or legal holiday,
//   the deadline moves to the next official business day.
// - 15 Del. C. § 7555(a): municipalities must post a Candidate Solicitation Notice at least 20
//   days before the filing deadline stating the seats up, terms, eligibility, and closing date.
// - When a posted Candidate Solicitation Notice states a closing day/time, seats, terms, or
//   eligibility, the posted notice controls over a charter default (for instance, Frankford sets
//   its deadline by town notice rather than charter, and Ellendale's posted notice closes earlier
//   than its charter's 10-day floor).
import type { StateHolidays } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  THURSDAY,
  TUESDAY,
  daysBefore,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { Citation, IsoDate } from '../../types.ts';

const CHAPTER_75_SC4 = 'https://delcode.delaware.gov/title15/c075/sc04/index.html';

export const DE_MUNI_WEEKEND_ROLL_CITATION: Citation = {
  citation: '15 Del. C. § 7550(d)',
  sourceUrl: CHAPTER_75_SC4,
  quote:
    'If the final day for filing falls on a Saturday, Sunday or a legal holiday, the final day for filing shall be the next business day.',
  validFrom: '2016-01-01',
  validTo: null,
};

export const DE_MUNI_SOLICITATION_CITATION: Citation = {
  citation: '15 Del. C. § 7555(a)',
  sourceUrl: CHAPTER_75_SC4,
  quote:
    'A municipality shall post a notice of solicitation of candidates conspicuously within the municipality 20 days prior to the filing deadline for the offices up for election.',
  validFrom: '2016-01-01',
  validTo: null,
};

export type DeCharterDeadlineFormula =
  | { readonly kind: 'days_before_election'; readonly days: number }
  | {
      readonly kind: 'nth_weekday_of_month';
      readonly month: number;
      readonly weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6;
      /** Positive (1 = first, 2 = second, ...) or -1 for last. */
      readonly nth: 1 | 2 | 3 | 4 | 5 | -1;
      /** Offset in years relative to the election year (0 for same year, -1 for prior year). */
      readonly yearOffset?: number;
    }
  | {
      readonly kind: 'fixed_month_day';
      readonly month: number;
      readonly day: number;
      readonly rollDirection?: 'next_business_day' | 'previous_business_day';
    }
  | { readonly kind: 'notice_only' };

export type DeCharterFilingRule = {
  readonly slug: string;
  readonly name: string;
  readonly charterUrl: string;
  readonly formula: DeCharterDeadlineFormula;
  readonly closesTime: string | null;
  readonly signatures: string | null;
  readonly feeCents: number | null;
  readonly whereToFile: string;
  /** Optional explicit role override (e.g. Delaware City mayor closes 60 days before election). */
  readonly mayorDaysBefore?: number;
};

export type DeSolicitationSeat = {
  readonly officeTitle: string;
  readonly seatCount: number;
  readonly termYears: number | null;
};

export type DeSolicitationNoticeInput = {
  readonly municipality: string;
  readonly sourceUrl: string;
  readonly electionDate: IsoDate | null;
  readonly closesOn: IsoDate | null;
  readonly closesTime: string | null;
  readonly seats: readonly DeSolicitationSeat[];
  readonly eligibility: readonly string[];
  readonly whereToFile: string | null;
};

export type ResolvedDeMunicipalFiling = {
  readonly municipality: string;
  readonly electionDate: IsoDate | null;
  readonly closesOn: IsoDate | null;
  readonly closesTime: string | null;
  readonly solicitationOpensOn: IsoDate | null;
  readonly source: 'solicitation_notice' | 'charter' | 'unknown';
  readonly movedForWeekendOrHoliday: boolean;
  readonly seats: readonly DeSolicitationSeat[];
  readonly eligibility: readonly string[];
  readonly signatures: string | null;
  readonly feeCents: number | null;
  readonly whereToFile: string | null;
  readonly sourceUrl: string | null;
  readonly citation: Citation | null;
};

/**
 * Verified Delaware municipal charter filing rules. Camden and Frederica close on the last Friday
 * of January at close of business (the third Wednesday evening date is only an extended filing
 * hours session, not the closing date).
 */
export const DE_CHARTER_FILING_RULES: readonly DeCharterFilingRule[] = [
  {
    slug: 'bethanybeach',
    name: 'Bethany Beach',
    charterUrl: 'https://charters.delaware.gov/bethanybeach.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'blades',
    name: 'Blades',
    charterUrl: 'https://charters.delaware.gov/blades.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Administrator',
  },
  {
    slug: 'bowers',
    name: 'Bowers',
    charterUrl: 'https://charters.delaware.gov/bowers.html',
    formula: { kind: 'nth_weekday_of_month', month: 6, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'bridgeville',
    name: 'Bridgeville',
    charterUrl: 'https://charters.delaware.gov/bridgeville.html',
    formula: { kind: 'days_before_election', days: 28 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Secretary or President of the Commissioners',
  },
  {
    slug: 'camden',
    name: 'Camden',
    charterUrl: 'https://charters.delaware.gov/camden.html',
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Hall',
  },
  {
    slug: 'cheswold',
    name: 'Cheswold',
    charterUrl: 'https://charters.delaware.gov/cheswold.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Council Secretary',
  },
  {
    slug: 'clayton',
    name: 'Clayton',
    charterUrl: 'https://charters.delaware.gov/clayton.html',
    formula: { kind: 'days_before_election', days: 21 },
    closesTime: '16:30',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Clerk, plus state Certificate of Intention',
  },
  {
    slug: 'dagsboro',
    name: 'Dagsboro',
    charterUrl: 'https://charters.delaware.gov/dagsboro.html',
    formula: { kind: 'days_before_election', days: 21 },
    closesTime: '16:30',
    signatures: '2 witnesses',
    feeCents: null,
    whereToFile: 'Clerk of the Town Council',
  },
  {
    slug: 'delawarecity',
    name: 'Delaware City',
    charterUrl: 'https://charters.delaware.gov/delawarecity.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'City Secretary, City Hall',
    mayorDaysBefore: 60,
  },
  {
    slug: 'deweybeach',
    name: 'Dewey Beach',
    charterUrl: 'https://charters.delaware.gov/deweybeach.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'dover',
    name: 'Dover',
    charterUrl: 'https://charters.delaware.gov/dover.html',
    formula: { kind: 'fixed_month_day', month: 1, day: 31, rollDirection: 'previous_business_day' },
    closesTime: '16:30',
    signatures: '10 to 25',
    feeCents: null,
    whereToFile: 'City Clerk',
  },
  {
    slug: 'ellendale',
    name: 'Ellendale',
    charterUrl: 'https://charters.delaware.gov/ellendale.html',
    formula: { kind: 'days_before_election', days: 10 },
    closesTime: null,
    signatures: 'self or 5',
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
  {
    slug: 'farmington',
    name: 'Farmington',
    charterUrl: 'https://charters.delaware.gov/farmington.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Council Secretary',
  },
  {
    slug: 'felton',
    name: 'Felton',
    charterUrl: 'https://charters.delaware.gov/felton.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager, notarized letter',
  },
  {
    slug: 'fenwickisland',
    name: 'Fenwick Island',
    charterUrl: 'https://charters.delaware.gov/fenwickisland.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: 'self or 5',
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
  {
    slug: 'frankford',
    name: 'Frankford',
    charterUrl: 'https://charters.delaware.gov/frankford.html',
    formula: { kind: 'notice_only' },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Hall, written notice of intention',
  },
  {
    slug: 'frederica',
    name: 'Frederica',
    charterUrl: 'https://charters.delaware.gov/frederica.html',
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    feeCents: null,
    whereToFile: 'Secretary of the Town Council, at Town Hall',
  },
  {
    slug: 'georgetown',
    name: 'Georgetown',
    charterUrl: 'https://charters.delaware.gov/georgetown.html',
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: FRIDAY, nth: 3 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'greenwood',
    name: 'Greenwood',
    charterUrl: 'https://charters.delaware.gov/greenwood.html',
    formula: { kind: 'nth_weekday_of_month', month: 12, weekday: FRIDAY, nth: 2, yearOffset: -1 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'harrington',
    name: 'Harrington',
    charterUrl: 'https://charters.delaware.gov/harrington.html',
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: TUESDAY, nth: 1 },
    closesTime: '16:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Clerk of Council',
  },
  {
    slug: 'hartly',
    name: 'Hartly',
    charterUrl: 'https://charters.delaware.gov/hartly.html',
    formula: { kind: 'nth_weekday_of_month', month: 3, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'henlopenacres',
    name: 'Henlopen Acres',
    charterUrl: 'https://charters.delaware.gov/henlopenacres.html',
    formula: { kind: 'nth_weekday_of_month', month: 7, weekday: FRIDAY, nth: 2 },
    closesTime: '16:30',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager or Mayor',
  },
  {
    slug: 'laurel',
    name: 'Laurel',
    charterUrl: 'https://charters.delaware.gov/laurel.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: THURSDAY, nth: 3 },
    closesTime: 'close of business',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager, notarized form',
  },
  {
    slug: 'lewes',
    name: 'Lewes',
    charterUrl: 'https://charters.delaware.gov/lewes.html',
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: THURSDAY, nth: 1 },
    closesTime: '16:30',
    signatures: 'self or 5',
    feeCents: null,
    whereToFile: 'City Manager',
  },
  {
    slug: 'milford',
    name: 'Milford',
    charterUrl: 'https://charters.delaware.gov/milford.html',
    formula: { kind: 'days_before_election', days: 60 },
    closesTime: null,
    signatures: '10',
    feeCents: null,
    whereToFile: 'City Clerk',
  },
  {
    slug: 'millsboro',
    name: 'Millsboro',
    charterUrl: 'https://charters.delaware.gov/millsboro.html',
    formula: { kind: 'nth_weekday_of_month', month: 5, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Office',
  },
  {
    slug: 'millville',
    name: 'Millville',
    charterUrl: 'https://charters.delaware.gov/millville.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: 1 },
    closesTime: 'close of business',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'milton',
    name: 'Milton',
    charterUrl: 'https://charters.delaware.gov/milton.html',
    formula: { kind: 'days_before_election', days: 60 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Manager, with ethics form and background check',
  },
  {
    slug: 'newcastle',
    name: 'New Castle',
    charterUrl: 'https://charters.delaware.gov/newcastle.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'City',
  },
  {
    slug: 'newport',
    name: 'Newport',
    charterUrl: 'https://charters.delaware.gov/newport.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Town Clerk or Town Manager',
  },
  {
    slug: 'oceanview',
    name: 'Ocean View',
    charterUrl: 'https://charters.delaware.gov/oceanview.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    feeCents: 5000,
    whereToFile: 'Board of Elections',
  },
  {
    slug: 'odessa',
    name: 'Odessa',
    charterUrl: 'https://charters.delaware.gov/odessa.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    feeCents: null,
    whereToFile: 'Council Secretary',
  },
  {
    slug: 'rehobothbeach',
    name: 'Rehoboth Beach',
    charterUrl: 'https://charters.delaware.gov/rehobothbeach.html',
    formula: { kind: 'nth_weekday_of_month', month: 6, weekday: MONDAY, nth: 1 },
    closesTime: '16:30',
    signatures: '10 to 25',
    feeCents: null,
    whereToFile: 'Secretary of the Commissioners',
  },
  {
    slug: 'seaford',
    name: 'Seaford',
    charterUrl: 'https://charters.delaware.gov/seaford.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: 'self or 5',
    feeCents: null,
    whereToFile: 'City Manager',
  },
  {
    slug: 'selbyville',
    name: 'Selbyville',
    charterUrl: 'https://charters.delaware.gov/selbyville.html',
    formula: { kind: 'fixed_month_day', month: 2, day: 10, rollDirection: 'previous_business_day' },
    closesTime: '16:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Secretary-Treasurer',
  },
  {
    slug: 'townsend',
    name: 'Townsend',
    charterUrl: 'https://charters.delaware.gov/townsend.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: '10',
    feeCents: null,
    whereToFile: 'Town Clerk',
  },
  {
    slug: 'woodside',
    name: 'Woodside',
    charterUrl: 'https://charters.delaware.gov/woodside.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'wyoming',
    name: 'Wyoming',
    charterUrl: 'https://charters.delaware.gov/wyoming.html',
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: '16:30',
    signatures: null,
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
];

const RULES_BY_SLUG: ReadonlyMap<string, DeCharterFilingRule> = new Map(
  DE_CHARTER_FILING_RULES.map((rule) => [rule.slug, rule]),
);

/** Normalizes a Delaware municipality name to its charter slug (`"New Castle city"` -> `"newcastle"`). */
export function deMunicipalitySlug(name: string): string {
  return name
    .trim()
    .replace(/^(?:the\s+)?(?:city|town|village)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town|village)$/u, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '');
}

/** Looks up a verified Delaware charter filing rule by municipality name or slug. */
export function lookupDeCharterRule(nameOrSlug: string): DeCharterFilingRule | null {
  const direct = RULES_BY_SLUG.get(deMunicipalitySlug(nameOrSlug));
  if (direct !== undefined) return direct;
  const trimmed = nameOrSlug
    .trim()
    .replace(/^(?:the\s+)?(?:city|town|village)\s+of\s+/iu, '')
    .replace(/\s+(?:city|town|village)$/iu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '');
  return RULES_BY_SLUG.get(trimmed) ?? null;
}

/** Statutory Candidate Solicitation Notice posting day: 20 days before closing (15 Del. C. § 7555(a)). */
export function deSolicitationNoticeDay(closesOn: IsoDate): IsoDate {
  return daysBefore(closesOn, 20);
}

function computeCharterClosingDay(
  rule: DeCharterFilingRule,
  electionDate: IsoDate,
  holidays: StateHolidays,
  officeRole?: 'mayor' | 'council',
): { readonly date: IsoDate; readonly moved: boolean } | null {
  const year = Number(electionDate.slice(0, 4));
  let raw: IsoDate | null = null;
  let direction: 'next_business_day' | 'previous_business_day' = 'next_business_day';

  if (officeRole === 'mayor' && rule.mayorDaysBefore !== undefined) {
    raw = daysBefore(electionDate, rule.mayorDaysBefore);
  } else if (rule.formula.kind === 'days_before_election') {
    raw = daysBefore(electionDate, rule.formula.days);
  } else if (rule.formula.kind === 'nth_weekday_of_month') {
    const targetYear = year + (rule.formula.yearOffset ?? 0);
    raw = nthWeekdayOfMonth(targetYear, rule.formula.month, rule.formula.weekday, rule.formula.nth);
  } else if (rule.formula.kind === 'fixed_month_day') {
    const mm = String(rule.formula.month).padStart(2, '0');
    const dd = String(rule.formula.day).padStart(2, '0');
    raw = `${String(year)}-${mm}-${dd}`;
    direction = rule.formula.rollDirection ?? 'next_business_day';
  } else {
    return null;
  }

  const rawYear = Number(raw.slice(0, 4));
  const rolled = roll(raw, direction, holidays(rawYear));
  return { date: rolled, moved: rolled !== raw };
}

/**
 * Resolves a Delaware charter municipality's effective filing rule by combining its charter rule
 * with any posted Candidate Solicitation Notice (15 Del. C. § 7555(a)) and applying the statutory
 * weekend/holiday roll (15 Del. C. § 7550(d)). A posted notice overrides charter dates and adds
 * seats up, term lengths, and eligibility details.
 */
export function resolveDeMunicipalFiling(input: {
  readonly municipality: string;
  readonly electionDate: IsoDate | null;
  readonly holidays: StateHolidays;
  readonly notice?: DeSolicitationNoticeInput | null;
  readonly officeRole?: 'mayor' | 'council';
}): ResolvedDeMunicipalFiling {
  const charter = lookupDeCharterRule(input.municipality);
  const notice = input.notice ?? null;
  const electionDate = notice?.electionDate ?? input.electionDate;

  if (notice?.closesOn !== null && notice?.closesOn !== undefined) {
    const validClose =
      electionDate === null || notice.closesOn <= electionDate ? notice.closesOn : null;
    return {
      municipality: charter?.name ?? notice.municipality,
      electionDate,
      closesOn: validClose,
      closesTime: notice.closesTime ?? charter?.closesTime ?? null,
      solicitationOpensOn: validClose === null ? null : deSolicitationNoticeDay(validClose),
      source: 'solicitation_notice',
      movedForWeekendOrHoliday: false,
      seats: notice.seats,
      eligibility: notice.eligibility,
      signatures: charter?.signatures ?? null,
      feeCents: charter?.feeCents ?? null,
      whereToFile: notice.whereToFile ?? charter?.whereToFile ?? null,
      sourceUrl: notice.sourceUrl,
      citation: DE_MUNI_SOLICITATION_CITATION,
    };
  }

  if (charter !== null && electionDate !== null) {
    const computed = computeCharterClosingDay(
      charter,
      electionDate,
      input.holidays,
      input.officeRole,
    );
    if (computed !== null && computed.date <= electionDate) {
      return {
        municipality: charter.name,
        electionDate,
        closesOn: computed.date,
        closesTime: charter.closesTime,
        solicitationOpensOn: deSolicitationNoticeDay(computed.date),
        source: 'charter',
        movedForWeekendOrHoliday: computed.moved,
        seats: notice?.seats ?? [],
        eligibility: notice?.eligibility ?? [],
        signatures: charter.signatures,
        feeCents: charter.feeCents,
        whereToFile: notice?.whereToFile ?? charter.whereToFile,
        sourceUrl: charter.charterUrl,
        citation: computed.moved
          ? DE_MUNI_WEEKEND_ROLL_CITATION
          : {
              citation: `${charter.name} Town Charter`,
              sourceUrl: charter.charterUrl,
              quote: `Municipal filing deadline governed by ${charter.name} charter under 15 Del. C. § 7550(h).`,
              validFrom: '2016-01-01',
              validTo: null,
            },
      };
    }
  }

  return {
    municipality: charter?.name ?? input.municipality,
    electionDate,
    closesOn: null,
    closesTime: charter?.closesTime ?? null,
    solicitationOpensOn: null,
    source: 'unknown',
    movedForWeekendOrHoliday: false,
    seats: notice?.seats ?? [],
    eligibility: notice?.eligibility ?? [],
    signatures: charter?.signatures ?? null,
    feeCents: charter?.feeCents ?? null,
    whereToFile: notice?.whereToFile ?? charter?.whereToFile ?? null,
    sourceUrl: notice?.sourceUrl ?? charter?.charterUrl ?? null,
    citation: null,
  };
}
