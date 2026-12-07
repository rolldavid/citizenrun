// The 2026 primary and general election, as the Secretary of State's 2026 General Election
// Proclamation publishes the election days, the parties holding primaries, Bernalillo County's
// offices and the filing days (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SOS_PROCLAMATION_2026 } from './calendars.ts';
import {
  BERNALILLO_CLERK,
  BERNALILLO_SHERIFF,
  COUNTY_OFFICES,
  MCKINLEY_DISTRICT_ATTORNEY,
} from './offices.ts';

const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'democratic' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

const ELECTION_DAYS =
  'That the Primary Election is called to be held throughout the State of New Mexico and in each county and precincts thereof on June 2, 2026, for the nomination of General Election candidates; and That the General Election is called to be held throughout the State of New Mexico in each county and precincts thereof on November 3, 2026; and That the Primary Election shall be applicable to the Democratic Party and the Republican Party to nominate candidates for the following offices:';

export const fixture: RulesFixture = {
  state: 'NM',
  source: SOS_PROCLAMATION_2026,
  contests: [
    {
      id: 'nm-2026-contests-bernalillo-sheriff',
      office: BERNALILLO_SHERIFF,
      year: 2026,
      expect: [
        { date: '2026-06-02', kind: 'primary', party: 'democratic' },
        { date: '2026-06-02', kind: 'primary', party: 'republican' },
        { date: '2026-11-03', kind: 'general', party: null },
      ],
      quote: `${ELECTION_DAYS} | BERNALILLO COUNTY ONE COUNTY SHERIFF ONE COUNTY ASSESSOR`,
    },
    {
      // Bernalillo County's clerk is not among its 2026 offices.
      id: 'nm-2026-contests-bernalillo-clerk',
      office: BERNALILLO_CLERK,
      year: 2026,
      expect: [],
      quote: `${ELECTION_DAYS} | BERNALILLO COUNTY ONE COUNTY SHERIFF ONE COUNTY ASSESSOR`,
    },
  ],
  cases: [
    ...COUNTY_OFFICES.map((office) => ({
      id: `nm-2026-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-10',
          closesOn: '2026-03-10',
          closesTime: '17:00',
        } as const,
      ],
      quote:
        'Declarations of candidacy and filing fees or, in lieu thereof, pauper statements for all other elective county offices, shall be filed with the county clerk of the county in which the candidate resides, on Tuesday, March 10, 2026, between the hours of 9:00 a.m. and 5:00 p.m.',
    })),
    ...COUNTY_OFFICES.map((office) => ({
      id: `nm-2026-general-${office.templateKey}`,
      office,
      contest: GENERAL,
      expect: [
        {
          track: 'independent',
          opensOn: '2026-06-25',
          closesOn: '2026-06-25',
          closesTime: '17:00',
        } as const,
      ],
      quote:
        'Declarations of candidacy and filing fees or, in lieu thereof, pauper statements for all other elective county offices shall be filed with the county clerk of the county in which the candidate resides on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.',
    })),
    {
      id: 'nm-2026-primary-district-attorney-11-2-write-in',
      office: MCKINLEY_DISTRICT_ATTORNEY,
      contest: PRIMARY,
      expect: [
        { track: 'write_in', opensOn: '2026-03-17', closesOn: '2026-03-17', closesTime: '17:00' },
      ],
      quote:
        'Declarations of intent to be a write-in candidate for state representatives, one state senator, district judges, one district attorney, and public education commissioners shall be filed with the county clerk of the county in which the candidate resides, on Tuesday, March 17, 2026, between the hours of 9:00 a.m. and 5:00 p.m.',
    },
    {
      id: 'nm-2026-general-district-attorney-11-2',
      office: MCKINLEY_DISTRICT_ATTORNEY,
      contest: GENERAL,
      expect: [
        { track: 'independent', opensOn: '2026-06-25', closesOn: '2026-06-25', closesTime: '17:00' },
      ],
      quote:
        'Declarations of candidacy and nominating petitions for state representatives, one state senator, district judges, one district attorney, metropolitan court judges, magistrate judges, and public education commissioners, shall be filed with the county clerk of the county in which the candidate resides, on Thursday, June 25, 2026, between the hours of 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
