import type { RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_1, MEMBER_ODD_DISTRICT } from './offices.ts';

const PRIMARY = { date: '2024-05-14', kind: 'primary' } as const;
const INCUMBENTS =
  '15-Feb At 5 PM - last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 February 15';
const OTHERS =
  '1-Mar At 5 PM - last day for non-incumbents (new filers) to file for office for the primary election. §32-606 March 1';
const WRITE_IN =
  '3-May At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615 No later than the 2nd Friday prior to the election';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2024 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [
    {
      id: 'ne-2024-legislature-odd-contests',
      office: MEMBER_ODD_DISTRICT,
      year: 2024,
      expect: [
        { ...PRIMARY, party: null },
        { date: '2024-11-05', kind: 'general', party: null },
      ],
      quote: 'Primary Election: May 14, 2024 General Election: November 5, 2024',
    },
  ],
  cases: [
    {
      id: 'ne-2024-primary-commissioner-incumbent',
      office: COMMISSIONER_DISTRICT_1,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'incumbent', closesOn: '2024-02-15', closesTime: '17:00' }],
      quote: INCUMBENTS,
    },
    {
      id: 'ne-2024-primary-commissioner-others',
      office: COMMISSIONER_DISTRICT_1,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2024-03-01', closesTime: '17:00' }],
      quote: OTHERS,
    },
    {
      id: 'ne-2024-primary-commissioner-write-in',
      office: COMMISSIONER_DISTRICT_1,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2024-05-03', opensOn: '2024-01-05' }],
      quote: WRITE_IN,
    },
    {
      id: 'ne-2024-primary-legislature-incumbent',
      office: MEMBER_ODD_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'incumbent', closesOn: '2024-02-15' }],
      quote: INCUMBENTS,
    },
    {
      id: 'ne-2024-primary-legislature-others',
      office: MEMBER_ODD_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-03-01' }],
      quote: OTHERS,
    },
    {
      id: 'ne-2024-primary-legislature-write-in',
      office: MEMBER_ODD_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'write_in', closesOn: '2024-05-03' }],
      quote: WRITE_IN,
    },
  ],
};
