// Massachusetts's school and education boards (D-950, D-951): the schedule and track set of the city
// and town school committees, the regional school district committees and the superintendents of
// Smith Agricultural School. Town committees are chosen at each town's annual election (M.G.L.
// c. 41, § 1), city committees at the city elections their charters and special acts set, regional
// committees as each regional agreement provides (M.G.L. c. 71, §§ 14B, 14E), and Smith's
// superintendents at Northampton's city election (M.G.L. c. 74, § 24). No statute fixes one date for
// them, and town nomination papers are due a number of days before the town's own election (M.G.L.
// c. 53, § 10), so the schedule computes no contest and the track set no track (D-330).
import type { StateRulesPart } from '../../compose.ts';

/** Elections on dates each town, city or regional agreement sets: no computed date. */
export const MA_SCHOOL_UNIT = 'ma_school_unit';
/** Nomination papers filed locally, on locally set dates: no computed track. */
export const MA_SCHOOL_LOCAL = 'ma_school_local';

export const maSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MA_SCHOOL_UNIT],
  trackSets: [MA_SCHOOL_LOCAL],
  // A committee member's nomination papers follow the town or city clerk's local rules, which the
  // generic plan covers.
  runPlanOfficeTypes: [],
  contests: ({ office }) => {
    if (office.schedule !== MA_SCHOOL_UNIT) {
      throw new RangeError(`ma schools: unknown schedule ${office.schedule}`);
    }
    return [];
  },
  filingTracks: ({ office }) => {
    if (office.trackSet !== MA_SCHOOL_LOCAL) {
      throw new RangeError(`ma schools: unknown track set ${office.trackSet}`);
    }
    return [];
  },
  certificationDate: () => null,
  runPlan: () => null,
};
