// West Virginia's statewide family part (D-950): the six elected executive officers, both chambers
// of the Legislature and the state's seats in Congress. Each party's primary is held on the second
// Tuesday in May and the general in November of every even year; the executive officers are elected
// every fourth year from 1968, and one senator of each district is elected every even year. A party
// candidate files a certificate of announcement with the Secretary of State in January; a candidate
// of no party files nomination certificates by August 1; a write-in candidate files by the 49th
// day before the general. The window of 2022 and 2024 is the one each year's official notice or
// guide published (the section's text before its 2025 amendment was not read), and the window from
// 2025 is the one § 3-5-7(c) states. No source read states the day the 2020 primary was held, so
// 2020 gives only the general.
import { writeInRecipient, writeInPlan, WV_REVIEWED } from './write-in.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  SATURDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'WV';

/** The six executive officers: the primary and general of every fourth even year from 1968. */
export const WV_STATE_OFFICERS = 'wv_state_officers';
/** The primary and general of every even year: the House of Delegates and the seats in Congress. */
export const WV_GENERAL = 'wv_general';
/** The same contests: one senator of every district is elected at each even-year general. */
export const WV_SENATE = 'wv_senate';
/** A party's certificate of announcement, the nomination certificate of no party, and write-in. */
export const WV_PARTISAN = 'wv_partisan';

/** The parties whose primaries the part gives: those § 3-5-22 does not let nominate by convention. */
export const WV_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const WV_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'secretary-of-state',
  'attorney-general',
  'state-treasurer',
  'statewide-executive-other',
  'state-senate',
  'state-house',
] as const;

const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
/** W. Va. Code § 3-1-16(a): the executive officers are elected in 1968 and every fourth year. */
const STATE_OFFICERS_FIRST = 1968;
const STATE_OFFICERS_EVERY = 4;
/** The amendments to § 3-5-7 of the 2024 session apply from 1 January 2025 (its subsection (j)). */
const ANNOUNCEMENT_RULE_FROM = '2025-01-01';
/** The § 2-2-2 enacted by 2026 S.B. 793, in force from 11 June 2026. */
const ROLL_SECTION_FROM = '2026-06-11';
const WRITE_IN_DAYS_BEFORE = 49;
/** The third Tuesday after the Saturday that closes the filing period: 3 + 2 × 7 days. */
const WITHDRAWAL_DAYS_AFTER_CLOSE = 17;
const SOS_CLOSES_AT = '23:59';

const CODE = 'https://code.wvlegislature.gov';
const CONSTITUTION = 'https://www.wvlegislature.gov/WVCODE/WV_CON.cfm';
const CALENDAR_2026 = 'https://sos.wv.gov/media/467/download?inline';
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline';
const GUIDE_2024 =
  'https://putnamcountywv.gov/county-clerk/wp-content/uploads/sites/3/2023/09/Running-for-Office.pdf';
const GUIDE_2020 =
  'https://monongaliacountyclerk.com/myfiles/forms/2020_Running_for_Office_Guide.pdf';
const NOTICE_2022 = 'https://www.monroecountywv.gov/news/candidate-filing-for-2022/201';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY_DAY = cite(
  'W. Va. Code § 3-5-1',
  `${CODE}/3-5-1/`,
  'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
  '1986-01-01',
);
const GENERAL_DAY = cite(
  'W. Va. Const. art. IV, § 7',
  CONSTITUTION,
  'The general elections of state and county officers, and of members of the Legislature, shall be held on the Tuesday next after the first Monday in November, until otherwise provided by law.',
  '2000-01-01',
);

const ANNOUNCEMENT_WINDOW = cite(
  'W. Va. Code § 3-5-7(c)',
  `${CODE}/3-5-7/`,
  'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
  ANNOUNCEMENT_RULE_FROM,
);
const SOS_HOURS = cite(
  'W. Va. Code § 3-5-7(c)',
  `${CODE}/3-5-7/`,
  'Provided, That on the final day of a political filing period, the office of the Secretary of State shall be open from 9:00 a.m. until 11:59 p.m.',
  ANNOUNCEMENT_RULE_FROM,
);
const FILE_WITH_SOS = cite(
  'W. Va. Code § 3-5-7(b)(1)',
  `${CODE}/3-5-7/`,
  '(1) Candidates for the House of Delegates, the State Senate, circuit judge, family court judge, and any other office or political position to be filled by the voters of more than one county shall file a certificate of announcement with the Secretary of State.',
  ANNOUNCEMENT_RULE_FROM,
);
const PRIMARY_WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(1)',
  CALENDAR_2026,
  'To withdraw from the Primary Election ballot, a candidate must file a notarized statement of withdrawal with the same officer with whom the certificate of announcement was filed no later than the close of business on the 3rd Tuesday following the close of the candidate filing period.',
  ANNOUNCEMENT_RULE_FROM,
);
const STATE_FEE = cite(
  'W. Va. Code § 3-5-8(a)(1)',
  `${CODE}/3-5-8/`,
  'A candidate for president of the United States, for vice president of the United States, for United States Senator, for member of the United States House of Representatives, for Governor and for all other state elective offices shall pay a fee equivalent to one percent of the annual salary of the office for which the candidate announces',
  '2017-01-01',
);
const LEGISLATIVE_FEE = cite(
  'W. Va. Code § 3-5-8(a)(3)',
  `${CODE}/3-5-8/`,
  'A candidate for member of the House of Delegates shall pay a fee of one-half percent of the total annual salary of the office and a candidate for state Senator shall pay a fee of one percent of the total annual salary of the office;',
  '2017-01-01',
);
const NOMINATION_DUE = cite(
  'W. Va. Code § 3-5-24(a)',
  `${CODE}/3-5-24/`,
  'All certificates nominating candidates for office under section twenty-three of this article shall be filed not later than August 1 preceding the November general election',
  '2015-01-01',
);
const NOMINATION_ROLLED = cite(
  'W. Va. Code §§ 3-5-24(a), 2-2-2(a)',
  `${CODE}/2-2-2/`,
  'When a proceeding is directed to take place or any act to be done on any particular day of the month or within any period of time prescribed or allowed, including those provided by §55-2-1 et seq. of this code, if that day or the last day falls on a Saturday, Sunday, legal holiday, weather or other emergency day, or day of local significance, the next day that is not a Saturday, Sunday, legal holiday, weather or other emergency day, or day of local significance shall be deemed to be the one intended',
  ROLL_SECTION_FROM,
);
const NOMINATION_WITH_SOS = cite(
  'W. Va. Code § 3-5-24(b)(1)',
  `${CODE}/3-5-24/`,
  '(1) In the case of a candidate to be voted for by the voters of the entire state or by any subdivision of the state other than a single county, with the Secretary of State;',
  '2015-01-01',
);
const NOMINATION_SIGNERS = cite(
  'W. Va. Code § 3-5-23(c)',
  `${CODE}/3-5-23/`,
  'The number of signatures shall be equal to not less than one percent of the entire vote cast at the last preceding general election for the office in the state, district, county, or other political division for which the nomination is to be made, but in no event shall the number be less than 25.',
  '2019-01-01',
);
const WRITE_IN_DUE = cite(
  'W. Va. Code § 3-6-4a(c)(1)',
  `${CODE}/3-6-4a/`,
  '(1) Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
  '2013-01-01',
);
const WRITE_IN_NO_FEE = cite(
  'W. Va. Code § 3-6-4a',
  GUIDE_2026,
  'Write-in candidates are not required to pay a filing fee or collect signatures.',
  '2026-01-01',
);
const GENERAL_WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(2)',
  `${CODE}/3-5-11/`,
  'The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than 84 days before the general election.',
  '2018-01-01',
);
const GENERAL_WITHDRAWAL_DAYS = 84;

/** One year's published window of the certificate of announcement, before the 2025 rule. */
type PublishedWindow = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

const PUBLISHED_WINDOWS: ReadonlyMap<number, PublishedWindow> = new Map([
  [
    2022,
    {
      opensOn: '2022-01-10',
      closesOn: '2022-01-29',
      citation: cite(
        'W. Va. Code § 3-5-7',
        NOTICE_2022,
        'Candidate Filing for the May 10, 2022 Primary Election begins on January 10th, 2022 and runs through Midnight on January 29, 2022.',
        '2022-01-01',
        '2022-12-31',
      ),
    },
  ],
  [
    2024,
    {
      opensOn: '2024-01-08',
      closesOn: '2024-01-27',
      citation: cite(
        'W. Va. Code § 3-5-7',
        GUIDE_2024,
        'For the 2024 election cycle, candidates must file a Certificate of Announcement during the following period: Monday, January 8, 2024, to midnight on Saturday, January 27, 2024.',
        '2024-01-01',
        '2024-12-31',
      ),
    },
  ],
]);

/** The no-party deadline the 2020 guide published: the Friday before August 1, 2020. */
const NOMINATION_2020: Computed<IsoDate> = {
  value: '2020-07-31',
  citation: cite(
    'W. Va. Code §§ 3-5-23, 3-5-24',
    GUIDE_2020,
    'Deadline: A candidate with no party organization must file his or her Certificate of Announcement, nominating certificates and filing fee with the appropriate office no later than July 31, 2020.',
    '2020-01-01',
    '2020-12-31',
  ),
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** Each party's primary on the second Tuesday in May, then the November general. */
function evenYearContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
  if (year === 2020) {
    return [general];
  }
  const primary = nthWeekdayOfMonth(year, 5, TUESDAY, 2);
  return [
    ...WV_PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general,
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case WV_STATE_OFFICERS:
      assertServed(year);
      return (year - STATE_OFFICERS_FIRST) % STATE_OFFICERS_EVERY === 0
        ? evenYearContests(year)
        : [];
    case WV_GENERAL:
    case WV_SENATE:
      return evenYearContests(year);
    default:
      return [];
  }
}

/** One percent of the office's annual salary; one-half percent for the House of Delegates. */
function feeOf(office: OfficeRef): Computed<FeeRule> {
  if (office.officeTypeId === 'state-house') {
    return { value: { kind: 'percent_of_annual_pay', percent: 0.5 }, citation: LEGISLATIVE_FEE };
  }
  if (office.officeTypeId === 'state-senate') {
    return { value: { kind: 'percent_of_annual_pay', percent: 1 }, citation: LEGISLATIVE_FEE };
  }
  return { value: { kind: 'percent_of_annual_pay', percent: 1 }, citation: STATE_FEE };
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The certificate of announcement for a party's primary. */
function partyPrimary(office: OfficeRef, year: number): TrackOut | null {
  const published = PUBLISHED_WINDOWS.get(year);
  if (published !== undefined) {
    return {
      ...track('party_primary', { value: published.closesOn, citation: published.citation }),
      opensOn: { value: published.opensOn, citation: published.citation },
      fee: feeOf(office),
      signatures: { value: { kind: 'none' }, citation: published.citation },
      whereToFile: { value: 'Secretary of State', citation: published.citation },
    };
  }
  if (year < 2025) {
    return null;
  }
  const opensOn = nthWeekdayOfMonth(year, 1, MONDAY, 2);
  const closesOn = nthWeekdayOfMonth(year, 1, SATURDAY, -1);
  return {
    ...track('party_primary', { value: closesOn, citation: ANNOUNCEMENT_WINDOW }),
    opensOn: { value: opensOn, citation: ANNOUNCEMENT_WINDOW },
    closesTime: { value: SOS_CLOSES_AT, citation: SOS_HOURS },
    fee: feeOf(office),
    signatures: { value: { kind: 'none' }, citation: ANNOUNCEMENT_WINDOW },
    whereToFile: { value: 'Secretary of State', citation: FILE_WITH_SOS },
    withdrawalDeadline: {
      value: addDays(closesOn, WITHDRAWAL_DAYS_AFTER_CLOSE),
      citation: PRIMARY_WITHDRAWAL,
    },
  };
}

/** August 1 of the year, moved to the next business day when it is not one (§ 2-2-2(a)). */
function nominationDue(year: number, holidays: StateHolidays): Computed<IsoDate> {
  if (year === 2020) {
    return NOMINATION_2020;
  }
  const august = `${String(year)}-08-01`;
  const calendar = holidays(year);
  if (isBusinessDay(august, calendar)) {
    return { value: august, citation: NOMINATION_DUE };
  }
  return { value: roll(august, 'next_business_day', calendar), citation: NOMINATION_ROLLED };
}

function independent(
  office: OfficeRef,
  general: IsoDate,
  year: number,
  holidays: StateHolidays,
): TrackOut {
  const due = nominationDue(year, holidays);
  const signatures: Computed<SignatureRule> = {
    value: { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
    citation: NOMINATION_SIGNERS,
  };
  return {
    ...track('independent', due),
    petitionDue: due,
    fee: feeOf(office),
    signatures,
    whereToFile: { value: 'Secretary of State', citation: NOMINATION_WITH_SOS },
    withdrawalDeadline: {
      value: addDays(general, -GENERAL_WITHDRAWAL_DAYS),
      citation: GENERAL_WITHDRAWAL,
    },
  };
}

const CONGRESSIONAL = ['us-house', 'us-senate'];
const STATE_AND_FEDERAL = [...WV_STATEWIDE_RUN_PLAN_TYPES, ...CONGRESSIONAL];

function writeIn(office: OfficeRef, general: IsoDate): TrackOut {
  const year = yearOf(general);
  return {
    ...track('write_in', {
      value: addDays(general, -WRITE_IN_DAYS_BEFORE),
      citation: WRITE_IN_DUE,
    }),
    whereToFile: STATE_AND_FEDERAL.includes(office.officeTypeId)
      ? writeInRecipient(general, 'Secretary of State', FILE_WITH_SOS)
      : null,
    fee: year >= 2026 ? { value: { kind: 'none' }, citation: WRITE_IN_NO_FEE } : null,
    signatures:
      year >= 2026
        ? { value: { kind: 'none' }, citation: WRITE_IN_NO_FEE }
        : { value: { kind: 'none' }, citation: WRITE_IN_DUE },
  };
}

/**
 * The papers of a contest: a party's certificate of announcement for its primary; for the general,
 * the nomination certificates of a candidate of no party and the write-in certificate (§ 3-6-4a
 * accepts no write-in for a party's nomination).
 */
function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== WV_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    const primary = partyPrimary(office, year);
    return primary === null ? [] : [primary];
  }
  if (c.kind === 'general') {
    return [independent(office, c.date, year, holidays), writeIn(office, c.date)];
  }
  return [];
}

/** The run-plan template of a party's candidate and of a candidate of no party. */
const RUN_PLAN_FROM = '2020-01-01';
const NOMINATION_IS_THE_FILING = {
  quote:
    'All certificates nominating candidates for office under section twenty-three of this article shall be filed not later than August 1 preceding the November general election',
  sourceUrl: `${CODE}/3-5-24/`,
  ruleCitation: 'W. Va. Code § 3-5-24(a)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function plan(kind: 'party_primary' | 'independent'): RunPlanTemplate {
  const signatures =
    kind === 'independent'
      ? // The nomination certificates are the petition, filed by the same deadline.
        step(
          'collect_signatures',
          'signatures',
          'closes_on',
          ['petition'],
          NOMINATION_IS_THE_FILING,
        )
      : step('collect_signatures', 'signatures', 'petition_due', ['petition']);
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      signatures,
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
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
  if (kind === 'write_in' && STATE_AND_FEDERAL.includes(officeTypeId)) return writeInPlan(on);
  if (
    CONGRESSIONAL.includes(officeTypeId) &&
    on >= WV_REVIEWED &&
    (kind === 'party_primary' || kind === 'independent')
  ) {
    const base = plan(kind);
    const recipient = kind === 'party_primary' ? FILE_WITH_SOS : NOMINATION_WITH_SOS;
    return {
      ...base,
      validFrom: WV_REVIEWED,
      steps: base.steps.map((s) =>
        s.id !== 'file_paperwork'
          ? s
          : {
              ...s,
              note: {
                quote: recipient.quote,
                ruleCitation: recipient.citation,
                sourceUrl: recipient.sourceUrl,
              },
            },
      ),
    };
  }
  if (
    !(WV_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return plan(kind);
}

export const wvStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [WV_STATE_OFFICERS, WV_GENERAL, WV_SENATE],
  trackSets: [WV_PARTISAN],
  runPlanOfficeTypes: STATE_AND_FEDERAL,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  // The canvass of § 3-6-9 ends when the board finishes, so no date is computable (D-322).
  certificationDate: () => null,
  runPlan,
};
