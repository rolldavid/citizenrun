import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, MEMBER_EVEN_DISTRICT } from './offices.ts';

const PRIMARY = { date: '2022-05-10', kind: 'primary' } as const;
const INCUMBENTS =
  '15-Feb Last day for incumbents (any current office holder) to file for office on the primary election ballot. §32-606 February 15';
const OTHERS =
  '1-Mar Last day for non-incumbents (new filers) to file for office for the primary election. §32-606 March 1';
const OPENS =
  '5-Jan First day a person may file for office to have his or her name placed on the ballot as a candidate for the 2022 election cycle. §32-606 January 5 (2021 Update LB285)';
// The second Friday before 10 May 2022 was 29 April, Arbor Day; the affidavit was due on Monday.
const WRITE_IN =
  '2-May Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615 No later than the 2nd Friday prior to the election';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2022 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [
    {
      id: 'ne-2022-legislature-even-contests',
      office: MEMBER_EVEN_DISTRICT,
      year: 2022,
      expect: [
        { ...PRIMARY, party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: 'Primary Election: May 10, 2022 General Election: November 8, 2022',
    },
  ],
  cases: [
    {
      id: 'ne-2022-primary-governor-opens',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [
        { track: 'incumbent', opensOn: '2022-01-05' },
        { track: 'party_primary', opensOn: '2022-01-05' },
      ],
      quote: OPENS,
    },
    {
      id: 'ne-2022-primary-governor-incumbent',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'incumbent', closesOn: '2022-02-15', closesTime: '17:00' }],
      quote: INCUMBENTS,
    },
    {
      id: 'ne-2022-primary-governor-others',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'party_primary', closesOn: '2022-03-01' }],
      quote: OTHERS,
    },
    {
      id: 'ne-2022-primary-governor-write-in',
      office: GOVERNOR,
      contest: { ...PRIMARY, party: 'republican' },
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote: WRITE_IN,
    },
    {
      id: 'ne-2022-primary-legislature-incumbent',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'incumbent', opensOn: '2022-01-05', closesOn: '2022-02-15' }],
      quote: INCUMBENTS,
    },
    {
      id: 'ne-2022-primary-legislature-others',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2022-01-05', closesOn: '2022-03-01' }],
      quote: OTHERS,
    },
    {
      id: 'ne-2022-primary-legislature-write-in',
      office: MEMBER_EVEN_DISTRICT,
      contest: { ...PRIMARY, party: null },
      expect: [{ track: 'write_in', closesOn: '2022-05-02' }],
      quote: WRITE_IN,
    },
  ],
};
