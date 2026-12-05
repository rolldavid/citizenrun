import type { RulesFixture } from '../../../types.ts';
import { US_REPRESENTATIVE } from './offices.ts';

const DAYS =
  'Federal Congressional Primary Election Day ........................................ Tuesday, March 10, 2026 Federal Congressional Primary Runoff Election Day ................................Tuesday, April 7, 2026Mississippi Levee Board Election Day ………………………………… Tuesday, June 2, 2026 General/Special Election Day ........................................................... Tuesday, November 3, 2026';
const QUALIFYING =
  'Party Primary and Independent Candidates for U.S. Representative and U.S. SenateQualifying Period Begins …………………………………….Monday, December 1, 2025 Qualifying Period Ends ……………………………………5:00 p.m., December 26, 2025';

export const fixture: RulesFixture = {
  state: 'MS',
  source: {
    title: '2026 Candidate Qualifying Guide, Mississippi Secretary of State (revised 12/2/2025)',
    url: 'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2026%20Candidate%20Qualifying%20Guide%20revised%20and%20final%20for%20pubs.pdf',
    retrievedOn: '2026-12-04',
    sha256: '280b2f098e97c27e916bb9b44fadec2a9e8b02f387b7698cab94b86774bbac89',
  },
  contests: [
    {
      id: 'ms-2026-us-house-contests',
      office: US_REPRESENTATIVE,
      year: 2026,
      expect: [
        { date: '2026-03-10', kind: 'primary', party: 'republican' },
        { date: '2026-03-10', kind: 'primary', party: 'democratic' },
        { date: '2026-04-07', kind: 'primary_runoff', party: 'republican' },
        { date: '2026-04-07', kind: 'primary_runoff', party: 'democratic' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: DAYS,
    },
  ],
  cases: [
    {
      id: 'ms-2026-primary-us-house-party',
      office: US_REPRESENTATIVE,
      contest: { date: '2026-03-10', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2025-12-01',
          closesOn: '2025-12-26',
          closesTime: '17:00',
        },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ms-2026-general-us-house-independent',
      office: US_REPRESENTATIVE,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          closesOn: '2025-12-26',
          closesTime: '17:00',
          petitionDue: '2025-12-26',
        },
      ],
      quote: QUALIFYING,
    },
  ],
};
