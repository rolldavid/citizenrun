// Maryland's municipal family part (D-950). Baltimore City elects its Mayor, Comptroller, City
// Council President and City Council members at the presidential general election of every fourth
// year from 2016, nominated at the presidential primary, and its candidates file under the Election
// Law Article as candidates for any public office do. Every other municipality holds its elections
// on the days its own charter sets, outside the Election Law Article (Election Law 1-101: "Election"
// does not include a municipal election other than in Baltimore City), so their schedule gives no
// contest and their track set no track (D-330; PIPE-rules-fixtures rule 7).
//
// The texts read are those in force on the day they were read. The 2016 rules are cited to the
// State Board of Elections' 2016 calendar and to the struck text 2019 Md. Laws ch. 770 shows; the
// 2020 primary (moved by the Governor's proclamation) and early voting (set by the State Board) and
// the 2024 primary (2023 Md. Laws ch. 152) are one-time versions with their own citations.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayOnOrAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import { mdLocalCertification } from '../statutory-certification.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Baltimore City's municipal primary and general election, every fourth year from 2016. */
export const MD_MUNI_BALTIMORE = 'md_muni_baltimore';
/** Every other municipality: the days its charter sets, never computed. */
export const MD_MUNI_CHARTER_DATE = 'md_muni_charter_date';
/** Baltimore City's certificates of candidacy, petitions and write-in certificates. */
export const MD_MUNI_BALTIMORE_FILING = 'md_muni_baltimore_filing';
/** Every other municipality's filing, set by its charter or ordinance: no track. */
export const MD_MUNI_CHARTER_FILING = 'md_muni_charter_filing';

const STATUTE = 'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText';
const CHARTER = 'https://codes.baltimorecity.gov/us/md/cities/baltimore/charter';
const CAL_2016 = 'https://elections.maryland.gov/elections/archive/2016/2016_Election_Calendar.pdf';
const CAL_2020 =
  'https://elections.maryland.gov/elections/archive/2020/2020%20Election%20Calendar.pdf';
const CH_152_2023 = 'https://www.mgaleg.maryland.gov/2023RS/chapters_noln/Ch_152_sb0379E.pdf';
const CH_770_2019 = 'https://mgaleg.maryland.gov/2019rs/Chapters_noln/CH_770_sb1004e.pdf';

/** Baltimore City's first municipal election at the presidential general election. */
export const MD_MUNI_BALTIMORE_FIRST = 2016;
const EVERY = 4;
/** 2019 Md. Laws ch. 770 (the 95th-day certificate deadline) took effect on 1 June 2019. */
export const MD_MUNI_CH_770_FROM: IsoDate = '2019-06-01';
const BEFORE_CH_770: IsoDate = '2019-05-31';
/** The day from which the current text of 8-201(b) is cited, after the last one-time primary date. */
const PRIMARY_RULE_FROM: IsoDate = '2025-01-01';
/** The principal political parties nominate at the primary (Election Law 8-202(a)). */
const PRINCIPAL_PARTIES = ['democratic', 'republican'] as const;
const APRIL = 4;
const AUGUST = 8;

const NINE_PM: LocalTime = '21:00';
const FIVE_PM: LocalTime = '17:00';

function statute(article: string, section: string): string {
  return `${STATUTE}?article=${article}&section=${section}&enactments=false`;
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY_2016 = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i), as the State Board of Elections’ 2016 calendar applies it',
  CAL_2016,
  'Primary Election Day: Presidential Primary & Baltimore City Municipal Primary Fourth Tuesday in April. EL § 8-201(a)(2)(i)',
  '2016-01-01',
  BEFORE_CH_770,
);
const PRIMARY_2020 = cite(
  'Governor’s Proclamation (2020), as the State Board of Elections’ 2020 calendar publishes it',
  CAL_2020,
  "Primary Election Day: Presidential Primary & Baltimore City Municipal Primary. Governor's Proclamation",
  '2020-01-01',
  '2020-12-31',
);
const PRIMARY_2024 = cite(
  '2023 Md. Laws ch. 152, § 2',
  CH_152_2023,
  'That, notwithstanding § 8–201 of the Election Law Article, in 2024, the statewide primary election and the primary election for municipal offices in Baltimore City shall be held on the second Tuesday in May.',
  '2023-10-01',
  '2024-12-31',
);
const PRIMARY_RULE = cite(
  'Md. Code, Election Law § 8-201(b)',
  statute('gel', '8-201'),
  '(b) In Baltimore City, there shall be a primary election for municipal offices on the fourth Tuesday in April in the year in which the President of the United States is elected.',
  PRIMARY_RULE_FROM,
);

const GENERAL_MAYOR = cite(
  'Baltimore City Charter, Art. IV, § 1(a)(1)',
  `${CHARTER}/IV/index.full.html`,
  '(1) The voters of Baltimore City shall elect a Mayor on the Tuesday next after the first Monday in November 2016, and on the same day and month in every succeeding fourth year.',
  '2016-01-01',
);
const GENERAL_COMPTROLLER = cite(
  'Baltimore City Charter, Art. V, § 1(a)(1)',
  `${CHARTER}/V/index.full.html`,
  '(1) The voters of Baltimore City shall elect a Comptroller of the City on the Tuesday next after the first Monday in November 2016, and on the same day and month in every succeeding fourth year.',
  '2016-01-01',
);
const GENERAL_COUNCIL = cite(
  'Baltimore City Charter, Art. III, § 2(a)(1)',
  `${CHARTER}/III/index.full.html`,
  '(1) The voters shall elect the members of the City Council on the Tuesday next after the first Monday in November 2016, and on the same day and month in every succeeding fourth year.',
  '2016-01-01',
);

/** Whether Baltimore City elects its municipal offices in `year`. */
export function isBaltimoreYear(year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= MD_MUNI_BALTIMORE_FIRST &&
    (year - MD_MUNI_BALTIMORE_FIRST) % EVERY === 0
  );
}

function fourthTuesdayInApril(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 4);
}

/** The day of Baltimore City's municipal primary in a municipal year, with its citation. */
export function baltimorePrimary(year: number): Computed<IsoDate> {
  if (year === 2020) {
    return computed('2020-06-02', PRIMARY_2020);
  }
  if (year === 2024) {
    // The second Tuesday in May.
    return computed(nthWeekdayOfMonth(2024, 5, TUESDAY, 2), PRIMARY_2024);
  }
  if (year < 2020) {
    return computed(fourthTuesdayInApril(year), PRIMARY_2016);
  }
  return computed(fourthTuesdayInApril(year), PRIMARY_RULE);
}

/**
 * The primary day the filing deadlines count from: the day the law in force when the certificates
 * were filed set. In 2020 that was the fourth Tuesday in April; the Governor's proclamation moved
 * the primary to 2 June after the filing deadline had passed, and the State Board's 2020 calendar
 * keeps the deadline at 24 January.
 */
function filingPrimaryDay(year: number): IsoDate {
  return year === 2020 ? fourthTuesdayInApril(year) : baltimorePrimary(year).value;
}

function generalCitation(office: OfficeRef): Citation {
  switch (office.officeTypeId) {
    case 'mayor':
      return GENERAL_MAYOR;
    case 'city-officer':
      return GENERAL_COMPTROLLER;
    default:
      return GENERAL_COUNCIL;
  }
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case MD_MUNI_CHARTER_DATE:
      // Each charter sets its own days (D-330).
      return [];
    case MD_MUNI_BALTIMORE: {
      if (!isBaltimoreYear(year)) {
        return [];
      }
      const primary = baltimorePrimary(year);
      return [
        ...PRINCIPAL_PARTIES.map((party): ContestOut => ({
          date: primary.value,
          kind: 'primary',
          party,
          dateCitation: primary.citation,
          electsOutright: false,
        })),
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: generalCitation(office),
          electsOutright: false,
        },
      ];
    }
    default:
      throw new RangeError(`md municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks of Baltimore City's offices.

const CERTIFICATE_2016 = cite(
  'Md. Code, Election Law § 5-303(a)(2) (the text 2019 Md. Laws ch. 770 struck)',
  CH_770_2019,
  'a certificate of candidacy shall be filed not later than 9 p.m. on the [Wednesday that is 83 days] 95TH DAY before the day on which the primary election will be held.',
  '2016-01-01',
  BEFORE_CH_770,
);
const CERTIFICATE = cite(
  'Md. Code, Election Law § 5-303(a)(2)',
  statute('gel', '5-303'),
  '(2) for any other regularly scheduled election, a certificate of candidacy shall be filed not later than 9 p.m. on the 95th day before the day on which the primary election will be held.',
  MD_MUNI_CH_770_FROM,
);
const WITHDRAWAL = cite(
  'Md. Code, Election Law § 5-502(a)',
  statute('gel', '5-502'),
  '(a) Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title.',
  MD_MUNI_CH_770_FROM,
);
const WITHDRAWAL_DAYS = 10;
const CERTIFICATE_DAYS = 95;
const CERTIFICATE_DAYS_2016 = 83;

const FEE_150 = cite(
  'Md. Code, Election Law § 5-401(b)(8) to (10)(i)',
  statute('gel', '5-401'),
  '(8) Mayor of the City of Baltimore $150 (9) Comptroller of the City of Baltimore $150 (10) City Council of Baltimore: (i) President $150',
  MD_MUNI_CH_770_FROM,
);
const FEE_50 = cite(
  'Md. Code, Election Law § 5-401(b)(10)(iii)',
  statute('gel', '5-401'),
  '(iii) member voted on by less than the entire City of Baltimore $50',
  MD_MUNI_CH_770_FROM,
);
const WRITE_IN_NO_FEE = cite(
  'Md. Code, Election Law § 5-401(a)(1)',
  statute('gel', '5-401'),
  '(a) (1) This section does not apply to a write–in candidate.',
  MD_MUNI_CH_770_FROM,
);
const BALTIMORE_BOARD = cite(
  'Md. Code, Election Law §§ 5-302(c)(1), 1-101(p)',
  statute('gel', '5-302'),
  'If the candidacy is for an office other than an office described in subsection (b) of this section, the certificate of candidacy shall be filed with the local board of the applicable county. … (p) “County” means a county of the State or Baltimore City.',
  MD_MUNI_CH_770_FROM,
);
/** The filing fee of each Baltimore City entry, in cents, by the template key. */
const FEES: Readonly<Record<string, readonly [number, Citation]>> = {
  'baltimore-mayor': [15_000, FEE_150],
  'baltimore-comptroller': [15_000, FEE_150],
  'baltimore-council-president': [15_000, FEE_150],
  'baltimore-council': [5_000, FEE_50],
};

const PETITION_2016 = cite(
  'Md. Code, Election Law § 5-703(d) and (f), as the State Board of Elections’ 2016 calendar applies it',
  CAL_2016,
  'Deadline for general election petition candidate to file with SBE or the appropriate local board the Certificate of Candidacy and candidacy petition. 1st Monday in August. EL § 5-703(d) & (f)',
  '2016-01-01',
  BEFORE_CH_770,
);
const PETITION_CERTIFICATE = cite(
  'Md. Code, Election Law § 5-703(d)(1)',
  statute('gel', '5-703'),
  '(d) (1) A candidate for public office who seeks nomination by petition shall file a certificate of candidacy not later than 5 p.m. on the first Monday in August in the year of the general election for the office.',
  MD_MUNI_CH_770_FROM,
);
const PETITION_DUE = cite(
  'Md. Code, Election Law § 5-703(f)(1)',
  statute('gel', '5-703'),
  '(f) (1) Except as provided in paragraph (2) of this subsection, a petition that contains the required number of signatures specified under subsection (e)(1) of this section shall be filed with the appropriate board by 5 p.m. on the first Monday in August in the year in which the general election is held.',
  MD_MUNI_CH_770_FROM,
);
const PETITION_SIGNERS = cite(
  'Md. Code, Election Law § 5-703(e)(1)',
  statute('gel', '5-703'),
  '(e) (1) A candidate who seeks nomination by petition may not have the candidate’s name placed on the general election ballot unless the candidate files with the appropriate board petitions signed by the lesser of 10,000 registered voters or 1% of the total number of registered voters who are eligible to vote for the office for which the nomination by petition is sought, except that the petitions shall be signed by at least 250 registered voters who are eligible to vote for the office.',
  MD_MUNI_CH_770_FROM,
);
/** "The lesser of" 10,000 and 1%: the stated number, the most a candidate can be asked for. */
const PETITION_SIGNERS_MAX = 10_000;

const WRITE_IN_2016 = cite(
  'Md. Code, Election Law §§ 5-303(c) and 10-301.1, as the State Board of Elections’ 2016 calendar applies them',
  CAL_2016,
  'Earlier of 7th day preceding the start of early voting or within 7 days after expenditure of $51 to promote candidacy.',
  '2016-01-01',
  BEFORE_CH_770,
);
const WRITE_IN_2020 = cite(
  'Md. Code, Election Law § 5-303(c); early voting as the State Board adopted it for 2020, as its 2020 calendar publishes it',
  CAL_2020,
  'Early voting for the general election begins. 2nd Monday before an election through the Monday before an election. State Board adopted 8/12/2020 meeting',
  '2020-01-01',
  '2020-12-31',
);
const WRITE_IN = cite(
  'Md. Code, Election Law §§ 5-303(c)(2) and 10-301.1(c)(1)',
  statute('gel', '5-303'),
  '(c) Except as provided in subsection (d) of this section, the certificate of candidacy for the election of a write–in candidate shall be filed by the earlier of: (1) 7 days after a total expenditure of at least $51 is made to promote the candidacy by a campaign finance entity of the candidate; or (2) 5 p.m. on the 7th day preceding the start of early voting for which the certificate is filed.',
  MD_MUNI_CH_770_FROM,
);
const WRITE_IN_DAYS = 7;

/** The second weekday `weekday` before `date` (exclusive). */
function secondWeekdayBefore(date: IsoDate, weekday: typeof MONDAY | typeof THURSDAY): IsoDate {
  const first = firstWeekdayOnOrAfter(addDays(date, -7), weekday);
  const firstBefore = first < date ? first : addDays(first, -7);
  return addDays(firstBefore, -7);
}

/** A date the statute computes, moved to the next regular business day (Election Law 1-301(b)). */
function rolled(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(Number(date.slice(0, 4))));
}

/** The certificate of candidacy deadline for the primary of `year`. */
export function certificateDeadline(year: number, holidays: StateHolidays): Computed<IsoDate> {
  const primary = filingPrimaryDay(year);
  if (primary < MD_MUNI_CH_770_FROM) {
    return computed(rolled(daysBefore(primary, CERTIFICATE_DAYS_2016), holidays), CERTIFICATE_2016);
  }
  return computed(rolled(daysBefore(primary, CERTIFICATE_DAYS), holidays), CERTIFICATE);
}

function partyPrimaryTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const closes = certificateDeadline(year, holidays);
  const current = closes.citation === CERTIFICATE;
  const fee = FEES[office.templateKey];
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: closes,
    closesTime: computed(NINE_PM, closes.citation),
    petitionOpens: null,
    petitionDue: null,
    fee:
      current && fee !== undefined
        ? computed<FeeRule>({ kind: 'fixed', cents: fee[0] }, fee[1])
        : null,
    signatures: computed({ kind: 'none' } as const, closes.citation),
    alternatives: [],
    whereToFile: current
      ? computed('the Baltimore City Board of Elections', BALTIMORE_BOARD)
      : null,
    withdrawalDeadline: current
      ? computed(rolled(addDays(closes.value, WITHDRAWAL_DAYS), holidays), WITHDRAWAL)
      : null,
  };
}

function independentTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const due = nthWeekdayOfMonth(year, AUGUST, MONDAY, 1);
  if (contest.date < MD_MUNI_CH_770_FROM) {
    return {
      track: 'independent',
      opensOn: null,
      closesOn: computed(due, PETITION_2016),
      closesTime: null,
      petitionOpens: null,
      petitionDue: computed(due, PETITION_2016),
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: computed('the Baltimore City Board of Elections', PETITION_2016),
      withdrawalDeadline: null,
    };
  }
  const fee = FEES[office.templateKey];
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(due, PETITION_CERTIFICATE),
    closesTime: computed(FIVE_PM, PETITION_CERTIFICATE),
    petitionOpens: null,
    petitionDue: computed(due, PETITION_DUE),
    fee: fee !== undefined ? computed<FeeRule>({ kind: 'fixed', cents: fee[0] }, fee[1]) : null,
    signatures: computed({ kind: 'fixed', count: PETITION_SIGNERS_MAX }, PETITION_SIGNERS),
    alternatives: [],
    whereToFile: computed('the Baltimore City Board of Elections', BALTIMORE_BOARD),
    withdrawalDeadline: null,
  };
}

/** The write-in certificate deadline for the general election on `general`. */
export function writeInDeadline(general: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const year = Number(general.slice(0, 4));
  if (year === 2020) {
    // Early voting began on the second Monday before the election (State Board, 2020).
    const start = secondWeekdayBefore(general, MONDAY);
    return computed(rolled(daysBefore(start, WRITE_IN_DAYS), holidays), WRITE_IN_2020);
  }
  // Early voting begins on the second Thursday before the election (10-301.1(c)(1)).
  const start = secondWeekdayBefore(general, THURSDAY);
  const citation = general < MD_MUNI_CH_770_FROM ? WRITE_IN_2016 : WRITE_IN;
  return computed(rolled(daysBefore(start, WRITE_IN_DAYS), holidays), citation);
}

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closes = writeInDeadline(contest.date, holidays);
  const current = closes.citation === WRITE_IN;
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: closes,
    // The 5 p.m. hour is the current text's; the 2016 and 2020 citations do not state it as a rule.
    closesTime: current ? computed(FIVE_PM, WRITE_IN) : null,
    petitionOpens: null,
    petitionDue: null,
    fee: current ? computed({ kind: 'none' } as const, WRITE_IN_NO_FEE) : null,
    signatures: computed({ kind: 'none' } as const, closes.citation),
    alternatives: [],
    whereToFile: current
      ? computed('the Baltimore City Board of Elections', BALTIMORE_BOARD)
      : null,
    withdrawalDeadline: null,
  };
}

/** Whether the contest is Baltimore City's regular primary or general election. */
function isBaltimoreContest(contest: ContestRef): boolean {
  const year = Number(contest.date.slice(0, 4));
  if (!isBaltimoreYear(year)) {
    return false;
  }
  return contest.kind === 'primary'
    ? contest.date === baltimorePrimary(year).value
    : contest.kind === 'general' && contest.date === novemberElectionDay(year);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case MD_MUNI_CHARTER_FILING:
      // A municipal election other than Baltimore City's is not an election under the Election
      // Law Article; each charter or ordinance sets its filing.
      return [];
    case MD_MUNI_BALTIMORE_FILING:
      if (!isBaltimoreContest(contest)) {
        return [];
      }
      if (contest.kind === 'primary') {
        return [partyPrimaryTrack(office, contest, holidays)];
      }
      // The State Board's calendars publish the write-in deadline for the general election only.
      return [independentTrack(office, contest), writeInTrack(contest, holidays)];
    default:
      throw new RangeError(`md municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; no step moves.

/** The office types whose run plan this part answers. */
export const MD_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(MD_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < MD_MUNI_CH_770_FROM) {
    return null;
  }
  return {
    state: 'MD',
    validFrom: MD_MUNI_CH_770_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Maryland's municipal family: Baltimore City's offices and the charter municipalities'. */
export const mdMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MD_MUNI_BALTIMORE, MD_MUNI_CHARTER_DATE],
  trackSets: [MD_MUNI_BALTIMORE_FILING, MD_MUNI_CHARTER_FILING],
  runPlanOfficeTypes: [...MD_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => mdLocalCertification(contest),
  runPlan,
};
