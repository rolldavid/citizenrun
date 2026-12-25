// Alaska's school and education boards (D-950, D-951). A borough or city school board is elected at
// the municipality's regular election, the first Tuesday of October unless an ordinance sets another
// date (AS 29.20.300(a), 29.26.040), with nominations as each governing body's ordinance provides
// (AS 29.26.020(a)), so the state code gives those boards no filing deadline. A regional school
// board of a regional educational attendance area is elected each first Tuesday in October in an
// election the Division of Elections supervises (AS 14.08.071(b), 6 AAC 27.010): a candidate files a
// declaration of candidacy by the first Friday of August (6 AAC 27.035(b)), and a write-in candidate
// a letter of intent five days before the election (6 AAC 27.036(b)).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { FRIDAY, TUESDAY, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'AK';

/** Borough and city school boards: the municipality's regular election. */
export const AK_SCHOOL_MUNICIPAL = 'ak_school_municipal';
/** Regional school boards of the regional educational attendance areas. */
export const AK_SCHOOL_REAA = 'ak_school_reaa';

const AKLEG = 'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=';
const S14_08 = `${AKLEG}14.08.011&secEnd=14.08.171`;
const S14_12 = `${AKLEG}14.12.010&secEnd=14.12.180`;
const S29_26 = `${AKLEG}29.26.010&secEnd=29.26.350`;
const AAC_6_27 =
  'https://www.akleg.gov/basis/aac.asp?media=print&secStart=6.27.005&secEnd=6.27.990';

/** The first year this part's rules are fixtured (the Division's 2024 calendar is the earliest read). */
const FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;
/** Days before the election by which a declared candidate may withdraw (6 AAC 27.035(e)). */
const WITHDRAWAL_DAYS = 48;
/** Days before the election by which a write-in candidate files a letter of intent (6 AAC 27.036(b)). */
const WRITE_IN_DAYS = 5;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The first Tuesday in October. */
function octoberElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 10, TUESDAY, 1);
}

// ---------------------------------------------------------------------------------------------
// Contests.

const MUNICIPAL_DATE = cite(
  'AS 29.26.040; AS 29.20.300(a)',
  S29_26,
  'The date of a regular election is the first Tuesday of October annually, unless a different date or interval of years is provided by ordinance.',
);
const REAA_DATE = cite(
  'AS 14.08.071(b); 6 AAC 27.010',
  S14_08,
  'Except for the first election of regional school board members under (a) of this section, elections shall be held annually on the first Tuesday in October.',
);

/** The one regular election of `year`; a municipality that sets another date is a local exception (D-330). */
function octoberContests(year: number, citation: Citation): readonly ContestOut[] {
  if (year < FIRST_YEAR) {
    return [];
  }
  return [
    {
      date: octoberElection(year),
      kind: 'general',
      party: null,
      dateCitation: citation,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Filing tracks of a regional school board.

const DECLARATION_DEADLINE = cite(
  '6 AAC 27.035(b)',
  AAC_6_27,
  'The deadline for filing a declaration of candidacy is the first Friday of August of the year in which the election is held for the office sought.',
);
const DECLARATION_WHERE = computed(
  'the director of elections or an election supervisor of a regional elections office',
  cite(
    '6 AAC 27.035(b)',
    AAC_6_27,
    'declaration of candidacy must be filed by delivering it in person, by electronic transmission, or by mail to the director of elections or to an election supervisor of a regional elections office in Anchorage, Wasilla, Kenai, Fairbanks, Nome, or Juneau.',
  ),
);
const DECLARATION_WITHDRAWAL = cite(
  '6 AAC 27.035(e)',
  AAC_6_27,
  "Notice of withdrawal of candidacy must be made in writing over the candidate's signature not later than 48 days before the election.",
);
const WRITE_IN_DEADLINE = cite(
  '6 AAC 27.036(b)',
  AAC_6_27,
  'A candidate must file a letter of intent under (a) of this section not later than five days before the regional educational attendance area election.',
);
const WRITE_IN_WHERE = computed(
  'the director of elections',
  cite(
    '6 AAC 27.036(a)',
    AAC_6_27,
    'Votes for a write-in candidate will not be counted unless that candidate has filed a letter of intent with the director stating',
  ),
);
const WRITE_IN_WITHDRAWAL = cite(
  '6 AAC 27.036(c)',
  AAC_6_27,
  "A write-in candidate may be withdrawn from the REAA election if written notice of the candidate's withdrawal from the REAA election or notice of the candidate's death or incapacity is received by the director not later than close of business on the 5th day before the date of the REAA election.",
);

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  whereToFile: Computed<string>,
  withdrawal: Computed<IsoDate>,
): TrackOut {
  // The regulations name "close of business" and no hour, so no closing time is given (LR-2).
  return {
    track: kind,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, whereToFile.citation),
    signatures: computed({ kind: 'none' }, whereToFile.citation),
    alternatives: [],
    whereToFile,
    withdrawalDeadline: withdrawal,
  };
}

/** The declaration and the write-in letter of intent, both for the October election. */
function reaaTracks(contest: ContestRef): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (year < FIRST_YEAR || contest.kind !== 'general' || contest.date !== octoberElection(year)) {
    return [];
  }
  const writeIn = daysBefore(contest.date, WRITE_IN_DAYS);
  return [
    track(
      'nonpartisan',
      computed(nthWeekdayOfMonth(year, 8, FRIDAY, 1), DECLARATION_DEADLINE),
      DECLARATION_WHERE,
      computed(daysBefore(contest.date, WITHDRAWAL_DAYS), DECLARATION_WITHDRAWAL),
    ),
    track(
      'write_in',
      computed(writeIn, WRITE_IN_DEADLINE),
      WRITE_IN_WHERE,
      computed(writeIn, WRITE_IN_WITHDRAWAL),
    ),
  ];
}

// ---------------------------------------------------------------------------------------------
// Run plans. Only a regional school board's contests carry tracks, so these templates serve its
// declaration and its write-in letter of intent.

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
      const note = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: note === undefined ? null : noteOf(note),
      };
    }),
    // No section read sets a notary's fee, requires a paid notice or names campaign funds for
    // child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const QUALIFICATIONS = cite(
  'AS 14.08.041(b); AS 14.12.080',
  S14_12,
  'To be eligible to be a member of a school board, a person must have the same qualifications as are necessary to be a municipal voter in the school district and may not have been convicted of a felony involving moral turpitude unless the person has been unconditionally discharged for the felony and at least 10 years have passed since the date of unconditional discharge.',
);
const DECLARATION = cite(
  '6 AAC 27.035(a)',
  AAC_6_27,
  'A candidate for school board office must file a declaration of candidacy. The declaration of candidacy must be in the form prescribed by the director and must include',
);
const LETTER_OF_INTENT = cite(
  '6 AAC 27.036(a)',
  AAC_6_27,
  'A candidate who has not filed a declaration of candidacy under 6 AAC 27.035 and wishes to be a candidate in a regional educational attendance area (REAA) election may file as a write-in candidate.',
);

const DECLARATION_PLAN = plan({
  check_eligibility: QUALIFICATIONS,
  prepare_declaration: DECLARATION,
  file_paperwork: DECLARATION_DEADLINE,
});
const WRITE_IN_PLAN = plan({
  check_eligibility: QUALIFICATIONS,
  prepare_declaration: LETTER_OF_INTENT,
  file_paperwork: WRITE_IN_DEADLINE,
});

const SCHOOL_BOARD = 'school-board';

function schoolRunPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || on < FROM) {
    return null;
  }
  if (kind === 'nonpartisan') {
    return DECLARATION_PLAN;
  }
  if (kind === 'write_in') {
    return WRITE_IN_PLAN;
  }
  return null;
}

export const akSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [AK_SCHOOL_MUNICIPAL, AK_SCHOOL_REAA],
  trackSets: [AK_SCHOOL_MUNICIPAL, AK_SCHOOL_REAA],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    switch (office.schedule) {
      case AK_SCHOOL_MUNICIPAL:
        return octoberContests(year, MUNICIPAL_DATE);
      case AK_SCHOOL_REAA:
        return octoberContests(year, REAA_DATE);
      default:
        throw new RangeError(`ak schools: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }) => {
    if (office.trackSet === AK_SCHOOL_MUNICIPAL) {
      // Nominations are as each governing body's ordinance provides (AS 29.26.020(a)).
      return [];
    }
    if (office.trackSet === AK_SCHOOL_REAA) {
      return reaaTracks(contest);
    }
    throw new RangeError(`ak schools: unknown track set ${office.trackSet}`);
  },
  // The director certifies "upon completion of the review" (6 AAC 27.080(a)) and a municipal
  // governing body at its canvass (AS 29.26.070(c)): no computable date (D-322).
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};
