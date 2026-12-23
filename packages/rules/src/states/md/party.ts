// Maryland's party family part (D-318, D-950): the members of each principal party's central
// committee for a county, elected on the party's primary ballot at the gubernatorial primary, every
// four years. The primary elects them (Election Law § 4-202(a)(1); D-329). A candidate files a
// certificate of candidacy with the county's local board by 9 p.m. on the last Tuesday in February
// of the gubernatorial year (§ 5-303(a)(1)) and pays a $10 fee (§ 5-401(b)(13)). No petition and no
// independent route exist for a party office, and the State Board takes write-in candidacies only for
// the general election, so the one track is the party's. The 2022 primary and filing deadline were
// set by the Court of Appeals' redistricting orders and are their own version (D-330).
import { TUESDAY, addDays, nthWeekdayOfMonth, roll, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The central committee members' schedule and track set: the gubernatorial primary. */
export const MD_PARTY_CENTRAL_COMMITTEE = 'md_party_central_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-committee';

// The General Assembly's statute text and the State Board of Elections' publications.
const STATUTE = (section: string): string =>
  `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=${section}&enactments=false`;
const CHAPTER_311_OF_2025 = 'https://mgaleg.maryland.gov/2025RS/chapters_noln/Ch_311_sb0645T.pdf';
const CALENDAR_2018 =
  'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf';
const CALENDAR_2022 =
  'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf';
const REQUIREMENTS = 'https://elections.maryland.gov/candidacy/requirements.html';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** The gubernatorial years: 2018 and every fourth year after. */
const CYCLE_FIRST = 2018;
const CYCLE_YEARS = 4;

const ONE_TIME_2022_FROM: IsoDate = '2022-01-01';
const ONE_TIME_2022_TO: IsoDate = '2022-12-31';
/** Chapter 311 of 2025 takes effect: the gubernatorial primary moves to the fourth Tuesday in June. */
const FOURTH_TUESDAY_FROM: IsoDate = '2025-10-01';
const LAST_TUESDAY_TO: IsoDate = '2025-09-30';
/** Chapter 770 of 2019 moved candidate withdrawal from two days to ten days after filing closes. */
const WITHDRAWAL_RULE_FROM: IsoDate = '2019-06-01';
const WITHDRAWAL_DAYS = 10;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary elects the members of the county central committee (D-329). */
export const ELECTED_AT_PRIMARY = cite(
  'Md. Code, Election Law § 4-202(a)(1)',
  STATUTE('4-202'),
  'A principal political party shall elect the members of the county central committee at a primary election.',
);

/** Before Chapter 311 of 2025: the last Tuesday in June, as the State Board's 2018 calendar states it. */
const LAST_TUESDAY_IN_JUNE = (validFrom: IsoDate, validTo: IsoDate): Citation =>
  cite(
    'Md. Code, Election Law § 8-201(a)(2)(i) (before Chapter 311 of 2025)',
    CALENDAR_2018,
    'Gubernatorial Primary Election Day. Last Tuesday in June. EL § 8-201(a)(2)(i)',
    validFrom,
    validTo,
  );
/** From 1 October 2025: the fourth Tuesday in June. */
export const FOURTH_TUESDAY_IN_JUNE = cite(
  'Md. Code, Election Law § 8-201(a)(2)(i), as amended by Chapter 311 of 2025 (effective October 1, 2025)',
  STATUTE('8-201'),
  'in the year in which the Governor is elected, on the fourth Tuesday in June',
  FOURTH_TUESDAY_FROM,
);
/** The Act's effective date, for the record of the version's start. */
export const CHAPTER_311_EFFECTIVE = cite(
  'Chapter 311 of 2025, section 2',
  CHAPTER_311_OF_2025,
  'That this Act shall take effect October 1, 2025.',
  FOURTH_TUESDAY_FROM,
);
/** 2022: the primary the Court of Appeals set, as the State Board's 2022 calendar states it. */
export const PRIMARY_2022 = cite(
  'Order of the Court of Appeals of Maryland (2022 legislative districting), as the State Board of Elections 2022 calendar states it',
  CALENDAR_2022,
  'Primary Election - July 19, 2022',
  ONE_TIME_2022_FROM,
  ONE_TIME_2022_TO,
);

/** The certificate of candidacy's deadline in a gubernatorial year, with its hour. */
export const CERTIFICATE_DEADLINE = cite(
  'Md. Code, Election Law § 5-303(a)(1)',
  STATUTE('5-303'),
  'in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held',
);
/** 2022: the deadline the Court of Appeals set, as the State Board's 2022 calendar states it. */
export const CERTIFICATE_DEADLINE_2022 = cite(
  'Order of the Court of Appeals of Maryland (2022 legislative districting), as the State Board of Elections 2022 calendar states it',
  CALENDAR_2022,
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals',
  ONE_TIME_2022_FROM,
  ONE_TIME_2022_TO,
);
/** The filing fee of a central committee candidate. */
export const CENTRAL_COMMITTEE_FEE = cite(
  'Md. Code, Election Law § 5-401(b)(13)',
  STATUTE('5-401'),
  'member of a party central committee $10',
);
/** A county office's certificate is filed with the county's local board. */
export const LOCAL_BOARD = cite(
  'Md. Code, Election Law § 5-302(c)(1)',
  STATUTE('5-302'),
  'If the candidacy is for an office other than an office described in subsection (b) of this section, the certificate of candidacy shall be filed with the local board of the applicable county.',
);
/** Withdrawal of a certificate of candidacy within 10 days after the filing deadline. */
export const WITHDRAWAL = cite(
  'Md. Code, Election Law §§ 5-502(a), 1-301(b)',
  STATUTE('5-502'),
  '(a) Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title.',
  WITHDRAWAL_RULE_FROM,
);
/** Only a voter affiliated with the party may run for its offices. */
export const PARTY_AFFILIATION = cite(
  'Md. Code, Election Law § 5-203(a)(2)',
  STATUTE('5-203'),
  'Unless the individual is a registered voter affiliated with the political party, an individual may not be a candidate for: (i) an office of that political party',
);
/** A central committee candidate needs no campaign account (no register_committee step). */
export const NO_CAMPAIGN_ACCOUNT = cite(
  'State Board of Elections, Requirements for Filing Candidacy (Party Offices)',
  REQUIREMENTS,
  'Central Committee County No No $10.00',
);

const FEBRUARY = 2;
const JUNE = 6;
const FEE_CENTS = 1000;
const NINE_PM = '21:00';

type PrimaryRule =
  | { readonly kind: 'last_tuesday'; readonly citation: Citation }
  | { readonly kind: 'fourth_tuesday'; readonly citation: Citation }
  | { readonly kind: 'fixed'; readonly date: IsoDate; readonly citation: Citation };

/** The gubernatorial primary's date by the year of the election, each version cited (D-330). */
const PRIMARY_VERSIONS: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2021-12-31',
    rule: { kind: 'last_tuesday', citation: LAST_TUESDAY_IN_JUNE(SERVED_FROM, '2021-12-31') },
  },
  {
    validFrom: ONE_TIME_2022_FROM,
    validTo: ONE_TIME_2022_TO,
    rule: { kind: 'fixed', date: '2022-07-19', citation: PRIMARY_2022 },
  },
  {
    validFrom: '2023-01-01',
    validTo: LAST_TUESDAY_TO,
    rule: { kind: 'last_tuesday', citation: LAST_TUESDAY_IN_JUNE('2023-01-01', LAST_TUESDAY_TO) },
  },
  {
    validFrom: FOURTH_TUESDAY_FROM,
    validTo: null,
    rule: { kind: 'fourth_tuesday', citation: FOURTH_TUESDAY_IN_JUNE },
  },
];

type DeadlineRule =
  | { readonly kind: 'last_tuesday_of_february'; readonly citation: Citation }
  | { readonly kind: 'fixed'; readonly date: IsoDate; readonly citation: Citation };

/** The certificate's deadline by the contest's date, each version cited (D-330). */
const DEADLINE_VERSIONS: readonly Versioned<DeadlineRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2021-12-31',
    rule: { kind: 'last_tuesday_of_february', citation: CERTIFICATE_DEADLINE },
  },
  {
    validFrom: ONE_TIME_2022_FROM,
    validTo: ONE_TIME_2022_TO,
    rule: { kind: 'fixed', date: '2022-04-15', citation: CERTIFICATE_DEADLINE_2022 },
  },
  {
    validFrom: '2023-01-01',
    validTo: null,
    rule: { kind: 'last_tuesday_of_february', citation: CERTIFICATE_DEADLINE },
  },
];

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MD party: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== MD_PARTY_CENTRAL_COMMITTEE) {
    throw new RangeError(`MD party: unknown schedule ${office.schedule}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** A year the Governor is elected: 2018 and every fourth year after. */
export function isGubernatorialYear(year: number): boolean {
  return year >= CYCLE_FIRST && (year - CYCLE_FIRST) % CYCLE_YEARS === 0;
}

/** The gubernatorial primary of `year`, with the text that sets it. */
export function gubernatorialPrimary(year: number): { date: IsoDate; citation: Citation } {
  const rule = selectVersion(PRIMARY_VERSIONS, `${String(year)}-01-01`);
  switch (rule.kind) {
    case 'last_tuesday':
      return { date: nthWeekdayOfMonth(year, JUNE, TUESDAY, -1), citation: rule.citation };
    case 'fourth_tuesday':
      return { date: nthWeekdayOfMonth(year, JUNE, TUESDAY, 4), citation: rule.citation };
    case 'fixed':
      return { date: rule.date, citation: rule.citation };
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (!isGubernatorialYear(year)) {
    return [];
  }
  const { date, citation } = gubernatorialPrimary(year);
  // One contest per office: its party is the office's own (PIPE-expand step 8).
  return [{ date, kind: 'primary', party: null, dateCitation: citation, electsOutright: true }];
}

/** The certificate of candidacy: by 9 p.m. on its deadline, with the local board, $10. */
function certificateTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(primary);
  const rule = selectVersion(DEADLINE_VERSIONS, primary);
  // The last Tuesday in February falls from 22 to 29 February: no holiday can fall on it.
  const closes = rule.kind === 'fixed' ? rule.date : nthWeekdayOfMonth(year, FEBRUARY, TUESDAY, -1);
  // 2022's withdrawal deadline was moved by the court's orders more than once; none is given.
  const withdrawal =
    primary >= WITHDRAWAL_RULE_FROM && year !== 2022
      ? computed(
          roll(addDays(closes, WITHDRAWAL_DAYS), 'next_business_day', holidays(year)),
          WITHDRAWAL,
        )
      : null;
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: computed(closes, rule.citation),
    closesTime: computed(NINE_PM, rule.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed<FeeRule>({ kind: 'fixed', cents: FEE_CENTS }, CENTRAL_COMMITTEE_FEE),
    signatures: computed({ kind: 'none' } as const, rule.citation),
    alternatives: [],
    whereToFile: computed('The local board of elections of the county', LOCAL_BOARD),
    withdrawalDeadline: withdrawal,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MD_PARTY_CENTRAL_COMMITTEE) {
    throw new RangeError(`MD party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (
    contest.kind !== 'primary' ||
    !isGubernatorialYear(year) ||
    gubernatorialPrimary(year).date !== contest.date
  ) {
    return [];
  }
  return [certificateTrack(contest.date, holidays)];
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

/**
 * The run plan of a central committee candidate: the seven generic steps with their generic `when`,
 * anchors and form kinds. A central committee candidate needs no campaign account, so no
 * `register_committee` step is added.
 */
const CENTRAL_COMMITTEE_PLAN: RunPlanTemplate = {
  state: 'MD',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], PARTY_AFFILIATION),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], LOCAL_BOARD),
    step('confirm_on_ballot', 'always', null, [], null),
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
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary' || on < SERVED_FROM) {
    return null;
  }
  return CENTRAL_COMMITTEE_PLAN;
}

export const mdPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MD_PARTY_CENTRAL_COMMITTEE],
  trackSets: [MD_PARTY_CENTRAL_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => {
    assertSchedule(office);
    assertServed(yearOf(contest.date));
    // The canvass and certification sections were not read, so no date is computed (D-322).
    return null;
  },
  runPlan,
};
