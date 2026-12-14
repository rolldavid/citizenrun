// Michigan's special districts (D-950, D-951): the conservation district directors, the one
// special-district board of the family's fragment that the voters elect. All five directors are
// elected at large, on a nonpartisan basis, by the district's residents at an annual meeting held
// "at a date determined by the board" (MCL 324.9307(2)). No statute fixes that date, so the
// schedule gives no contest (D-330) and the elections read "not known yet"; with no contest there
// is no filing track either. The run plan states the candidate's own steps: a petition signed by
// five residents, filed at the district office at least 60 days before the annual meeting.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, IsoDate, OfficeRef, TrackKind } from '../../types.ts';

const STATE = 'MI';

/** The conservation district directors' annual meeting elections: no statutory date. */
export const MI_DISTRICT_CONSERVATION = 'mi_district_conservation';

/** The office type this part writes a run plan for. */
export const SOIL_WATER_CONSERVATION_BOARD = 'soil-water-conservation-board';

/** The Michigan Compiled Laws as the Legislature publishes them. */
const MCL_324_9307 = 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-324-9307';

/** Part 93's text as read (its last amendment, 2013 PA 45, in force June 6, 2013). */
const VALID_FROM: IsoDate = '2013-06-06';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

/** The board sets the annual meeting's date: the reason the schedule gives no contest. */
export const MEETING_DATE = cite(
  'MCL 324.9307(2)',
  MCL_324_9307,
  'The annual meeting shall be held at a date determined by the board.',
);
export const ELECTED_AT_MEETING = cite(
  'MCL 324.9307(2)',
  MCL_324_9307,
  'Except as otherwise provided in this section, all directors shall be elected at an annual meeting by residents of the district.',
);
export const PETITION = cite(
  'MCL 324.9307(2)',
  MCL_324_9307,
  'To become a candidate for director, at least 60 days prior to the annual meeting, an individual shall file at the district office a petition signed by 5 residents of the district.',
);
export const RESIDENT = cite(
  'MCL 324.9307(2)',
  MCL_324_9307,
  'A candidate must be a resident of the district.',
);
export const NOTICE = cite(
  'MCL 324.9307(2)',
  MCL_324_9307,
  'This notice shall include the date, time, and location of the annual meeting, an agenda of items to be considered at the meeting, and a list of all candidates for directors of the district.',
);

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the section sets. */
function plan(notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const note = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: note === undefined ? null : noteOf(note),
      };
    }),
    // No section read sets a notary's fee, a paid notice or campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The directors' run plan: eligibility, the five-resident petition and where it is filed. The
 * petition's day is 60 days before a meeting whose date each board sets, so no step has a date.
 */
const CONSERVATION_PLAN = plan({
  check_eligibility: RESIDENT,
  collect_signatures: PETITION,
  file_paperwork: PETITION,
  confirm_on_ballot: NOTICE,
});

function districtRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SOIL_WATER_CONSERVATION_BOARD || track !== 'nonpartisan') {
    return null;
  }
  return on >= VALID_FROM ? CONSERVATION_PLAN : null;
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== MI_DISTRICT_CONSERVATION) {
    throw new RangeError(`mi special districts: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== MI_DISTRICT_CONSERVATION) {
    throw new RangeError(`mi special districts: unknown track set ${office.trackSet}`);
  }
}

export const miSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MI_DISTRICT_CONSERVATION],
  trackSets: [MI_DISTRICT_CONSERVATION],
  runPlanOfficeTypes: [SOIL_WATER_CONSERVATION_BOARD],
  // The annual meeting's date is each board's (MCL 324.9307(2)): no contest is computed (D-330).
  contests: ({ office }) => {
    assertSchedule(office);
    return [];
  },
  // No contest, so no paper is filed for one.
  filingTracks: ({ office }) => {
    assertTrackSet(office);
    return [];
  },
  // The department certifies within 90 days after the election (MCL 324.9307(4)), whose day is
  // not known: no date.
  certificationDate: ({ office }) => {
    assertSchedule(office);
    return null;
  },
  runPlan: districtRunPlan,
};
