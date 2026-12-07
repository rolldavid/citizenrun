// The party committee candidates' filing dates for the June 4, 2024 primary, from the Board of
// Elections' calendar for it.
import type { RulesFixture } from '../../../types.ts';
import { REPUBLICAN_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, June 4, 2024 Primary Election: Calendar of Important Dates and Deadlines',
    url: 'https://www.dcboe.org/getmedia/1b647b15-d689-43c9-9a95-7995c969b7ab/2024-Primary-Calendar07172023.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'bfcd651398eb30b51ab26587b833865122db45dd7bad3dd43003c55aa831a280',
  },
  contests: [],
  cases: [
    {
      id: 'dc-2024-primary-republican-committee',
      office: REPUBLICAN_COMMITTEE,
      contest: { date: '2024-06-04', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-02-12',
          closesOn: '2024-03-06',
          closesTime: '17:00',
          petitionOpens: '2024-01-12',
          withdrawalDeadline: '2024-04-11',
        },
      ],
      quote:
        'June 4, 2024 Primary Election Calendar of Important Dates and Deadlines Candidates for: … National and Local Party Committee Members and Convention Delegates (Held at the Request of the Eligible Parties) … Friday, January 12, 2024 Board determines signature requirements and makes nominating petitions available for the offices indicated below. … Monday, February 12, 2024 First day any nominating petition may be filed with the Board … (no earlier than 115 days before the election)]. … Wednesday, March 6, 2024 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought. … Thursday, April 11, 2024 … Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot.',
    },
  ],
};
