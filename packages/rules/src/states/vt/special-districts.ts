// Vermont's special-district family part (D-950). A fire district elects its prudential committee,
// clerk, treasurer and collector of taxes at its annual meeting, from the floor (20 V.S.A. § 2485),
// on the second Monday in January or at such other time as the district determines (§ 2483). No
// election authority or district publishes a dated notice of that meeting on its own host that this
// family found, so the schedule gives no contest (D-330, D-380) and the track set no track. The
// Edward Farrar Utility District elects its commissioners by Australian ballot at its annual
// meeting on the second Wednesday of May (24 V.S.A. App. ch. 705, §§ 5(b), 8(a)); its charter
// states no nomination rule, so its track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, WEDNESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

const STATE = 'VT';
const FIRE_DISTRICTS = 'https://legislature.vermont.gov/statutes/fullchapter/20/171';
const EFUD_CHARTER = 'https://legislature.vermont.gov/statutes/fullchapter/24APPENDIX/705';

/** A fire district's annual meeting (20 V.S.A. § 2483): no contest, no published notice found. */
export const VT_DISTRICT_FIRE_MEETING = 'vt_district_fire_meeting';
/** The Edward Farrar Utility District's annual meeting, the second Wednesday of May (charter § 8(a)). */
export const VT_DISTRICT_EFUD_MEETING = 'vt_district_efud_meeting';
/** Fire district officers are elected at the meeting, by ballot if a voter demands it (§ 2485). */
export const VT_DISTRICT_FIRE_FLOOR = 'vt_district_fire_floor';
/** The utility district's commissioners, elected by Australian ballot (charter § 5(b)). */
export const VT_DISTRICT_EFUD_BALLOT = 'vt_district_efud_ballot';

/** The fire district's prudential committee. */
export const FIRE_BOARD_TYPE = 'fire-district-board';
/** The utility district's commissioners. */
export const WATER_BOARD_TYPE = 'water-district-board';

/** The charter's first annual meeting is that of May 8, 2019 (§ 8(a)); the part serves 2019 on. */
export const FIRST_SERVED_YEAR = 2019;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2019-01-01';
const JANUARY = 1;
const MAY = 5;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

/** The fire district's default meeting day, which the district may change. */
export const FIRE_MEETING_DAY: Citation = cite(
  '20 V.S.A. § 2483',
  FIRE_DISTRICTS,
  'The annual fire district meeting shall be held on the second Monday in January, or at such other time as the district at any regular or special meeting may determine,',
);
/** The fire district's officers are chosen at the meeting itself. */
export const FIRE_ELECTED_AT_MEETING: Citation = cite(
  '20 V.S.A. § 2485',
  FIRE_DISTRICTS,
  'The officers shall be elected by ballot if demanded by a voter and by a majority vote.',
);
/** The utility district's annual meeting day. */
export const EFUD_MEETING_DAY: Citation = cite(
  '24 V.S.A. App. ch. 705, § 8(a)',
  EFUD_CHARTER,
  'Until changed in the manner provided by general law, the annual meeting of the District shall be held on the second Wednesday of May, commencing on May 8, 2019.',
);
/** The utility district's commissioners are elected by Australian ballot. */
export const EFUD_BALLOT: Citation = cite(
  '24 V.S.A. App. ch. 705, § 5(b)',
  EFUD_CHARTER,
  'Commissioners shall be elected by Australian ballot from among the legal voters of the District.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`VT special districts: no rules for ${String(year)}`);
  }
}

/** The second Wednesday of May of `year`. */
export function efudMeetingDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MAY, WEDNESDAY, 2);
}

/** The second Monday of January of `year`: § 2483's default day, given no contest here. */
export function fireMeetingDefaultDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, JANUARY, MONDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === VT_DISTRICT_FIRE_MEETING) {
    assertServed(year);
    // Each district may move its meeting (§ 2483), and no dated notice of one was found on an
    // official host, so no date is given (D-330, D-380).
    return [];
  }
  if (office.schedule === VT_DISTRICT_EFUD_MEETING) {
    assertServed(year);
    // The charter states no rule of plurality or majority, so the meeting is not marked as
    // electing outright (D-329).
    return [
      {
        date: efudMeetingDay(year),
        kind: 'general',
        party: null,
        dateCitation: EFUD_MEETING_DAY,
        electsOutright: false,
      },
    ];
  }
  throw new RangeError(`VT special districts: unknown schedule ${office.schedule}`);
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet === VT_DISTRICT_FIRE_FLOOR || office.trackSet === VT_DISTRICT_EFUD_BALLOT) {
    // Fire district officers are nominated at the meeting; the utility district's charter states
    // no filing, so neither gives a deadline.
    return [];
  }
  throw new RangeError(`VT special districts: unknown track set ${office.trackSet}`);
}

// The run plans (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds. No registration step: no campaign-finance registration rule for a
// district office was read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

function note(basis: Citation): Note {
  return { quote: basis.quote, sourceUrl: basis.sourceUrl, ruleCitation: basis.citation };
}

/** 03b's generic steps in their order, each with its generic `when`, anchor and form kinds. */
const GENERIC_STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [] },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [] },
  { id: 'collect_signatures', when: 'signatures', anchor: 'petition_due', formKinds: ['petition'] },
  { id: 'prepare_declaration', when: 'always', anchor: 'closes_on', formKinds: ['declaration'] },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [] },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [] },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [] },
];

function plan(notes: Partial<Record<RunPlanTemplateStep['id'], Note>>): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: GENERIC_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const FIRE_PLAN = plan({
  file_paperwork: note(FIRE_ELECTED_AT_MEETING),
  confirm_on_ballot: note(FIRE_MEETING_DAY),
});
const EFUD_PLAN = plan({ confirm_on_ballot: note(EFUD_BALLOT) });

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  // Neither track set gives a track, so only the plan for a candidate with no track is answered.
  if (track !== null || on < VALID_FROM) {
    return null;
  }
  if (officeTypeId === FIRE_BOARD_TYPE) {
    return FIRE_PLAN;
  }
  if (officeTypeId === WATER_BOARD_TYPE) {
    return EFUD_PLAN;
  }
  return null;
}

export const vtSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [VT_DISTRICT_FIRE_MEETING, VT_DISTRICT_EFUD_MEETING],
  trackSets: [VT_DISTRICT_FIRE_FLOOR, VT_DISTRICT_EFUD_BALLOT],
  runPlanOfficeTypes: [FIRE_BOARD_TYPE, WATER_BOARD_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // Neither the fire district chapter nor the charter gives the result a certification date.
  certificationDate: () => null,
  runPlan,
};
