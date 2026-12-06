// The court offices Minnesota's courts fixtures run the part on, as data/templates/mn/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** An associate justice of the supreme court, voted on statewide. */
export const ASSOCIATE_JUSTICE: FixtureOffice = {
  templateKey: 'associate-justice-of-the-supreme-court',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'mn_court_state',
  trackSet: 'mn_court_appellate',
};

/** A judge of the court of appeals, voted on statewide. */
export const COURT_OF_APPEALS_JUDGE: FixtureOffice = {
  templateKey: 'court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'mn_court_state',
  trackSet: 'mn_court_appellate',
};

/** A judge of the district court of the First Judicial District (Goodhue County among its counties). */
export const FIRST_DISTRICT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-judge-1',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'mn_court_state',
  trackSet: 'mn_court_district',
};

/** A judge of the district court of the Sixth Judicial District (Lake County among its counties). */
export const SIXTH_DISTRICT_JUDGE: FixtureOffice = {
  templateKey: 'district-court-judge-6',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  partisan: false,
  population: null,
  schedule: 'mn_court_state',
  trackSet: 'mn_court_district',
};
