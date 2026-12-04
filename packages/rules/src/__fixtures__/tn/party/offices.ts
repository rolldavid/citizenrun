// The Tennessee party offices the fixtures run the rules on, with every OfficeRef key the rules read.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const COMMON = {
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'tn_party_state_executive_committee',
  trackSet: 'tn_party_primary',
  termYears: 4,
  staggerGroup: null,
  partisan: true,
  payAnnualCents: null,
  population: null,
} as const;

/** A Shelby County party's state executive committeeman (Tenn. Code Ann. 2-13-103). */
export const SHELBY_COMMITTEEMAN: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committeeman',
  countyGeoid: '47157',
};

/** A Shelby County party's state executive committeewoman (Tenn. Code Ann. 2-13-103). */
export const SHELBY_COMMITTEEWOMAN: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committeewoman',
  countyGeoid: '47157',
};

/** A Hawkins County party's state executive committeewoman, for the Division's 2026 key dates. */
export const HAWKINS_COMMITTEEWOMAN: FixtureOffice = {
  ...COMMON,
  templateKey: 'state-executive-committeewoman',
  countyGeoid: '47073',
};
