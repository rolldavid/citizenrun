// Indiana's party family part (D-318, D-950): the precinct committeemen of each major party,
// elected on that party's primary ballot. The two parties elect them in different years, each every
// four years: the Democratic Party in 2022 and 2026, the Republican Party in 2024 and 2028
// (IC 3-10-1-4.5, IC 3-10-1-4.6). The county election board declares the winner elected in the
// primary canvass, so the primary elects outright (D-329). A candidate files a declaration of
// candidacy (CAN-37) with the county election board in the same window as every other primary
// candidate: from 118 days to noon 88 days before the primary. No write-in candidate may run for a
// party office (IC 3-8-2-2.5), and no independent filer exists, so the one track is the party's.
// The Indiana Code's own site draws its text by script, so each rule is cited to the Election
// Division's publications that state it and name the section.
import { MONDAY, TUESDAY, daysBefore, firstWeekdayAfter, nthWeekdayOfMonth } from '../../dates.ts';
import { IN_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** The Democratic Party's precinct committeemen: the primaries of 2022, 2026 and every fourth year. */
export const IN_PARTY_DEMOCRATIC_PRECINCT_COMMITTEE = 'in_party_democratic_precinct_committee';
/** The Republican Party's precinct committeemen: the primaries of 2024, 2028 and every fourth year. */
export const IN_PARTY_REPUBLICAN_PRECINCT_COMMITTEE = 'in_party_republican_precinct_committee';
/** The declaration of candidacy (CAN-37) filed with the county election board. */
export const IN_PARTY_PRECINCT_COMMITTEE = 'in_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

// The Indiana Election Division's publications on the state's own host.
const MANUAL =
  'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';
const GUIDE = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
const PARTY_OFFICES_2024 =
  'https://www.in.gov/sos/elections/files/State-Delegate-Plans-Party-Offices-FINAL.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary's date (IC 3-10-1-3). */
export const PRIMARY_DAY = cite(
  'IC 3-10-1-3',
  MANUAL,
  'In Indiana, the primary election is held on the first Tuesday after the first Monday in May.',
);
/** The two parties' years, as the 2026 Candidate Guide states them. */
export const PARTY_YEARS = cite(
  'IC 3-10-1-4.5; IC 3-10-1-4.6',
  GUIDE,
  'Democratic Party precinct committeemen will be on the primary election ballot in 2026; Republican Party precinct committeemen will be on the primary election ballot in 2028.',
);
/** The county election board declares the winner elected in the primary canvass (D-329). */
export const ELECTED_AT_CANVASS = cite(
  'IC 3-12-4-6',
  PARTY_OFFICES_2024,
  'County Election Board declares PC winner ELECTED as part of primary election canvass.',
);
/** The window every major-party primary candidate files in, with its closing hour. */
export const DECLARATION_WINDOW = cite(
  'IC 3-8-2-4; IC 3-8-2-5; IC 3-8-2-6',
  MANUAL,
  'Current law requires that all candidates affiliated with one of the two major political parties file a declaration of candidacy with the appropriate authority between one hundred eighteen (118) days and noon (prevailing local time), eighty-eight (88) days before the primary election.',
);
/** A precinct committeeman's declaration is filed with the county election board. */
export const COUNTY_ELECTION_BOARD = cite(
  'IC 3-8-2-6',
  GUIDE,
  'Candidates for circuit court clerk, county offices, township offices, town offices, school board offices, precinct committeeman or state convention delegate file their declaration of candidacy with the appropriate county election board.',
);
/** The party's own rules set the candidate's qualifications. */
export const PARTY_RULES_QUALIFY = cite(
  'IC 3-8-1-32',
  GUIDE,
  'of a political party in the state whose nominee received at least ten percent (10%) of the total vote cast for secretary of state at the last election must comply with any candidate requirement set by state party rules.',
);
/** No write-in candidate may run for a party office. */
export const NO_WRITE_IN = cite(
  'IC 3-8-2-2.5',
  GUIDE,
  'A person may not be a write-in candidate during a primary election or for a party office, such as precinct committeeman or state convention delegate.',
);
/** Withdrawal of a primary declaration of candidacy: noon 81 days before the primary. */
export const DECLARATION_WITHDRAWN = cite(
  'IC 3-8-2-20',
  MANUAL,
  'The deadline to withdraw a declaration of candidacy is noon (prevailing local time) eighty-one (81) days before the primary election.',
);

const DECLARATION_OPENS_DAYS = 118;
const DECLARATION_CLOSES_DAYS = 88;
const DECLARATION_WITHDRAWAL_DAYS = 81;
const NOON = '12:00';

/** Each schedule's party and the first primary year the fixtures reproduce; every fourth year after. */
const PARTY_SCHEDULES: Readonly<
  Record<string, { readonly party: string; readonly first: number }>
> = {
  [IN_PARTY_DEMOCRATIC_PRECINCT_COMMITTEE]: { party: 'democratic', first: 2022 },
  [IN_PARTY_REPUBLICAN_PRECINCT_COMMITTEE]: { party: 'republican', first: 2024 },
};
const CYCLE_YEARS = 4;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`IN party: no rules for ${String(year)}`);
  }
}

function scheduleOf(office: OfficeRef): { readonly party: string; readonly first: number } {
  const schedule = PARTY_SCHEDULES[office.schedule];
  if (schedule === undefined) {
    throw new RangeError(`IN party: unknown schedule ${office.schedule}`);
  }
  return schedule;
}

/** The primary election: the first Tuesday after the first Monday in May (IC 3-10-1-3). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const { party, first } = scheduleOf(office);
  assertServed(year);
  if (year < first || (year - first) % CYCLE_YEARS !== 0) {
    return [];
  }
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
  ];
}

/** The declaration of candidacy: 118 days to noon 88 days before the primary, no petition. */
function declarationTrack(primary: IsoDate): TrackOut {
  // The window opens on a Wednesday from 4 to 11 January and closes on a Friday from 3 to 10
  // February; no legal holiday can fall on those days, so the rollover rule never moves them.
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, DECLARATION_OPENS_DAYS), DECLARATION_WINDOW),
    closesOn: computed(daysBefore(primary, DECLARATION_CLOSES_DAYS), DECLARATION_WINDOW),
    closesTime: computed(NOON, DECLARATION_WINDOW),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    signatures: computed({ kind: 'none' }, DECLARATION_WINDOW),
    alternatives: [],
    whereToFile: computed('County election board', COUNTY_ELECTION_BOARD),
    withdrawalDeadline: computed(
      daysBefore(primary, DECLARATION_WITHDRAWAL_DAYS),
      DECLARATION_WITHDRAWN,
    ),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== IN_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`IN party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  const primary = primaryDay(year);
  if (contest.kind !== 'primary' || contest.date !== primary) {
    return [];
  }
  return [declarationTrack(primary)];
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
 * The run plan of a precinct committeeman candidate: the seven generic steps with their generic
 * `when`, anchors and form kinds. Party offices are outside the campaign finance law, so no
 * `register_committee` step is added.
 */
const PARTY_OFFICE_PLAN: RunPlanTemplate = {
  state: 'IN',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], PARTY_RULES_QUALIFY),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], null),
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
  return PARTY_OFFICE_PLAN;
}

export const inPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [IN_PARTY_DEMOCRATIC_PRECINCT_COMMITTEE, IN_PARTY_REPUBLICAN_PRECINCT_COMMITTEE],
  trackSets: [IN_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => {
    scheduleOf(office);
    assertServed(yearOf(contest.date));
    // The county canvass sections were not read, so no date is computed (D-322).
    return null;
  },
  runPlan,
};
