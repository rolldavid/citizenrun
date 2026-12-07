// The District of Columbia's party offices (D-950, D-951): the members of a party's national and
// local committees, elected on the party's ballot during a regular primary when the party asks the
// Board of Elections to hold the election, with the offices and seats its plan designates. The
// Democratic and Republican parties elect in different years, so each has its own schedule; both
// file by the same nominating petition with the Board.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

export const DC_PARTY_DEMOCRATIC_COMMITTEE = 'dc_party_democratic_committee';
export const DC_PARTY_REPUBLICAN_COMMITTEE = 'dc_party_republican_committee';
export const DC_PARTY_PRIMARY = 'dc_party_primary';

/** The template keys of the two parties' committee entries (data/templates/dc/party.yaml). */
export const DC_PARTY_KEYS = [
  'democratic-committee-member',
  'republican-committee-member',
] as const;

/** The office type whose run plan the part answers. */
export const DC_PARTY_RUN_PLAN_OFFICE_TYPE = 'party-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

/** Days before the primary, as the Code and the Board's calendars count them. */
const PETITIONS_AVAILABLE_DAYS = 144;
const FIRST_FILING_DAYS = 115;
const LAST_FILING_DAYS = 90;
const WITHDRAWAL_DAYS = 54;

const CODE_1001_08 = 'https://code.dccouncil.gov/us/dc/council/code/sections/1-1001.08';
const CODE_1001_10 = 'https://code.dccouncil.gov/us/dc/council/code/sections/1-1001.10';
const CALENDAR_2026 =
  'https://dcboe.org/getmedia/3a7e75bc-4a1b-4aa6-9fc3-f30163beb2b5/2026-Primary-Election-Calendar-Version-01262026.pdf';
const RESULTS_2022 =
  'https://electionresults.dcboe.org/Downloads/Reports/June_21_2022_Primary_Election_Certified_Results.pdf';
const RESULTS_2024 =
  'https://electionresults.dcboe.org/Downloads/Reports/June_4_2024_Primary_Election_Certified_Results.pdf';
const DEMOCRATIC_PLAN_2026 =
  'https://dcboe.org/getmedia/9facfe16-4846-4842-bb82-d68ab2a8a76b/DEM-2026-PARTY-PLAN_WEBSITE-VERSION.pdf';
const REPUBLICAN_PLAN_2026 =
  'https://dcboe.org/getmedia/6b2fde21-0d9a-4039-b281-3bfe0d93fce6/REP-2026-PARTY-PLAN_WEBSITE-VERSION.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A party's request that the Board elect its committee at one primary, as the Board published it. */
type Request = { readonly year: number; readonly evidence: Citation };

/**
 * The primaries at which each party's committee election was held or is designated, from the
 * Board's certified results and the party plans it publishes (D.C. Code 1-1001.10(a)(1),
 * 1-1001.08(l)). A year no publication shows has no contest: whether a party asks is its choice.
 */
export const PARTY_REQUESTS: Readonly<Record<string, readonly Request[]>> = {
  [DC_PARTY_DEMOCRATIC_COMMITTEE]: [
    {
      year: 2022,
      evidence: cite(
        'D.C. Code § 1-1001.10(a)(1); Board of Elections, June 21, 2022 Primary Election certified results',
        RESULTS_2022,
        'DEM NATIONAL COMMITTEEMAN',
      ),
    },
    {
      year: 2026,
      evidence: cite(
        'D.C. Code § 1-1001.08(l)(1); DC Democratic 2026 Party Plan for Committee Offices',
        DEMOCRATIC_PLAN_2026,
        'Pursuant to DC Official Code § 1-1001.08(l)(1), the Chair of the DC Democratic Party, indicated that the DC Board of Elections will conduct an election for the Party’s local committee officials in the June 16, 2026 Primary Election.',
      ),
    },
  ],
  [DC_PARTY_REPUBLICAN_COMMITTEE]: [
    {
      year: 2022,
      evidence: cite(
        'D.C. Code § 1-1001.10(a)(1); Board of Elections, June 21, 2022 Primary Election certified results',
        RESULTS_2022,
        'REP CHAIRPERSON WARD ONE',
      ),
    },
    {
      year: 2024,
      evidence: cite(
        'D.C. Code § 1-1001.10(a)(1); Board of Elections, June 4, 2024 Primary Election certified results',
        RESULTS_2024,
        'REP NATIONAL COMMITTEEMAN CITYWIDE',
      ),
    },
    {
      year: 2026,
      evidence: cite(
        'D.C. Code § 1-1001.08(l)(1); DC Republican 2026 Party Plan for Committee Offices',
        REPUBLICAN_PLAN_2026,
        'Pursuant to DC Official Code § 1-1001.08(l)(1), the Chair of the DC Republican Party, indicated that the DC Board of Elections will conduct an election for the Party’s local committee officials in the June 16, 2026 Primary Election.',
      ),
    },
  ],
};

const PARTY_OF: Readonly<Record<string, string>> = {
  [DC_PARTY_DEMOCRATIC_COMMITTEE]: 'democratic',
  [DC_PARTY_REPUBLICAN_COMMITTEE]: 'republican',
};

/** The regular primary of an even year: the 1st Tuesday in June in a presidential year, else the 3rd. */
export function regularPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, year % 4 === 0 ? 1 : 3);
}

export const PRIMARY_DATE_RULE = cite(
  'D.C. Code § 1-1001.10(a)(3)(A)',
  CODE_1001_10,
  'primary elections of each political party for the office of Delegate to the House of Representatives shall be held on the 1st Tuesday in June in a presidential election year and on the 3rd Tuesday in June of each even-numbered non-presidential election year',
);

const AVAILABLE_AND_FIRST_FILING = cite(
  'D.C. Code § 1-1001.08(i)(4)',
  CODE_1001_08,
  'A nominating petition for a candidate in a primary election for any such office may not be circulated for signature before the 144th day preceding the date of such election and may not be filed with the Board before the 115th day preceding such date.',
);
const FIRST_FILING_DAY = cite(
  'D.C. Code §§ 1-1001.08(i)(4), 1-1021.01',
  CALENDAR_2026,
  'First day any nominating petition may be filed with the Board [D.C. Official Code §§ 1-1001.08(i)(4), 1-1021.01 (no earlier than 115 days before the election)].',
);
const LAST_FILING_DAY = cite(
  'D.C. Code § 1-1001.08(a)(1)(B)',
  CODE_1001_08,
  'Filed with the Board not later than the 90th day before the date of the election held for such office, member, or official.',
);
const FIVE_PM = cite(
  'D.C. Code § 1-1001.08(q)',
  CODE_1001_08,
  'Any petition required to be filed under this subchapter by a particular date must be filed no later than 5:00 p.m. on such date.',
);
const WITHDRAWAL = cite(
  '3 DCMR § 603.4',
  CALENDAR_2026,
  'Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot [3 DCMR § 603.4 (54 days before the election)].',
);
const ELECTED_AT_PRIMARY = cite(
  'D.C. Code § 1-1001.10(a)(1)',
  CODE_1001_10,
  'The elections of the officials referred to in § 1-1001.01(1), (2), (3), or (4) shall be held, at the request of the party, during a primary election already scheduled for other purposes on the date requested; provided, that it does not interfere or conflict with applicable national party rules.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`DC party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const requests = PARTY_REQUESTS[office.schedule];
  const party = PARTY_OF[office.schedule];
  if (requests === undefined || party === undefined) {
    throw new RangeError(`DC party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const request = requests.find((r) => r.year === year);
  if (request === undefined) {
    return [];
  }
  return [
    {
      date: regularPrimary(year),
      kind: 'primary',
      party,
      dateCitation: request.evidence,
      // The party's officials are elected at the primary itself (D-329).
      electsOutright: true,
    },
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== DC_PARTY_PRIMARY) {
    throw new RangeError(`DC party: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'primary' || contest.party === null) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  const calendar = {
    ...holidays(year),
    holidays: [year - 1, year].flatMap((y) => holidays(y).holidays),
  };
  // D.C. Code 1-1021.01: a day that falls on a Saturday, Sunday or legal holiday moves to the next
  // regular business day, as the Board's calendars move the first filing day.
  const opensOn = roll(addDays(contest.date, -FIRST_FILING_DAYS), 'next_business_day', calendar);
  const closesOn = roll(addDays(contest.date, -LAST_FILING_DAYS), 'next_business_day', calendar);
  return [
    {
      track: 'party_primary',
      opensOn: computed(opensOn, FIRST_FILING_DAY),
      closesOn: computed(closesOn, LAST_FILING_DAY),
      closesTime: computed('17:00', FIVE_PM),
      petitionOpens: computed(
        addDays(contest.date, -PETITIONS_AVAILABLE_DAYS),
        AVAILABLE_AND_FIRST_FILING,
      ),
      // The petition is the nomination paper itself: closesOn is its deadline.
      petitionDue: null,
      // No section read sets a fee for a party office.
      fee: null,
      // 500 or 1% of the party's electors for a national or at-large seat, and 100 or 1% of the
      // ward's for a ward seat, whichever is less (D.C. Code 1-1001.08(a)): no fixed count for the
      // office as a whole.
      signatures: null,
      alternatives: [],
      whereToFile: computed('the District of Columbia Board of Elections', LAST_FILING_DAY),
      withdrawalDeadline: computed(addDays(contest.date, -WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY_NOTE: Note = {
  quote:
    'Each candidate for election to the office of national committeeman or alternate, or national committeewoman or alternate, and for election as a member or official designated for election at large under paragraph (4) of § 1-1001.01, shall be a qualified elector registered under § 1-1001.07 who has been nominated for such office, or for election as such member or official, by a nominating petition',
  sourceUrl: CODE_1001_08,
  ruleCitation: 'D.C. Code § 1-1001.08(a)(1)',
};
const PETITION_IS_THE_FILING_NOTE: Note = {
  quote: LAST_FILING_DAY.quote,
  sourceUrl: CODE_1001_08,
  ruleCitation: 'D.C. Code § 1-1001.08(a)(1)(B)',
};
const FILE_NOTE: Note = {
  quote: FIVE_PM.quote,
  sourceUrl: CODE_1001_08,
  ruleCitation: 'D.C. Code § 1-1001.08(q)',
};
const BALLOT_NOTE: Note = {
  quote: ELECTED_AT_PRIMARY.quote,
  sourceUrl: CODE_1001_10,
  ruleCitation: 'D.C. Code § 1-1001.10(a)(1)',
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
 * nominating petition is the filing, so `collect_signatures` is anchored to the track's close with
 * the Code's words; no campaign-finance registration step is written for a party office.
 */
export const DC_PARTY_RUN_PLAN: RunPlanTemplate = {
  state: 'DC',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY_NOTE),
    step('choose_ballot_line', 'partisan', null, [], null),
    step(
      'collect_signatures',
      'signatures',
      'closes_on',
      ['petition'],
      PETITION_IS_THE_FILING_NOTE,
    ),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
    step('confirm_on_ballot', 'always', null, [], BALLOT_NOTE),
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
  if (officeTypeId !== DC_PARTY_RUN_PLAN_OFFICE_TYPE || on < DC_PARTY_RUN_PLAN.validFrom) {
    return null;
  }
  // Only the party-primary filer exists: the committee is elected on the party's primary ballot.
  return track === 'party_primary' || track === null ? DC_PARTY_RUN_PLAN : null;
}

export const dcPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [DC_PARTY_DEMOCRATIC_COMMITTEE, DC_PARTY_REPUBLICAN_COMMITTEE],
  trackSets: [DC_PARTY_PRIMARY],
  runPlanOfficeTypes: [DC_PARTY_RUN_PLAN_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No section read fixes a day on which a primary's results are certified (D-322).
  certificationDate: () => null,
  runPlan,
};
