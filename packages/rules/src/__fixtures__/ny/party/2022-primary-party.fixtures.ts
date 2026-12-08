// The June 28, 2022 primary, from the Erie County Board of Elections' 2022 state and local political
// calendar: the designating-petition and opportunity-to-ballot dates every party position files by.
import type { RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: '2022 State and Local Political Calendar (Erie County Board of Elections)',
    url: 'https://elections.erie.gov/pdfs/2022%20Political%20Calendarnewa.pdf',
    retrievedOn: '2026-12-07',
    sha256: '2fa23f2f938035a699da2f2bae0d01d394de929cee1acfdb6b2151fe9344c0f8',
  },
  contests: [
    {
      id: 'ny-2022-erie-county-committee-contests',
      office: ERIE_COUNTY_COMMITTEE,
      year: 2022,
      expect: [
        { date: '2022-06-28', kind: 'primary', party: 'democratic' },
        { date: '2022-06-28', kind: 'primary', party: 'republican' },
        { date: '2022-06-28', kind: 'primary', party: 'conservative' },
        { date: '2022-06-28', kind: 'primary', party: 'working_families' },
      ],
      quote: 'Primary Election- June 28',
    },
  ],
  cases: [
    {
      id: 'ny-2022-erie-county-committee-petitions',
      office: ERIE_COUNTY_COMMITTEE,
      contest: { date: '2022-06-28', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2022-03-01',
          opensOn: '2022-04-04',
          closesOn: '2022-04-07',
          petitionDue: '2022-04-07',
          withdrawalDeadline: '2022-04-11',
        },
        {
          track: 'write_in',
          petitionOpens: '2022-03-22',
          closesOn: '2022-04-14',
          petitionDue: '2022-04-14',
        },
      ],
      quote:
        'Mar. 1 First day for signing designating petitions. §6-134(4) Apr. 4-7 Dates for filing designating petitions. §6-158(1) Apr. 11 Last day to authorize designations. §6-120(3) Apr. 11 Last day to accept or decline a designation. §6-158(2) Apr. 15 Last day to fill a vacancy after a declination. §6-158(3) Apr. 19 Last day to file authorization of substitution. §6-120(3) Mar. 22 First day for signing OTB petitions. §6-164 Apr. 14 Last day to file OTB petitions. §6-158(4)',
    },
  ],
};
