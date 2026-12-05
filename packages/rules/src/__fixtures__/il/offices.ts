// The Illinois offices the fixtures run the rules on: one per office type and track set the
// template names, with every OfficeRef key the module reads.
import type { ContestRef, FixtureTrackExpect, OfficeRef, RulesFixture } from '../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: OfficeRef['jurisdictionKind'],
  schedule: string,
  trackSet: string,
  termYears: number | null,
  staggerGroup: string | null = null,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears,
    staggerGroup,
    countyGeoid: null,
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

/** Offices nominated at the general primary and filed with the State Board of Elections. */
export const STATE_BOARD_OFFICES = {
  usSenate: office('us-senate', 'us-senate', 'state', 'il_general', 'il_established_party', 6),
  usHouse: office('us-house', 'us-house', 'state', 'il_general', 'il_established_party', 2),
  governor: office('governor', 'governor', 'state', 'il_general', 'il_established_party', 4),
  comptroller: office(
    'comptroller',
    'statewide-executive-other',
    'state',
    'il_general',
    'il_established_party',
    4,
  ),
  attorneyGeneral: office(
    'attorney-general',
    'attorney-general',
    'state',
    'il_general',
    'il_established_party',
    4,
  ),
  secretaryOfState: office(
    'secretary-of-state',
    'secretary-of-state',
    'state',
    'il_general',
    'il_established_party',
    4,
  ),
  treasurer: office('treasurer', 'state-treasurer', 'state', 'il_general', 'il_established_party', 4),
  stateSenate: office('state-senate', 'state-senate', 'state', 'il_senate', 'il_established_party', null, 'C'),
  stateHouse: office('state-house', 'state-house', 'state', 'il_general', 'il_established_party', 2),
} as const;

/** County offices, filed with the county clerk. */
export const COUNTY_OFFICES = {
  countyBoard: office('county-board', 'county-commission', 'county', 'il_general', 'il_established_party', 4),
  sheriff: office('sheriff', 'sheriff', 'county', 'il_general', 'il_established_party', 4),
  countyClerk: office('county-clerk', 'county-clerk', 'county', 'il_general', 'il_established_party', 4),
  countyTreasurer: office(
    'county-treasurer',
    'county-treasurer',
    'county',
    'il_general',
    'il_established_party',
    4,
  ),
  statesAttorney: office(
    'states-attorney',
    'district-attorney',
    'county',
    'il_general',
    'il_established_party',
    4,
  ),
  circuitClerk: office(
    'circuit-clerk',
    'county-row-other',
    'county',
    'il_general',
    'il_established_party',
    4,
  ),
} as const;

/** Judges, filed with the State Board of Elections. */
export const JUDICIAL_OFFICES = {
  circuitJudge: office('circuit-judge', 'trial-judge', 'county', 'il_general', 'il_judicial', 6),
  appellateJudge: office(
    'appellate-judge',
    'state-appellate-judge',
    'state',
    'il_general',
    'il_judicial',
    10,
  ),
} as const;

export const PRECINCT_COMMITTEEPERSON = office(
  'precinct-committeeperson',
  'party-precinct-committee',
  'party',
  'il_general_primary',
  'il_precinct_committee',
  2,
);

/** Partisan municipal offices nominated at the consolidated primary. */
export const MUNICIPAL_PARTISAN_OFFICES = {
  mayor: office('mayor', 'mayor', 'city', 'il_consolidated_primary', 'il_consolidated_partisan', 4),
  alderperson: office(
    'alderperson',
    'city-council',
    'city',
    'il_consolidated_primary',
    'il_consolidated_partisan',
    4,
  ),
  cityClerk: office(
    'city-clerk',
    'city-officer',
    'city',
    'il_consolidated_primary',
    'il_consolidated_partisan',
    4,
  ),
} as const;

/** Nonpartisan offices elected at the consolidated election. */
export const NONPARTISAN_OFFICES = {
  parkCommissioner: {
    ...office(
      'park-commissioner',
      'special-district-other',
      'special_district',
      'il_consolidated',
      'il_consolidated_nonpartisan',
      4,
    ),
    partisan: false,
  },
  villageTrustee: {
    ...office('village-trustee', 'city-council', 'city', 'il_consolidated', 'il_consolidated_nonpartisan', 4),
    partisan: false,
  },
} as const;

/** A circuit judge seeking retention: on the general election ballot alone, with no nomination filing. */
export const RETAINED_CIRCUIT_JUDGE: FixtureOffice = {
  ...office(
    'circuit-judge-retention',
    'trial-judge',
    'county',
    'il_judicial_retention',
    'il_no_filing',
    6,
  ),
  partisan: false,
};

/** One case per office, each expecting `expect` for `contest`. */
export function casesFor(
  prefix: string,
  offices: Readonly<Record<string, FixtureOffice>>,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case[] {
  return Object.entries(offices).map(([name, fixtureOffice]) => ({
    id: `${prefix}-${name}`,
    office: fixtureOffice,
    contest,
    expect,
    quote,
  }));
}
