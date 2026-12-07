// The party committee candidates' filing dates for the June 21, 2022 primary, from the Board of
// Elections' calendar for it, read in a Wayback Machine copy of the Board's own file (D-955): the
// Board's site no longer serves it.
import type { RulesFixture } from '../../../types.ts';
import { DEMOCRATIC_COMMITTEE, REPUBLICAN_COMMITTEE } from './offices.ts';

const QUOTE =
  'June 21, 2022 Primary Election Calendar of Important Dates and Deadlines Candidates for: … National and Local Party Committee Members (Held at the Request of the Eligible Parties) … Friday, January 28, 2022 Board determines signature requirements and makes nominating petitions available for the following offices: … National Committeemen/National Committeewomen … Local Party Committee Member (Ward Chairperson) … Monday, February 28, 2022 First day any nominating petition may be filed with the Board … (no earlier than 115 days before the election)]. Wednesday, March 23, 2022 (5:00 p.m.) Last day to file nominating petitions, petition supplements, Declarations of Candidacy, and any other affidavits, forms, or declarations required for the particular office sought. … Thursday, April 28, 2022 … Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot.';

const EXPECT = [
  {
    track: 'party_primary',
    opensOn: '2022-02-28',
    closesOn: '2022-03-23',
    closesTime: '17:00',
    petitionOpens: '2022-01-28',
    withdrawalDeadline: '2022-04-28',
  },
] as const;

export const fixture: RulesFixture = {
  state: 'DC',
  source: {
    title:
      'District of Columbia Board of Elections, June 21, 2022 Primary Election: Calendar of Important Dates and Deadlines (web.archive.org capture 20220523013522)',
    url: 'https://dcboe.org/dcboe/media/PDFFiles/Primary-Election-2022-Calendar-03022022.pdf',
    retrievedOn: '2026-12-07',
    sha256: '6b93c3364792484122dcae91d97cafd95b38d6599b954468bf78083ed1662030',
  },
  contests: [],
  cases: [
    {
      id: 'dc-2022-primary-democratic-committee',
      office: DEMOCRATIC_COMMITTEE,
      contest: { date: '2022-06-21', kind: 'primary', party: 'democratic' },
      expect: EXPECT,
      quote: QUOTE,
    },
    {
      id: 'dc-2022-primary-republican-committee',
      office: REPUBLICAN_COMMITTEE,
      contest: { date: '2022-06-21', kind: 'primary', party: 'republican' },
      expect: EXPECT,
      quote: QUOTE,
    },
  ],
};
