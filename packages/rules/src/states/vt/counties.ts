// Vermont's counties family part (D-950, D-951): the contests, filing tracks, county pay and run
// plans of the county officers the counties fragment writes, the sheriff, the State's Attorney and
// the high bailiff of each county. Major party candidates file primary petitions and consent forms
// with the county clerk (17 V.S.A. §§ 2355 to 2357, 2361), independent candidates a statement of
// nomination and consent with the Secretary of State (17 V.S.A. §§ 2401, 2402); a last filing day on
// a Saturday, Sunday or legal holiday moves to the next day that is not one (17 V.S.A. § 2103(13)).
//
// Two schedules: vt_county_four_year gives the sheriff and the State's Attorney, elected for four
// years (Vt. Const. ch. II, § 50), the general election years 2022 + 4k; vt_county_two_year gives
// the high bailiff, elected biennially (Vt. Const. ch. II, § 43), every even year. The four-year
// cycle is anchored on the Secretary of State's official returns of the 2022 and 2026 general
// elections, which list both offices in every county; the 2024 returns list only the high bailiff.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const VT_COUNTY_FOUR_YEAR = 'vt_county_four_year';
export const VT_COUNTY_TWO_YEAR = 'vt_county_two_year';
export const VT_COUNTY_PARTISAN = 'vt_county_partisan';

const STATE = 'VT';
const STATUTES = 'https://legislature.vermont.gov/statutes/section/';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** A general election year of the four-year offices (the 2022 and 2026 official returns). */
const FOUR_YEAR_ANCHOR = 2022;
const SERVED_FROM: IsoDate = '2022-01-01';

/** 17 V.S.A. § <section> of chapter <chapter>, as the Vermont Statutes Online addresses it. */
function statute(title: string, chapter: string, section: string): string {
  return `${STATUTES}${title}/${chapter}/${section}`;
}

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  '17 V.S.A. § 2351',
  statute('17', '049', '02351'),
  'A primary election shall be held on the second Tuesday in August in each even-numbered year for the nomination of candidates of major political parties for all offices to be voted for at the succeeding general election, except candidates for President and Vice President of the United States, their electors, and justices of the peace.',
);
const GENERAL_DAY = cite(
  '17 V.S.A. § 2103(15)',
  statute('17', '041', '02103'),
  '“General election” means the election held on the first Tuesday after the first Monday in November, in even-numbered years.',
);

const PRIMARY_PETITION_WINDOW = cite(
  '17 V.S.A. § 2356(a)',
  statute('17', '049', '02356'),
  'Primary petitions for major party candidates shall be filed not earlier than the fourth Monday in April and not later than 5:00 p.m. on the fourth Thursday after the first Monday in May preceding the primary election prescribed by section 2351 of this chapter',
);
const PRIMARY_PETITION_DUE = cite(
  '17 V.S.A. §§ 2356(a), 2103(13)',
  statute('17', '049', '02356'),
  PRIMARY_PETITION_WINDOW.quote,
);
const PRIMARY_SIGNATURES = cite(
  '17 V.S.A. § 2355(2)',
  statute('17', '049', '02355'),
  'The number of signatures on primary petitions shall be not less than: (1) for State and congressional officers, 500; (2) for county officers or State senator, 100; and (3) for Representative to the General Assembly, 50.',
);
const PRIMARY_WHERE = cite(
  '17 V.S.A. § 2357(a)(2)',
  statute('17', '049', '02357'),
  'Primary petitions and consent forms shall be filed as follows: (1) For State and congressional officers, with the Secretary of State; (2) For county officers with the county clerk;',
);

const INDEPENDENT_WINDOW = cite(
  '17 V.S.A. § 2402(d)(1)',
  statute('17', '049', '02402'),
  'in the case of any other independent candidate, not earlier than the fourth Monday in April and not later than 5:00 p.m. on the Thursday preceding the primary election prescribed by section 2351 of this chapter',
);
const INDEPENDENT_DUE = cite(
  '17 V.S.A. §§ 2402(d)(1), 2103(13)',
  statute('17', '049', '02402'),
  INDEPENDENT_WINDOW.quote,
);
const INDEPENDENT_SIGNATURES = cite(
  '17 V.S.A. § 2402(b)(1)(C)',
  statute('17', '049', '02402'),
  'To constitute a valid nomination, a statement shall contain signatures of voters qualified to vote in an election for the office in question, equal in number to at least: (A) for presidential and vice presidential offices, 1,000; (B) for State and congressional offices, 500; (C) for county officers or State Senators, 100;',
);
const INDEPENDENT_WHERE = cite(
  '17 V.S.A. § 2401(a)',
  statute('17', '049', '02401'),
  'A person may be nominated and have the person’s name printed on the general election ballot for any office by filing a consent similar in form to the consent prescribed by section 2361 of this title and a statement of nomination with the Secretary of State.',
);

/**
 * The major parties whose primaries each year's official canvass reports (2022, 2024) or the
 * Secretary of State's turnout report by party (2026); a later year takes 2026's until its own
 * report is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'progressive', 'republican']],
  [2024, ['democratic', 'progressive', 'republican']],
  [2026, ['democratic', 'progressive', 'republican']],
]);
const LAST_REPORTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_REPORTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`vt counties: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in August (17 V.S.A. § 2351). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  if (office.schedule === VT_COUNTY_TWO_YEAR) {
    return true;
  }
  if (office.schedule === VT_COUNTY_FOUR_YEAR) {
    return (year - FOUR_YEAR_ANCHOR) % 4 === 0;
  }
  throw new RangeError(`vt counties: unknown schedule ${office.schedule}`);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryDate(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** `date`, moved past a Saturday, Sunday or legal holiday (17 V.S.A. § 2103(13)). */
function lastFilingDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(Number(date.slice(0, 4))));
}

/** The fourth Monday in April: the first filing day of both tracks. */
function firstFilingDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, MONDAY, 4);
}

/** The fourth Thursday after the first Monday in May (17 V.S.A. § 2356(a)). */
function primaryPetitionDay(year: number): IsoDate {
  const firstMonday = nthWeekdayOfMonth(year, 5, MONDAY, 1);
  return addDays(firstWeekdayAfter(firstMonday, THURSDAY), 21);
}

type TrackFields = Pick<
  TrackOut,
  'track' | 'opensOn' | 'closesOn' | 'closesTime' | 'petitionDue' | 'signatures' | 'whereToFile'
>;

function track(fields: TrackFields): TrackOut {
  return {
    ...fields,
    // No section read sets a day before which signatures may not be gathered, a filing fee or a
    // withdrawal day of the track itself.
    petitionOpens: null,
    fee: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

function partyPrimaryTrack(year: number, holidays: StateHolidays): TrackOut {
  const due = computed(lastFilingDay(primaryPetitionDay(year), holidays), PRIMARY_PETITION_DUE);
  return track({
    track: 'party_primary',
    opensOn: computed(firstFilingDay(year), PRIMARY_PETITION_WINDOW),
    closesOn: due,
    closesTime: computed('17:00', PRIMARY_PETITION_WINDOW),
    petitionDue: due,
    signatures: computed({ kind: 'fixed', count: 100 }, PRIMARY_SIGNATURES),
    whereToFile: computed('the county clerk', PRIMARY_WHERE),
  });
}

function independentTrack(year: number, holidays: StateHolidays): TrackOut {
  const due = computed(lastFilingDay(addDays(primaryDate(year), -5), holidays), INDEPENDENT_DUE);
  return track({
    track: 'independent',
    opensOn: computed(firstFilingDay(year), INDEPENDENT_WINDOW),
    closesOn: due,
    closesTime: computed('17:00', INDEPENDENT_WINDOW),
    petitionDue: due,
    signatures: computed({ kind: 'fixed', count: 100 }, INDEPENDENT_SIGNATURES),
    whereToFile: computed('the Secretary of State', INDEPENDENT_WHERE),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== VT_COUNTY_PARTISAN) {
    throw new RangeError(`vt counties: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  // A county write-in candidate files nothing (17 V.S.A. § 2370 names only the General Assembly,
  // State and federal offices), so no write-in track is returned.
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year, holidays)];
  }
  return [];
}

// County pay (D-317): 32 V.S.A. §§ 1182 and 1183 fix the sheriffs' and State's Attorneys' salaries
// in force from 12 July 2026, 10 January 2027 and 11 July 2027. A year takes the salary in force at
// its end; years before 2026 take none, because the amounts in force then were not read.
const SALARIES_URL = 'https://legislature.vermont.gov/statutes/fullchapter/32/015';
const SHERIFF_PAY = cite(
  '32 V.S.A. § 1182(a)',
  SALARIES_URL,
  'The sheriffs of all counties except Chittenden shall be entitled to receive salaries in the amount of $113,902.00 as of July 12, 2026, $116,180.00 as of January 10, 2027, and $122,873.00 as of July 11, 2027. The Sheriff of Chittenden County shall be entitled to an annual salary in the amount of $120,539.00 as of July 12, 2026, $122,950.00 as of January 10, 2027, and $128,975.00 as of July 11, 2027.',
);
const STATES_ATTORNEY_PAY = cite(
  '32 V.S.A. § 1183(a)',
  SALARIES_URL,
  'The State’s Attorneys shall be entitled to receive annual salaries as follows:',
);
const PAY_FROM_YEAR = 2026;
const CHITTENDEN = '50007';
/** Essex and Grand Isle Counties' State's Attorneys serve part time (24 V.S.A. § 362). */
const PART_TIME_ATTORNEYS: ReadonlySet<string> = new Set(['50009', '50013']);
const VT_COUNTIES: ReadonlySet<string> = new Set([
  '50001',
  '50003',
  '50005',
  '50007',
  '50009',
  '50011',
  '50013',
  '50015',
  '50017',
  '50019',
  '50021',
  '50023',
  '50025',
  '50027',
]);

/** [salary in force at the end of 2026, at the end of 2027 and after], whole dollars. */
function salaryOf(office: OfficeRef): readonly [number, number] | null {
  const county = office.countyGeoid;
  if (county === null || !VT_COUNTIES.has(county)) {
    return null;
  }
  if (office.officeTypeId === 'sheriff') {
    return county === CHITTENDEN ? [120_539, 128_975] : [113_902, 122_873];
  }
  if (office.officeTypeId === 'district-attorney') {
    if (county === CHITTENDEN) {
      return [161_076, 172_349];
    }
    return PART_TIME_ATTORNEYS.has(county) ? [115_557, 123_644] : [154_071, 164_852];
  }
  return null;
}

function countyPay(
  office: OfficeRef,
  year: number,
): Computed<{ amountCents: number; period: 'year' | 'month' }> | null {
  const salaries = salaryOf(office);
  if (salaries === null || year < PAY_FROM_YEAR) {
    return null;
  }
  const dollars = year === PAY_FROM_YEAR ? salaries[0] : salaries[1];
  const citation = office.officeTypeId === 'sheriff' ? SHERIFF_PAY : STATES_ATTORNEY_PAY;
  return computed(
    { amountCents: dollars * 100, period: 'year' as const },
    {
      ...citation,
      validFrom: '2026-07-12',
    },
  );
}

// The run plan (PIPE-runplan-format): the generic steps in the generic order, each with its
// generic `when`, anchor and form kinds. No campaign finance registration step: its section was not
// read (no `register_committee`).
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PRIMARY_NOMINATES = note(PRIMARY_DAY);
const PRIMARY_SIGNERS = note(
  cite(
    '17 V.S.A. § 2354(b)(1)',
    statute('17', '049', '02354'),
    'A voter’s signature shall not be valid unless at the time he or she signs, the voter is registered and qualified to vote for the candidate whose petition he or she signs.',
  ),
);
const INDEPENDENT_SIGNERS = note(
  cite(
    '17 V.S.A. § 2402(c)',
    statute('17', '049', '02402'),
    'A statement shall state that each signer is qualified to vote in an election for the office in question and that the voter’s residence is as set forth next to the voter’s name.',
  ),
);
const PRIMARY_CONSENT = note(
  cite(
    '17 V.S.A. § 2361(c)',
    statute('17', '049', '02361'),
    'The consent shall be filed on or before the day petitions are due. Unless a consent is filed, the candidate’s name shall not be printed on the primary ballot.',
  ),
);
const INDEPENDENT_CONSENT = note(INDEPENDENT_WHERE);
const PRIMARY_FILED = note(
  cite(
    '17 V.S.A. § 2357(b)',
    statute('17', '049', '02357'),
    'The public official designated to accept a petition shall not accept a nominating petition unless a completed and signed consent form is filed at the same time.',
  ),
);
const INDEPENDENT_FILED = note(
  cite(
    '17 V.S.A. § 2402(d)(2)',
    statute('17', '049', '02402'),
    'A public official receiving nominations shall not accept a petition unless a completed and signed consent form is filed at the same time.',
  ),
);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The run plans apply from the first filing day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const primary = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], primary ? PRIMARY_NOMINATES : null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        primary ? PRIMARY_SIGNERS : INDEPENDENT_SIGNERS,
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        primary ? PRIMARY_CONSENT : INDEPENDENT_CONSENT,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        primary ? PRIMARY_FILED : INDEPENDENT_FILED,
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized form or a paid notice of candidacy.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const VT_COUNTY_RUN_PLAN_TYPES = [
  'sheriff',
  'district-attorney',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(VT_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const vtCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [VT_COUNTY_FOUR_YEAR, VT_COUNTY_TWO_YEAR],
  trackSets: [VT_COUNTY_PARTISAN],
  runPlanOfficeTypes: VT_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The county canvassing committee meets on the third day after a primary (17 V.S.A. § 2368(2));
  // no section read fixes the day results are final, so none is computed (D-322).
  certificationDate: () => null,
  countyPay: ({ office, year }) => countyPay(office, year),
  runPlan,
};
