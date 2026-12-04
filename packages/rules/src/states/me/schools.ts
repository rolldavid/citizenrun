// Maine's school and education boards (D-950, D-951): the schedule and track set of the boards of
// school administrative districts, regional school units, community school districts and municipal
// school committees. Their members are elected at the annual meetings and municipal elections of the
// member municipalities, on dates each municipality sets, and are nominated as municipal officials
// with the municipal clerk (20-A M.R.S. 1253, 1473, 1651, 1653, 2302; 30-A M.R.S. 2528(4)). No
// statute fixes the date, so the schedule computes no contest and the track set no track (D-330).
import type { StateRulesPart } from '../../compose.ts';

/** Elections at the member municipalities' annual meetings or municipal elections: no computed date. */
export const ME_SCHOOL_UNIT = 'me_school_unit';
/** Nomination papers filed locally, on locally set dates: no computed track. */
export const ME_SCHOOL_LOCAL = 'me_school_local';

export const meSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [ME_SCHOOL_UNIT],
  trackSets: [ME_SCHOOL_LOCAL],
  // The boards' nominations follow the municipal clerk's papers, which the generic plan covers.
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    if (office.schedule !== ME_SCHOOL_UNIT) {
      throw new RangeError(`me schools: unknown schedule ${office.schedule}`);
    }
    return [];
  },
  filingTracks: ({ office }) => {
    if (office.trackSet !== ME_SCHOOL_LOCAL) {
      throw new RangeError(`me schools: unknown track set ${office.trackSet}`);
    }
    return [];
  },
  certificationDate: () => null,
  runPlan: () => null,
};
