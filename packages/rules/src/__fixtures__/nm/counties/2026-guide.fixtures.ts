// The 2026 primary's filing day and last day to withdraw, and the general election's write-in day,
// as the Secretary of State's 2026 Candidate Information Guide publishes them (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SOS_GUIDE_2026 } from './calendars.ts';
import { COUNTY_OFFICES, MCKINLEY_DISTRICT_ATTORNEY } from './offices.ts';

const PRIMARY = { date: '2026-06-02', kind: 'primary', party: 'republican' } as const;
const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;

const FILING_DAY =
  'March 10, 2026: FILING DAY FOR ALL OTHER OFFICES (NON-PRE-PRIMARY DESIGNATION CANDIDATES) – AND FIRST FILING OPPORTUNITY FOR CANDIDATES WHO FAILED TO RECEIVE PARTY DESIGNATION • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the county clerk in which the candidate resides (except for federal and statewide offices), between the hours of 9:00 a.m. and 5:00 p.m. Refer to Section 1-8-26 (B), NMSA 1978. | April 7, 2026: LAST DAY TO WITHDRAW CANDIDACY AHEAD OF THE PRIMARY ELECTION A candidate shall withdraw no later than the first Tuesday in April before that primary election by filing a signed and notarized statement of withdrawal with the proper filing officer.';

const WRITE_IN_DAY =
  'June 25, 2026: INDEPENDENT CANDIDATE, MINOR PARTY CANDIDATE, JUDICIAL RETENTION CANDIDATE AND GENERAL ELECTION WRITE-IN CANDIDATE • Write-in candidates shall file with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the twenty-third (23) day after the primary election a declaration of intent to be a write-in candidate';

export const fixture: RulesFixture = {
  state: 'NM',
  source: SOS_GUIDE_2026,
  contests: [],
  cases: [
    ...[...COUNTY_OFFICES, MCKINLEY_DISTRICT_ATTORNEY].map((office) => ({
      id: `nm-2026-guide-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [
        {
          track: 'party_primary',
          opensOn: '2026-03-10',
          closesOn: '2026-03-10',
          closesTime: '17:00',
          withdrawalDeadline: '2026-04-07',
        } as const,
      ],
      quote: FILING_DAY,
    })),
    ...[...COUNTY_OFFICES, MCKINLEY_DISTRICT_ATTORNEY].map((office) => ({
      id: `nm-2026-guide-general-${office.templateKey}-write-in`,
      office,
      contest: GENERAL,
      expect: [
        { track: 'write_in', opensOn: '2026-06-25', closesOn: '2026-06-25', closesTime: '17:00' } as const,
      ],
      quote: WRITE_IN_DAY,
    })),
  ],
};
