// The court offices Arizona's courts fixtures run the part on, as data/templates/az/courts.yaml
// writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** Greenlee County's superior court judge: elected, nominated at the party primary. */
export const GREENLEE_SUPERIOR_JUDGE: FixtureOffice = {
  templateKey: 'superior-court-judge-greenlee',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '04011',
  partisan: true,
  population: null,
  schedule: 'az_court_superior',
  trackSet: 'az_court_partisan',
};

/** Mohave County's superior court judges: elected, nominated at the party primary. */
export const MOHAVE_SUPERIOR_JUDGE: FixtureOffice = {
  ...GREENLEE_SUPERIOR_JUDGE,
  templateKey: 'superior-court-judge-mohave',
  countyGeoid: '04015',
};

/** A Greenlee County justice of the peace: the county type's placeholder entry for the body. */
export const GREENLEE_JUSTICE: FixtureOffice = {
  templateKey: 'justice-of-the-peace-placeholder',
  officeTypeId: 'justice-of-the-peace',
  jurisdictionKind: 'county',
  countyGeoid: '04011',
  partisan: true,
  population: null,
  schedule: 'az_court_justice',
  trackSet: 'az_court_partisan',
};

/** A Mohave County justice of the peace. */
export const MOHAVE_JUSTICE: FixtureOffice = { ...GREENLEE_JUSTICE, countyGeoid: '04015' };

/** A justice of the Supreme Court: retention by the voters of the state. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'supreme-court-justice',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: false,
  population: null,
  schedule: 'az_court_retention',
  trackSet: 'az_court_retention',
};

/** A Maricopa County superior court judge: retention by the county's voters. */
export const MARICOPA_SUPERIOR_JUDGE: FixtureOffice = {
  templateKey: 'superior-court-judge-maricopa',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  countyGeoid: '04013',
  partisan: false,
  population: null,
  schedule: 'az_court_retention',
  trackSet: 'az_court_retention',
};
