// Alaska's special districts (D-950): no district board of this family is elected by the
// registered voters at a public election. The listing's regional housing authorities are governed
// by commissioners their Native association appoints (`elected: false`); the joint action power
// agency and the regional solid waste management authority have no block, since the agreement or
// ordinance that forms each one sets its board, and fall to the placeholder office, which has no
// election. So the fragment names no schedule and no track set and this part exports none. An
// office given a schedule or a track set this part does not export is refused.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

function contests(schedule: string): readonly ContestOut[] {
  throw new RangeError(`ak special districts: unknown schedule ${schedule}`);
}

function filingTracks(trackSet: string): readonly TrackOut[] {
  throw new RangeError(`ak special districts: unknown track set ${trackSet}`);
}

/**
 * No office type of this family has a public election in Alaska, so no run plan is given and
 * every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const akSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office.schedule),
  filingTracks: ({ office }) => filingTracks(office.trackSet),
  certificationDate: () => null,
  runPlan,
};
