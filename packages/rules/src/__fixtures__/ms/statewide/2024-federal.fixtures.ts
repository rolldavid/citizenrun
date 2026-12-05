import type { RulesFixture } from '../../../types.ts';
import { US_REPRESENTATIVE } from './offices.ts';

const DAYS =
  'Primary Election Day ………………………………………………… Tuesday, March 12, 2024 Primary Runoff Election Day ................................................................................... April 2, 2024 General Election Mississippi Levee District Commissioner ………………………June 4, 2024 General/Special Election Day ........................................................... Tuesday, November 5, 2024';
const QUALIFYING =
  'Party Primary and Independent Candidates for U.S. Representative and U.S. Senate Qualifying Period Begins .............................................................Tuesday, January 2, 2024 Qualifying Period Ends ............................................... 5:00 p.m., Friday, January 12, 2024';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: '2024 Candidate Qualifying Guide, Mississippi Secretary of State',
    url: 'https://www.sos.ms.gov/content/documents/elections/2024%20Candidate%20Qualifying%20Guide.pdf',
    retrievedOn: '2026-12-04',
    sha256: '9ec108a3f4067fe799af7ae40c4f256d38ecc66df9010c3c450eb91f7022dab5',
  },
  contests: [
    {
      id: 'ms-2024-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2024,
      expect: [
        { date: '2024-03-12', kind: 'primary', party: 'republican' },
        { date: '2024-03-12', kind: 'primary', party: 'democratic' },
        { date: '2024-04-02', kind: 'primary_runoff', party: 'republican' },
        { date: '2024-04-02', kind: 'primary_runoff', party: 'democratic' },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: DAYS,
    },
  ],
  cases: [
    {
      id: 'ms-2024-primary-us-house-party',
      office: US_REPRESENTATIVE,
      contest: { date: '2024-03-12', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', closesOn: '2024-01-12', closesTime: '17:00' }],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2024-general-us-house-independent',
      office: US_REPRESENTATIVE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2024-01-12',
          closesTime: '17:00',
          petitionDue: '2024-01-12',
        },
      ],
      quote: QUALIFYING,
    },
  ],
};
