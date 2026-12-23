// The District of Columbia's municipal family part (D-950, D-671): the Advisory Neighborhood
// Commissioners of the single-member districts, elected without party at the general election of
// every even-numbered year and nominated by a petition of 25 electors of the district, filed with the
// Board of Elections on the 90th day before the election (by 5:00 p.m. under the regulation read).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { daysBefore, novemberElectionDay } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

/** The general election of every even-numbered year, at which the commissioners are elected. */
export const DC_MUNI_ANC = 'dc_muni_anc';
/** The commissioner's nominating petition. */
export const DC_MUNI_ANC_PETITION = 'dc_muni_anc_petition';

const CODE_1_309_05 = 'https://code.dccouncil.gov/us/dc/council/code/sections/1-309.05';
const CODE_1_309_06 = 'https://code.dccouncil.gov/us/dc/council/code/sections/1-309.06';
/** The Board of Elections' copy of 3 DCMR chapter 16, the candidate nomination rules. */
const DCMR_16 =
  'https://dcboe.org/getmedia/ee4ae140-0297-4a78-994e-5ead2664ed41/14c-Title-3-DCMR-Chapter-16-All-DC-Government-Offices.pdf';

/** D.C. Law 19-137, which set the 90th-day deadline, took effect on 5 June 2012. */
const LAW_19_137_FROM = '2012-06-05';
/** The day from which the rule text is cited when its last amendment's date was not read. */
const IN_FORCE_2024 = '2024-01-01';

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const ELECTION_DAY = cite(
  'D.C. Code § 1-309.06(a)',
  CODE_1_309_06,
  'Beginning in 1984, general elections of members of Advisory Neighborhood Commissions shall take place on the 1st Tuesday after the 1st Monday in November of each even-numbered calendar year.',
  '1984-01-01',
);

const isEven = (year: number): boolean => Number.isInteger(year) && year % 2 === 0;

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== DC_MUNI_ANC) {
    throw new RangeError(`dc municipal: unknown schedule ${input.office.schedule}`);
  }
  const { year } = input;
  if (!isEven(year) || year < 1984) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The nominating petition (1-309.05(b)(1); 3 DCMR 1603.7 and 1605.2).

const PETITION_DUE = cite(
  'D.C. Code § 1-309.05(b)(1)(A)',
  CODE_1_309_05,
  'Prepared and presented to the Board in accordance with regulations of the Board no later than the 90th calendar day before the date of the election in which the person intends to be a candidate; and',
  LAW_19_137_FROM,
);
const PETITION_DAYS = 90;
const FIVE_PM = cite(
  '3 DCMR § 1605.2',
  DCMR_16,
  'The nominating petition and supporting affidavits shall be filed in person at the Board’s office no later than 5:00 p.m. on the 90th day preceding the election',
  IN_FORCE_2024,
);
const SIGNERS = cite(
  'D.C. Code § 1-309.05(b)(1)(B)',
  CODE_1_309_05,
  'Signed by not less than 25 registered qualified electors who are residents of the single-member district from which the candidate seeks election.',
  LAW_19_137_FROM,
);
const SIGNERS_REQUIRED = 25;
const PRESENTED_TO_BOARD = cite(
  'D.C. Code § 1-309.05(b)(1)(A)',
  CODE_1_309_05,
  'Prepared and presented to the Board in accordance with regulations of the Board',
  LAW_19_137_FROM,
);
const WHERE = cite(
  '3 DCMR § 1605.2',
  DCMR_16,
  'The nominating petition and supporting affidavits shall be filed in person at the Board’s office',
  IN_FORCE_2024,
);
const CALENDAR_2026 =
  'https://dcboe.org/getmedia/3a7e75bc-4a1b-4aa6-9fc3-f30163beb2b5/2026-Primary-Election-Calendar-Version-01262026.pdf';
const WITHDRAWAL_DAYS = 54;
const WITHDRAWAL = cite(
  '3 DCMR § 603.4',
  CALENDAR_2026,
  'Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot [3 DCMR § 603.4 (54 days before the election)].',
  '2022-01-01',
);

/** Whether the contest is the general election of an even-numbered year. */
function isRegularGeneral(contest: ContestRef): boolean {
  const year = Number(contest.date.slice(0, 4));
  return contest.kind === 'general' && isEven(year) && contest.date === novemberElectionDay(year);
}

/** The day the petition is due: the 90th calendar day before the election (1-309.05(b)(1)(A)). */
export function ancPetitionDue(electionDate: IsoDate): Computed<IsoDate> {
  return computed(daysBefore(electionDate, PETITION_DAYS), PETITION_DUE);
}

/**
 * The regular general election takes the commissioner's nominating petition, due at 5:00 p.m. on
 * the 90th day before it. The Board makes the petitions available "no later than" the 120th day
 * (1-309.05(b)(2)), a bound and not a date, so `petitionOpens` is not known; the filing fee, the
 * withdrawal deadline and a write-in paper were not read in a text this part cites.
 */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== DC_MUNI_ANC_PETITION) {
    throw new RangeError(`dc municipal: unknown track set ${input.office.trackSet}`);
  }
  const { contest } = input;
  if (!isRegularGeneral(contest) || contest.date < LAW_19_137_FROM) {
    return [];
  }
  const due = ancPetitionDue(contest.date);
  // Before 2024 the regulation's text in force is not read (3 DCMR 1605 was amended in December
  // 2023 and April 2024), so the hour is not known and the place to file is the statute's.
  const current = contest.date >= IN_FORCE_2024;
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: due,
      closesTime: current ? computed('17:00', FIVE_PM) : null,
      petitionOpens: null,
      petitionDue: due,
      // Petition-only filing; the District charges no filing fee.
      fee: computed({ kind: 'none' }, due.citation),
      signatures: computed({ kind: 'fixed', count: SIGNERS_REQUIRED }, SIGNERS),
      alternatives: [],
      whereToFile: computed(
        'District of Columbia Board of Elections',
        current ? WHERE : PRESENTED_TO_BOARD,
      ),
      withdrawalDeadline:
        contest.date >= '2022-01-01'
          ? computed(daysBefore(contest.date, WITHDRAWAL_DAYS), WITHDRAWAL)
          : null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; the petition is due on its track's
// `petitionDue`, so no step moves.

/** The office types whose run plan this part answers. */
export const DC_MUNI_RUN_PLAN_TYPES = ['city-council'] as const;

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(DC_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind !== 'nonpartisan' ||
    on < IN_FORCE_2024
  ) {
    return null;
  }
  return {
    state: 'DC',
    validFrom: IN_FORCE_2024,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The District's municipal family: the Advisory Neighborhood Commissioners. */
export const dcMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [DC_MUNI_ANC],
  trackSets: [DC_MUNI_ANC_PETITION],
  runPlanOfficeTypes: [...DC_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The Board's certification sections were not read in an official text: no date (D-322).
  certificationDate: () => null,
  runPlan,
};
