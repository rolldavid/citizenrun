// Colorado's special districts (D-950, D-951). The boards of the Special District Act (title 32,
// article 1) are elected at the regular special district election, held on the Tuesday after the
// first Monday of May in every odd-numbered year (1-13.5-111 (1), in force from 1 July 2022), by
// self-nomination and acceptance forms filed by the sixty-seventh day before it (1-13.5-303) and
// write-in affidavits filed by the sixty-fourth (1-13.5-305); a last day on a Saturday, Sunday or
// legal holiday runs to the next day that is none of those (1-13.5-107 (2)). The Regional
// Transportation District's directors are nominated by petition filed with the Secretary of State
// as unaffiliated candidates are (32-9-111 (5)(a), 1-4-802); no contest is generated for its
// director districts, whose election years no cited source gives (D-923).
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { coLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'CO';
const TITLE_01 = 'https://olls.info/crs/crs2026-title-01.htm';
const TITLE_32 = 'https://olls.info/crs/crs2026-title-32.htm';

/** The regular special district election of every odd-numbered year (1-13.5-111 (1)). */
export const CO_DISTRICT_REGULAR = 'co_district_regular';
/** The Regional Transportation District's director elections (32-9-111 (3)); no contest is generated (D-923). */
export const CO_DISTRICT_RTD = 'co_district_rtd';
/** Restricted-electorate conservation and groundwater districts whose schedules sit outside Title 32. */
export const CO_DISTRICT_RESTRICTED = 'co_district_restricted';
/** The self-nomination and acceptance form of 1-13.5-303 and the write-in affidavit of 1-13.5-305. */
export const CO_DISTRICT_SELF_NOMINATION = 'co_district_self_nomination';
/** The Regional Transportation District director's nominating petition of 32-9-111 (5)(a). */
export const CO_DISTRICT_RTD_PETITION = 'co_district_rtd_petition';

/** 1-13.5-111 (1) as amended by HB 18-1039 takes effect on 1 July 2022 (its source note), D-330. */
const REGULAR_FROM: IsoDate = '2022-07-01';
/** 1-4-802 (1)(f)(I) as amended by HB 26-1113 takes effect on 1 June 2026 (its source note), D-330. */
const PETITION_FROM: IsoDate = '2026-06-01';

function cite(url: string, citation: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl: url, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const REGULAR_DATE = cite(
  TITLE_01,
  'C.R.S. 1-13.5-111(1)',
  'Except as otherwise provided in subsection (4) of this section, regular special district elections must be held on the Tuesday succeeding the first Monday of May in every odd-numbered year.',
  REGULAR_FROM,
);
const SELF_NOMINATION = cite(
  TITLE_01,
  'C.R.S. 1-13.5-303(1)',
  'Except as otherwise provided in this section, no earlier than January 1 and no later than the normal close of business on the sixty-seventh day before the date of a regular special district election, any person who desires to be a candidate for the office of a special district director shall file a self-nomination and acceptance form or letter signed by the candidate and by an eligible elector of the state as a witness to the signature of the candidate.',
  REGULAR_FROM,
);
const FILED_WITH = cite(
  TITLE_01,
  'C.R.S. 1-13.5-303(4)',
  'The self-nomination and acceptance form or letter must be filed with the designated election official or, if none has been designated, the presiding officer or the secretary of the board of directors of the special district in which the election will be held.',
  REGULAR_FROM,
);
const WRITE_IN = cite(
  TITLE_01,
  'C.R.S. 1-13.5-305',
  'A write-in vote for any local government office is counted only if an affidavit of intent to be a write-in candidate is filed with the designated election official by the person whose name is written in not later than sixty-four days before the day of the election.',
  REGULAR_FROM,
);
const INTENT_CONTENTS = cite(
  TITLE_01,
  'C.R.S. 1-13.5-305',
  'The affidavit of intent must indicate that the signer desires the office and is qualified to assume the duties of that office if elected.',
  REGULAR_FROM,
);
const INTENT_RECIPIENT = cite(
  TITLE_01,
  'C.R.S. 1-13.5-305',
  'an affidavit of intent to be a write-in candidate is filed with the designated election official',
  REGULAR_FROM,
);
const LOCAL_ELIGIBILITY = cite(
  TITLE_01,
  'C.R.S. 1-13.5-301(1)(a)',
  'No person except an eligible elector who is at least eighteen years of age, unless another age is required by law, is eligible to hold any office in this state.',
  REGULAR_FROM,
);
const POSSIBLE_CANCELLATION = cite(
  TITLE_01,
  'C.R.S. 1-13.5-513(1)',
  'If the only matter before the electors in a nonpartisan election is the election of persons to office and if, at the close of business on the sixty-third day before the election or at any time thereafter, there are not more candidates than offices to be filled at the election, including candidates filing affidavits of intent to be a write-in candidate, the designated election official, if instructed by resolution of the governing body, shall cancel the election and declare the candidates elected.',
  REGULAR_FROM,
);
const ELIGIBLE_ELECTOR = cite(
  TITLE_01,
  'C.R.S. 1-13.5-303(2)',
  'On the date of signing the self-nomination and acceptance form or letter, a candidate for director shall be an eligible elector of the special district.',
  REGULAR_FROM,
);

const RTD_PETITION = cite(
  TITLE_32,
  'C.R.S. 32-9-111(5)(a)',
  'Nominations for directors shall be made by petition and filed in the office of the secretary of state in the manner provided for independent candidates pursuant to section 1-4-802 and part 9 of article 4 of title 1, C.R.S.',
  PETITION_FROM,
);
const RTD_SIGNERS = cite(
  TITLE_32,
  'C.R.S. 32-9-111(5)(a)',
  'The petitions shall be signed by at least two hundred fifty eligible electors residing within the director district in which the officer is to be elected.',
  PETITION_FROM,
);
const PETITION_FILED = cite(
  TITLE_01,
  'C.R.S. 1-4-802(1)(f)(I)',
  'Except as provided in subsection (1)(f)(II) of this section, petitions must be filed no later than 5 p.m. on the one hundred seventeenth day before the general election or, for a congressional vacancy election, no later than 5 p.m. on the tenth day before the deadline for the secretary of state to certify the ballot content for the election.',
  PETITION_FROM,
);
const PETITION_CIRCULATED = cite(
  TITLE_01,
  'C.R.S. 1-4-802(1)(d)(I)',
  'No petition to nominate an unaffiliated candidate, except petitions for candidates for vacancies to unexpired terms of representatives in congress, shall be circulated or any signatures obtained thereon earlier than one hundred seventy-three days before the general election.',
  PETITION_FROM,
);
const RTD_ELIGIBLE = cite(
  TITLE_32,
  'C.R.S. 32-9-109.5(1)(a)',
  'Effective beginning January 1, 1983, and ending December 31, 2028, the governing body of the district is a board of directors consisting of fifteen persons, each of whom is an eligible elector residing within a director district.',
  PETITION_FROM,
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendar of a day's year and the next, so a roll across New Year finds its holidays. */
function calendarFor(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** 1-13.5-107 (2): a last day on a Saturday, Sunday or legal holiday runs to the next day that is none. */
function localLastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', calendarFor(d, holidays));
}

/** 1-1-106 (5): a "no later than" day before an election is shortened to the prior business day. */
function codeLastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year - 1).holidays, ...holidays(year).holidays],
  };
  return roll(d, 'previous_business_day', calendar);
}

/** The Tuesday succeeding the first Monday of May (1-13.5-111 (1)). */
export function regularSpecialDistrictElection(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

/** The first Tuesday after the first Monday in November of an even-numbered year (32-9-111 (3)). */
function generalElection(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case CO_DISTRICT_REGULAR: {
      const date = regularSpecialDistrictElection(year);
      return year % 2 === 1 && date >= REGULAR_FROM
        ? [
            {
              date,
              kind: 'general',
              party: null,
              dateCitation: REGULAR_DATE,
              electsOutright: false,
            },
          ]
        : [];
    }
    case CO_DISTRICT_RTD:
      // D-923: 32-9-111 gives the board's even-year election and four-year terms, not the years of
      // each director district, and the fifteen districts end on 1 January 2029 (32-9-109.5 (2)(b)).
      return [];
    case CO_DISTRICT_RESTRICTED:
      // Conservation districts (Title 35) and groundwater management districts (Title 37) use
      // restricted landowner or taxpaying-elector elections outside Title 32; no Title 32 May
      // contest is generated here.
      return [];
    default:
      throw new RangeError(`co special districts: unknown schedule ${office.schedule}`);
  }
}

function isRegular(contestRef: ContestRef): boolean {
  const year = yearOf(contestRef.date);
  return (
    contestRef.kind === 'general' &&
    year % 2 === 1 &&
    contestRef.date >= REGULAR_FROM &&
    contestRef.date === regularSpecialDistrictElection(year)
  );
}

function selfNominationTracks(
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (!isRegular(contestRef)) {
    return [];
  }
  const year = yearOf(contestRef.date);
  const nomination: TrackOut = {
    track: 'nonpartisan',
    opensOn: computed(`${String(year)}-01-01`, SELF_NOMINATION),
    closesOn: computed(localLastDay(daysBefore(contestRef.date, 67), holidays), SELF_NOMINATION),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, SELF_NOMINATION),
    signatures: computed({ kind: 'none' }, SELF_NOMINATION),
    alternatives: [],
    whereToFile: computed(
      'the designated election official of the special district, or, if none has been designated, the presiding officer or the secretary of its board of directors',
      FILED_WITH,
    ),
    withdrawalDeadline: null,
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(localLastDay(daysBefore(contestRef.date, 64), holidays), WRITE_IN),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    // Preserve the affidavit's own recipient proof. Section 303(4)'s
    // alternative officers apply only to a self-nomination.
    whereToFile: computed('the designated election official', INTENT_RECIPIENT),
    withdrawalDeadline: null,
  };
  return [nomination, writeIn];
}

/** 32-9-111 (5)(a) and 1-4-802: one petition with 250 signers, filed with the Secretary of State. No write-ins (5)(g)(I). */
function rtdTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contestRef.date);
  if (
    contestRef.kind !== 'general' ||
    year % 2 !== 0 ||
    contestRef.date !== generalElection(year) ||
    contestRef.date < PETITION_FROM
  ) {
    return [];
  }
  const due = computed(codeLastDay(daysBefore(contestRef.date, 117), holidays), PETITION_FILED);
  const track: TrackOut = {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: due,
    closesTime: computed('17:00', PETITION_FILED),
    petitionOpens: computed(daysBefore(contestRef.date, 173), PETITION_CIRCULATED),
    petitionDue: due,
    fee: computed({ kind: 'none' }, PETITION_FILED),
    signatures: computed<SignatureRule>({ kind: 'fixed', count: 250 }, RTD_SIGNERS),
    alternatives: [],
    whereToFile: computed('the Secretary of State', RTD_PETITION),
    withdrawalDeadline: null,
  };
  return [track];
}

// The run plans (PIPE-runplan-format, D-479): the generic steps in their order, with the cited
// words where a step needs them. No registration step: the campaign-finance article was not read
// for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function plan(validFrom: IsoDate, steps: readonly Generic[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

// The regular director election has a distinct affidavit route. Neither
// the January 1 opening nor the witness on a self-nomination applies here.
const WRITE_IN_PLAN = plan('2026-12-20', [
  {
    id: 'check_eligibility',
    when: 'always',
    anchor: null,
    formKinds: [],
    note: note(LOCAL_ELIGIBILITY),
  },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: null,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: note(INTENT_CONTENTS),
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(WRITE_IN),
  },
  {
    id: 'confirm_on_ballot',
    when: 'always',
    anchor: null,
    formKinds: [],
    note: note(POSSIBLE_CANCELLATION),
  },
]);

/** A special district director files a self-nomination and acceptance form or letter. */
const SELF_NOMINATION_PLAN = plan(REGULAR_FROM, [
  {
    id: 'check_eligibility',
    when: 'always',
    anchor: null,
    formKinds: [],
    note: note(ELIGIBLE_ELECTOR),
  },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: note(SELF_NOMINATION),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: note(SELF_NOMINATION),
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(FILED_WITH),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
]);

/** A Regional Transportation District director: the petition is the filing, due with it. */
const RTD_PLAN = plan(PETITION_FROM, [
  {
    id: 'check_eligibility',
    when: 'always',
    anchor: null,
    formKinds: [],
    note: note(RTD_ELIGIBLE),
  },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: note(RTD_PETITION),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: null,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(PETITION_FILED),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
]);

const SELF_NOMINATION_TYPES = [
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'special-district-other',
] as const;
const RUN_PLAN_TYPES = [...SELF_NOMINATION_TYPES, 'transit-board'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track === 'write_in') {
    return on >= WRITE_IN_PLAN.validFrom &&
      (SELF_NOMINATION_TYPES as readonly string[]).includes(officeTypeId)
      ? WRITE_IN_PLAN
      : null;
  }
  if (track !== null && track !== 'nonpartisan') {
    return null;
  }
  if ((SELF_NOMINATION_TYPES as readonly string[]).includes(officeTypeId)) {
    return on < REGULAR_FROM ? null : SELF_NOMINATION_PLAN;
  }
  if (officeTypeId === 'transit-board') {
    return on < PETITION_FROM ? null : RTD_PLAN;
  }
  return null;
}

export const coSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [CO_DISTRICT_REGULAR, CO_DISTRICT_RTD, CO_DISTRICT_RESTRICTED],
  trackSets: [CO_DISTRICT_SELF_NOMINATION, CO_DISTRICT_RTD_PETITION],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case CO_DISTRICT_SELF_NOMINATION:
        return selfNominationTracks(contestRef, holidays);
      case CO_DISTRICT_RTD_PETITION:
        return rtdTracks(contestRef, holidays);
      default:
        throw new RangeError(`co special districts: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ contest }) => coLocalCertification(contest),
  runPlan,
};
