// Pennsylvania's special districts (D-950): no district board of this family is elected by the
// registered voters at a public election. Every kind the fragment classifies is an authority whose
// board is appointed (municipal, industrial development, housing, parking and redevelopment
// authorities and the metropolitan transportation authority, each `elected: false`), and every
// other unit is a placeholder office, so the fragment names no schedule and no track set and this
// part exports none. An office given a schedule or a track set this part does not export is
// refused.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

function contests(schedule: string): readonly ContestOut[] {
  throw new RangeError(`pa special districts: unknown schedule ${schedule}`);
}

function filingTracks(trackSet: string): readonly TrackOut[] {
  throw new RangeError(`pa special districts: unknown track set ${trackSet}`);
}

/**
 * No office type of this family has a public election in Pennsylvania, so no run plan is given and
 * every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const paSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office.schedule),
  filingTracks: ({ office }) => filingTracks(office.trackSet),
  certificationDate: () => null,
  runPlan,
};
