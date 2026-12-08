// The June 23, 2026 primary, from the Erie County Board of Elections' 2026 state and local political
// calendar. For 2026 only, Election Law §§ 6-158(1-a) and 6-134(4-a) end the designating filing
// period on the twelfth Monday before the primary and count signatures from the forty-first day
// before it; the opportunity-to-ballot dates keep their rule.
import type { RulesFixture } from '../../../types.ts';
import { ERIE_COUNTY_COMMITTEE } from './offices.ts';

export const fixture: RulesFixture = {
  state: 'NY',
  source: {
    title: '2026 State and Local Political Calendar (Erie County Board of Elections)',
    url: 'https://elections.erie.gov/pdfs/2026%20Political%20Calendar.pdf',
    retrievedOn: '2026-12-07',
    sha256: 'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
  },
  contests: [
    {
      id: 'ny-2026-erie-county-committee-contests',
      office: ERIE_COUNTY_COMMITTEE,
      year: 2026,
      expect: [
        { date: '2026-06-23', kind: 'primary', party: 'democratic' },
        { date: '2026-06-23', kind: 'primary', party: 'republican' },
        { date: '2026-06-23', kind: 'primary', party: 'conservative' },
        { date: '2026-06-23', kind: 'primary', party: 'working_families' },
      ],
      quote: 'Primary Election- June 23',
    },
  ],
  cases: [
    {
      id: 'ny-2026-erie-county-committee-petitions',
      office: ERIE_COUNTY_COMMITTEE,
      contest: { date: '2026-06-23', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-02-24',
          opensOn: '2026-03-30',
          closesOn: '2026-04-06',
          petitionDue: '2026-04-06',
          withdrawalDeadline: '2026-04-10',
        },
        {
          track: 'write_in',
          petitionOpens: '2026-03-21',
          closesOn: '2026-04-09',
          petitionDue: '2026-04-09',
        },
      ],
      quote:
        'Feb 24 First day for signing designating petitions. §6-134(4) Mar 30 - Apr 6 Dates for filing designating petitions. §6-158(1) Apr 10 Last day to authorize designations. §6-120(3) Apr 10 Last day to accept or decline a designation. §6-158(2) Apr 14 Last day to fill a vacancy after a declination. §6-158(3) Apr 20 Last day to file authorization of substitution. §6-120(3) Mar 21 First day for signing OTB petitions. §6-164 Apr 9 Last day to file OTB petitions. §6-158(4)',
    },
  ],
};
