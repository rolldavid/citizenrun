// The 2022 primary's and general election's write-in deadlines, as the Elbert County Elections
// Office's 2022 candidate packet, written for county candidates, prints them for C.R.S.
// 1-4-1102(1) (PIPE-rules-fixtures). The Larimer guide gives no usable write-in date for 2022.
import type { RulesFixture } from '../../../types.ts';
import { ELBERT_PACKET_2022 } from './calendars.ts';
import { GILPIN_CLERK } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'CO',
  source: ELBERT_PACKET_2022,
  contests: [],
  cases: [
    {
      id: 'co-2022-primary-county-clerk-and-recorder-write-in',
      office: GILPIN_CLERK,
      contest: { date: '2022-06-28', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'write_in', closesOn: '2022-04-22' }],
      quote: 'June 28 Primary – File by April 22, 2022. (67 days before a primary election)',
    },
    {
      id: 'co-2022-general-county-clerk-and-recorder-write-in',
      office: GILPIN_CLERK,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2022-07-21' }],
      quote: 'November 8 General – File by July 21, 2022. (110 days before a general election)',
    },
  ],
};
