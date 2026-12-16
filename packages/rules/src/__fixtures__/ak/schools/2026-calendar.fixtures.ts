// The Division of Elections' 2026 election calendar: the regional school board election of
// October 6, 2026 with its declaration, withdrawal and write-in deadlines, and the date of the
// municipal elections of October.
import type { RulesFixture } from '../../../types.ts';
import { MUNICIPAL_MEMBER, REGIONAL_MEMBER } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Alaska Division of Elections: Election Calendar, 2026',
    url: 'https://www.elections.alaska.gov/calendar/',
    retrievedOn: '2026-12-15',
    sha256: 'e85da4751f02a0d54d0f3818595f64f019b6a18c53f79a64865bee717ff5ccfb',
  },
  contests: [
    {
      id: 'ak-2026-reaa-contests',
      office: REGIONAL_MEMBER,
      year: 2026,
      expect: [{ date: '2026-10-06', kind: 'general', party: null }],
      quote:
        '10/06/2026 | REAA Election Day. Polls open 8am to 8pm. | Date is set as the first Tuesday in October each year.',
    },
    {
      id: 'ak-2026-municipal-contests',
      office: MUNICIPAL_MEMBER,
      year: 2026,
      expect: [{ date: '2026-10-06', kind: 'general', party: null }],
      quote:
        '*Note: This is also the registration deadline for Municipal Elections held on October 6, 2026.',
    },
  ],
  cases: [
    {
      id: 'ak-2026-reaa-declaration',
      office: REGIONAL_MEMBER,
      contest: { date: '2026-10-06', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2026-08-07', withdrawalDeadline: '2026-08-19' }],
      quote:
        '08/07/2026 | Deadline for Candidates to file for 26REAA | 08/19/2026 | Withdrawal deadline for REAA candidates. | 48th day prior to the election',
    },
    {
      id: 'ak-2026-reaa-write-in',
      office: REGIONAL_MEMBER,
      contest: { date: '2026-10-06', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-10-01' }],
      quote:
        '10/01/2026 | Deadline for write-in candidate to submit a letter of intent. | 5th day prior to the election.',
    },
  ],
};
