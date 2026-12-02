import type { RulesFixture } from '../../types.ts';
import { STATE_HOUSE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CA',
  source: {
    title: '2023-2024 California Civic and Election Dates',
    url: 'https://elections.cdn.sos.ca.gov/svp/svp-2023-24-dates-one-pager.pdf',
    retrievedOn: '2026-12-02',
    sha256: '8b74cb87227f6182e7b8fc55b0ecb03d43f92c2b49d6503cf26aa0525c843952',
  },
  contests: [
    {
      id: 'ca-2022-state-house-contests',
      office: STATE_HOUSE,
      year: 2022,
      expect: [
        { date: '2022-06-07', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote:
        '· Tuesday, June 7, 2022: Primary Election … · Tuesday, November 8, 2022: General Election',
    },
    {
      id: 'ca-2024-state-house-contests',
      office: STATE_HOUSE,
      year: 2024,
      expect: [
        { date: '2024-03-05', kind: 'primary', party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote:
        '• Tuesday, March 5: Primary Election - polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m. … General Election Key Dates (November 5, 2024) … • Tuesday, November 5: General Election - polls are open throughout the state from 7:00 a.m. to 8:00 p.m.',
    },
  ],
  cases: [],
};
