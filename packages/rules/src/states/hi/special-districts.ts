// Hawaii's special districts (D-950): no district board of this family is elected by the
// registered voters at a public election. Soil and water conservation district directors are
// elected by the district's land occupiers, one vote for each hundred acres (`elected: false`),
// and the trustees of the Office of Hawaiian Affairs, which the listing holds as a special
// district, are statewide offices of another family. So the fragment names no schedule and no
// track set and this part exports none. An office given a schedule or a track set this part does
// not export is refused.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

function contests(schedule: string): readonly ContestOut[] {
  throw new RangeError(`hi special districts: unknown schedule ${schedule}`);
}

function filingTracks(trackSet: string): readonly TrackOut[] {
  throw new RangeError(`hi special districts: unknown track set ${trackSet}`);
}

/**
 * No office type of this family has a public election in Hawaii, so no run plan is given and
 * every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const hiSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office.schedule),
  filingTracks: ({ office }) => filingTracks(office.trackSet),
  certificationDate: () => null,
  runPlan,
};
