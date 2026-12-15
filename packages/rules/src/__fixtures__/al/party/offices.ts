// The Alabama party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'al_party_committee',
  trackSet: 'al_party_committee',
  termYears: null,
  staggerGroup: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
} as const;

/** A Madison County party's county executive committee members (Ala. Code § 17-13-45). */
export const MADISON_COUNTY_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'county-executive-committee-member',
  countyGeoid: '01089',
};

/** A Madison County party's members of the state executive committee (Ala. Code § 17-13-45). */
export const MADISON_STATE_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committee-member',
  countyGeoid: '01089',
};

/** An Elmore County party's members of the state executive committee (Ala. Code § 17-13-45). */
export const ELMORE_STATE_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committee-member',
  countyGeoid: '01051',
};

/** An Elmore County party's county executive committee members (Ala. Code § 17-13-45). */
export const ELMORE_COUNTY_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'county-executive-committee-member',
  countyGeoid: '01051',
};
