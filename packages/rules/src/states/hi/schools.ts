// Hawaii's school and education family (D-950, D-951). The Board of Education is appointed by the
// Governor and appoints the superintendent, and the University of Hawaii's regents are appointed
// too, so the family's fragment writes no office and this part declares no schedule, no track set
// and no run-plan office type. An id that reaches the part is not one of its own, and it says so.
import type { StateRulesPart } from '../../compose.ts';

export const hiSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    throw new RangeError(`HI schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    throw new RangeError(`HI schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    throw new RangeError(`HI schools: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
