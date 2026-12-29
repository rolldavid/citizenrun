// Kansas's special-district family part (D-950): the boards the district's own electors elect.
// Water District No. 1 of Johnson County elects its board members at the Tuesday following the
// first Monday in November of odd-numbered years, with no primary (K.S.A. 19-3505(c), 19-3507(b));
// candidates file a declaration with the county election officer in the manner of K.S.A. 25-21a03,
// by 12 noon, June 1, moved past a Saturday, Sunday or holiday, and may not withdraw after that
// deadline. Conservation district supervisors and cemetery district directors are elected at an
// annual meeting of the electors whose date each district sets (K.S.A. 2-1907, 17-1333): no
// statute fixes the day, so the schedules give no contest, and no paper is filed for a meeting.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { ksCountyCertification } from '../statutory-certification.ts';
import { novemberElectionDay, roll } from '../../dates.ts';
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

const STATE = 'KS';
const REVISOR = 'https://www.ksrevisor.gov/statutes/chapters/';

/** Water District No. 1 of Johnson County's board: November of odd-numbered years. */
export const KS_DISTRICT_WATER_ONE = 'ks_district_water_one';
/** Conservation district supervisors, elected at the annual meeting (no fixed day). */
export const KS_DISTRICT_CONSERVATION_MEETING = 'ks_district_conservation_meeting';
/** Cemetery district directors, elected at the annual meeting (no fixed day). */
export const KS_DISTRICT_CEMETERY_MEETING = 'ks_district_cemetery_meeting';
/** Clearwater Cemetery District at-large trustee: November general election in 2026 and every 4 years (L. 2026, ch. 23). */
export const KS_DISTRICT_CLEARWATER_CEMETERY = 'ks_district_clearwater_cemetery';
/** A board elected at a meeting of the electors present: no paper is filed. */
export const KS_DISTRICT_MEETING = 'ks_district_meeting';

/** The office types this part writes a run plan for. */
export const WATER_DISTRICT_BOARD = 'water-district-board';
export const SOIL_WATER_CONSERVATION_BOARD = 'soil-water-conservation-board';

function revisor(chapter: string, file: string): string {
  return `${REVISOR}ch${chapter}/${file}.html`;
}

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** K.S.A. 19-3505 and 19-3507 as amended by L. 2015, ch. 88, §§ 22 and 23, in force July 1, 2015. */
const L2015_CH88 = '2015-07-01';
/** K.S.A. 25-21a03 as amended by L. 2019, ch. 36, § 3, in force April 25, 2019. */
const L2019_CH36 = '2019-04-25';
/** The first November election of the board under L. 2015, ch. 88 (local elections moved to 2017). */
const WATER_ONE_FIRST_YEAR = 2017;

// ---------------------------------------------------------------------------------------------
// Water District No. 1 of Johnson County.

const WATER_ONE_ELECTIONS = cite(
  'K.S.A. 19-3505(c)',
  revisor('19', '019_035_0005'),
  'Elections shall be held on the Tuesday following the first Monday in November of each odd-numbered year for the positions which terms expire in that year.',
  L2015_CH88,
);
const WATER_ONE_DECLARATION = cite(
  'K.S.A. 19-3507(b); K.S.A. 25-21a03(b)',
  revisor('25', '025_021a_0003'),
  'The declarations for any municipality shall be filed with the county election officer not later than 12 noon, June 1, prior to the primary election in both even-numbered and odd-numbered years, or if such date falls on a Saturday, Sunday or holiday, then before 12 noon of the next day that is not a Saturday, Sunday or holiday.',
  L2019_CH36,
);
const WATER_ONE_WHERE = cite(
  'K.S.A. 19-3507(b)',
  revisor('19', '019_035_0007'),
  "Any qualified person desiring to be a candidate for a position as a member of such board shall file a candidate's declaration of intention in the manner provided in K.S.A. 25-21a03, and amendments thereto, and K.S.A. 25-205, and amendments thereto, with the county election officer, indicating the number of the position for which such person is filing.",
  L2015_CH88,
);
const WATER_ONE_WITHDRAWAL = cite(
  'K.S.A. 19-3507(b)',
  revisor('19', '019_035_0007'),
  'No candidate shall be permitted to withdraw as a candidate after the deadline for filing such statements of candidacy. There shall be no primary election for members of the water district board.',
  L2015_CH88,
);
const WATER_ONE_FEE = cite(
  'Johnson County Election Office, How to File (Water District)',
  'https://www.jocoelection.org/candidates/how-file',
  'Water District Term: 4 year Filing Fee: $20 When Offices are Elected: Odd numbered years in the fall Where to File: Election Office Filing/Withdraw Deadline: June 1st at 12:00-noon',
  L2019_CH36,
);

const NOON = '12:00';

function waterOneContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year < WATER_ONE_FIRST_YEAR || year % 2 === 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: WATER_ONE_ELECTIONS,
      electsOutright: false,
    },
  ];
}

/** June 1 at noon, moved to the next day that is not a Saturday, Sunday or holiday. */
export function waterOneDeclarationDue(year: number, holidays: StateHolidays): IsoDate {
  return roll(`${String(year)}-06-01`, 'next_business_day', holidays(year));
}

function waterOneTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    contest.date < WATER_ONE_DECLARATION.validFrom ||
    !waterOneContests(year).some((c) => c.date === contest.date)
  ) {
    return [];
  }
  const closes = computed(waterOneDeclarationDue(year, holidays), WATER_ONE_DECLARATION);
  return [
    {
      track: 'nonpartisan',
      opensOn: openingNotSet(closes.citation, '2026-12-24', [closes.citation.citation]),
      closesOn: closes,
      closesTime: computed(NOON, WATER_ONE_DECLARATION),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'fixed', cents: 2000 }, WATER_ONE_FEE),
      signatures: computed({ kind: 'none' }, WATER_ONE_WHERE),
      alternatives: [],
      whereToFile: computed('the county election officer', WATER_ONE_WHERE),
      withdrawalDeadline: computed(closes.value, WATER_ONE_WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Annual meetings.

export const CONSERVATION_MEETING = cite(
  'K.S.A. 2-1907',
  revisor('02', '002_019_0007'),
  'An annual meeting of all qualified electors of the district shall be held in the month of January or February. Notice of the time and place of such meeting shall be given by such supervisors by publishing a notice in the official county paper once each week for two consecutive weeks prior to the week in which such meeting is to be held.',
  '2021-05-06',
);

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the given sections set. */
function plan(
  validFrom: IsoDate,
  notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const note = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: note === undefined ? null : noteOf(note),
      };
    }),
    // No section read sets a notary's fee or a paid notice, or names campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const WATER_ONE_PLAN = plan(L2019_CH36, {
  check_eligibility: cite(
    'K.S.A. 19-3505(d)',
    revisor('19', '019_035_0005'),
    'The members of the board shall be qualified electors in the water district.',
    L2015_CH88,
  ),
  prepare_declaration: WATER_ONE_WHERE,
  file_paperwork: WATER_ONE_DECLARATION,
});

/** A supervisor is elected at the annual meeting: no paper is filed, so no track. */
const CONSERVATION_PLAN = plan(CONSERVATION_MEETING.validFrom, {
  check_eligibility: CONSERVATION_MEETING,
});

function districtRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === WATER_DISTRICT_BOARD && track === 'nonpartisan' && on >= L2019_CH36) {
    return WATER_ONE_PLAN;
  }
  if (
    officeTypeId === SOIL_WATER_CONSERVATION_BOARD &&
    track === null &&
    on >= CONSERVATION_MEETING.validFrom
  ) {
    return CONSERVATION_PLAN;
  }
  return null;
}

const CLEARWATER_CEMETERY_ELECTIONS = cite(
  'L. 2026, ch. 23, § 1(b)',
  'https://www.sos.ks.gov/publications/sessionlaws/2026/Chapter-23-SB-396.html',
  'The at-large member shall stand for election by voters of the district on a nonpartisan basis at the 2026 general election and every four years thereafter.',
  '2026-01-01',
);

function clearwaterCemeteryContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year < 2026 || (year - 2026) % 4 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: CLEARWATER_CEMETERY_ELECTIONS,
      electsOutright: false,
    },
  ];
}

function contestsOf(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case KS_DISTRICT_WATER_ONE:
      return waterOneContests(year);
    case KS_DISTRICT_CLEARWATER_CEMETERY:
      return clearwaterCemeteryContests(year);
    // The annual meeting's day is set by the supervisors (K.S.A. 2-1907) or by the electors at the
    // meeting before (K.S.A. 17-1333): no statute fixes it, so no contest is given (D-923).
    case KS_DISTRICT_CONSERVATION_MEETING:
    case KS_DISTRICT_CEMETERY_MEETING:
      return [];
    default:
      throw new RangeError(`ks special districts: unknown schedule ${office.schedule}`);
  }
}

function tracksOf(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (office.trackSet) {
    case KS_DISTRICT_WATER_ONE:
      return waterOneTracks(contest, holidays);
    // An election at a meeting of the electors present files no paper.
    case KS_DISTRICT_MEETING:
      return [];
    default:
      throw new RangeError(`ks special districts: unknown track set ${office.trackSet}`);
  }
}

export const ksSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [
    KS_DISTRICT_WATER_ONE,
    KS_DISTRICT_CONSERVATION_MEETING,
    KS_DISTRICT_CEMETERY_MEETING,
    KS_DISTRICT_CLEARWATER_CEMETERY,
  ],
  trackSets: [KS_DISTRICT_WATER_ONE, KS_DISTRICT_MEETING],
  runPlanOfficeTypes: [WATER_DISTRICT_BOARD, SOIL_WATER_CONSERVATION_BOARD],
  contests: ({ office, year }) => contestsOf(office, year),
  filingTracks: ({ office, contest }, holidays) => tracksOf(office, contest, holidays),
  certificationDate: ({ contest }) => ksCountyCertification(contest),
  runPlan: districtRunPlan,
};
