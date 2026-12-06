// A made-up layout for the made-up file `zz-export.csv`: it is not a layout of any Minnesota data
// file. It exercises the layout-driven reader until a saved data file gives the real layout.
import type { MnResultsLayout } from '../../../sources/state-results/mn.ts';

export const FIXTURE_HEADER: readonly string[] = [
  'Fixture County',
  'Fixture Precinct',
  'Fixture Unit',
  'Fixture Contest',
  'Fixture District',
  'Fixture Choice',
  'Fixture Party',
  'Fixture Write-In',
  'Fixture Number To Elect',
  'Fixture Votes',
];

export const FIXTURE_LAYOUT: MnResultsLayout = {
  delimiter: ',',
  header: FIXTURE_HEADER,
  contest: 'Fixture Contest',
  county: 'Fixture County',
  unit: 'Fixture Unit',
  district: 'Fixture District',
  candidate: 'Fixture Choice',
  party: 'Fixture Party',
  votes: 'Fixture Votes',
  numberToElect: 'Fixture Number To Elect',
  namedWriteIn: { column: 'Fixture Write-In', value: 'Y' },
};
