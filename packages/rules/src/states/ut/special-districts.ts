// Utah's special districts (D-950, D-951): the family's fragment writes no office, so its part
// declares no schedule, no track set and no run-plan office type. No district kind of the listing
// has a board that a general statute makes elected by the district's voters with a set number of
// seats: Title 17B leaves each fire protection district, improvement district, service area,
// metropolitan water district, water conservancy district and basic special district to be elected
// or appointed as its creating petition or resolution provides (D-321), so their units take the
// placeholder office of PIPE-expand step 3, which names no schedule; and the kinds the fragment
// classifies are appointed or elected by landowners, so they have no office at all. Their board
// elections (17B-1-306) are therefore not modelled here. An id that reaches the part is not one of
// its own, and it says so.
import type { StateRulesPart } from '../../compose.ts';

export const utSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    throw new RangeError(`UT special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    throw new RangeError(`UT special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    throw new RangeError(`UT special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
