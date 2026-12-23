// Minnesota's courts (D-950): every justice of the supreme court and every judge of the court of
// appeals and of the district court is elected to a six-year term by the voters of the area the
// judge serves (Minn. Const. art. VI, sec. 7), each judgeship a separate nonpartisan office
// (Minn. Stat. 204B.06, subd. 6). The candidate files an affidavit of candidacy in the filing period
// for state offices, 84 to 70 days before the state primary (204B.09, subd. 1); a primary is held
// for a seat only when more than two file (204D.07, subd. 3), and the general election elects. A
// write-in candidate files a written request for the votes to be counted (204B.09, subd. 3).
// Minnesota holds no retention election.
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { mnStateGeneralCanvass } from './statewide.ts';

const REVISOR = 'https://www.revisor.mn.gov/statutes/cite/';
const REVISOR_2022 = 'https://www.revisor.mn.gov/statutes/2022/cite/';

/** The judicial seats' elections: the state primary and the state general election of even years. */
export const MN_COURT_STATE = 'mn_court_state';

/** The judicial districts of one county each: the 2nd (Ramsey) and the 4th (Hennepin). */
const SINGLE_COUNTY_DISTRICTS: ReadonlySet<string> = new Set([
  'district-court-judge-2',
  'district-court-judge-4',
]);
/** The supreme court and the court of appeals, voted on statewide. */
export const MN_COURT_APPELLATE = 'mn_court_appellate';
/** The district court, voted on by the judicial district. */
export const MN_COURT_DISTRICT = 'mn_court_district';

/** The office types this part answers the run plan of. */
export const MN_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/** The Minnesota Statutes 2022 text is the earliest edition the part cites. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** Laws 2025, chapter 39, article 8, section 46: the write-in request's 19th day, from 2026. */
const WRITE_IN_19TH_DAY_FROM: IsoDate = '2026-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const STATE_PRIMARY = cite(
  'Minn. Stat. 204D.03, subd. 1',
  `${REVISOR}204D.03`,
  'The state primary shall be held on the second Tuesday in August in each even-numbered year to select the nominees of the major political parties for partisan offices and the nominees for nonpartisan offices to be filled at the state general election, other than presidential electors.',
);
const STATE_GENERAL = cite(
  'Minn. Stat. 204D.03, subd. 2',
  `${REVISOR}204D.03`,
  'The state general election shall be held on the first Tuesday after the first Monday in November in each even-numbered year.',
);
const FILING_PERIOD = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'affidavits of candidacy and nominating petitions for county, state, and federal offices filled at the state general election shall be filed not more than 84 days nor less than 70 days before the state primary.',
);
const CLOSING_HOUR = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'No affidavit or petition shall be accepted later than 5:00 p.m. on the last day for filing.',
);
const WHERE_TO_FILE = cite(
  'Minn. Stat. 204B.09, subd. 1',
  `${REVISOR}204B.09`,
  'Affidavits and petitions for state offices must be filed with the secretary of state or with the county auditor of the county in which the candidate maintains residence.',
);
const SEAT_NAMED = cite(
  'Minn. Stat. 204B.06, subd. 6',
  `${REVISOR}204B.06`,
  'An individual who files as a candidate for the office of chief justice or associate justice of the supreme court, judge of the court of appeals, or judge of the district court shall state in the affidavit of candidacy the office of the particular justice or judge for which the individual is a candidate.',
);
const FEE = cite(
  'Minn. Stat. 204B.11, subd. 1',
  `${REVISOR}204B.11`,
  '(1) for the office of governor, lieutenant governor, attorney general, state auditor, secretary of state, representative in Congress, judge of the supreme court, judge of the court of appeals, or judge of the district court, $300;',
);
const PETITION_STATEWIDE = cite(
  'Minn. Stat. 204B.11, subd. 2',
  `${REVISOR}204B.11`,
  '(a) for a state office voted on statewide, or for president of the United States, or United States senator, 2,000;',
);
const PETITION_DISTRICT_JUDGE = cite(
  'Minn. Stat. 204B.11, subd. 2',
  `${REVISOR}204B.11`,
  '(c) for a county or legislative office, or for the office of district judge, 500; and',
);
const BY_PRIMARY = cite(
  'Minn. Stat. 204B.03',
  `${REVISOR}204B.03`,
  'Candidates of a major political party for any partisan office except presidential elector and all candidates for nonpartisan office shall apply for a place on the primary ballot by filing an affidavit of candidacy as provided in section 204B.06,',
);
const WITHDRAWAL = cite(
  'Minn. Stat. 204B.12, subd. 1',
  `${REVISOR}204B.12`,
  "The affidavit shall request that official to withdraw the candidate's name from the ballot and shall be filed no later than two days after the last day for filing for the office.",
);
const LAST_DAY_MOVES = cite(
  'Minn. Stat. 645.15',
  `${REVISOR}645.15`,
  'When the last day of the period falls on Saturday, Sunday, or a legal holiday, that day shall be omitted from the computation.',
);
const WRITE_IN_WHERE = cite(
  'Minn. Stat. 204B.09, subd. 3',
  `${REVISOR}204B.09`,
  'must file a written request with the filing office for the office sought',
);
const WRITE_IN_HOUR = cite(
  'Minn. Stat. 204B.09, subd. 3',
  `${REVISOR}204B.09`,
  'The filing officer shall not accept a written request later than 5:00 p.m. on the last day for filing a written request.',
);

type WriteInRule = { readonly lastDayBefore: number; readonly citation: Citation };

const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: '2025-12-31',
    rule: {
      lastDayBefore: 7,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3',
        `${REVISOR_2022}204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the seventh day before the general election.',
        FIRST_SERVED_DATE,
        '2025-12-31',
      ),
    },
  },
  {
    validFrom: WRITE_IN_19TH_DAY_FROM,
    validTo: null,
    rule: {
      lastDayBefore: 19,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3',
        `${REVISOR}204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the 19th day before the general election.',
        WRITE_IN_19TH_DAY_FROM,
      ),
    },
  },
];

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in August of an even year (204D.03, subd. 1). */
export function statePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MN courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== MN_COURT_STATE) {
    throw new RangeError(`MN courts: unknown schedule ${office.schedule}`);
  }
}

/** The state primary and the state general election of each even year (204D.03). */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: statePrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: STATE_PRIMARY,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: STATE_GENERAL,
      electsOutright: false,
    },
  ];
}

/** A last day moved off a Saturday, Sunday or legal holiday (645.15). */
function lastDay(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const value = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(value, value === unrolled ? citation : LAST_DAY_MOVES);
}

function track(
  kind: TrackKind,
  fields: Partial<Omit<TrackOut, 'track' | 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>> &
    Pick<TrackOut, 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...fields,
  };
}

/** The petition in place of the fee: 2,000 signers statewide, 500 for a district judge (204B.11). */
function petitionInPlaceOfFee(trackSet: string): Computed<SignatureRule> {
  return trackSet === MN_COURT_APPELLATE
    ? computed({ kind: 'fixed', count: 2000 }, PETITION_STATEWIDE)
    : computed({ kind: 'fixed', count: 500 }, PETITION_DISTRICT_JUDGE);
}

/** The affidavit of candidacy, 84 to 70 days before the primary, for the seat it names. */
function affidavit(trackSet: string, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const closes = lastDay(daysBefore(primary, 70), FILING_PERIOD, holidays);
  return track('nonpartisan', {
    opensOn: computed(daysBefore(primary, 84), FILING_PERIOD),
    closesOn: closes,
    closesTime: computed('17:00', CLOSING_HOUR),
    fee: computed({ kind: 'fixed', cents: 30000 }, FEE),
    signatures: computed<SignatureRule>({ kind: 'none' }, BY_PRIMARY),
    alternatives: [{ kind: 'petition_in_lieu_of_fee', signatures: petitionInPlaceOfFee(trackSet) }],
    whereToFile: computed(
      'the secretary of state, or the county auditor of the county in which the candidate maintains residence',
      WHERE_TO_FILE,
    ),
    withdrawalDeadline: computed(addDays(closes.value, 2), WITHDRAWAL),
  });
}

/** The written request for write-in votes: from the 84th day before the primary to the general's last day. */
function writeIn(general: IsoDate, holidays: StateHolidays): TrackOut {
  const rule = selectVersion(WRITE_IN, general);
  const primary = statePrimary(yearOf(general));
  return track('write_in', {
    opensOn: computed(daysBefore(primary, 84), rule.citation),
    closesOn: lastDay(daysBefore(general, rule.lastDayBefore), rule.citation, holidays),
    closesTime: computed('17:00', WRITE_IN_HOUR),
    fee: computed({ kind: 'none' }, rule.citation),
    signatures: computed<SignatureRule>({ kind: 'none' }, rule.citation),
    whereToFile: computed('the filing office for the office sought', WRITE_IN_WHERE),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MN_COURT_APPELLATE && office.trackSet !== MN_COURT_DISTRICT) {
    throw new RangeError(`MN courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [affidavit(office.trackSet, contest.date, holidays)];
  }
  if (contest.kind === 'general') {
    return [writeIn(contest.date, holidays)];
  }
  // The schedule gives the judges no runoff or special contest.
  return [];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order (03b section 4.14), with the statute's words where needed. */
function template(validFrom: IsoDate, declarationNote: Note, fileNote: Note): RunPlanTemplate {
  return {
    state: 'MN',
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declarationNote),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], fileNote),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!MN_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  if (kind === 'nonpartisan') {
    return template(FIRST_SERVED_DATE, note(SEAT_NAMED), note(WHERE_TO_FILE));
  }
  if (kind === 'write_in') {
    const version = WRITE_IN.find(
      (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
    );
    return version === undefined
      ? null
      : template(version.validFrom, note(version.rule.citation), note(WRITE_IN_WHERE));
  }
  return null;
}

export const mnCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [MN_COURT_STATE],
  trackSets: [MN_COURT_APPELLATE, MN_COURT_DISTRICT],
  runPlanOfficeTypes: MN_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The State Canvassing Board declares every state office voted on in more than one county
  // (204C.33, subd. 3), so the appellate courts and the multi-county judicial districts take its day.
  // The 2nd and 4th districts are one county each (Ramsey, Hennepin): their county canvassing board
  // meets "between the third and eighth days following the state general election" (subd. 1), a
  // window, not a day, so they have none (D-322).
  certificationDate: ({ office, contest }, holidays) => {
    assertSchedule(office);
    if (contest.kind !== 'general' || SINGLE_COUNTY_DISTRICTS.has(office.templateKey)) {
      return null;
    }
    return mnStateGeneralCanvass(contest.date, holidays);
  },
  runPlan,
};
