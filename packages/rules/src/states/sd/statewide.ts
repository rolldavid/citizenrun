// South Dakota's statewide family part (PIPE-rules-api; D-950, D-951): the Governor and the
// lieutenant governor, the officers a party's state convention nominates, the Public Utilities
// Commission, the trustees of the South Dakota Retirement System, the Legislature and the federal
// offices. The primary and general elections (SDCL 12-2-1, 12-2-2), the runoff of 12-6-51.1, the
// party nominating petition of 12-6-4 and 12-6-7, the independent certificate of 12-7-1, the
// convention nominations of 12-5-21, the computation of time of 12-1-17 and the run plans. The
// holidays are those of `holidays.ts`, which the composition passes in. No office of this family has
// a write-in track: SDCL 12-20-21.2 forbids counting a write-in vote.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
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

const STATE = 'SD';
const STATUTE = 'https://sdlegislature.gov/api/Statutes/';
/**
 * House Bill 1095 of 2026 as the House engrossed it, which prints the text of 12-6-4 and 12-6-8.1
 * that SL 2026, ch 35, §§ 5 and 6 struck; the statute pages show only the current text.
 */
const HB1095 = 'https://mylrc.sdlegislature.gov/api/Documents/301692.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor: a party primary, a runoff where needed, and the general, in nonpresidential years. */
export const SD_GUBERNATORIAL = 'sd_gubernatorial';
/** The lieutenant governor: elected jointly with the Governor at the general. */
export const SD_RUNNING_MATE = 'sd_running_mate';
/** The officers a party's state convention nominates: the general only. */
export const SD_CONVENTION = 'sd_convention';
/** The members of the Legislature and the members of Congress: every even year. */
export const SD_PRIMARY_GENERAL = 'sd_primary_general';
/** The member-elected trustees of the South Dakota Retirement System: elections the board runs. */
export const SD_PENSION_BOARD = 'sd_pension_board';

/** A party candidate's nominating petition for the primary, and the independent certificate. */
export const SD_PARTISAN = 'sd_partisan';
/** A convention nominee files nothing for the nomination; an independent files a certificate. */
export const SD_CONVENTION_TRACKS = 'sd_convention';
/** No filing with the state: the lieutenant governor's certification, and the trustees' elections. */
export const SD_NO_FILING = 'sd_no_filing';

const OWN_SCHEDULES: readonly string[] = [
  SD_GUBERNATORIAL,
  SD_RUNNING_MATE,
  SD_CONVENTION,
  SD_PRIMARY_GENERAL,
  SD_PENSION_BOARD,
];

/** The template key of the Public Utilities Commission, elected at each general election. */
export const SD_PUC_KEY = 'public-utilities-commissioner';

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first election year whose recognized parties an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;
/** The first day of the earliest election year the part serves under the quoted texts. */
const TEXT_FROM: IsoDate = '2022-01-01';
/**
 * SL 2026, ch 35 (House Bill 1095) states no date of its own, so it takes effect on the first day of
 * July after its passage (SDCL 2-14-16): the 2026 primary was held under the earlier text.
 */
const HB1095_FROM: IsoDate = '2026-07-01';
const BEFORE_HB1095: IsoDate = '2026-06-30';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function statute(
  section: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `SDCL ${section}`,
    sourceUrl: `${STATUTE}${section.replace(/\(.*$/, '')}.html`,
    quote,
    validFrom,
    validTo,
  };
}

/** A section as it stood before SL 2026, ch 35, quoted from the struck text of House Bill 1095. */
function beforeHb1095(section: string, quote: string): Citation {
  return {
    citation: `SDCL ${section} (before SL 2026, ch 35)`,
    sourceUrl: HB1095,
    quote,
    validFrom: TEXT_FROM,
    validTo: BEFORE_HB1095,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
/** A year of a general election held in a nonpresidential election year (art. IV, § 2). */
const isGubernatorialYear = (year: number): boolean => year % 4 === 2;
const dayIn = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = statute(
  '12-2-1',
  'The primary election provided for in chapter 12-6 shall be held at the regular polling place in every voting precinct throughout the state on the first Tuesday after the first Monday in June of every even-numbered year.',
);
const GENERAL_DAY = statute(
  '12-2-2',
  'On the first Tuesday after the first Monday in November of each even-numbered year an election shall be held in the several election precincts in the state, which shall be known as the general election',
);
const RUNOFF_DAY = statute(
  '12-6-51.1',
  "If no candidate for United States Senate, United States House of Representatives, or Governor in a race involving three or more candidates receives thirty-five percent of the votes of the candidate's party, a runoff election shall be held eight weeks from the date of the first primary election.",
);

/** The first Tuesday after the first Monday in June (12-2-1). */
export function sdPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(firstWeekdayAfter(dayIn(year, '05-31'), MONDAY), TUESDAY);
}

/** The office types whose party primary is followed by a runoff where no one has 35 percent. */
const RUNOFF_OFFICE_TYPES: ReadonlySet<string> = new Set(['governor', 'us-senate', 'us-house']);

/**
 * The recognized parties as the Secretary of State's page "Recognized Political Parties" lists them
 * for 2026: the South Dakota Democratic Party, the South Dakota Libertarian Party and the South
 * Dakota Republican Party. Each nominates its candidates at the primary (12-6-4, 12-6-50). No
 * official page read lists the parties of an earlier primary, so a primary before 2026 is not given.
 */
const PRIMARY_PARTIES = ['democratic', 'libertarian', 'republican'] as const;

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/** Each party's primary, its runoff where the office has one, and the general (D-322). */
function partisanContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    return [general(year)];
  }
  const primary = sdPrimaryDay(year);
  const out: ContestOut[] = PRIMARY_PARTIES.map((party) => ({
    date: primary,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
  if (RUNOFF_OFFICE_TYPES.has(office.officeTypeId)) {
    const runoff = addDays(primary, 56);
    out.push(
      ...PRIMARY_PARTIES.map((party): ContestOut => ({
        date: runoff,
        kind: 'primary_runoff',
        party,
        dateCitation: RUNOFF_DAY,
        electsOutright: false,
      })),
    );
  }
  out.push(general(year));
  return out;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case SD_GUBERNATORIAL:
      return isGubernatorialYear(year) ? partisanContests(office, year) : [];
    case SD_RUNNING_MATE:
      // Jointly elected with the Governor (art. IV, § 2); never on a primary ballot.
      return isGubernatorialYear(year) ? [general(year)] : [];
    case SD_CONVENTION:
      // 12-5-21: a convention nominates; the general is the only election. The commissioners are
      // elected at each general election (49-1-2); the other officers with the Governor (art. IV, § 7).
      if (office.templateKey === SD_PUC_KEY) {
        return isEven(year) ? [general(year)] : [];
      }
      return isGubernatorialYear(year) ? [general(year)] : [];
    case SD_PRIMARY_GENERAL:
      // The Legislature's two-year terms (art. III, § 6) and the members of Congress (12-2-2).
      return isEven(year) ? partisanContests(office, year) : [];
    case SD_PENSION_BOARD:
      // 3-12C-204: each group elects its trustees in an election the board's rules set; no date.
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (12-1-17, 12-6-4, 12-6-4.1, 12-6-7, 12-6-8.1, 12-7-1, 12-7-1.1).

type PrimaryFiling = {
  /** The Tuesday of March the petition is due by: the last (`-1`) or the third (`3`). */
  readonly nth: -1 | 3;
  readonly closes: Citation;
  readonly withSecretary: Citation;
  readonly withAuditor: Citation;
  readonly withdrawal: Citation;
};

/** The party nominating petition of 12-6-4 and its withdrawal of 12-6-8.1, before and after HB 1095. */
const PRIMARY_FILING: readonly Versioned<PrimaryFiling>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: BEFORE_HB1095,
    rule: {
      nth: -1,
      closes: beforeHb1095(
        '12-6-4',
        "unless a petition has been filed on that person's behalf after December thirty-first and by the last Tuesday of March at five p.m. local time before the date of the primary election.",
      ),
      withSecretary: beforeHb1095(
        '12-6-4',
        'Nominating petitions for legislative and judicial office whether elected in one or more counties, and all other party and public offices to be voted on in more than one county shall be filed in the Office of the Secretary of State.',
      ),
      withAuditor: beforeHb1095(
        '12-6-4',
        'Nominating petitions for all party and public offices except legislative and judicial offices shall be filed in the office of the county auditor of the county in which the person is a candidate.',
      ),
      withdrawal: beforeHb1095(
        '12-6-8.1',
        'not later than two days after the last Tuesday in March at five p.m.',
      ),
    },
  },
  {
    validFrom: HB1095_FROM,
    validTo: null,
    rule: {
      nth: 3,
      closes: statute(
        '12-6-4',
        "unless a petition has been filed on the candidate's behalf after December thirty-first, but before five p.m. local time on the third Tuesday of March before the date of the primary election.",
        HB1095_FROM,
      ),
      withSecretary: statute(
        '12-6-4',
        '(1) With the secretary of state, for: (a) A legislative or judicial office; and (b) Any office to be voted on by the voters of more than one county; and',
        HB1095_FROM,
      ),
      withAuditor: statute(
        '12-6-4',
        '(2) With the auditor of the county in which the individual is a candidate, for all county offices.',
        HB1095_FROM,
      ),
      withdrawal: statute(
        '12-6-8.1',
        'before five p.m. local time, on the first Thursday after the deadline for filing a nominating petition.',
        HB1095_FROM,
      ),
    },
  },
];

const CIRCULATE_PRIMARY = statute(
  '12-6-4.1',
  'No petition or certificate of nomination covered by this chapter may be circulated prior to the first day of January of the year in which the election will be held.',
);
const CIRCULATE_INDEPENDENT = statute(
  '12-7-1.1',
  'No petition or certificate of nomination covered by this chapter may be circulated prior to the first day of January of the year in which the election will be held.',
);
const PARTY_SIGNATURES = statute(
  '12-6-7',
  "The petition for party office or political public office for a state or federal candidate shall be signed by not less than one percent of the voters who voted for that party's gubernatorial candidate at the last gubernatorial election in the state.",
);
const INDEPENDENT_CLOSES = statute(
  '12-7-1',
  'after December thirty-first and by the last Tuesday of April at 5:00 p.m. local time before the election.',
);
const INDEPENDENT_SIGNATURES = statute(
  '12-7-1',
  'The number of signatures required may not be less than one percent of the total combined vote cast for Governor at the last certified gubernatorial election within the district or political subdivision.',
);
const INDEPENDENT_WHERE = statute(
  '12-7-1',
  'Any candidate for nonjudicial public office, except as provided in § 12-7-7, who is not nominated by a primary election may be nominated by filing a certificate of nomination with the secretary of state or county auditor as prescribed by § 12-6-4,',
);
const INDEPENDENT_WITHDRAWAL = statute(
  '12-6-55',
  'The request shall be filed with the officer with whom the nominating petition was filed pursuant to § 12-6-4, not later than the first Tuesday in August at 5:00 p.m. before the next election.',
);

/** The office types whose party petition is signed by a share of the party's vote for Governor. */
const STATE_OR_FEDERAL: ReadonlySet<string> = new Set(['governor', 'us-senate', 'us-house']);

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the next year's, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** A last day 12-1-17 moves to the next day that is not a Saturday, Sunday or legal holiday. */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

const ONE_PERCENT_OF_GOVERNOR_VOTE: SignatureRule = {
  kind: 'percent_of_votes',
  percent: 1,
  base: 'last_governor',
};

/** South Dakota does not charge candidate filing fees. */
export const SD_NO_FEE: Citation = {
  citation:
    'South Carolina State Election Commission, Candidate Filing Fees By State (Survey Responses from States) (May 24, 2017)',
  sourceUrl:
    'https://www.scstatehouse.gov/CommitteeInfo/HouseLegislativeOversightCommittee/AgencyWebpages/ElectionCommission/Candidate%20Filing%20Fees%20by%20State%20(Survey%20Responses%20from%20States).pdf',
  quote: 'South Dakota None None',
  validFrom: '2017-05-24',
  validTo: null,
};

/** A party candidate's nominating petition for the primary (12-6-4). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const rule = selectVersion(PRIMARY_FILING, ctx.contest.date);
  const closes = due(nthWeekdayOfMonth(year, 3, TUESDAY, rule.nth), ctx.holidays);
  const county = ctx.office.jurisdictionKind === 'county';
  return {
    track: 'party_primary',
    opensOn: computed(dayIn(year, '01-01'), rule.closes),
    closesOn: computed(closes, rule.closes),
    closesTime: computed('17:00', rule.closes),
    petitionOpens: computed(dayIn(year, '01-01'), CIRCULATE_PRIMARY),
    petitionDue: computed(closes, rule.closes),
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    // A legislative or county petition needs one percent or fifty signers, whichever is less
    // (12-6-7), which no signature rule states.
    signatures: STATE_OR_FEDERAL.has(ctx.office.officeTypeId)
      ? computed(ONE_PERCENT_OF_GOVERNOR_VOTE, PARTY_SIGNATURES)
      : null,
    alternatives: [],
    whereToFile: county
      ? computed('the county auditor', rule.withAuditor)
      : computed('the Secretary of State', rule.withSecretary),
    withdrawalDeadline: computed(due(addDays(closes, 2), ctx.holidays), rule.withdrawal),
  };
}

/** An independent candidate's certificate of nomination for the general (12-7-1). */
function independent(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const closes = due(nthWeekdayOfMonth(year, 4, TUESDAY, -1), ctx.holidays);
  const county = ctx.office.jurisdictionKind === 'county';
  return {
    track: 'independent',
    opensOn: computed(dayIn(year, '01-01'), INDEPENDENT_CLOSES),
    closesOn: computed(closes, INDEPENDENT_CLOSES),
    closesTime: computed('17:00', INDEPENDENT_CLOSES),
    petitionOpens: computed(dayIn(year, '01-01'), CIRCULATE_INDEPENDENT),
    petitionDue: computed(closes, INDEPENDENT_CLOSES),
    fee: computed({ kind: 'none' }, SD_NO_FEE),
    signatures: computed(ONE_PERCENT_OF_GOVERNOR_VOTE, INDEPENDENT_SIGNATURES),
    alternatives: [],
    whereToFile: computed(
      county ? 'the county auditor' : 'the Secretary of State',
      INDEPENDENT_WHERE,
    ),
    withdrawalDeadline: computed(
      due(nthWeekdayOfMonth(year, 8, TUESDAY, 1), ctx.holidays),
      INDEPENDENT_WITHDRAWAL,
    ),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  const { office, contest } = ctx;
  const partisan = office.trackSet === SD_PARTISAN;
  if (!partisan && office.trackSet !== SD_CONVENTION_TRACKS) {
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      // A convention nominee files no paper for the nomination (12-5-21; PIPE-rules-api).
      return partisan ? [partyPrimary(ctx)] : [];
    case 'general':
      return [independent(ctx)];
    // A runoff carries the first primary's two leaders (12-6-51.1): nothing is filed for it, and
    // special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The Board of State Canvassers opens the returns "Within seven days after
// the day of election" and may adjourn up to ten days for late returns (12-20-47), so no statute
// read fixes a general formula; verified official state canvass dates are returned where published.

const SD_2026_GENERAL_CERTIFICATION: Citation = {
  citation:
    'South Dakota State Board of Canvassers, 2026 General Election State Canvass and Certificate (filed November 10, 2026)',
  sourceUrl:
    'https://sdsos.gov/elections-voting/upcoming-elections/general-information/2026%20Election%20Assets/General/2026GeneralElectionStateCanvassandCertificate.pdf',
  quote:
    'the Board of Canvassers in the State of South Dakota for the General Election held in said state on November 3, 2026, hereby certify that the attached is a true and correct record of the votes ... Filed this 10th day of November 2026',
  validFrom: '2026-11-03',
  validTo: '2026-11-03',
};

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.date === '2026-11-03' && contest.kind === 'general') {
    return computed('2026-11-10', SD_2026_GENERAL_CERTIFICATION);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// election code's words where a step needs them, and the candidate campaign committee of 12-27-3
// after the declaration. The statement of organization is due "not later than fifteen days after
// becoming a candidate", a day the data does not hold, so that step has no anchor.

/** The office types whose party nominee is chosen by the state convention (12-5-21). */
export const SD_CONVENTION_RUN_PLAN_TYPES: readonly string[] = [
  'attorney-general',
  'secretary-of-state',
  'statewide-executive-other',
  'state-treasurer',
  'oil-gas-land-commission',
  'utility-commission',
];
/** The office types whose party nominee is chosen at the primary (12-6-4). */
export const SD_PRIMARY_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'state-senate',
  'state-house',
];
/** The office types of this family whose run plan the part answers. */
export const SD_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  ...SD_PRIMARY_RUN_PLAN_TYPES,
  ...SD_CONVENTION_RUN_PLAN_TYPES,
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const CONVENTION = statute(
  '12-5-21',
  'In a year when the Governor is to be elected, the delegates selected to participate in the state convention shall nominate candidates for attorney general, secretary of state, state auditor, state treasurer, commissioner of school and public lands, and public utilities commissioner. In the years when a President of the United States is to be elected, the delegates shall nominate a candidate for public utilities commissioner, presidential electors, and national committeeman and national committeewoman of the party.',
);
const COMMITTEE = statute(
  '12-27-3(2)',
  '(2) A candidate shall file a statement of organization for a candidate campaign committee with the secretary of state not later than fifteen days after becoming a candidate pursuant to this chapter; and',
);
/** The independent certificate is the petition: its signatures are filed with it (12-7-1). */
const CERTIFICATE_FILED = statute(
  '12-7-1',
  'If the certificate of nomination is mailed by registered mail by the last Tuesday of April at 5:00 p.m. local time before the election, it is timely submitted. The certificate of nomination shall be signed by registered voters within the district or political subdivision in and for which the officers are to be elected.',
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * A filer whose petition is the filing: the signatures are collected by the day the petition is
 * filed, so `collect_signatures` is anchored to the close, with the rule that sets it.
 */
function petitionPlan(petitionRule: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(petitionRule)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * A party's convention nominee (PIPE-runplan-format; D-614): every generic step kept in its order, with
 * no track there is no deadline, and the ballot line's note quotes the convention section, under
 * which the convention nominates and the candidate files no petition for the nomination.
 */
function conventionPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], note(CONVENTION)),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM) {
    return null;
  }
  const convention = SD_CONVENTION_RUN_PLAN_TYPES.includes(officeTypeId);
  if (!convention && !SD_PRIMARY_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (track === 'independent') {
    return petitionPlan(CERTIFICATE_FILED);
  }
  if (convention) {
    // No party primary track exists for a convention office (PIPE-rules-api).
    return track === null ? conventionPlan() : null;
  }
  if (track === null || track === 'party_primary') {
    return petitionPlan(selectVersion(PRIMARY_FILING, on).closes);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const sdStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [SD_PARTISAN, SD_CONVENTION_TRACKS, SD_NO_FILING],
  runPlanOfficeTypes: SD_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
