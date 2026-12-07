// Pennsylvania's party offices (D-318, D-950). The Election Code elects each party's county committee
// members at the spring primary, or has them appointed, as the party's rules within the county
// provide (section 807), and elects the members of each party's State committee by a vote of the
// party electors (section 801(a)); the plurality of the party's primary vote elects (section 810;
// D-329). The year of a county committee election is each county party's rules, so its schedule
// gives no contest (D-330). The State committee is elected every four years at the general primary
// of the Governor's years, as the Department of State's calendars show it (2018, 2022 and 2026, and
// not 2024). Both file nomination petitions in the window from the thirteenth to the tenth Tuesday
// before the primary (sections 908 and 913(d)): State committee candidates with the Secretary of the
// Commonwealth, county committee candidates with the county board of elections (section 913(a)).
// The 2022 State committee window is the one the Supreme Court's order of March 16, 2022 set.
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** The Election Code (Act of June 3, 1937, P.L. 1333, No. 320) on the General Assembly's site. */
export const ELECTION_CODE_URL = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
/** The Department of State's 2022 important dates, which state the Supreme Court's 2022 orders. */
export const CALENDAR_2022_URL =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/election-calendars-archive/2022-Election-Calendar.pdf';

/** The schedule of a county committee seat: the spring primary of the year the party's rules set. */
export const PA_PARTY_COUNTY_COMMITTEE = 'pa_party_county_committee';
/** The schedule and track set of a State committee seat. */
export const PA_PARTY_STATE_COMMITTEE = 'pa_party_state_committee';

/** The office types whose run plans the part answers. */
export const COUNTY_COMMITTEE_TYPE = 'party-precinct-committee';
export const STATE_COMMITTEE_TYPE = 'party-committee';

/** The two parties whose primaries elect these offices (Pennsylvania's primaries are closed). */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** The months of the primaries. */
const APRIL = 4;
const MAY = 5;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** A Governor's year whose general primary elected the State committee (the 2018 calendar). */
const STATE_COMMITTEE_CYCLE_YEAR = 2018;
const STATE_COMMITTEE_CYCLE_YEARS = 4;

function cite(section: string, ps: string, quote: string): Citation {
  return {
    citation: `Election Code § ${section}, 25 P.S. § ${ps}`,
    sourceUrl: ELECTION_CODE_URL,
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

/** The general primary: the third Tuesday of May, or the fourth Tuesday of April in a presidential year. */
export const GENERAL_PRIMARY_DATE = cite(
  '603(a)',
  '2753(a)',
  'There shall be a General primary preceding each general election which shall be held on the third Tuesday of May in all even-numbered years, except in the year of the nomination of a President of the United States, in which year the General primary shall be held on the fourth Tuesday of April.',
);
/** The municipal primary: the third Tuesday of May in odd-numbered years. */
export const MUNICIPAL_PRIMARY_DATE = cite(
  '604',
  '2754',
  'There shall be a Municipal primary preceding each municipal election which shall be held on the third Tuesday of May in all odd-numbered years.',
);
/** The county committee: elected at the spring primary, or appointed, as the party's rules provide. */
export const COUNTY_COMMITTEE_RULES = cite(
  '807',
  '2837',
  'There may be in each county a county committee for each political party within such county, the members of which shall be elected at the Spring primary, or appointed, as the rules of the respective parties within the county may provide.',
);
/** The State committee: elected by a vote of the party electors. */
export const STATE_COMMITTEE_ELECTED = cite(
  '801(a)',
  '2831(a)',
  'State committee members, and also such party officers, including members of the National committee, as its rules provide, shall be elected by a vote of the party electors',
);
/** The plurality of the party electors at the primary elects a party officer. */
export const PLURALITY_ELECTS = cite(
  '810',
  '2840',
  'Candidates for other party offices, who receive a plurality of the votes of the party electors at a primary, shall be the party officers of their respective parties.',
);
/** Only an enrolled member of the party may be elected to a party office. */
export const ENROLLED_MEMBERS_ONLY = cite(
  '802',
  '2832',
  'No person who is not registered and enrolled as a member of a political party shall be entitled to vote at any primary of such party or to be elected or serve as a party officer, or a member or officer of any party committee, or delegate or alternate delegate to any party convention.',
);
/** The circulation window: from the thirteenth Tuesday to the tenth Tuesday before the primary. */
export const CIRCULATION = cite(
  '908',
  '2868',
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
/** The filing deadline: the tenth Tuesday before the primary. */
export const FILING_DEADLINE = cite(
  '913(d)',
  '2873(d)',
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
/** A State committee petition is filed with the Secretary of the Commonwealth. */
export const STATE_FILING_OFFICE = cite(
  '913(a)',
  '2873(a)',
  'Nomination petitions in the case of candidates for the office of President of the United States, United States Senator, Representative in Congress and for all State offices, including senators, representatives and judges of courts of record, for the office of delegate or alternate delegate to National party conventions, and for the office of a member of a State or National committee, shall be filed with the Secretary of the Commonwealth.',
);
/** Every other petition is filed with the county board of elections. */
export const COUNTY_FILING_OFFICE = cite(
  '913(a)',
  '2873(a)',
  'Nomination petitions in all other cases shall be filed with the county boards of election of the respective counties.',
);
/** The hour: five o'clock at the Secretary's office; the county board's ordinary closing hour. */
export const FILING_HOUR = cite(
  '913',
  '2873',
  "Petitions to be filed in the office of the Secretary of the Commonwealth shall be received in said office not later than 5 o'clock P.M. on the last day for filing same, and all petitions to be filed with any county board of elections shall be received in said office not later than the ordinary closing hour of said office on the last day for filing same.",
);
/** One hundred signatures for a State committee member. */
export const STATE_SIGNATURES = cite(
  '912.1(30)',
  '2872.1(30)',
  'Member of State committee: One hundred.',
);
/** Ten signatures for every other party office. */
export const COUNTY_SIGNATURES = cite(
  '912.1(36)',
  '2872.1(36)',
  'All other public and party offices: Ten.',
);
/** Twenty-five dollars for a State committee member. */
export const STATE_FEE = cite(
  '913(b.1)(6)',
  '2873(b.1)(6)',
  'If for the office of delegate or alternate delegate to National party convention, or member of National committee or member of State committee, the sum of twenty-five dollars ($25.00).',
);
/** No fee for any other party officer. */
export const NO_FEE = cite(
  '913(b.2)',
  '2873(b.2)',
  'A filing fee shall not be paid for a nomination petition for any public office for which no compensation is provided by law, nor for any nomination petition for any public officer in any borough, town or township nor any party officer except as provided above',
);
/** Withdrawal at the Secretary's office: the fifteenth day after the last filing day. */
export const STATE_WITHDRAWAL = cite(
  '914',
  '2874',
  "Such withdrawals, to be effective, must be received in the office of the Secretary of the Commonwealth not later than 5 o'clock P. M. on the fifteenth day next succeeding the last day for filing nomination petitions in said office",
);
/** Withdrawal at the county board: the fifteenth day after the last filing day. */
export const COUNTY_WITHDRAWAL = cite(
  '914',
  '2874',
  'and in the office of any county board of elections, not later than the ordinary closing hour of said office on the fifteenth day next succeeding the last day for filing nomination petitions in said office.',
);

/** The Supreme Court's order of March 16, 2022, as the Department of State's 2022 calendar states it. */
export const ORDER_2022: Citation = {
  citation: 'Supreme Court of Pennsylvania, order of March 16, 2022',
  sourceUrl: CALENDAR_2022_URL,
  quote:
    'Subsequently, SCOPA’s March 16, 2022 Order revised the dates for the circulation and filing of nomination petitions solely for Senator in the General Assembly, Representative in the General Assembly, and State Party Committees.',
  validFrom: '2022-03-16',
  validTo: '2022-05-17',
};

/** Days back from the primary to its thirteenth and tenth Tuesdays (sections 908 and 913(d)). */
const THIRTEENTH_TUESDAY_DAYS = 91;
const TENTH_TUESDAY_DAYS = 70;
/** Days from the last filing day to the last day to withdraw (section 914). */
const WITHDRAWAL_DAYS = 15;
/** The hour section 913 states for the Secretary of the Commonwealth's office. */
const FIVE_PM = '17:00';
const STATE_FEE_CENTS = 2_500;
const STATE_SIGNATURE_COUNT = 100;
const COUNTY_SIGNATURE_COUNT = 10;

/** A window a court order set for one primary, in place of the Code's Tuesdays. */
type OrderedWindow = {
  readonly opens: IsoDate;
  readonly closes: IsoDate;
  readonly withdrawal: IsoDate;
};

/**
 * The State committee's windows set by order, by primary date: the 2022 calendar's "First day to
 * circulate and file nomination petitions for ... Member of State Committee" (March 18), its last
 * day (March 28) and the last day to withdraw (March 31).
 */
const ORDERED_WINDOWS: readonly Versioned<OrderedWindow | null>[] = [
  { validFrom: SERVED_FROM, validTo: '2022-05-16', rule: null },
  {
    validFrom: '2022-05-17',
    validTo: '2022-05-17',
    rule: { opens: '2022-03-18', closes: '2022-03-28', withdrawal: '2022-03-31' },
  },
  { validFrom: '2022-05-18', validTo: null, rule: null },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`PA party: no rules for ${String(year)}`);
  }
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The year a President is nominated: every year divisible by four. */
function isPresidentialYear(year: number): boolean {
  return year % 4 === 0;
}

/** The spring primary of `year` (sections 603(a) and 604). */
export function springPrimary(year: number): { date: IsoDate; citation: Citation } {
  if (year % 2 !== 0) {
    return { date: nthWeekdayOfMonth(year, MAY, TUESDAY, 3), citation: MUNICIPAL_PRIMARY_DATE };
  }
  const date = isPresidentialYear(year)
    ? nthWeekdayOfMonth(year, APRIL, TUESDAY, 4)
    : nthWeekdayOfMonth(year, MAY, TUESDAY, 3);
  return { date, citation: GENERAL_PRIMARY_DATE };
}

/** A State committee year: every fourth year from 2018, the Governor's years. */
export function isStateCommitteeYear(year: number): boolean {
  return (
    year >= STATE_COMMITTEE_CYCLE_YEAR &&
    (year - STATE_COMMITTEE_CYCLE_YEAR) % STATE_COMMITTEE_CYCLE_YEARS === 0
  );
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (
    office.schedule !== PA_PARTY_COUNTY_COMMITTEE &&
    office.schedule !== PA_PARTY_STATE_COMMITTEE
  ) {
    throw new RangeError(`PA party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  // The county party's rules choose the spring primary (section 807): no year is known (D-330).
  if (office.schedule === PA_PARTY_COUNTY_COMMITTEE || !isStateCommitteeYear(year)) {
    return [];
  }
  const { date, citation } = springPrimary(year);
  // The plurality of the party's primary vote elects (section 810; D-329).
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: citation,
    electsOutright: true,
  }));
}

function isSpringPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && springPrimary(yearOf(contest.date)).date === contest.date;
}

/** The State committee petition: with the Secretary of the Commonwealth, by five o'clock. */
function stateTrack(primary: IsoDate): TrackOut {
  const ordered = selectVersion(ORDERED_WINDOWS, primary);
  const opens = ordered?.opens ?? daysBefore(primary, THIRTEENTH_TUESDAY_DAYS);
  const closes = ordered?.closes ?? daysBefore(primary, TENTH_TUESDAY_DAYS);
  const withdrawal = ordered?.withdrawal ?? addDays(closes, WITHDRAWAL_DAYS);
  const window = ordered === null ? null : ORDER_2022;
  return {
    track: 'party_primary',
    opensOn: computed(opens, window ?? CIRCULATION),
    closesOn: computed(closes, window ?? FILING_DEADLINE),
    closesTime: computed(FIVE_PM, FILING_HOUR),
    petitionOpens: computed(opens, window ?? CIRCULATION),
    petitionDue: computed(closes, window ?? FILING_DEADLINE),
    fee: computed<FeeRule>({ kind: 'fixed', cents: STATE_FEE_CENTS }, STATE_FEE),
    signatures: computed<SignatureRule>(
      { kind: 'fixed', count: STATE_SIGNATURE_COUNT },
      STATE_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('the Secretary of the Commonwealth', STATE_FILING_OFFICE),
    withdrawalDeadline: computed(withdrawal, window ?? STATE_WITHDRAWAL),
  };
}

/** The county committee petition: with the county board of elections, by its closing hour. */
function countyTrack(primary: IsoDate): TrackOut {
  const opens = daysBefore(primary, THIRTEENTH_TUESDAY_DAYS);
  const closes = daysBefore(primary, TENTH_TUESDAY_DAYS);
  return {
    track: 'party_primary',
    opensOn: computed(opens, CIRCULATION),
    closesOn: computed(closes, FILING_DEADLINE),
    // "the ordinary closing hour of said office": no hour is stated (LR-2).
    closesTime: null,
    petitionOpens: computed(opens, CIRCULATION),
    petitionDue: computed(closes, FILING_DEADLINE),
    fee: computed<FeeRule>({ kind: 'none' }, NO_FEE),
    signatures: computed<SignatureRule>(
      { kind: 'fixed', count: COUNTY_SIGNATURE_COUNT },
      COUNTY_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('the county board of elections', COUNTY_FILING_OFFICE),
    withdrawalDeadline: computed(addDays(closes, WITHDRAWAL_DAYS), COUNTY_WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (
    office.trackSet !== PA_PARTY_COUNTY_COMMITTEE &&
    office.trackSet !== PA_PARTY_STATE_COMMITTEE
  ) {
    throw new RangeError(`PA party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isSpringPrimary(contest)) {
    return [];
  }
  return office.trackSet === PA_PARTY_STATE_COMMITTEE
    ? [stateTrack(contest.date)]
    : [countyTrack(contest.date)];
}

/** No section read fixes a day by which a primary's party-office results are certified (D-322). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule !== PA_PARTY_COUNTY_COMMITTEE &&
    office.schedule !== PA_PARTY_STATE_COMMITTEE
  ) {
    throw new RangeError(`PA party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  return null;
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Citation | null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note:
      note === null
        ? null
        : { quote: note.quote, sourceUrl: note.sourceUrl, ruleCitation: note.citation },
  };
}

/** The run plan of a party office on the primary ballot, filed where `office` says. */
function partyPlan(office: Citation): Versioned<RunPlanTemplate> {
  return {
    validFrom: SERVED_FROM,
    validTo: null,
    rule: {
      state: 'PA',
      validFrom: SERVED_FROM,
      steps: [
        step('check_eligibility', 'always', null, [], ENROLLED_MEMBERS_ONLY),
        step('choose_ballot_line', 'partisan', null, [], null),
        step('collect_signatures', 'signatures', 'petition_due', ['petition'], CIRCULATION),
        step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
        step('pay_filing_fee', 'fee', 'closes_on', [], null),
        step('file_paperwork', 'always', 'closes_on', [], office),
        step('confirm_on_ballot', 'always', null, [], null),
      ],
      notarizationCents: null,
      requiredAdsCents: null,
      campaignFundsChildcare: null,
    },
  };
}

const PLANS: Readonly<Record<string, Versioned<RunPlanTemplate>>> = {
  [COUNTY_COMMITTEE_TYPE]: partyPlan(COUNTY_FILING_OFFICE),
  [STATE_COMMITTEE_TYPE]: partyPlan(STATE_FILING_OFFICE),
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const plan = PLANS[officeTypeId];
  if (plan === undefined || track !== 'party_primary' || on < plan.validFrom) {
    return null;
  }
  return selectVersion([plan], on);
}

export const paPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [PA_PARTY_COUNTY_COMMITTEE, PA_PARTY_STATE_COMMITTEE],
  trackSets: [PA_PARTY_COUNTY_COMMITTEE, PA_PARTY_STATE_COMMITTEE],
  runPlanOfficeTypes: [COUNTY_COMMITTEE_TYPE, STATE_COMMITTEE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
