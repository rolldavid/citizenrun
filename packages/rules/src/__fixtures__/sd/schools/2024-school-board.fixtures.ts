// The 2024 South Dakota election calendar leaves a school district's annual election to the district,
// which may ask to combine it with the June primary: no school board contest is computed for 2024.
import type { RulesFixture } from '../../../types.ts';
import { SCHOOL_BOARD } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Primary & General Election Calendar 2024 (last updated 9/06/2024)',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [
    {
      id: 'sd-2024-school-board-date-set-locally',
      office: SCHOOL_BOARD,
      year: 2024,
      expect: [],
      quote:
        'Cities and Schools may reach out to ask to combine their annual election with the June Primary.',
    },
  ],
  cases: [],
};
