// Indiana's special districts (D-950, D-321): no district board of this family is elected by the
// registered voters at a public election. Conservancy district directors are elected by the
// district's freeholders and soil and water conservation district supervisors by the land occupiers
// at an annual meeting (`elected: false`); fire protection districts, hospital authorities, library
// boards, solid waste management districts, housing authorities, development authorities, building
// authorities, the transit bodies, the Kankakee and Yellow River basin commission and the municipal
// power agency are appointed (`elected: false`); a regional water or sewer district's board is
// elected or appointed as its establishing order provides, so its units, like every unclassified
// kind, take the placeholder office of PIPE-expand step 3, which names no schedule. The fragment
// therefore names no schedule and no track set, and this part exports none. An id that reaches the
// part is not one of its own, and it says so.
import type { StateRulesPart } from '../../compose.ts';

export const inSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    throw new RangeError(`IN special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    throw new RangeError(`IN special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    throw new RangeError(`IN special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
