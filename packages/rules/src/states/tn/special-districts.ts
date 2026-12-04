// Tennessee's special districts (D-950): no district board of this family is elected by the
// registered voters at a public election. Soil and water conservation district supervisors are
// elected by the district's landowners (`elected: false`, M11-S3 gap 3), watershed district
// directors and railroad authority boards are appointed (`elected: false`), and every other kind is
// a placeholder office (R-012), so the fragment names no schedule and no track set and this part
// exports none. An office given a schedule or a track set this part does not export is refused.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

function contests(schedule: string): readonly ContestOut[] {
  throw new RangeError(`tn special districts: unknown schedule ${schedule}`);
}

function filingTracks(trackSet: string): readonly TrackOut[] {
  throw new RangeError(`tn special districts: unknown track set ${trackSet}`);
}

/**
 * No office type of this family has a public election in Tennessee, so no run plan is given and
 * every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const tnSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office.schedule),
  filingTracks: ({ office }) => filingTracks(office.trackSet),
  certificationDate: () => null,
  runPlan,
};
