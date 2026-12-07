// A made-up layout for the made-up file `zz-export.csv`: it is not a layout of any Nebraska export.
// It exercises the layout-driven reader until a saved export gives the real layout.
import type { NeResultsLayout } from '../../../sources/state-results/ne.ts';

export const FIXTURE_HEADER: readonly string[] = [
  'Fixture County',
  'Fixture Contest',
  'Fixture District',
  'Fixture Choice',
  'Fixture Party',
  'Fixture Write-In',
  'Fixture Vote For',
  'Fixture Votes',
];

export const FIXTURE_LAYOUT: NeResultsLayout = {
  delimiter: ',',
  header: FIXTURE_HEADER,
  contest: 'Fixture Contest',
  county: 'Fixture County',
  unit: null,
  district: 'Fixture District',
  candidate: 'Fixture Choice',
  party: 'Fixture Party',
  votes: 'Fixture Votes',
  voteFor: 'Fixture Vote For',
  namedWriteIn: { column: 'Fixture Write-In', value: 'Y' },
};
