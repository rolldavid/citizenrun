// Rhode Island's special-districts family (D-950, D-951). The fragment's blocks are the kinds whose
// boards are appointed or chosen by an electorate other than the district's voters (`elected:
// false`), and every other district takes PIPE-expand step 3's
// placeholder office, which has no schedule: no office of the fragment names a schedule or a track
// set, so this part declares none and answers no run plan. An id that reaches the part is not one
// of its own, and it says so.
import type { StateRulesPart } from '../../compose.ts';

export const riSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    throw new RangeError(`RI special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    throw new RangeError(`RI special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    throw new RangeError(`RI special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
