// The Arkansas party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  templateKey: 'county-committee-member',
  schedule: 'ar_party_committee',
  trackSet: 'ar_party_committee',
  termYears: null,
  staggerGroup: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
} as const;

/** A Pulaski County party's county committee members (Ark. Code § 7-3-104). */
export const PULASKI_COMMITTEE_MEMBER: FixtureOffice = { ...COMMON, countyGeoid: '05119' };

/** A Calhoun County party's county committee members (Ark. Code § 7-3-104). */
export const CALHOUN_COMMITTEE_MEMBER: FixtureOffice = { ...COMMON, countyGeoid: '05013' };
