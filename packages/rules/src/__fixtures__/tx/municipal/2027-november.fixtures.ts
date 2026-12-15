// The November 2027 uniform election date on the Secretary of State's important election dates: the
// City of Houston's next general election, four years after that of 2023.
import type { RulesFixture } from '../../../types.ts';
import { generals } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'TX',
  source: {
    title: 'Texas Secretary of State, Important Election Dates',
    url: 'https://www.sos.texas.gov/elections/voter/important-election-dates.shtml',
    retrievedOn: '2026-12-09',
    sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
  },
  contests: generals(
    2027,
    '2027-11-02',
    ['houstonMayor', 'houstonController', 'houstonCouncilDistrict', 'houstonCouncilAtLarge'],
    'November 2, 2027 - Uniform Election Date',
  ),
  cases: [],
};
