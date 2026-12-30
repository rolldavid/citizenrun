// Nebraska's counties family part (D-950, D-951): the even-year contests, filing tracks,
// certification and run plans of the county offices elected on the partisan ballot under Neb. Rev.
// Stat. 32-517 to 32-529. The schedule gives the day and the parity of the year; which of those
// years an office is elected in follows from its template's stagger groups (PIPE-expand step 8),
// except Douglas County's commissioner districts, whose years 32-528(1) gives by district number
// and this part gives by template key. A district of another county's board has no years a cited
// source gives, so the expansion reads them as not known yet (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

export const NE_COUNTY_PARTISAN = 'ne_county_partisan';
/** Nonpartisan county boards filed for the general election only (32-531, 32-606(2)). */
export const NE_COUNTY_NONPARTISAN = 'ne_county_nonpartisan';

const STATE = 'NE';
const STATUTES = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
const LB287 = 'https://nebraskalegislature.gov/FloorDocs/108/PDF/Slip/LB287.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
  citation = `Neb. Rev. Stat. ${section}`,
  sourceUrl = `${STATUTES}${section}`,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (32-401, 32-403). Laws 2025, LB521, sec. 31 left 32-401's first sentence as it
// was, so one version serves every year the part answers.
const PRIMARY_DAY = cite(
  '32-401',
  'The statewide primary election shall be held on the first Tuesday after the second Monday in May in even-numbered years.',
  '1994-01-01',
);
const GENERAL_DAY = cite(
  '32-403',
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
  '1994-01-01',
);

// The filing periods of 32-606(1), whose words Laws 2024, LB287, sec. 27 shows unchanged from the
// text Laws 2021, LB285 gave it (operative 28 August 2021).
const LB285_OPERATIVE = '2021-08-28';
const INCUMBENT_PERIOD = cite(
  '32-606(1)',
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and February 15 prior to the date of the primary election.',
  LB285_OPERATIVE,
  null,
  'Neb. Rev. Stat. 32-606(1)',
  `${STATUTES}32-606`,
);
const OTHERS_PERIOD = cite(
  '32-606(1)',
  'All other candidates shall file for office between January 5 and March 1 prior to the date of the primary election.',
  LB285_OPERATIVE,
  null,
  'Neb. Rev. Stat. 32-606(1)',
  `${STATUTES}32-606`,
);
const GENERAL_INCUMBENT_PERIOD = cite(
  '32-606(2)',
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and July 15 prior to the date of the general election.',
  LB285_OPERATIVE,
  null,
  'Neb. Rev. Stat. 32-606(2)',
  `${STATUTES}32-606`,
);
const GENERAL_OTHERS_PERIOD = cite(
  '32-606(2)',
  'All other candidates shall file for office between January 5 and August 1 prior to the date of the general election.',
  LB285_OPERATIVE,
  null,
  'Neb. Rev. Stat. 32-606(2)',
  `${STATUTES}32-606`,
);
const WEED_BOARD_ELECTION = cite(
  '32-531',
  'After the initial appointments to the county weed district board in counties in which the members are elected, the two members from cities, villages, or townships shall thereafter be elected at the statewide general election in 1994 and each four years thereafter, and the three members from rural areas shall be elected at the statewide general election in 1996 and each four years thereafter.',
  '1994-01-01',
);
const NO_FEE_PER_DIEM = cite(
  '32-608(4)',
  'No filing fee shall be required for any candidate filing for an office in which a per diem is paid rather than a salary or for which there is a salary of less than five hundred dollars per year.',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-608(4)',
  `${STATUTES}32-608`,
);

/** 32-206(3): a filing due on a day is due by 5 p.m., and a weekend or legal holiday moves it on. */
const FIVE_PM = cite(
  '32-206(3)',
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
  '2018-07-19',
  null,
  'Neb. Rev. Stat. 32-206(3)',
  `${STATUTES}32-206`,
);

// 32-615(1): the write-in affidavit's last day. Laws 2022, LB843, sec. 25 changed only its first
// day, so its last day is the same in every year the part answers.
const WRITE_IN_DUE = cite(
  '32-615(1)',
  'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-615(1)',
  `${STATUTES}32-615`,
);
const DECLINE_BY_MARCH_1 = cite(
  '32-622(1)',
  'If any person who has filed for elective office pursuant to subsection (1) of section 32-606 notifies the filing officer in writing duly acknowledged by March 1 before the primary election that he or she declines to be a candidate, the name shall not be printed on the primary election ballot, but no declination shall be effective after such date.',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-622(1)',
  `${STATUTES}32-622`,
);

// 32-617(1): the petition's last day. September 1 for every office until Laws 2025, LB521, sec. 42
// (operative three calendar months after the 2025 session adjourned on 3 June, sec. 83) gave
// partisan offices August 1.
const LB521_OPERATIVE = '2025-09-03';
const PETITION_DUE: readonly Versioned<{ readonly month: number; readonly citation: Citation }>[] =
  [
    {
      validFrom: '2022-01-01',
      validTo: '2025-09-02',
      rule: {
        month: 9,
        citation: cite(
          '32-617(1)',
          'petitions shall be filed by September 1 in the year of the general election',
          '2022-01-01',
          '2025-09-02',
          'Neb. Rev. Stat. 32-617(1), as set out in Laws 2024, LB287, sec. 33',
          LB287,
        ),
      },
    },
    {
      validFrom: LB521_OPERATIVE,
      validTo: null,
      rule: {
        month: 8,
        citation: cite(
          '32-617(1)',
          'such petitions shall be filed by August 1 in the year of the general election for partisan offices and September 1 in the year of the general election for nonpartisan offices, and all signed petitions not filed with the filing officer by such date shall become invalid.',
          LB521_OPERATIVE,
          null,
          'Neb. Rev. Stat. 32-617(1)',
          `${STATUTES}32-617`,
        ),
      },
    },
  ];

const FEE = cite(
  '32-608(2)(a)',
  'For the office of United States Senator, state officers, including members of the Legislature, Representatives in Congress, county officers, and city or village officers, except the mayor or council members of cities having a home rule charter, a sum equal to one percent of the annual salary as of November 30 of the year preceding the election for the office for which he or she files as a candidate;',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-608(2)(a)',
  `${STATUTES}32-608`,
);
const WRITE_IN_FEE = cite(
  '32-608(3)',
  'All declared write-in candidates shall pay the filing fees that are required for the office at the time that they present the write-in affidavit to the filing officer.',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-608(3)',
  `${STATUTES}32-608`,
);
const WHERE_TO_FILE = cite(
  '32-607(2)(b)',
  'For officers elected within a county, in the office of the election commissioner or county clerk;',
  '2022-01-01',
  null,
  'Neb. Rev. Stat. 32-607(2)(b)',
  `${STATUTES}32-607`,
);

// 32-1033: the last day to deliver certificates of nomination and of election. Laws 2022, LB843,
// sec. 39 (no operative clause, so three calendar months after the session adjourned on 20 April
// 2022) replaced "within forty days after the election" with the sixth Monday.
const LB843_OPERATIVE = '2022-07-21';
const CERTIFICATES = cite(
  '32-1033',
  'The election commissioner or county clerk shall, on or before the sixth Monday after the election, prepare, sign, and deliver a certificate of nomination or a certificate of election to each person whom the county canvassing board has declared to have received the highest vote for county, city, or village offices.',
  LB843_OPERATIVE,
);

/**
 * The parties whose primaries the Board of State Canvassers' reports show for each primary the
 * fixtures reproduce ("Total Voting by Party": Republican, Democratic, Libertarian, Legal Marijuana
 * NOW, in the 2022, 2024 and 2026 reports). A later year takes the last report's parties until its
 * own report is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'legal_marijuana_now', 'libertarian', 'republican']],
  [2024, ['democratic', 'legal_marijuana_now', 'libertarian', 'republican']],
  [2026, ['democratic', 'legal_marijuana_now', 'libertarian', 'republican']],
]);
const LAST_REPORTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_REPORTED_YEAR)) ?? [];
}

// Douglas County's commissioners (32-528(1)): a board of seven or more elects its odd-numbered
// districts at the general election of 1994 and every fourth year after, its even-numbered
// districts at that of 1996 and every fourth year after.
const SEVEN_MEMBER_CYCLES = cite(
  '32-528(1)',
  'In counties having a county board of seven or more commissioners, one commissioner shall be elected in each odd-numbered commissioner district at the statewide general election in 1994 and each four years thereafter, and one commissioner shall be elected in each even-numbered commissioner district at the statewide general election in 1996 and each four years thereafter.',
  '1994-01-01',
  null,
  'Neb. Rev. Stat. 32-528(1)',
  `${STATUTES}32-528`,
);
const DOUGLAS_DISTRICT = /^douglas-commissioner-district-([1-7])$/;
const SEVEN_COMMISSIONER_TEMPLATE = 'county-commissioners-7';
const SEVEN_COMMISSIONER_DISTRICT = /:district-([1-7])$/u;

function officeDistrictKey(office: Pick<OfficeRef, 'districtKey'>): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  return typeof districtKey === 'string' ? districtKey : undefined;
}

/** The first year of a keyed office's four-year cycle, or null when the office gives none. */
function keyedFirstYear(office: OfficeRef): number | null {
  const match = DOUGLAS_DISTRICT.exec(office.templateKey);
  if (match !== null) {
    return Number(match[1]) % 2 === 1 ? 1994 : 1996;
  }
  const districtKey = officeDistrictKey(office);
  if (office.templateKey === SEVEN_COMMISSIONER_TEMPLATE && districtKey !== undefined) {
    const distMatch = SEVEN_COMMISSIONER_DISTRICT.exec(districtKey);
    if (distMatch !== null) {
      return Number(distMatch[1]) % 2 === 1 ? 1994 : 1996;
    }
  }
  return null;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ne counties: no rules for ${String(year)}`);
  }
}

function assertSchedule(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== NE_COUNTY_PARTISAN && id !== NE_COUNTY_NONPARTISAN) {
    throw new RangeError(`ne counties: unknown ${kind} ${id}`);
  }
}

/** The first Tuesday after the second Monday in May (32-401). */
function primaryDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 2), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertSchedule(office.schedule, 'schedule');
  if (year % 2 !== 0) {
    return [];
  }
  if (office.schedule === NE_COUNTY_NONPARTISAN) {
    return [
      {
        date: novemberElectionDay(year),
        kind: 'general',
        party: null,
        dateCitation: WEED_BOARD_ELECTION,
        electsOutright: false,
      },
    ];
  }
  const first = keyedFirstYear(office);
  if (first !== null && (year - first) % 4 !== 0) {
    return [];
  }
  const primary = primaryDate(year);
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: first === null ? GENERAL_DAY : SEVEN_MEMBER_CYCLES,
    electsOutright: false,
  };
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general,
  ];
}

/** `day` of `month` in the contest's year, moved past a weekend or legal holiday (32-206(3)). */
function rolledDay(year: number, month: number, day: number, holidays: StateHolidays): IsoDate {
  const date = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return roll(date, 'next_business_day', holidays(year));
}

/** The second Friday before the election day, moved past a legal holiday (32-615(1), 32-206(3)). */
function writeInDue(election: IsoDate, holidays: StateHolidays): IsoDate {
  let friday = addDays(election, -1);
  while (weekdayOf(friday) !== FRIDAY) {
    friday = addDays(friday, -1);
  }
  const due = addDays(friday, -7);
  return roll(due, 'next_business_day', holidays(Number(due.slice(0, 4))));
}

type TrackFields = Pick<TrackOut, 'track' | 'opensOn' | 'closesOn' | 'petitionDue' | 'fee'> & {
  readonly signatures?: TrackOut['signatures'];
  readonly withdrawalDeadline?: Computed<IsoDate> | null;
};

function track(fields: TrackFields): TrackOut {
  return {
    ...fields,
    closesTime: computed('17:00', FIVE_PM),
    petitionOpens: null,
    signatures: fields.signatures ?? null,
    alternatives: [],
    whereToFile: computed('the election commissioner or county clerk', WHERE_TO_FILE),
    withdrawalDeadline: fields.withdrawalDeadline ?? null,
  };
}

const PERCENT_FEE = { kind: 'percent_of_annual_pay', percent: 1 } as const;

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  return track({
    track: 'write_in',
    opensOn: null,
    closesOn: computed(writeInDue(contest.date, holidays), WRITE_IN_DUE),
    petitionDue: null,
    fee: computed(PERCENT_FEE, WRITE_IN_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN_DUE),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertSchedule(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === NE_COUNTY_NONPARTISAN) {
    if (contest.kind !== 'general') {
      return [];
    }
    const opens = (citation: Citation) => computed(`${String(year)}-01-05`, citation);
    const noFee = computed({ kind: 'none' } as const, NO_FEE_PER_DIEM);
    return [
      track({
        track: 'incumbent',
        opensOn: opens(GENERAL_INCUMBENT_PERIOD),
        closesOn: computed(rolledDay(year, 7, 15, holidays), GENERAL_INCUMBENT_PERIOD),
        petitionDue: null,
        fee: noFee,
        signatures: computed({ kind: 'none' } as const, GENERAL_INCUMBENT_PERIOD),
      }),
      track({
        track: 'nonpartisan',
        opensOn: opens(GENERAL_OTHERS_PERIOD),
        closesOn: computed(rolledDay(year, 8, 1, holidays), GENERAL_OTHERS_PERIOD),
        petitionDue: null,
        fee: noFee,
        signatures: computed({ kind: 'none' } as const, GENERAL_OTHERS_PERIOD),
      }),
      track({
        track: 'write_in',
        opensOn: opens(WRITE_IN_DUE),
        closesOn: computed(writeInDue(contest.date, holidays), WRITE_IN_DUE),
        petitionDue: null,
        fee: noFee,
        signatures: computed({ kind: 'none' } as const, WRITE_IN_DUE),
      }),
    ];
  }
  if (contest.kind === 'primary') {
    const opens = (citation: Citation) => computed(`${String(year)}-01-05`, citation);
    const decline = computed(rolledDay(year, 3, 1, holidays), DECLINE_BY_MARCH_1);
    return [
      track({
        track: 'incumbent',
        opensOn: opens(INCUMBENT_PERIOD),
        closesOn: computed(rolledDay(year, 2, 15, holidays), INCUMBENT_PERIOD),
        petitionDue: null,
        fee: computed(PERCENT_FEE, FEE),
        signatures: computed({ kind: 'none' } as const, INCUMBENT_PERIOD),
        withdrawalDeadline: decline,
      }),
      track({
        track: 'party_primary',
        opensOn: opens(OTHERS_PERIOD),
        closesOn: computed(rolledDay(year, 3, 1, holidays), OTHERS_PERIOD),
        petitionDue: null,
        fee: computed(PERCENT_FEE, FEE),
        signatures: computed({ kind: 'none' } as const, OTHERS_PERIOD),
        withdrawalDeadline: decline,
      }),
      writeInTrack(contest, holidays),
    ];
  }
  if (contest.kind === 'general') {
    const petition = selectVersion(PETITION_DUE, contest.date);
    const due = computed(rolledDay(year, petition.month, 1, holidays), petition.citation);
    return [
      track({
        track: 'independent',
        opensOn: null,
        closesOn: due,
        petitionDue: due,
        fee: computed(PERCENT_FEE, FEE),
      }),
      writeInTrack(contest, holidays),
    ];
  }
  return [];
}

/** The sixth Monday after the election (32-1033), moved past a legal holiday (32-206(3)). */
function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (contest.date < CERTIFICATES.validFrom) {
    return null;
  }
  const sixthMonday = addDays(firstWeekdayAfter(contest.date, MONDAY), 35);
  const date = roll(sixthMonday, 'next_business_day', holidays(Number(sixthMonday.slice(0, 4))));
  return computed(date, CERTIFICATES);
}

// The run plan (PIPE-runplan-format): the generic steps, each with its generic `when`, anchor and
// form kinds, with the sections a county candidate reads, and the candidate committee of the
// Nebraska Political Accountability and Disclosure Act after the declaration.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string, citation = `Neb. Rev. Stat. ${section}`): Note {
  return { quote, sourceUrl: `${STATUTES}${section}`, ruleCitation: citation };
}

const QUALIFIED = note(
  '32-602',
  'Any person seeking an elective office shall be a registered voter at the time of filing for the office pursuant to section 32-606 or 32-611.',
  'Neb. Rev. Stat. 32-602(1)',
);
const PARTY_MEMBER = note(
  '32-602',
  'If a person is filing for a partisan office, he or she shall be a registered voter affiliated with the appropriate political party if required pursuant to section 32-702.',
  'Neb. Rev. Stat. 32-602(2)',
);
const PETITION = note(
  '32-617',
  'A sample copy of the petition shall be filed with the filing officer prior to circulation.',
  'Neb. Rev. Stat. 32-617(1)',
);
const FILING_FORM = note(
  '32-606',
  'Any candidate may place his or her name on the primary election ballot by filing a candidate filing form prescribed by the Secretary of State as provided in section 32-607.',
  'Neb. Rev. Stat. 32-606(1)',
);
const WRITE_IN_AFFIDAVIT = note(
  '32-615',
  'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
  'Neb. Rev. Stat. 32-615(1)',
);
const FEE_FIRST = note(
  '32-608',
  'No candidate filing forms shall be filed until the proper payment or the proper receipt showing the payment of such filing fee is presented to the filing officer.',
  'Neb. Rev. Stat. 32-608(1)',
);
const FILING_OFFICER = note(
  '32-607',
  'For officers elected within a county, in the office of the election commissioner or county clerk;',
  'Neb. Rev. Stat. 32-607(2)(b)',
);
// 49-1445(1) states a threshold, not a date, so the step has no anchor (D-330).
const COMMITTEE = note(
  '49-1445',
  'A candidate shall form a candidate committee upon raising, receiving, or expending more than five thousand dollars in a calendar year.',
  'Neb. Rev. Stat. 49-1445(1)',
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
const RUN_PLAN_VALID_FROM: IsoDate = '2022-01-05';

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const declaration =
    filer === 'write_in' ? WRITE_IN_AFFIDAVIT : filer === 'independent' ? PETITION : FILING_FORM;
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], QUALIFIED),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'independent' ? null : PARTY_MEMBER,
      ),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'independent' ? PETITION : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('register_committee', 'always', null, ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', [], FEE_FIRST),
      step('file_paperwork', 'always', 'closes_on', [], FILING_OFFICER),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // The filing form is signed before the filing officer or a notary (Secretary of State's
    // guide); no section read states a fee for it, and none requires a paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const NE_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'sheriff',
  'district-attorney',
  'county-assessor',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set([
  'party_primary',
  'incumbent',
  'independent',
  'write_in',
]);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(NE_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const neCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NE_COUNTY_PARTISAN, NE_COUNTY_NONPARTISAN],
  trackSets: [NE_COUNTY_PARTISAN, NE_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: NE_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
