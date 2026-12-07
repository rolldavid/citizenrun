// The party committee candidates' filing dates for the June 16, 2026 primary, from the Board of
// Elections' calendar for it (revised 15 May 2026).
import type { RulesFixture } from '../../../types.ts';
import { DEMOCRATIC_COMMITTEE, REPUBLICAN_COMMITTEE } from './offices.ts';

const QUOTE =
  'June 16, 2026 Primary Election Calendar of Important Dates and Deadlines Candidates for: … National and Local Party Committee Members (Held at the Request of the Eligible Parties) … Friday, January 23, 2026 Board determines signature requirements and makes nominating petitions available for the offices indicated below. … Monday, February 23, 2026 First day any nominating petition may be filed with the Board … (no earlier than 115 days before the election)]. Wednesday, March 18, 2026 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought … Thursday, April 23, 2026 … Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2026-02-23',
    closesOn: '2026-03-18',
    closesTime: '17:00',
    petitionOpens: '2026-01-23',
    withdrawalDeadline: '2026-04-23',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, June 16, 2026 Primary Election: Calendar of Important Dates and Deadlines (Rev. 5/15/2026)',
    url: 'https://dcboe.org/getmedia/3a7e75bc-4a1b-4aa6-9fc3-f30163beb2b5/2026-Primary-Election-Calendar-Version-01262026.pdf',
    retrievedOn: '2026-12-07',
    sha256: '99f0dadd8422ce934d09f724a2b37c341ef0e3a415689a9a815163c38ccb2540',
  },
  contests: [],
  cases: [
    {
      id: 'dc-2026-primary-democratic-committee',
      office: DEMOCRATIC_COMMITTEE,
      contest: { date: '2026-06-16', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: QUOTE,
    },
    {
      id: 'dc-2026-primary-republican-committee',
      office: REPUBLICAN_COMMITTEE,
      contest: { date: '2026-06-16', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: QUOTE,
    },
  ],
};
