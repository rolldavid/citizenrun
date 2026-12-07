// The District of Columbia's counties family (D-950, D-951): the District has no county
// government and elects no county office, so the family's fragment writes no office and this part
// declares no schedule, no track set and no run-plan office type. The fragment's `county_pay` is
// `local` (D-317), so the part gives no `countyPay`. An id that reaches the part is not one of its
// own, and it says so.
import type { StateRulesPart } from '../../compose.ts';

export const dcCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    throw new RangeError(`DC counties: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    throw new RangeError(`DC counties: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    throw new RangeError(`DC counties: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
