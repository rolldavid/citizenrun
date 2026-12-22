// Arkansas's party offices (D-950, D-951): the members of each party's county committee, elected
// from each election precinct, township or city ward under the party's rules (Ark. Code
// § 7-3-104(a)(1)) on the ballot of the party's preferential primary, held every even year. A
// candidate who runs unopposed is left off the ballot and serves as if elected at the primary
// (§ 7-3-104(a)(2)(B)), so the primary elects (D-329). A committee candidate files with the party in
// the party filing period, which ends at noon on a day that moves off a Saturday, Sunday or legal
// holiday (§ 7-1-108, D-330); the county committee sets the fee (§ 7-7-301(a)), so none is given.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { MONDAY, TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

export const AR_PARTY_COMMITTEE = 'ar_party_committee';

/** The template key of data/templates/ar/party.yaml. */
export const COUNTY_COMMITTEE_KEY = 'county-committee-member';

/** The office type whose run plan the part answers. */
export const AR_PARTY_RUN_PLAN_OFFICE_TYPE = 'party-precinct-committee';

/** The two parties whose preferential primaries the published handbooks show. */
export const COMMITTEE_PARTIES = ['democratic', 'republican'] as const;

const STATE = 'AR';
/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
const YEAR_2022_TO: IsoDate = '2022-12-31';
/** Act 462 of 2023 governs the 2024 cycle; Act 405 of 2025 every cycle from 2026. */
const ACT_462_FROM: IsoDate = '2024-01-01';
const ACT_462_TO: IsoDate = '2025-12-31';
const ACT_405_FROM: IsoDate = '2026-01-01';
const ACT_405_FROM_YEAR = 2026;

const HANDBOOK_2022 =
  'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf';
const HANDBOOK_2024 =
  'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf';
const HANDBOOK_2026 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
const CBEC_MANUAL_2026 = 'https://sbec.arkansas.gov/wp-content/uploads/2026-CBEC-Manual.pdf';
const ACT_405_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT405.pdf';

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

// The preferential primary: in 2022, a governor's year, four weeks before the general primary on
// the third Tuesday in June; in 2024, a president's year, and in every year from 2026 (Act 405 of
// 2025), on the first Tuesday after the first Monday in March.
const PRIMARY_2022 = cite(
  'Ark. Code § 7-7-203(b)(1), before Act 405 of 2025',
  HANDBOOK_2022,
  'May 24, 2022 Preferential Primary Election and Nonpartisan General Election',
  SERVED_FROM,
  YEAR_2022_TO,
);
const PRIMARY_2024 = cite(
  'Ark. Code § 7-7-203(b)(2), before Act 405 of 2025',
  HANDBOOK_2024,
  'March 5, 2024 Preferential Primary Election and Nonpartisan General Election',
  ACT_462_FROM,
  ACT_462_TO,
);
const PRIMARY_ACT_405 = cite(
  'Ark. Code § 7-7-203(b), as amended by Act 405 of 2025',
  ACT_405_2025,
  'on the first Tuesday after the first Monday in March',
  ACT_405_FROM,
);
/** In 2022 the general primary was the third Tuesday in June, four weeks after the preferential. */
const FOUR_WEEKS = 28;

const COMMITTEE_ON_BALLOT = cite(
  'Ark. Code § 7-3-104(a)(2)(B)',
  CBEC_MANUAL_2026,
  'A candidate who runs unopposed for a position on the county committee is omitted from the primary election ballot and the candidate is selected to serve in that position on the county committee in the same manner as if elected at the primary election.',
);

// The party filing period (§ 7-7-203(c)(1)), as each cycle's handbook publishes it and, from 2026,
// as Act 405 of 2025 writes it.
const FILING_2022 = cite(
  'Ark. Code § 7-7-203(c)(1)(A), before Act 462 of 2023',
  HANDBOOK_2022,
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.',
  SERVED_FROM,
  YEAR_2022_TO,
);
const FILING_2024 = cite(
  'Ark. Code § 7-7-203(c)(1)(B), as amended by Act 462 of 2023',
  HANDBOOK_2024,
  'The filing period for a political party candidate to be on the ballot in the March 5, 2024 Preferential Primary Election begins at noon on November 6, 2023 and ends at noon on November 14, 2023.',
  ACT_462_FROM,
  ACT_462_TO,
);
const FILING_ACT_405 = cite(
  'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
  ACT_405_2025,
  'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the eighth day thereafter.',
  ACT_405_FROM,
);
/** In 2022 the period opened one week before March 1. */
const ONE_WEEK = 7;
/** From the 2024 cycle it ends on the eighth day after the first Monday in November. */
const EIGHTH_DAY = 8;
const NOON: LocalTime = '12:00';

const FILING_WITH_PARTY = cite(
  'Ark. Code §§ 7-7-203(c)(2), 7-7-301(a)',
  CBEC_MANUAL_2026,
  'The affidavit of eligibility and party pledge, if any, is filed, the filing fee, if any, is paid, and party certificates are issued by the party during regular office hours during the party filing period.',
);
const FEE_SET_BY_COMMITTEE = cite(
  'Ark. Code § 7-7-301(a)',
  HANDBOOK_2026,
  'The filing fee is set by the county committee and authorized by the state executive committee.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AR party: no rules for ${String(year)}`);
  }
}

/** The preferential primary of an even year, with the text that sets it. */
export function preferentialPrimary(year: number): Computed<IsoDate> {
  if (year === 2022) {
    return computed(daysBefore(nthWeekdayOfMonth(year, 6, TUESDAY, 3), FOUR_WEEKS), PRIMARY_2022);
  }
  const date = addDays(nthWeekdayOfMonth(year, 3, MONDAY, 1), 1);
  return computed(date, year < ACT_405_FROM_YEAR ? PRIMARY_2024 : PRIMARY_ACT_405);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AR_PARTY_COMMITTEE) {
    throw new RangeError(`AR party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = preferentialPrimary(year);
  return COMMITTEE_PARTIES.map((party) => ({
    date: primary.value,
    kind: 'primary',
    party,
    dateCitation: primary.citation,
    // The primary elects: an unopposed candidate serves "as if elected at the primary election"
    // (§ 7-3-104(a)(2)(B)); no later contest is held for a committee seat (D-329).
    electsOutright: true,
  }));
}

type FilingPeriod = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

/** The party filing period for the primary of `year`, its end moved off a non-business day. */
function filingPeriod(year: number, holidays: StateHolidays): FilingPeriod {
  if (year === 2022) {
    const march1 = `${String(year)}-03-01`;
    return {
      opensOn: daysBefore(march1, ONE_WEEK),
      closesOn: roll(march1, 'next_business_day', holidays(year)),
      citation: FILING_2022,
    };
  }
  const opensOn = nthWeekdayOfMonth(year - 1, 11, MONDAY, 1);
  return {
    opensOn,
    closesOn: roll(addDays(opensOn, EIGHTH_DAY), 'next_business_day', holidays(year - 1)),
    citation: year < ACT_405_FROM_YEAR ? FILING_2024 : FILING_ACT_405,
  };
}

function partyPrimaryTrack(period: FilingPeriod): TrackOut {
  return {
    track: 'party_primary',
    opensOn: computed(period.opensOn, period.citation),
    closesOn: computed(period.closesOn, period.citation),
    closesTime: computed(NOON, period.citation),
    petitionOpens: null,
    petitionDue: null,
    // The county committee sets the fee (§ 7-7-301(a)): no amount is given.
    fee: null,
    signatures: computed({ kind: 'none' }, FILING_WITH_PARTY),
    alternatives: [],
    whereToFile: computed(
      'The political party, during regular office hours in the party filing period',
      FILING_WITH_PARTY,
    ),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AR_PARTY_COMMITTEE) {
    throw new RangeError(`AR party: unknown track set ${office.trackSet}`);
  }
  if (office.templateKey !== COUNTY_COMMITTEE_KEY) {
    throw new RangeError(`AR party: unknown template key ${office.templateKey}`);
  }
  if (contest.kind !== 'primary' || contest.party === null) {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  return [partyPrimaryTrack(filingPeriod(year, holidays))];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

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
 * The seven generic steps in the generic order, with their generic `when`, anchors and form kinds.
 * No petition is filed (signatures null hides `collect_signatures`) and the county committee sets
 * the fee (fee null hides `pay_filing_fee`).
 */
export const AR_PARTY_RUN_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], null),
    step('choose_ballot_line', 'partisan', null, [], note(COMMITTEE_ON_BALLOT)),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(FILING_WITH_PARTY)),
    step('pay_filing_fee', 'fee', 'closes_on', [], note(FEE_SET_BY_COMMITTEE)),
    step('file_paperwork', 'always', 'closes_on', [], note(FILING_ACT_405)),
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
  if (officeTypeId !== AR_PARTY_RUN_PLAN_OFFICE_TYPE || on < AR_PARTY_RUN_PLAN.validFrom) {
    return null;
  }
  // The members are chosen in each party's primary: no independent or write-in filer exists.
  return track === 'party_primary' ? AR_PARTY_RUN_PLAN : null;
}

export const arPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [AR_PARTY_COMMITTEE],
  trackSets: [AR_PARTY_COMMITTEE],
  runPlanOfficeTypes: [AR_PARTY_RUN_PLAN_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The canvass sections read certify the primary's county, township and municipal offices, not
  // the committee seats: no day is given (D-322).
  certificationDate: () => null,
  runPlan,
};
