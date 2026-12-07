// The District of Columbia party offices the fixtures run the rules on, with every OfficeRef key
// the rules read: one committee office of each party's jurisdiction on the District's one county.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  trackSet: 'dc_party_primary',
  termYears: null,
  staggerGroup: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
  countyGeoid: '11001',
} as const;

/** The DC Democratic Party's committee members (D.C. Code 1-1001.01(1), (4)). */
export const DEMOCRATIC_COMMITTEE: FixtureOffice = {
  ...COMMON,
  templateKey: 'democratic-committee-member',
  schedule: 'dc_party_democratic_committee',
};

/** The DC Republican Party's committee members (D.C. Code 1-1001.01(1), (4)). */
export const REPUBLICAN_COMMITTEE: FixtureOffice = {
  ...COMMON,
  templateKey: 'republican-committee-member',
  schedule: 'dc_party_republican_committee',
};
