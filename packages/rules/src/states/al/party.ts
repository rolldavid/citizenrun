// Alabama's party offices (D-950, D-951): the members of each party's state and county executive
// committees, which a committee may require to be elected on the ballot of the gubernatorial
// primary (Ala. Code § 17-13-45), every fourth year from 2018 in the years this part serves. A
// candidate files a declaration of candidacy with the party "in the same manner and within the same
// time" as a candidate for public office (§ 17-13-45): by 5 PM on the 116th day before the primary
// (§ 17-13-5(a)). The party fixes its members' qualifications (§ 17-13-7(a)) and its qualifying
// fees (§ 17-13-47), so no fee is given.
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const AL_PARTY_COMMITTEE = 'al_party_committee';

/** The template keys of data/templates/al/party.yaml. */
export const COUNTY_COMMITTEE_KEY = 'county-executive-committee-member';
export const STATE_COMMITTEE_KEY = 'state-executive-committee-member';
const COMMITTEE_KEYS: readonly string[] = [COUNTY_COMMITTEE_KEY, STATE_COMMITTEE_KEY];

/** The office type whose run plan the part answers. */
export const AL_PARTY_RUN_PLAN_OFFICE_TYPE = 'party-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** The gubernatorial primaries: 2018 and every fourth year (the Governor's four-year term). */
const CYCLE_ANCHOR = 2018;
const CYCLE_YEARS = 4;

/** The two parties whose committees the 2026 primary ballots carry. */
export const COMMITTEE_PARTIES = ['democratic', 'republican'] as const;

const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;
/** Act 2025-283, signed on 6 May 2025: "This act shall become effective immediately." */
const ACT_2025_283_FROM: IsoDate = '2025-05-06';
const BEFORE_ACT_2025_283: IsoDate = '2025-05-05';

const SOS = 'https://www.sos.alabama.gov/sites/default/files';
const CALENDAR_2018 = `${SOS}/voter-pdfs/2018/2018AdministrativeCalendar.pdf`;
const CALENDAR_2026 = `${SOS}/election-2026/AdminCalendar%20-2026.pdf`;
const CALENDAR_2024 = `${SOS}/election-2024/2024AdminCalendar.pdf`;
const HANDBOOK =
  'https://alaleg.gov/files/pdf/lsa/ALI/election_handbook/Elect_Hndbk_20th_edition/chapters/law-institute-final-chapter-2.pdf';
const ACT_2025_283 =
  'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments/2025RS/HB258-enr.pdf';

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

const PRIMARY_WITHDRAWAL_76 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2024,
  'The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)]',
  SERVED_FROM,
  '2024-12-31',
);
const PRIMARY_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  CALENDAR_2026,
  'The deadline for persons who do not wish to accept nomination in a primary is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);

/** The 2018 primary, from the Secretary of State's 2018 administrative calendar. */
const PRIMARY_2018: IsoDate = '2018-06-05';
const PRIMARY_DATE_2018 = cite(
  'Ala. Code § 17-13-3',
  CALENDAR_2018,
  'Alabama Statewide Primary Election - June 5, 2018',
  SERVED_FROM,
  '2018-12-31',
);
/** Before Act 2025-283: the fourth Tuesday in May in a year with no presidential primary. */
const PRIMARY_DATE_2022 = cite(
  'Ala. Code § 17-13-3',
  HANDBOOK,
  'In non-presidential election years, regular primary elections are held on the fourth Tuesday in May. § 17-13-3.',
  '2022-01-01',
  BEFORE_ACT_2025_283,
);
/** Act 2025-283: the Tuesday in May preceding Memorial Day. */
const PRIMARY_DATE_2025 = cite(
  'Ala. Code § 17-13-3(a), as amended by Act 2025-283',
  ACT_2025_283,
  'Relating to elections; to amend Section 17-13-3, Code of Alabama 1975, to change the primary election in off-presidential years to the Tuesday in May preceding Memorial Day.',
  ACT_2025_283_FROM,
);

const COMMITTEES_ELECTED = cite(
  'Ala. Code § 17-13-45',
  HANDBOOK,
  'State and county executive committees may, by resolution, require their members be elected. When these committee members are elected, the election is held on the same ballot as the gubernatorial primary election.',
);
const SAME_MANNER = cite(
  'Ala. Code § 17-13-45',
  HANDBOOK,
  'Candidates for the party committees must file their declarations of candidacy in the same manner and within the same time as candidates for nomination to public office. § 17-13-45.',
);
const DECLARATION_DEADLINE = cite(
  'Ala. Code § 17-13-5(a)',
  CALENDAR_2026,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)]',
);
const DECLARATION_DAYS = 116;
const FIVE_PM: LocalTime = '17:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AL party: no rules for ${String(year)}`);
  }
}

/** A year whose gubernatorial primary may elect the committees: 2018 and every fourth year. */
export function isCommitteeYear(year: number): boolean {
  return year >= CYCLE_ANCHOR && (year - CYCLE_ANCHOR) % CYCLE_YEARS === 0;
}

/** The gubernatorial primary of a committee year, with the text that sets it. */
export function primaryDay(year: number): Computed<IsoDate> {
  if (year === 2018) {
    return computed(PRIMARY_2018, PRIMARY_DATE_2018);
  }
  if (year < 2025) {
    return computed(nthWeekdayOfMonth(year, 5, TUESDAY, 4), PRIMARY_DATE_2022);
  }
  // Memorial Day is the last Monday in May; the Tuesday before it is six days earlier.
  return computed(addDays(nthWeekdayOfMonth(year, 5, MONDAY, -1), -6), PRIMARY_DATE_2025);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AL_PARTY_COMMITTEE) {
    throw new RangeError(`AL party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (!isCommitteeYear(year)) {
    return [];
  }
  const primary = primaryDay(year);
  return COMMITTEE_PARTIES.map((party) => ({
    date: primary.value,
    kind: 'primary',
    party,
    dateCitation: primary.citation,
    // "the election is held on the same ballot as the gubernatorial primary": the primary elects
    // (D-329).
    electsOutright: true,
  }));
}

function partyPrimaryTrack(contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  return {
    track: 'party_primary',
    opensOn: openingNotSet(DECLARATION_DEADLINE, '2026-12-24', [DECLARATION_DEADLINE.citation]),
    closesOn: computed(addDays(contest.date, -DECLARATION_DAYS), DECLARATION_DEADLINE),
    closesTime: computed(FIVE_PM, DECLARATION_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    // The party sets its qualifying fee (§ 17-13-47).
    fee: null,
    signatures: computed({ kind: 'none' }, SAME_MANNER),
    alternatives: [],
    whereToFile: computed(
      'the party’s state or county chairman, as for a candidate for public office',
      SAME_MANNER,
    ),
    withdrawalDeadline:
      year <= 2024
        ? computed(addDays(contest.date, -76), PRIMARY_WITHDRAWAL_76)
        : computed(addDays(contest.date, -71), PRIMARY_WITHDRAWAL_71),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== AL_PARTY_COMMITTEE) {
    throw new RangeError(`AL party: unknown track set ${office.trackSet}`);
  }
  if (!COMMITTEE_KEYS.includes(office.templateKey)) {
    throw new RangeError(`AL party: unknown template key ${office.templateKey}`);
  }
  if (contest.kind !== 'primary' || contest.party === null) {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  return [partyPrimaryTrack(contest)];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY_NOTE: Note = {
  quote:
    'The state committee of each political party may fix the political or other qualifications of its own members and may determine who is qualified to be a candidate or to vote in the primary.',
  sourceUrl: HANDBOOK,
  ruleCitation: 'Ala. Code § 17-13-7(a)',
};
const BALLOT_NOTE: Note = {
  quote: COMMITTEES_ELECTED.quote,
  sourceUrl: HANDBOOK,
  ruleCitation: 'Ala. Code § 17-13-45',
};
const DECLARATION_NOTE: Note = {
  quote: SAME_MANNER.quote,
  sourceUrl: HANDBOOK,
  ruleCitation: 'Ala. Code § 17-13-45',
};
const FILE_NOTE: Note = {
  quote: DECLARATION_DEADLINE.quote,
  sourceUrl: CALENDAR_2026,
  ruleCitation: 'Ala. Code § 17-13-5(a)',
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
 * The seven generic steps in the generic order, with their generic `when`, anchors and form kinds.
 * No petition is filed (signatures null hides `collect_signatures`) and the party sets the fee (fee
 * null hides `pay_filing_fee`).
 */
export const AL_PARTY_RUN_PLAN: RunPlanTemplate = {
  state: 'AL',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], ELIGIBILITY_NOTE),
    step('choose_ballot_line', 'partisan', null, [], BALLOT_NOTE),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION_NOTE),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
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
  if (officeTypeId !== AL_PARTY_RUN_PLAN_OFFICE_TYPE || on < AL_PARTY_RUN_PLAN.validFrom) {
    return null;
  }
  // The members are chosen in each party's primary: no independent or write-in filer exists.
  return track === 'party_primary' ? AL_PARTY_RUN_PLAN : null;
}

export const alPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [AL_PARTY_COMMITTEE],
  trackSets: [AL_PARTY_COMMITTEE],
  runPlanOfficeTypes: [AL_PARTY_RUN_PLAN_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // The canvass sections read give no day the committee members' election is certified (D-322).
  certificationDate: () => null,
  runPlan,
};
