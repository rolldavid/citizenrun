// Arkansas's special districts (D-950): the one schedule and track set the special-district
// fragment names. Three of a conservation district's five directors are elected; the election date,
// the filing and the term are set in Title 14, chapter 125 of the Arkansas Code, which no government
// host serves, and no election authority's calendar of those elections was found. So the schedule
// returns no contest and the track set no track (P6 item 9 and D-330: a rule no source read states
// is not written), and the office has an office page with no deadline. The fragment's regional water
// distribution districts are elected at the general election but have no office entry (no source
// on a government host states the board's size), so they name no schedule here.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** The elected directors of a conservation district: no contest is computed. */
export const AR_DISTRICT_CONSERVATION = 'ar_district_conservation';

/** The office type of the one elected office of the fragment. */
export const AR_DISTRICT_CONSERVATION_TYPE = 'soil-water-conservation-board';

function contests(office: OfficeRef): readonly ContestOut[] {
  if (office.schedule !== AR_DISTRICT_CONSERVATION) {
    throw new RangeError(`ar special districts: unknown schedule ${office.schedule}`);
  }
  return [];
}

function tracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== AR_DISTRICT_CONSERVATION) {
    throw new RangeError(`ar special districts: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const arSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [AR_DISTRICT_CONSERVATION],
  trackSets: [AR_DISTRICT_CONSERVATION],
  // No filing path is known, so the part gives no run plan and the API uses the generic template
  // (PIPE-runplan-format).
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office),
  filingTracks: ({ office }) => tracks(office),
  // No contest, so no canvass date (D-322).
  certificationDate: () => null,
  runPlan: () => null,
};
