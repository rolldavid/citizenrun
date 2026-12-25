// Connecticut's special-districts family: chapter 105 districts elect officers at annual
// meetings whose exact dates each district sets in its bylaws (C.G.S. § 7-327).
import type { StateRulesPart } from '../../compose.ts';

export const ctSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: ['ct_district_meeting'],
  trackSets: ['ct_district_meeting'],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    if (office.schedule === 'ct_district_meeting') {
      return [];
    }
    throw new RangeError(`CT special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    if (office.trackSet === 'ct_district_meeting') {
      return [];
    }
    throw new RangeError(`CT special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    if (office.schedule === 'ct_district_meeting') {
      return null;
    }
    throw new RangeError(`CT special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
