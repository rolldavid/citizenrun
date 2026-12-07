// The District of Columbia's special districts (D-950): the listing's one special district, the
// Washington Metropolitan Area Transit Authority, has a board its signatories appoint
// (`elected: false`), and no other special-district board of the District is elected at a public
// election, so the fragment names no schedule and no track set and this part exports none. An
// office given a schedule or a track set this part does not export is refused.
import type { StateRulesPart } from '../../compose.ts';
import type { ContestOut, IsoDate, TrackKind, TrackOut } from '../../types.ts';

function contests(schedule: string): readonly ContestOut[] {
  throw new RangeError(`dc special districts: unknown schedule ${schedule}`);
}

function filingTracks(trackSet: string): readonly TrackOut[] {
  throw new RangeError(`dc special districts: unknown track set ${trackSet}`);
}

/**
 * No office type of this family has a public election in the District, so no run plan is given
 * and every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const dcSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office }) => contests(office.schedule),
  filingTracks: ({ office }) => filingTracks(office.trackSet),
  certificationDate: () => null,
  runPlan,
};
