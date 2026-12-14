// The 2022 and 2023 local elections calendars of the Secretary of State's County, City, and District
// Candidate Manual (page 5), as the Clackamas County elections office publishes it: the 2022 general
// election and the May 16, 2023 regular district election with its filing deadline.
import type { RulesFixture } from '../../../types.ts';
import { FIRE_DIRECTOR, PUD_DIRECTOR } from './offices.ts';

const MAY_2023 = { date: '2023-05-16', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'OR',
  source: {
    title:
      'Oregon Secretary of State: County, City, and District Candidate Manual, 2022 and 2023 Local Elections Calendars, published by Clackamas County',
    url: 'https://dochub.clackamas.us/documents/drupal/3ceeb12b-59dc-4fd3-85d3-b4c363b4d0ee',
    retrievedOn: '2026-12-09',
    sha256: '367564d3d524c9ff133cc2203cf390af406b76568d602e10169eb54760af9924',
  },
  contests: [
    {
      id: 'or-2022-contests-pudDirector',
      office: PUD_DIRECTOR,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote:
        '2022 Local Elections Calendar Last day for March 8 Primary Election May 17 August 23 General Election November 8',
    },
    {
      id: 'or-2023-contests-fireDirector',
      office: FIRE_DIRECTOR,
      year: 2023,
      expect: [MAY_2023],
      quote: '2023 Local Elections Calendar Last day for March 14 May 16 August 22 November 7',
    },
  ],
  cases: [
    {
      id: 'or-2023-may-fireDirector',
      office: FIRE_DIRECTOR,
      contest: MAY_2023,
      expect: [{ track: 'nonpartisan', closesOn: '2023-03-16' }],
      quote:
        'Candidates to file with County Elections Official → verified signatures or $10 filing fee (ORS 255.235) January 12 March 16 June 22 September 7',
    },
  ],
};
