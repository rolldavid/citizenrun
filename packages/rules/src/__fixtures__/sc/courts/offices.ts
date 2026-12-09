// The judge of probate South Carolina's courts fixtures run the part on, as
// data/templates/sc/courts.yaml writes it: one entry for every county.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A county's judge of probate, nominated at the party primaries or by petition. */
export const PROBATE: FixtureOffice = {
  officeTypeId: 'trial-judge',
  templateKey: 'judge-of-probate',
  jurisdictionKind: 'county',
  population: null,
  partisan: true,
  schedule: 'sc_court_probate',
  trackSet: 'sc_court_probate',
};

/** The calendar's opening of party filing for every countywide office, the same in each year. */
export const FILING_OPENS =
  'March 16 12:00 noon Filing opens for candidates seeking political party nominations for: … Various countywide and less than countywide offices';
