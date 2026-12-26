import type { RulesFixture } from '../../types.ts';

const BESE = {
  templateKey: 'state-education-board',
  officeTypeId: 'state-education-board',
  schedule: 'la_party_primary_gubernatorial',
  trackSet: 'la_party_primary',
} as const;

const GOVERNOR = {
  templateKey: 'governor',
  officeTypeId: 'governor',
  schedule: 'la_gubernatorial',
  trackSet: 'la_qualifying',
} as const;

const BESE_CALENDAR_QUOTE =
  'Date of Election: April 17 (BESE+ Party Primary/Municipal Primary), May 29 (BESE+ 2nd Party Primary/Municipal General), October 9^^ (Gubernatorial Primary/BESE+ General); Qualifying Dates: 1/13/2027 – 1/15/2027; 1st Day to Obtain Signature for Nominating Petitions: 9/15/2026; Deadline: Submit Nominating Petitions to Registrar of Voters: 12/16/2026. All candidates for closed party primary offices who are not affiliated with the Democratic or Republican parties must qualify via nominating petition by the deadline for the Party Primary Election in accordance with R.S. 18:410.8.';

const GUB_CALENDAR_QUOTE =
  'Date of Election: October 9^^ (Gubernatorial Primary/BESE+ General), November 20^^ (Gubernatorial General); Qualifying Dates: 8/3/2027 – 8/5/2027.';

export const fixture: RulesFixture = {
  state: 'LA',
  source: {
    title: '2027 Elections Calendar (Revised 12/2026)',
    url: 'https://www.sos.la.gov/media/byfpyc5f/elections-calendar-2027.pdf',
    retrievedOn: '2026-12-25',
    sha256: '922636774e6879202355188aa0c0c3380512ed72b553675e9e51276e3e2e6f9b',
  },
  contests: [
    {
      id: 'la-2027-bese-contests',
      office: BESE,
      year: 2027,
      expect: [
        { date: '2027-04-17', kind: 'primary', party: 'democratic' },
        { date: '2027-04-17', kind: 'primary', party: 'republican' },
        { date: '2027-05-29', kind: 'primary_runoff', party: 'democratic' },
        { date: '2027-05-29', kind: 'primary_runoff', party: 'republican' },
        { date: '2027-10-09', kind: 'general', party: null },
      ],
      quote: BESE_CALENDAR_QUOTE,
    },
  ],
  cases: [
    {
      id: 'la-2027-bese-democratic-qualifying',
      office: BESE,
      contest: { date: '2027-04-17', kind: 'primary', party: 'democratic' },
      expect: [{ track: 'party_primary', opensOn: '2027-01-13', closesOn: '2027-01-15' }],
      quote: BESE_CALENDAR_QUOTE,
    },
    {
      id: 'la-2027-bese-republican-qualifying',
      office: BESE,
      contest: { date: '2027-04-17', kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', opensOn: '2027-01-13', closesOn: '2027-01-15' }],
      quote: BESE_CALENDAR_QUOTE,
    },
    {
      id: 'la-2027-bese-independent-qualifying',
      office: BESE,
      contest: { date: '2027-10-09', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2027-01-13',
          closesOn: '2027-01-15',
          petitionOpens: '2026-09-15',
          petitionDue: '2026-12-16',
        },
      ],
      quote: BESE_CALENDAR_QUOTE,
    },
    {
      id: 'la-2027-governor-qualifying',
      office: GOVERNOR,
      contest: { date: '2027-10-09', kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', opensOn: '2027-08-03', closesOn: '2027-08-05' }],
      quote: GUB_CALENDAR_QUOTE,
    },
  ],
};
