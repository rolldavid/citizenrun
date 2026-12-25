// Tennessee's party offices (D-950, D-951): the members of each statewide party's state executive
// committee, one man and one woman per senatorial district, elected in the party's primary at the
// regular August election of the years the Governor is elected, for four-year terms. They qualify by
// nominating petition with the county election commission by noon on the August primary's
// qualifying deadline, which 2024 Pub. Ch. 822 moved from the first Thursday in April to the second
// Tuesday in March from 6 November 2024.
import type { StateRulesPart } from '../../compose.ts';
import {
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  selectVersion,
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

export const TN_PARTY_STATE_EXECUTIVE_COMMITTEE = 'tn_party_state_executive_committee';
export const TN_PARTY_PRIMARY = 'tn_party_primary';
export const TN_PARTY_COUNTY_CHAIR = 'tn_party_county_chair';
export const TN_PARTY_NO_FILING = 'tn_party_no_filing';

/** The template keys of the state executive committee (data/templates/tn/party.yaml). */
export const STATE_EXECUTIVE_COMMITTEE_KEYS = [
  'state-executive-committeeman',
  'state-executive-committeewoman',
] as const;

/** The office type whose run plan the part answers. */
export const TN_PARTY_RUN_PLAN_OFFICE_TYPE = 'party-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** A year of the Governor's election and of the committee's primary, on the published calendars. */
const CYCLE_ANCHOR = 2018;
const CYCLE_YEARS = 4;

/** The two statewide parties whose primaries elect the committee (2026 key dates). */
export const COMMITTEE_PARTIES = ['democratic', 'republican'] as const;

const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** 2024 Pub. Ch. 822, section 5: "This act takes effect November 6, 2024". */
const PC_822_FROM: IsoDate = '2024-11-06';
const PC_822_BEFORE: IsoDate = '2024-11-05';

const HAMILTON_GUIDE =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
const MONTGOMERY_QUALIFICATIONS =
  'https://montgomerytn.gov/storage/departments/election/QUALIFICATIONS.pdf';
const MONTGOMERY_GUIDELINES =
  'https://montgomerytn.gov/storage/departments/election/electioninfo/CANDIDATE_GUIDELINES.pdf';
const KEY_DATES_2026 = 'https://www.hawkinscountytn.gov/pdfs/elections/election_key_dates.pdf';
const SHELBY_2022 =
  'https://www.electionsshelbytn.gov/sites/default/files/documents/elections/2022/August2022/Key%20Dates%20and%20Offices%20to%20be%20Elected%20August%20%202022%20Election.pdf';
/** Senate Amendment 1 to SB 145, which rewrote the bill enacted as 2024 Pub. Ch. 822. */
const SA_0906 = 'https://www.capitol.tn.gov/Bills/113/Amend/SA0906.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/** The committee's primary is held with the Governor's on the August election date. */
const PRIMARY_DATE = cite(
  'Tenn. Code Ann. 2-13-103',
  KEY_DATES_2026,
  'Thursday, August 6, 2026 - Primary and General Election Primary elections will be held for Governor, U.S. Senate, U.S. House, Tennessee Senate (odd-numbered districts), Tennessee House, and Republican and Democratic State Executive Committees.',
);
type Deadline = {
  readonly closesOn: (year: number) => IsoDate;
  readonly date: Citation;
  readonly noon: Citation;
};

/** The qualifying deadline of the August primary's offices, by the law in force on the contest. */
const QUALIFYING: readonly Versioned<Deadline>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: PC_822_BEFORE,
    rule: {
      closesOn: (year) => nthWeekdayOfMonth(year, 4, THURSDAY, 1),
      date: cite(
        'Tenn. Code Ann. 2-5-101(a), before 2024 Pub. Ch. 822',
        SHELBY_2022,
        'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon**',
        SERVED_FROM,
        PC_822_BEFORE,
      ),
      noon: cite(
        'Tenn. Code Ann. 2-5-101(a), before 2024 Pub. Ch. 822',
        SHELBY_2022,
        'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon**',
        SERVED_FROM,
        PC_822_BEFORE,
      ),
    },
  },
  {
    validFrom: PC_822_FROM,
    validTo: null,
    rule: {
      closesOn: (year) => nthWeekdayOfMonth(year, 3, TUESDAY, 2),
      date: cite(
        'Tenn. Code Ann. 2-5-101(a)(2), as 2024 Pub. Ch. 822 amended it',
        SA_0906,
        "(2) Independent and primary candidates for any office to be filled at the regular November election for which a primary is required to be held at the regular August election shall qualify by filing such candidates' nominating petitions no later than twelve o'clock (12:00) noon, prevailing time, on the second Tuesday in March.",
        PC_822_FROM,
      ),
      noon: cite(
        'Tenn. Code Ann. 2-5-101(a)(2), as 2024 Pub. Ch. 822 amended it',
        SA_0906,
        "shall qualify by filing such candidates' nominating petitions no later than twelve o'clock (12:00) noon, prevailing time, on the second Tuesday in March.",
        PC_822_FROM,
      ),
    },
  },
];

const WITHDRAWAL = cite(
  'Tenn. Code Ann. 2-5-204(b)(1)',
  HAMILTON_GUIDE,
  'The general withdrawal deadline is 12:00 noon on the seventh day after the qualifying deadline (T.C.A. § 2-5-204(b)(1)).',
);
const WITHDRAWAL_DAYS = 7;
const SIGNATURES = cite(
  'Hamilton County Election Commission, nominating petition procedures',
  HAMILTON_GUIDE,
  'Requires 25 valid signatures (excluding the candidate) of eligible voters.',
);
const NO_FEE = cite(
  'Hamilton County Election Commission, nominating petition procedures',
  HAMILTON_GUIDE,
  'The State of Tennessee does not use filing fees.',
);
const WHERE_TO_FILE = cite(
  'Montgomery County Election Commission, Candidate Guidelines, item 15',
  MONTGOMERY_GUIDELINES,
  'State Executive Committee candidates must file their original petition in the County Election Commission Office where they reside. They must also file a certified copy of the original petition in the other County Election Offices',
);
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const HB1933_2018 = 'https://www.capitol.tn.gov/Bills/110/Bill/HB1933.pdf';
const PETITION_ISSUE = cite(
  'Tenn. Code Ann. 2-5-102(b)(5)',
  HB1933_2018,
  "Nominating petitions must not be issued by any administrator, deputy, county election commissioner, or employee of the coordinator's office more than sixty (60) days before the qualifying deadline for the office for which the petition is issued",
);
const PETITION_WITH_QUALIFYING = cite(
  'Tenn. Code Ann. 2-5-101(a)(1)',
  CODE_2026,
  'Candidates shall qualify by filing all nominating petitions, including any duplicate nominating petitions, by the deadlines set out in the schedule in this section.',
);
const PETITION_ISSUE_DAYS = 60;

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`TN party: no rules for ${String(year)}`);
  }
}

/** A year whose August primary elects the committee: the Governor's, every four years from 2018. */
export function isCommitteeYear(year: number): boolean {
  return year >= CYCLE_ANCHOR && (year - CYCLE_ANCHOR) % CYCLE_YEARS === 0;
}

/** The regular August election: the first Thursday in August. */
export function augustPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, THURSDAY, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === TN_PARTY_COUNTY_CHAIR) {
    assertServed(year);
    return [];
  }
  if (office.schedule !== TN_PARTY_STATE_EXECUTIVE_COMMITTEE) {
    throw new RangeError(`TN party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (!isCommitteeYear(year)) {
    return [];
  }
  const date = augustPrimary(year);
  return COMMITTEE_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DATE,
    // "In each party's primary, its voters in each senatorial district shall elect one (1) man and
    // one (1) woman as members of the state executive committee": the primary elects (D-329).
    electsOutright: true,
  }));
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet === TN_PARTY_NO_FILING) {
    return [];
  }
  if (office.trackSet !== TN_PARTY_PRIMARY) {
    throw new RangeError(`TN party: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'primary' || contest.party === null) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const deadline = selectVersion(QUALIFYING, contest.date);
  const closesOn = deadline.closesOn(year);
  return [
    {
      track: 'party_primary',
      opensOn: null,
      closesOn: computed(closesOn, deadline.date),
      closesTime: computed('12:00', deadline.noon),
      petitionOpens: computed(daysBefore(closesOn, PETITION_ISSUE_DAYS), PETITION_ISSUE),
      petitionDue: computed(closesOn, PETITION_WITH_QUALIFYING),
      fee: computed({ kind: 'none' }, NO_FEE),
      signatures: computed({ kind: 'fixed', count: 25 }, SIGNATURES),
      alternatives: [],
      whereToFile: computed(
        "the county election commission of the candidate's county of residence, with a certified copy in each other county of the senatorial district",
        WHERE_TO_FILE,
      ),
      withdrawalDeadline: computed(addDays(closesOn, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY_NOTE: Note = {
  quote:
    'T.C.A. § 2-13-104 dictates that all candidates for the general assembly and state executive committee must be bona fide members of the political party whose election they seek',
  sourceUrl: HAMILTON_GUIDE,
  ruleCitation: 'Tenn. Code Ann. 2-13-104',
};
const PETITION_WITH_QUALIFYING_NOTE: Note = {
  quote:
    'All nominating petitions and any required supporting documents must be filed before 12:00 Noon on the date of the Qualifying Deadline',
  sourceUrl: HAMILTON_GUIDE,
  ruleCitation: null,
};
const FILE_NOTE: Note = {
  quote: WHERE_TO_FILE.quote,
  sourceUrl: MONTGOMERY_GUIDELINES,
  ruleCitation: null,
};
const TERM_NOTE: Note = {
  quote: 'STATE EXECUTIVE COMMITTEE (4 YEAR TERM)',
  sourceUrl: MONTGOMERY_QUALIFICATIONS,
  ruleCitation: 'Tenn. Code Ann. 2-13-103',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * The seven generic steps in the generic order, with their generic `when` and form kinds. The
 * petition goes in with the qualifying papers, so `collect_signatures` is anchored to the track's
 * close with the guide's words; the candidate files no campaign-finance registration step here.
 */
export const TN_PARTY_RUN_PLAN: RunPlanTemplate = {
  state: 'TN',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY_NOTE),
    step('choose_ballot_line', 'partisan', null, [], null),
    step(
      'collect_signatures',
      'signatures',
      'closes_on',
      ['petition'],
      PETITION_WITH_QUALIFYING_NOTE,
    ),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
    step('confirm_on_ballot', 'always', null, [], TERM_NOTE),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== TN_PARTY_RUN_PLAN_OFFICE_TYPE || on < TN_PARTY_RUN_PLAN.validFrom) {
    return null;
  }
  // Only the party-primary filer exists: the committee is chosen in the party's primary.
  return track === 'party_primary' || track === null ? TN_PARTY_RUN_PLAN : null;
}

export const tnPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [TN_PARTY_STATE_EXECUTIVE_COMMITTEE, TN_PARTY_COUNTY_CHAIR],
  trackSets: [TN_PARTY_PRIMARY, TN_PARTY_NO_FILING],
  runPlanOfficeTypes: [TN_PARTY_RUN_PLAN_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // No source read fixes a day on which a primary's results are certified (D-322).
  certificationDate: () => null,
  runPlan,
};
