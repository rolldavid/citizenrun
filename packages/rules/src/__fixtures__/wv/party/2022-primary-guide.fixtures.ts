// The executive committees at the May 10, 2022 primary, from the Secretary of State's 2022 Running
// for Office Guide (revised April 25, 2022; a Wayback Machine copy of its own file, D-955).
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_COUNTY_MEMBER, KANAWHA_STATE_MEMBER } from './offices.ts';

const DATES =
  'The following nonpartisan offices will be elected in the Primary Election in 2022: … • Political Party Executive Committee (State, County, and District) … For the 2022 election cycle, candidates must file a Certificate of Announcement during the following period: Monday, January 10, 2022 to midnight on Saturday, January 29, 2022. … The last day to withdraw your name from the ballot and decline to run as a candidate for the office is February 15, 2022 (third Tuesday following close of candidate filing).';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2022 Running for Office Guide, April 25, 2022 (web.archive.org capture 20220516011706)',
    url: 'https://sos.wv.gov/FormSearch/Elections/Informational/Running%20for%20Office.pdf',
    retrievedOn: '2026-12-07',
    sha256: '8bc9830228de3e584271c0be22ccf0dd42d2ea86445892e9724df6a446122162',
  },
  contests: [],
  cases: [
    {
      id: 'wv-2022-primary-state-committee-republican',
      office: KANAWHA_STATE_MEMBER,
      contest: { date: '2022-05-10', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-10',
          closesOn: '2022-01-29',
          closesTime: '23:59',
          withdrawalDeadline: '2022-02-15',
        },
      ],
      quote: DATES,
    },
    {
      id: 'wv-2022-primary-county-committee-democratic',
      office: KANAWHA_COUNTY_MEMBER,
      contest: { date: '2022-05-10', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-01-10',
          closesOn: '2022-01-29',
          closesTime: '23:59',
          withdrawalDeadline: '2022-02-15',
        },
      ],
      quote: DATES,
    },
  ],
};
