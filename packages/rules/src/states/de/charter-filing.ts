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
  SATURDAY,
  THURSDAY,
  TUESDAY,
  daysBefore,
  nthWeekdayOfMonth,
  roll,
  weekdayOf,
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
      /** Optional days subtracted from the anchor weekday (e.g. Friday before 1st Saturday in June). */
      readonly offsetDays?: number;
    }
  | {
      readonly kind: 'weekday_before_election';
      readonly weekday: 0 | 1 | 2 | 3 | 4 | 5 | 6;
      /** 1 = the immediately preceding occurrence before election day; 3 = third preceding occurrence. */
      readonly weeksBefore?: number;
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
  readonly unitKey: string;
  readonly name: string;
  readonly charterUrl: string;
  readonly formula: DeCharterDeadlineFormula;
  readonly opensFormula?: DeCharterDeadlineFormula;
  readonly closesTime: string | null;
  readonly signatures: string | null;
  /** Numeric minimum signatures required to qualify when stated by charter (0 when self-nomination is allowed). */
  readonly signaturesRequired: number | null;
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
  readonly opensOn: IsoDate | null;
  readonly closesOn: IsoDate | null;
  readonly closesTime: string | null;
  readonly solicitationOpensOn: IsoDate | null;
  readonly source: 'solicitation_notice' | 'charter' | 'unknown';
  readonly movedForWeekendOrHoliday: boolean;
  readonly seats: readonly DeSolicitationSeat[];
  readonly eligibility: readonly string[];
  readonly signatures: string | null;
  readonly signaturesRequired: number | null;
  readonly feeCents: number | null;
  readonly whereToFile: string | null;
  readonly sourceUrl: string | null;
  readonly citation: Citation | null;
};

/**
 * Verified Delaware municipal charter filing rules (45 charter municipalities plus Frankford's
 * notice-governed entry). Camden and Frederica open on the first Monday of December and close on
 * the last Friday of January at close of business (the third Wednesday evening is only an extended
 * filing-hours session, not the closing day).
 */
export const DE_CHARTER_FILING_RULES: readonly DeCharterFilingRule[] = [
  {
    slug: 'ardencroft',
    unitKey: 'census:161531',
    name: 'Ardencroft',
    charterUrl: 'https://charters.delaware.gov/ardencroft.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: '10',
    signaturesRequired: 10,
    feeCents: null,
    whereToFile: 'Registration Committee; floor nominations also allowed',
  },
  {
    slug: 'bethanybeach',
    unitKey: 'census:161532',
    name: 'Bethany Beach',
    charterUrl: 'https://charters.delaware.gov/bethanybeach.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'blades',
    unitKey: 'census:101818',
    name: 'Blades',
    charterUrl: 'https://charters.delaware.gov/blades.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Administrator',
  },
  {
    slug: 'bowers',
    unitKey: 'census:161520',
    name: 'Bowers',
    charterUrl: 'https://charters.delaware.gov/bowers.html',
    formula: { kind: 'nth_weekday_of_month', month: 6, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'bridgeville',
    unitKey: 'census:161533',
    name: 'Bridgeville',
    charterUrl: 'https://charters.delaware.gov/bridgeville.html',
    formula: { kind: 'days_before_election', days: 28 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Secretary or President of the Commissioners',
  },
  {
    slug: 'camden',
    unitKey: 'census:124144',
    name: 'Camden',
    charterUrl: 'https://charters.delaware.gov/camden.html',
    opensFormula: {
      kind: 'nth_weekday_of_month',
      month: 12,
      weekday: MONDAY,
      nth: 1,
      yearOffset: -1,
    },
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Hall',
  },
  {
    slug: 'cheswold',
    unitKey: 'census:207644',
    name: 'Cheswold',
    charterUrl: 'https://charters.delaware.gov/cheswold.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Council Secretary',
  },
  {
    slug: 'clayton',
    unitKey: 'census:161521',
    name: 'Clayton',
    charterUrl: 'https://charters.delaware.gov/clayton.html',
    opensFormula: { kind: 'days_before_election', days: 42 },
    formula: { kind: 'days_before_election', days: 21 },
    closesTime: '16:30',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Clerk, plus state Certificate of Intention',
  },
  {
    slug: 'dagsboro',
    unitKey: 'census:161534',
    name: 'Dagsboro',
    charterUrl: 'https://charters.delaware.gov/dagsboro.html',
    opensFormula: { kind: 'days_before_election', days: 41 },
    formula: { kind: 'days_before_election', days: 21 },
    closesTime: '16:30',
    signatures: '2 witnesses',
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Clerk of the Town Council',
  },
  {
    slug: 'delawarecity',
    unitKey: 'census:207647',
    name: 'Delaware City',
    charterUrl: 'https://charters.delaware.gov/delawarecity.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'City Secretary, City Hall',
    mayorDaysBefore: 60,
  },
  {
    slug: 'delmar',
    unitKey: 'census:161535',
    name: 'Delmar',
    charterUrl: 'https://charters.delaware.gov/delmar.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'deweybeach',
    unitKey: 'census:161543',
    name: 'Dewey Beach',
    charterUrl: 'https://charters.delaware.gov/deweybeach.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'dover',
    unitKey: 'census:207645',
    name: 'Dover',
    charterUrl: 'https://charters.delaware.gov/dover.html',
    opensFormula: { kind: 'fixed_month_day', month: 1, day: 1, rollDirection: 'next_business_day' },
    formula: { kind: 'fixed_month_day', month: 1, day: 31, rollDirection: 'previous_business_day' },
    closesTime: '16:30',
    signatures: '10 to 25',
    signaturesRequired: 10,
    feeCents: null,
    whereToFile: 'City Clerk',
  },
  {
    slug: 'ellendale',
    unitKey: 'census:124151',
    name: 'Ellendale',
    charterUrl: 'https://charters.delaware.gov/ellendale.html',
    formula: { kind: 'days_before_election', days: 10 },
    closesTime: null,
    signatures: 'self or 5',
    signaturesRequired: 0,
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
  {
    slug: 'farmington',
    unitKey: 'census:101812',
    name: 'Farmington',
    charterUrl: 'https://charters.delaware.gov/farmington.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Council Secretary',
  },
  {
    slug: 'felton',
    unitKey: 'census:124145',
    name: 'Felton',
    charterUrl: 'https://charters.delaware.gov/felton.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager, notarized letter',
  },
  {
    slug: 'fenwickisland',
    unitKey: 'census:161542',
    name: 'Fenwick Island',
    charterUrl: 'https://charters.delaware.gov/fenwickisland.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: 'self or 5',
    signaturesRequired: 0,
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
  {
    slug: 'frankford',
    unitKey: 'census:101819',
    name: 'Frankford',
    charterUrl: 'https://charters.delaware.gov/frankford.html',
    formula: { kind: 'notice_only' },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Hall, written notice of intention',
  },
  {
    slug: 'frederica',
    unitKey: 'census:161522',
    name: 'Frederica',
    charterUrl: 'https://charters.delaware.gov/frederica.html',
    opensFormula: {
      kind: 'nth_weekday_of_month',
      month: 12,
      weekday: MONDAY,
      nth: 1,
      yearOffset: -1,
    },
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Secretary of the Town Council, at Town Hall',
  },
  {
    slug: 'georgetown',
    unitKey: 'census:183874',
    name: 'Georgetown',
    charterUrl: 'https://charters.delaware.gov/georgetown.html',
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: FRIDAY, nth: 3 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'greenwood',
    unitKey: 'census:161536',
    name: 'Greenwood',
    charterUrl: 'https://charters.delaware.gov/greenwood.html',
    formula: { kind: 'nth_weekday_of_month', month: 12, weekday: FRIDAY, nth: 2, yearOffset: -1 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'harrington',
    unitKey: 'census:161523',
    name: 'Harrington',
    charterUrl: 'https://charters.delaware.gov/harrington.html',
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: TUESDAY, nth: 1 },
    closesTime: '16:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Clerk of Council',
  },
  {
    slug: 'hartly',
    unitKey: 'census:161524',
    name: 'Hartly',
    charterUrl: 'https://charters.delaware.gov/hartly.html',
    formula: { kind: 'nth_weekday_of_month', month: 3, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'henlopenacres',
    unitKey: 'census:124154',
    name: 'Henlopen Acres',
    charterUrl: 'https://charters.delaware.gov/henlopenacres.html',
    formula: { kind: 'nth_weekday_of_month', month: 7, weekday: FRIDAY, nth: 2 },
    closesTime: '16:30',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager or Mayor',
  },
  {
    slug: 'kenton',
    unitKey: 'census:193141',
    name: 'Kenton',
    charterUrl: 'https://charters.delaware.gov/kenton.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: MONDAY, nth: 1 },
    closesTime: '20:00',
    signatures: 'self or 5',
    signaturesRequired: 0,
    feeCents: null,
    whereToFile: 'any Council member',
  },
  {
    slug: 'laurel',
    unitKey: 'census:189795',
    name: 'Laurel',
    charterUrl: 'https://charters.delaware.gov/laurel.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: THURSDAY, nth: 3 },
    closesTime: 'close of business',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager, notarized form',
  },
  {
    slug: 'lewes',
    unitKey: 'census:161537',
    name: 'Lewes',
    charterUrl: 'https://charters.delaware.gov/lewes.html',
    opensFormula: { kind: 'fixed_month_day', month: 3, day: 1 },
    formula: { kind: 'nth_weekday_of_month', month: 4, weekday: THURSDAY, nth: 1 },
    closesTime: '16:30',
    signatures: 'self or 5',
    signaturesRequired: 0,
    feeCents: null,
    whereToFile: 'City Manager',
  },
  {
    slug: 'littlecreek',
    unitKey: 'census:189794',
    name: 'Little Creek',
    charterUrl: 'https://charters.delaware.gov/littlecreek.html',
    opensFormula: { kind: 'weekday_before_election', weekday: MONDAY, weeksBefore: 3 },
    formula: { kind: 'weekday_before_election', weekday: MONDAY, weeksBefore: 1 },
    closesTime: '16:30',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'President of the Board of Commissioners',
  },
  {
    slug: 'magnolia',
    unitKey: 'census:207646',
    name: 'Magnolia',
    charterUrl: 'https://charters.delaware.gov/magnolia.html',
    formula: { kind: 'notice_only' },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Clerk',
  },
  {
    slug: 'milford',
    unitKey: 'census:161538',
    name: 'Milford',
    charterUrl: 'https://charters.delaware.gov/milford.html',
    formula: { kind: 'days_before_election', days: 60 },
    closesTime: null,
    signatures: '10',
    signaturesRequired: 10,
    feeCents: null,
    whereToFile: 'City Clerk',
  },
  {
    slug: 'millsboro',
    unitKey: 'census:101820',
    name: 'Millsboro',
    charterUrl: 'https://charters.delaware.gov/millsboro.html',
    formula: { kind: 'nth_weekday_of_month', month: 5, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Office',
  },
  {
    slug: 'millville',
    unitKey: 'census:124152',
    name: 'Millville',
    charterUrl: 'https://charters.delaware.gov/millville.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: 1 },
    closesTime: 'close of business',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'milton',
    unitKey: 'census:161539',
    name: 'Milton',
    charterUrl: 'https://charters.delaware.gov/milton.html',
    formula: { kind: 'days_before_election', days: 60 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager, with ethics form and background check',
  },
  {
    slug: 'newcastle',
    unitKey: 'census:207648',
    name: 'New Castle',
    charterUrl: 'https://charters.delaware.gov/newcastle.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'City',
  },
  {
    slug: 'newport',
    unitKey: 'census:193142',
    name: 'Newport',
    charterUrl: 'https://charters.delaware.gov/newport.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Clerk or Town Manager',
  },
  {
    slug: 'oceanview',
    unitKey: 'census:212958',
    name: 'Ocean View',
    charterUrl: 'https://charters.delaware.gov/oceanview.html',
    formula: { kind: 'days_before_election', days: 45 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: 5000,
    whereToFile: 'Board of Elections',
  },
  {
    slug: 'odessa',
    unitKey: 'census:124148',
    name: 'Odessa',
    charterUrl: 'https://charters.delaware.gov/odessa.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Council Secretary',
  },
  {
    slug: 'rehobothbeach',
    unitKey: 'census:124153',
    name: 'Rehoboth Beach',
    charterUrl: 'https://charters.delaware.gov/rehobothbeach.html',
    formula: { kind: 'nth_weekday_of_month', month: 6, weekday: MONDAY, nth: 1 },
    closesTime: '16:30',
    signatures: '10 to 25',
    signaturesRequired: 10,
    feeCents: null,
    whereToFile: 'Secretary of the Commissioners',
  },
  {
    slug: 'seaford',
    unitKey: 'census:161540',
    name: 'Seaford',
    charterUrl: 'https://charters.delaware.gov/seaford.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: 'close of business',
    signatures: 'self or 5',
    signaturesRequired: 0,
    feeCents: null,
    whereToFile: 'City Manager',
  },
  {
    slug: 'selbyville',
    unitKey: 'census:161541',
    name: 'Selbyville',
    charterUrl: 'https://charters.delaware.gov/selbyville.html',
    formula: { kind: 'fixed_month_day', month: 2, day: 10, rollDirection: 'previous_business_day' },
    closesTime: '16:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Secretary-Treasurer',
  },
  {
    slug: 'slaughterbeach',
    unitKey: 'census:184693',
    name: 'Slaughter Beach',
    charterUrl: 'https://charters.delaware.gov/slaughterbeach.html',
    // Friday prior to the Annual Town Meeting held on the first Saturday in June.
    formula: {
      kind: 'nth_weekday_of_month',
      month: 6,
      weekday: SATURDAY,
      nth: 1,
      offsetDays: 1,
    },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Mayor or Secretary',
  },
  {
    slug: 'smyrna',
    unitKey: 'census:161525',
    name: 'Smyrna',
    charterUrl: 'https://charters.delaware.gov/smyrna.html',
    formula: { kind: 'notice_only' },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town Manager',
  },
  {
    slug: 'townsend',
    unitKey: 'census:161530',
    name: 'Townsend',
    charterUrl: 'https://charters.delaware.gov/townsend.html',
    formula: { kind: 'days_before_election', days: 30 },
    closesTime: null,
    signatures: '10',
    signaturesRequired: 10,
    feeCents: null,
    whereToFile: 'Town Clerk',
  },
  {
    slug: 'viola',
    unitKey: 'census:101814',
    name: 'Viola',
    charterUrl: 'https://charters.delaware.gov/viola.html',
    formula: { kind: 'notice_only' },
    closesTime: null,
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'President of the Commissioners',
  },
  {
    slug: 'woodside',
    unitKey: 'census:161526',
    name: 'Woodside',
    charterUrl: 'https://charters.delaware.gov/woodside.html',
    formula: { kind: 'nth_weekday_of_month', month: 2, weekday: FRIDAY, nth: -1 },
    closesTime: '17:00',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Town, on its form',
  },
  {
    slug: 'wyoming',
    unitKey: 'census:161527',
    name: 'Wyoming',
    charterUrl: 'https://charters.delaware.gov/wyoming.html',
    formula: { kind: 'nth_weekday_of_month', month: 1, weekday: FRIDAY, nth: -1 },
    closesTime: '16:30',
    signatures: null,
    signaturesRequired: null,
    feeCents: null,
    whereToFile: 'Secretary of the Council',
  },
];

const RULES_BY_SLUG: ReadonlyMap<string, DeCharterFilingRule> = new Map(
  DE_CHARTER_FILING_RULES.map((rule) => [rule.slug, rule]),
);

const RULES_BY_UNIT_KEY: ReadonlyMap<string, DeCharterFilingRule> = new Map(
  DE_CHARTER_FILING_RULES.map((rule) => [rule.unitKey, rule]),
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

/** Looks up a verified Delaware charter filing rule by its Census jurisdiction key (`census:<PID6>`). */
export function lookupDeCharterRuleByUnitKey(unitKey: string): DeCharterFilingRule | null {
  return RULES_BY_UNIT_KEY.get(unitKey) ?? null;
}

/** Statutory Candidate Solicitation Notice posting day: 20 days before closing (15 Del. C. § 7555(a)). */
export function deSolicitationNoticeDay(closesOn: IsoDate): IsoDate {
  return daysBefore(closesOn, 20);
}

function evaluateCharterFormula(
  formula: DeCharterDeadlineFormula,
  electionDate: IsoDate,
  holidays: StateHolidays,
  applyRoll: boolean,
): { readonly date: IsoDate; readonly moved: boolean } | null {
  const year = Number(electionDate.slice(0, 4));
  let raw: IsoDate | null = null;
  let direction: 'next_business_day' | 'previous_business_day' = 'next_business_day';
  let shouldRoll = applyRoll;

  if (formula.kind === 'days_before_election') {
    raw = daysBefore(electionDate, formula.days);
  } else if (formula.kind === 'nth_weekday_of_month') {
    const targetYear = year + (formula.yearOffset ?? 0);
    const anchor = nthWeekdayOfMonth(targetYear, formula.month, formula.weekday, formula.nth);
    raw = formula.offsetDays !== undefined ? daysBefore(anchor, formula.offsetDays) : anchor;
  } else if (formula.kind === 'weekday_before_election') {
    const electionDow = weekdayOf(electionDate);
    const diff = (electionDow - formula.weekday + 7) % 7 || 7;
    const weeks = (formula.weeksBefore ?? 1) - 1;
    raw = daysBefore(electionDate, diff + weeks * 7);
  } else if (formula.kind === 'fixed_month_day') {
    const mm = String(formula.month).padStart(2, '0');
    const dd = String(formula.day).padStart(2, '0');
    raw = `${String(year)}-${mm}-${dd}`;
    if (formula.rollDirection !== undefined) {
      direction = formula.rollDirection;
      shouldRoll = true;
    }
  } else {
    return null;
  }

  if (!shouldRoll) {
    return { date: raw, moved: false };
  }
  const rawYear = Number(raw.slice(0, 4));
  const rolled = roll(raw, direction, holidays(rawYear));
  return { date: rolled, moved: rolled !== raw };
}

function computeCharterClosingDay(
  rule: DeCharterFilingRule,
  electionDate: IsoDate,
  holidays: StateHolidays,
  officeRole?: 'mayor' | 'council',
): { readonly date: IsoDate; readonly moved: boolean } | null {
  if (officeRole === 'mayor' && rule.mayorDaysBefore !== undefined) {
    return evaluateCharterFormula(
      { kind: 'days_before_election', days: rule.mayorDaysBefore },
      electionDate,
      holidays,
      true,
    );
  }
  return evaluateCharterFormula(rule.formula, electionDate, holidays, true);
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
  const computedOpen =
    charter?.opensFormula !== undefined && electionDate !== null
      ? (evaluateCharterFormula(charter.opensFormula, electionDate, input.holidays, false)?.date ??
        null)
      : null;

  if (notice?.closesOn !== null && notice?.closesOn !== undefined) {
    const validClose =
      electionDate === null || notice.closesOn <= electionDate ? notice.closesOn : null;
    const validOpen =
      computedOpen !== null && validClose !== null && computedOpen <= validClose
        ? computedOpen
        : null;
    return {
      municipality: charter?.name ?? notice.municipality,
      electionDate,
      opensOn: validOpen,
      closesOn: validClose,
      closesTime: notice.closesTime ?? charter?.closesTime ?? null,
      solicitationOpensOn: validClose === null ? null : deSolicitationNoticeDay(validClose),
      source: 'solicitation_notice',
      movedForWeekendOrHoliday: false,
      seats: notice.seats,
      eligibility: notice.eligibility,
      signatures: charter?.signatures ?? null,
      signaturesRequired: charter?.signaturesRequired ?? null,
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
      const validOpen =
        computedOpen !== null && computedOpen <= computed.date ? computedOpen : null;
      return {
        municipality: charter.name,
        electionDate,
        opensOn: validOpen,
        closesOn: computed.date,
        closesTime: charter.closesTime,
        solicitationOpensOn: deSolicitationNoticeDay(computed.date),
        source: 'charter',
        movedForWeekendOrHoliday: computed.moved,
        seats: notice?.seats ?? [],
        eligibility: notice?.eligibility ?? [],
        signatures: charter.signatures,
        signaturesRequired: charter.signaturesRequired,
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
    opensOn: null,
    closesOn: null,
    closesTime: charter?.closesTime ?? null,
    solicitationOpensOn: null,
    source: 'unknown',
    movedForWeekendOrHoliday: false,
    seats: notice?.seats ?? [],
    eligibility: notice?.eligibility ?? [],
    signatures: charter?.signatures ?? null,
    signaturesRequired: charter?.signaturesRequired ?? null,
    feeCents: charter?.feeCents ?? null,
    whereToFile: notice?.whereToFile ?? charter?.whereToFile ?? null,
    sourceUrl: notice?.sourceUrl ?? charter?.charterUrl ?? null,
    citation: null,
  };
}
