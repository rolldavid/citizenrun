// The 2014 certificate-of-announcement period, from the Secretary of State's 2014 filing period
// page (a Wayback Machine copy of its own page, D-955), which quotes W. Va. Code § 3-5-7 as it then
// stood: a political party position files in the same period as an office.
import type { RulesFixture } from '../../../types.ts';
import { KANAWHA_COUNTY_MEMBER, KANAWHA_STATE_MEMBER } from './offices.ts';

const PERIOD =
  'The candidate filing period for individuals looking to run for office in West Virginia will begin on January 13, 2014 and conclude on January 25, 2014. … (a) Any person who is eligible and seeks to hold an office or political party position to be filled by election in any primary or general election held under the provisions of this chapter shall file a certificate of announcement declaring his or her candidacy for the nomination or election to the office. … must be received before midnight, eastern standard time, of that day';

export const fixture: RulesFixture = {
  state: 'WV',
  source: {
    title:
      'West Virginia Secretary of State, 2014 Election, 2014 Filing Period (web.archive.org capture 20130831071305 of the page served over http)',
    url: 'https://www.sos.wv.gov/elections/2014Election/Pages/2014-Filing-Period.aspx',
    retrievedOn: '2026-12-07',
    sha256: '24a826a1116da309a2a6a821b0f88d02f16e5cca5144099af193f23b3079da22',
  },
  contests: [],
  cases: [
    {
      id: 'wv-2014-primary-state-committee-democratic',
      office: KANAWHA_STATE_MEMBER,
      contest: { date: '2014-05-13', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2014-01-13',
          closesOn: '2014-01-25',
          closesTime: '23:59',
        },
      ],
      quote: PERIOD,
    },
    {
      id: 'wv-2014-primary-county-committee-republican',
      office: KANAWHA_COUNTY_MEMBER,
      contest: { date: '2014-05-13', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2014-01-13',
          closesOn: '2014-01-25',
          closesTime: '23:59',
        },
      ],
      quote: PERIOD,
    },
  ],
};
