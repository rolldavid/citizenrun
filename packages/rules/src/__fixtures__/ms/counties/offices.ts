// The county offices the counties family's fixtures run the rules on, with every OfficeRef key the
// part reads.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];

function countyOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'county',
    schedule: 'ms_county_general',
    trackSet: 'ms_county_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '28049',
    partisan: true,
    payAnnualCents: null,
    population: 211_975,
  };
}

function commissioner(district: number): FixtureOffice {
  return {
    templateKey: `election-commissioner-district-${String(district)}`,
    officeTypeId: 'county-clerk',
    jurisdictionKind: 'county',
    schedule: 'ms_county_election_commission',
    trackSet: 'ms_county_election_commission',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '28049',
    partisan: true,
    payAnnualCents: null,
    population: 211_975,
  };
}

export const SHERIFF = countyOffice('sheriff', 'sheriff');
export const SUPERVISORS = countyOffice('board-of-supervisors', 'county-commission');
export const COMMISSIONER_DISTRICT_1 = commissioner(1);
export const COMMISSIONER_DISTRICT_2 = commissioner(2);
