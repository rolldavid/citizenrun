// The court offices Pennsylvania's courts fixtures run the module on, as data/templates/pa/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

const STATEWIDE = {
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  schedule: 'pa_court_judicial',
} as const;

/** The Superior Court: fifteen judges elected statewide (42 Pa.C.S. § 541). */
export const SUPERIOR_COURT: FixtureOffice = {
  ...STATEWIDE,
  templateKey: 'superior-court',
  officeTypeId: 'state-appellate-judge',
  termYears: 10,
  trackSet: 'pa_court_partisan',
};

/** The Court of Common Pleas of Allegheny County, the Fifth Judicial District (42 Pa.C.S. § 901). */
export const COMMON_PLEAS_ALLEGHENY: FixtureOffice = {
  ...STATEWIDE,
  templateKey: 'common-pleas-court-5',
  officeTypeId: 'trial-judge',
  termYears: 10,
  trackSet: 'pa_court_cross_file',
};

/** The magisterial district judges of Allegheny County, on the county type's placeholder entry. */
export const DISTRICT_JUDGE_ALLEGHENY: FixtureOffice = {
  templateKey: 'magisterial-district-judge',
  officeTypeId: 'justice-of-the-peace',
  jurisdictionKind: 'county',
  countyGeoid: '42003',
  partisan: true,
  population: null,
  staggerGroup: null,
  payAnnualCents: null,
  termYears: 6,
  schedule: 'pa_court_magisterial',
  trackSet: 'pa_court_cross_file',
};
