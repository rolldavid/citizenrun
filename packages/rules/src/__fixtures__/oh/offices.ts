// The offices Ohio's fixtures run the module on, and the cases every partisan office type shares.
import type { ContestRef, FixtureTrackExpect, OfficeRef, RulesFixture } from '../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type FixtureCase = RulesFixture['cases'][number];

function partisan(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: OfficeRef['jurisdictionKind'],
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    // The county races come from Franklin County's published schedules.
    countyGeoid: jurisdictionKind === 'county' ? '39049' : null,
    partisan: true,
    population: null,
    schedule: 'oh_general',
    trackSet: 'oh_partisan',
  };
}

/** The offices of the county schedules, each a partisan office type of the template. */
export const COUNTY = {
  commissioner: partisan('county-commissioner', 'county-commission', 'county'),
  auditor: partisan('county-auditor', 'county-clerk', 'county'),
  treasurer: partisan('county-treasurer', 'county-treasurer', 'county'),
  prosecutor: partisan('prosecuting-attorney', 'district-attorney', 'county'),
  sheriff: partisan('sheriff', 'sheriff', 'county'),
  recorder: partisan('county-recorder', 'county-row-other', 'county'),
} as const;

/** The state and federal offices the schedules list, filed with the Secretary of State or the county. */
export const STATE = {
  governor: partisan('governor', 'governor', 'state'),
  secretaryOfState: partisan('secretary-of-state', 'secretary-of-state', 'state'),
  attorneyGeneral: partisan('attorney-general', 'attorney-general', 'state'),
  auditorOfState: partisan('auditor-of-state', 'statewide-executive-other', 'state'),
  treasurerOfState: partisan('treasurer-of-state', 'state-treasurer', 'state'),
  usSenate: partisan('us-senate', 'us-senate', 'state'),
  usHouse: partisan('us-house', 'us-house', 'state'),
  stateSenate: partisan('state-senate', 'state-senate', 'state'),
  stateHouse: partisan('state-house', 'state-house', 'state'),
} as const;

export const COUNTY_CENTRAL_COMMITTEE: FixtureOffice = {
  countyGeoid: '39049',
  templateKey: 'county-central-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  partisan: true,
  population: null,
  schedule: 'oh_primary',
  trackSet: 'oh_precinct_committee',
};

/** A county central committee whose party elects it for four-year terms at the presidential-year primary. */
export const DEMOCRATIC_COUNTY_CENTRAL_COMMITTEE: FixtureOffice = {
  ...COUNTY_CENTRAL_COMMITTEE,
  schedule: 'oh_committee_presidential',
};

/** A state central committee whose party elects it for four-year terms at the other even years' primaries. */
export const DEMOCRATIC_STATE_CENTRAL_COMMITTEE: FixtureOffice = {
  templateKey: 'state-central-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  partisan: true,
  population: null,
  schedule: 'oh_committee_gubernatorial',
  trackSet: 'oh_precinct_committee',
};

export const TOWNSHIP_TRUSTEE: FixtureOffice = {
  templateKey: 'township-trustee',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  partisan: false,
  population: null,
  schedule: 'oh_township',
  trackSet: 'oh_nonpartisan',
};

export const SCHOOL_BOARD: FixtureOffice = {
  templateKey: 'board-of-education',
  officeTypeId: 'school-board',
  jurisdictionKind: 'school_district',
  partisan: false,
  population: null,
  schedule: 'oh_school',
  trackSet: 'oh_nonpartisan',
};

/** A council of a city whose charter keeps partisan primaries, as the 2025 primary schedule names them. */
export const PARTISAN_CITY_COUNCIL: FixtureOffice = {
  templateKey: 'city-council',
  officeTypeId: 'city-council',
  jurisdictionKind: 'city',
  partisan: true,
  population: null,
  schedule: 'oh_municipal_primary',
  trackSet: 'oh_partisan',
};

/** One case per office, all with the same contest, expectations and quote. */
export function casesFor(
  prefix: string,
  offices: Readonly<Record<string, FixtureOffice>>,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): FixtureCase[] {
  return Object.values(offices).map((office) => ({
    id: `${prefix}-${office.templateKey}`,
    office,
    contest,
    expect,
    quote,
  }));
}
