// The 2022 Minnesota Towns with March Elections Calendar: affidavits for the March 8, 2022 town
// general election, filed 70 to 56 days before it, and the withdrawal two days after the close.
import type { RulesFixture } from '../../../types.ts';
import { oneCase } from './offices.ts';

const FILING =
  "December 28, 2021 Tuesday January 11, 2022 Tuesday Town with March Elections: Candidate filing period for March Township elections. The municipal clerk's office must be open for filing from 1-5 p.m. on the last day of filing - Between 70 and 56 days before the election.";
const WITHDRAWAL =
  'January 13, 2022 Thursday January 13, 2022 Thursday Town with March Elections: Candidates may withdraw from March Town elections until 5:00 p.m. – within two days after filing closes.';

const CONTEST = { date: '2022-03-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'MN',
  source: {
    title: '2022 Minnesota Towns with March Elections Calendar',
    url: 'https://www.sos.mn.gov/media/4681/2022-towns-with-march-elections-calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '542243123ba4da53710e86f5741906d2d7ebd322b53d214c1fc3d8da51d44bd9',
  },
  contests: [],
  cases: [
    oneCase(
      'mn-2022-muni-town-filing',
      'town',
      CONTEST,
      [
        {
          track: 'nonpartisan',
          opensOn: '2021-12-28',
          closesOn: '2022-01-11',
          closesTime: '17:00',
        },
      ],
      FILING,
    ),
    oneCase(
      'mn-2022-muni-town-withdrawal',
      'town',
      CONTEST,
      [{ track: 'nonpartisan', withdrawalDeadline: '2022-01-13' }],
      WITHDRAWAL,
    ),
  ],
};
