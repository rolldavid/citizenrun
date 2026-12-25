// Utah's special districts: statutory local-district elections follow each district's governing
// document and transition rules (Utah Code Title 17B / Title 17D).
import type { StateRulesPart } from '../../compose.ts';

export const utSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: ['ut_district_local'],
  trackSets: ['ut_district_local'],
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    if (office.schedule === 'ut_district_local') {
      return [];
    }
    throw new RangeError(`UT special districts: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office }) => {
    if (office.trackSet === 'ut_district_local') {
      return [];
    }
    throw new RangeError(`UT special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office }) => {
    if (office.schedule === 'ut_district_local') {
      return null;
    }
    throw new RangeError(`UT special districts: unknown schedule ${office.schedule}`);
  },
  runPlan: () => null,
};
