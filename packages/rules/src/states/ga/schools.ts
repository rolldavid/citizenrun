// Georgia's school and education boards (D-950). A local board of education elected under a local
// Act passed under O.C.G.A. 21-2-139 is chosen in the nonpartisan election held with the general
// primary of an even year (21-2-9(b), 21-2-139(a)), its candidates qualifying with the county
// election superintendent in the week of 21-2-132(c)(2). The State School Superintendent is a
// partisan state office elected in the November election (21-2-9(a)) after the general primary
// (21-2-150), qualifying with the party under 21-2-153(c)(1)(A) or as an independent under
// 21-2-132(d)(2) and (e). Runoffs follow on the twenty-eighth day (21-2-501(a)(1)); no candidate
// files for one. Every filing day of this part falls where the statute puts it: each section says
// "notwithstanding the fact that any such days may be legal holidays", or names a weekday that no
// holiday reaches, so no date is rolled.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { gaLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const STATE = 'GA';

/** A local board of education elected in the nonpartisan election held with the general primary. */
export const GA_SCHOOL_NONPARTISAN = 'ga_school_nonpartisan';
/** The State School Superintendent's party primaries, runoffs, November election and its runoff. */
export const GA_SCHOOL_SUPERINTENDENT = 'ga_school_superintendent';
/** The filing tracks of a partisan school office: qualifying with a party, or as an independent. */
export const GA_SCHOOL_PARTISAN = 'ga_school_partisan';

/** The State School Superintendent's template key. */
export const SUPERINTENDENT_KEY = 'state-school-superintendent';

/** The Official Code of Georgia, Title 21, as the General Assembly publishes it: the 2023 volume and its 2025 supplement. */
const T21 =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-2023-pdf.pdf';
const T21_SUPP =
  'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-pdf.pdf';
const COBB_REP_2026 =
  'https://assets.cobbcounty.gov/files/2026-04/CONSOLIDATED%20REP%20BALLOT%20-%20WEB%20FINAL.pdf';
const FULTON_DEM_2026 =
  'https://www.fultoncountyga.gov/-/media/2026-Election/May-19-Election/2026-05-May-19General-PrimaryDEMOCRATIC-composite-ballot-REVISED-4202026.pdf';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

export const PRIMARY_DAY = cite(
  'O.C.G.A. § 21-2-150',
  T21,
  'such primary shall be held on the Tuesday of the twenty-fourth week prior to the November general election in each even-numbered year',
);
export const RUNOFF_DAY = cite(
  'O.C.G.A. § 21-2-501(a)(1)',
  T21,
  'Unless such date is postponed by a court order, such runoff shall be held on the twenty-eighth day after the day of holding the preceding general or special primary or general or special election.',
);
const NOVEMBER_ELECTION = cite(
  'O.C.G.A. § 21-2-9(a)',
  T21,
  'The Governor, Lieutenant Governor, Secretary of State, Attorney General, State School Superintendent, Commissioner of Insurance, Commissioner of Agriculture, Commissioner of Labor, members of Congress, district attorneys, members of the General Assembly, and county officers not elected pursuant to Code Section 21-2-139 shall be elected in the November election next preceding the expiration of the term of office.',
);
export const NONPARTISAN_QUALIFYING = cite(
  'O.C.G.A. § 21-2-132(c)(2)',
  T21_SUPP,
  'Each candidate for a county judicial office, a local board of education office, or an office of a consolidated government, or the candidate’s agent, desiring to have his or her name placed on the nonpartisan election ballot shall file notice of candidacy in the office of the superintendent no earlier than 9:00 A.M. on the Monday of the eleventh week immediately prior to the election and no later than 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays;',
);
export const PARTY_QUALIFYING = cite(
  'O.C.G.A. § 21-2-153(c)(1)(A)',
  T21_SUPP,
  'In the case of a general state or county primary, the candidates or their agents shall commence qualifying at 9:00 A.M. on the Monday of the eleventh week immediately prior to the state or county primary and shall cease qualifying at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays. All qualifying for federal and state offices shall be conducted in the state capitol.',
);
export const INDEPENDENT_NOTICE = cite(
  'O.C.G.A. § 21-2-132(d)(2)',
  T21_SUPP,
  'Each candidate for United States Senate, United States House of Representatives, or state office, or his or her agent, desiring to have his or her name placed on the election ballot shall file a notice of his or her candidacy, giving his or her name, residence address, and the office he or she is seeking, in the office of the Secretary of State during the period beginning at 9:00 A.M. on the Monday of the thirty-fifth week immediately prior to the election and ending at 12:00 Noon on the Friday immediately following such Monday, notwithstanding the fact that any such days may be legal holidays, in the case of a general election.',
);
export const NOMINATION_PETITION = cite(
  'O.C.G.A. § 21-2-132(e)',
  T21_SUPP,
  'Each candidate required to file a notice of candidacy by this Code section shall, no earlier than 9:00 A.M. on the fourth Monday in June immediately prior to the election and no later than 12:00 Noon on the second Tuesday in July immediately prior to the election, file with the same official with whom he or she filed his or her notice of candidacy a nomination petition in the form prescribed in Code Section 21-2-170',
);
const PETITION_SIGNERS = cite(
  'O.C.G.A. § 21-2-170(b)',
  T21,
  'A nomination petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const LOCAL_FEE = cite(
  'O.C.G.A. § 21-2-131(a)(1)(A)',
  T21,
  'Except as otherwise provided in subparagraph (B) of this paragraph, such fee shall be 3 percent of the total gross salary of the office paid in the preceding calendar year including all supplements authorized by law if a salaried office.',
);
const STATE_FEE = cite(
  'O.C.G.A. § 21-2-131(a)(2)',
  T21,
  'Such fee shall be 3 percent of the annual salary of the office if a salaried office, except that the fee for members of the General Assembly shall be $400.00.',
);
const LOCAL_PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  T21_SUPP,
  'A qualifying petition of a candidate for any other office shall be signed by a number of voters equal to 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const STATEWIDE_PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-153(a.1)(1)',
  T21_SUPP,
  'A qualifying petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to one-fourth of 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);
const INDEPENDENT_STATEWIDE_PAUPER_PETITION = cite(
  'O.C.G.A. § 21-2-132(h)(1)',
  T21_SUPP,
  'A qualifying petition of a candidate seeking an office which is voted upon state wide shall be signed by a number of voters equal to one-fourth of 1 percent of the total number of registered voters eligible to vote in the last election for the filling of the office the candidate is seeking',
);

/**
 * The years an official source shows the State School Superintendent on the ballot: the Cobb
 * County and Fulton County sample ballots of the general primary of 19 May 2026. Any other year
 * comes from the office's derived cycle, or none (D-923).
 */
export const SUPERINTENDENT_YEARS: readonly number[] = [2026];

/**
 * The parties that held a primary for the State School Superintendent: the Republican sample
 * ballot of Cobb County and the Democratic sample ballot of Fulton County of 19 May 2026 list the
 * office. A later year takes the last listed year's parties until a newer ballot is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;
export const PARTIES_LISTED = cite(
  'Fulton County Elections, May 19, 2026 General Primary Democratic Sample Ballot',
  FULTON_DEM_2026,
  'For State School Superintendent',
);
export const REPUBLICAN_LISTED = cite(
  'Cobb County Board of Elections and Registration, May 19, 2026 Republican Sample Ballot',
  COBB_REP_2026,
  'STATE SCHOOL SUPERINTENDENT',
);

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The general primary of an even year: the Tuesday 24 weeks (168 days) before the November election. */
export function generalPrimary(year: number): IsoDate {
  return daysBefore(novemberElectionDay(year), 168);
}

/** The runoff of a primary or election: the twenty-eighth day after it. */
export function runoffOf(contestDate: IsoDate): IsoDate {
  return addDays(contestDate, 28);
}

/** The Monday of the eleventh week before a Tuesday election: 78 days before it. */
function eleventhWeekMonday(election: IsoDate): IsoDate {
  return daysBefore(election, 78);
}

function boardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  // No cited cycle for a board's key: only its derived cycle's years, else none (D-923, D-942).
  const cycle = cycleOf(office, undefined);
  if (year % 2 !== 0 || cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  const day = generalPrimary(year);
  return [
    { date: day, kind: 'general', party: null, dateCitation: PRIMARY_DAY, electsOutright: false },
    {
      date: runoffOf(day),
      kind: 'general_runoff',
      party: null,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    },
  ];
}

function superintendentContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = cycleOf(office, undefined);
  const elected =
    SUPERINTENDENT_YEARS.includes(year) || (cycle !== undefined && inCycle(cycle, year));
  if (year % 2 !== 0 || !elected) {
    return [];
  }
  const primary = generalPrimary(year);
  const november = novemberElectionDay(year);
  const parties = partiesOf(year);
  return [
    ...parties.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    ...parties.map((party): ContestOut => ({
      date: runoffOf(primary),
      kind: 'primary_runoff',
      party,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    })),
    {
      date: november,
      kind: 'general',
      party: null,
      dateCitation: NOVEMBER_ELECTION,
      electsOutright: false,
    },
    {
      date: runoffOf(november),
      kind: 'general_runoff',
      party: null,
      dateCitation: RUNOFF_DAY,
      electsOutright: false,
    },
  ];
}

function pauper(signatures: SignatureRule, citation: Citation): TrackOut['alternatives'][number] {
  return { kind: 'petition_in_lieu_of_fee', signatures: computed(signatures, citation) };
}

function nonpartisanTracks(contest: ContestRef): readonly TrackOut[] {
  // A runoff takes no filing; the board is elected at the nonpartisan election on the primary day.
  const year = yearOf(contest.date);
  if (contest.kind !== 'general' || year % 2 !== 0 || contest.date !== generalPrimary(year)) {
    return [];
  }
  const opens = eleventhWeekMonday(contest.date);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, NONPARTISAN_QUALIFYING),
      closesOn: computed(addDays(opens, 4), NONPARTISAN_QUALIFYING),
      closesTime: computed('12:00', NONPARTISAN_QUALIFYING),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'percent_of_annual_pay', percent: 3 }, LOCAL_FEE),
      signatures: computed({ kind: 'none' }, NONPARTISAN_QUALIFYING),
      alternatives: [pauper({ kind: 'percent_of_registered', percent: 1 }, LOCAL_PAUPER_PETITION)],
      whereToFile: computed('the county election superintendent', NONPARTISAN_QUALIFYING),
      // No withdrawal section was read: not known yet.
      withdrawalDeadline: null,
    },
  ];
}

function partisanTracks(contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = generalPrimary(year);
  const november = novemberElectionDay(year);
  if (contest.kind === 'primary' && contest.date === primary) {
    const opens = eleventhWeekMonday(primary);
    return [
      {
        track: 'party_primary',
        opensOn: computed(opens, PARTY_QUALIFYING),
        closesOn: computed(addDays(opens, 4), PARTY_QUALIFYING),
        closesTime: computed('12:00', PARTY_QUALIFYING),
        petitionOpens: null,
        petitionDue: null,
        fee: computed({ kind: 'percent_of_annual_pay', percent: 3 }, STATE_FEE),
        signatures: computed({ kind: 'none' }, PARTY_QUALIFYING),
        alternatives: [
          pauper({ kind: 'percent_of_registered', percent: 0.25 }, STATEWIDE_PAUPER_PETITION),
        ],
        whereToFile: computed('the state political party, at the state capitol', PARTY_QUALIFYING),
        withdrawalDeadline: null,
      },
    ];
  }
  if (contest.kind === 'general' && contest.date === november) {
    // The Monday of the thirty-fifth week before a Tuesday election is 246 days before it.
    const opens = daysBefore(november, 246);
    return [
      {
        track: 'independent',
        opensOn: computed(opens, INDEPENDENT_NOTICE),
        closesOn: computed(addDays(opens, 4), INDEPENDENT_NOTICE),
        closesTime: computed('12:00', INDEPENDENT_NOTICE),
        petitionOpens: computed(nthWeekdayOfMonth(year, 6, MONDAY, 4), NOMINATION_PETITION),
        petitionDue: computed(nthWeekdayOfMonth(year, 7, TUESDAY, 2), NOMINATION_PETITION),
        fee: computed({ kind: 'percent_of_annual_pay', percent: 3 }, STATE_FEE),
        signatures: computed({ kind: 'percent_of_registered', percent: 1 }, PETITION_SIGNERS),
        alternatives: [
          pauper(
            { kind: 'percent_of_registered', percent: 0.25 },
            INDEPENDENT_STATEWIDE_PAUPER_PETITION,
          ),
        ],
        whereToFile: computed('the Secretary of State', INDEPENDENT_NOTICE),
        withdrawalDeadline: null,
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the given sections set. */
function plan(notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const citation = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: citation === undefined ? null : noteOf(citation),
      };
    }),
    // No section read sets a notary fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const NONPARTISAN_PLAN = plan({
  prepare_declaration: NONPARTISAN_QUALIFYING,
  pay_filing_fee: LOCAL_FEE,
  file_paperwork: NONPARTISAN_QUALIFYING,
});
const PARTY_PRIMARY_PLAN = plan({
  choose_ballot_line: PARTY_QUALIFYING,
  pay_filing_fee: STATE_FEE,
  file_paperwork: PARTY_QUALIFYING,
});
const INDEPENDENT_PLAN = plan({
  collect_signatures: NOMINATION_PETITION,
  prepare_declaration: INDEPENDENT_NOTICE,
  pay_filing_fee: STATE_FEE,
  file_paperwork: INDEPENDENT_NOTICE,
});

const SCHOOL_BOARD = 'school-board';
const STATE_EDUCATION_BOARD = 'state-education-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < FROM) {
    return null;
  }
  if (officeTypeId === SCHOOL_BOARD) {
    return track === 'nonpartisan' ? NONPARTISAN_PLAN : null;
  }
  if (officeTypeId === STATE_EDUCATION_BOARD) {
    if (track === 'party_primary') {
      return PARTY_PRIMARY_PLAN;
    }
    return track === 'independent' ? INDEPENDENT_PLAN : null;
  }
  return null;
}

/** The parties citation, for a test that reads where the party list comes from. */
export const GA_SCHOOL_PRIMARY_PARTIES: Computed<readonly string[]> = computed(
  partiesOf(LAST_LISTED_YEAR),
  PARTIES_LISTED,
);

export const gaSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [GA_SCHOOL_NONPARTISAN, GA_SCHOOL_SUPERINTENDENT],
  trackSets: [GA_SCHOOL_NONPARTISAN, GA_SCHOOL_PARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD, STATE_EDUCATION_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule === GA_SCHOOL_NONPARTISAN) {
      return boardContests(office, year);
    }
    if (office.schedule === GA_SCHOOL_SUPERINTENDENT) {
      return superintendentContests(office, year);
    }
    throw new RangeError(`ga schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet === GA_SCHOOL_NONPARTISAN) {
      return nonpartisanTracks(contest);
    }
    if (office.trackSet === GA_SCHOOL_PARTISAN) {
      return partisanTracks(contest);
    }
    throw new RangeError(`ga schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ contest }, holidays) => gaLocalCertification(contest, holidays),
  runPlan: schoolRunPlan,
};
