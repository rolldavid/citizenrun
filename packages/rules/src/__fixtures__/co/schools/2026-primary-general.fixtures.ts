// The 2026 primary and general of the Regents of the University of Colorado, from the Secretary of
// State's 2026 election calendar (the owner's saved copy, D-990): the January 2 and March 18 squares
// for major party candidate petitions, the April 24 square for the primary's write-in affidavit, the
// May 14 and July 9 squares for unaffiliated candidates' petitions and the July 16 square for the
// general's write-in affidavit. The Second Congressional District's seat is up in 2026.
import type { RulesFixture } from '../../../types.ts';
import { REGENT_DISTRICT_2 } from './offices.ts';

const PRIMARY_DEMOCRATIC = { date: '2026-06-30', kind: 'primary', party: 'democratic' } as const;
const PRIMARY_REPUBLICAN = { date: '2026-06-30', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

const PARTY_QUOTE =
  '2 -January (Friday) … First day to circulate major party candidate petitions. (First business day in January) 1-4-801(5) … 18-March (Wednesday) … Last day to file major party candidate petitions. (No later than the close of business on the third Tuesday in March or on the 75th day after the first business day in January, whichever is later.) 1-4-801(5)(a) … 24-April (Friday) … Last day a write-in candidate may file an Affidavit of Intent for the June 30th Primary Election. (By the close of business on the 67th day before the Primary Election) 1-4-1102(1)';

export const fixture: RulesFixture = {
  state: 'CO',
  source: {
    title:
      'Secretary of State 2026 Election Calendar (Primary Election: June 30, 2026; General Election: November 3, 2026)',
    url: 'https://www.coloradosos.gov/pubs/elections/calendars/2026ElectionCalendar.pdf',
    retrievedOn: '2026-12-06',
    sha256: '6cb2bd245f1376ebd919218c953d9f4f54a472f9e12ab6bd95924ba8a16042bc',
  },
  contests: [
    {
      id: 'co-2026-regentDistrict2-contests',
      office: REGENT_DISTRICT_2,
      year: 2026,
      expect: [PRIMARY_DEMOCRATIC, PRIMARY_REPUBLICAN, GENERAL],
      quote: 'Primary Election: June 30, 2026 General Election: November 3, 2026',
    },
  ],
  cases: [
    {
      id: 'co-2026-primary-regentDistrict2-democratic',
      office: REGENT_DISTRICT_2,
      contest: PRIMARY_DEMOCRATIC,
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-01-02',
          petitionDue: '2026-03-18',
          closesOn: '2026-03-18',
        },
        { track: 'write_in', closesOn: '2026-04-24' },
      ],
      quote: PARTY_QUOTE,
    },
    {
      id: 'co-2026-primary-regentDistrict2-republican',
      office: REGENT_DISTRICT_2,
      contest: PRIMARY_REPUBLICAN,
      expect: [
        {
          track: 'party_primary',
          petitionOpens: '2026-01-02',
          petitionDue: '2026-03-18',
          closesOn: '2026-03-18',
        },
        { track: 'write_in', closesOn: '2026-04-24' },
      ],
      quote: PARTY_QUOTE,
    },
    {
      id: 'co-2026-general-regentDistrict2-unaffiliated',
      office: REGENT_DISTRICT_2,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          petitionOpens: '2026-05-14',
          petitionDue: '2026-07-09',
          closesOn: '2026-07-09',
          closesTime: '17:00',
        },
        { track: 'write_in', closesOn: '2026-07-16' },
      ],
      quote:
        '14-May (Thursday) … First day an unaffiliated candidate may circulate or obtain signatures on a petition for nomination for the General Election. (No earlier than 173 days before the General Election) 1-4-802(1)(d)(I) … 9-July (Thursday) Deadline for unaffiliated candidates running for partisan postitions to file their petitions. (No later than 5:00 p.m. on the 117th day before the 2026 General Election) 1-4-802(1)(f)(I) … 16-July (Thursday) Last day for a write-in candidate to file an Affidavit of Intent for the 2026 General Election. (By the close of business on the 110th day before the General Election) 1-4-1102(1)',
    },
  ],
};
