// The West Virginia party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'wv_party_committee',
  trackSet: 'wv_party_committee',
  termYears: 4,
  staggerGroup: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
} as const;

/** A Kanawha County party's members of the state executive committee (W. Va. Code § 3-1-9(a)). */
export const KANAWHA_STATE_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committee-member',
  countyGeoid: '54039',
};

/** A Kanawha County party's county executive committee members (W. Va. Code § 3-1-9(c)). */
export const KANAWHA_COUNTY_MEMBER: FixtureOffice = {
  ...COMMON,
  templateKey: 'county-executive-committee-member',
  countyGeoid: '54039',
};
