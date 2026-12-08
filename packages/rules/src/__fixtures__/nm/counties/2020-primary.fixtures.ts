// The county offices' and district attorneys' June 2, 2020 primary, as the 2020 Primary Election
// Candidate Information Guide publishes the filing day, the write-in day and the last day to
// withdraw (PIPE-rules-fixtures).
import type { RulesFixture } from '../../../types.ts';
import { SANTA_FE_GUIDE_2020 } from './calendars.ts';
import { COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY } from './offices.ts';

const PRIMARY = { date: '2020-06-02', kind: 'primary', party: 'democratic' } as const;

const FILING_DAY =
  'March 10, 2020 - FILING DAY FOR ALL OTHER OFFICES (non-preprimary designation candidates) • Declarations of Candidacy for any other office to be nominated in the primary election shall be filed with the proper filing officer between the hours of 9:00 a.m. and 5:00 p.m. NMSA 1978, § 1-8-26 (B). | April 7, 2020 - A CANDIDATE SEEKING TO WITHDRAW FROM A PRIMARY ELECTION A candidate shall withdraw no later than the first Tuesday in April before that primary election by filing a signed and notarized statement of withdrawal with the proper filing officer. NMSA 1978, § 1-8-44.';

const PARTY = {
  track: 'party_primary',
  opensOn: '2020-03-10',
  closesOn: '2020-03-10',
  closesTime: '17:00',
  withdrawalDeadline: '2020-04-07',
} as const;

export const fixture: RulesFixture = {
  state: 'NM',
  source: SANTA_FE_GUIDE_2020,
  contests: [],
  cases: [
    ...[...COUNTY_OFFICES, FIRST_DISTRICT_ATTORNEY].map((office) => ({
      id: `nm-2020-primary-${office.templateKey}`,
      office,
      contest: PRIMARY,
      expect: [PARTY],
      quote: FILING_DAY,
    })),
    {
      id: 'nm-2020-primary-district-attorney-1-write-in',
      office: FIRST_DISTRICT_ATTORNEY,
      contest: PRIMARY,
      expect: [
        { track: 'write_in', opensOn: '2020-03-17', closesOn: '2020-03-17', closesTime: '17:00' },
      ],
      quote:
        'March 17, 2020 - FILING DAY FOR WRITE-IN CANDIDATES • Write-in candidates are permitted in the primary election only for the offices of United States representative, members of the legislature, district judges, district attorneys, public regulation commission, public education commission, magistrates and any office voted upon by all voters of the state. NMSA 1978, § 1-8-36.1(A) • A person desiring to be a write-in candidate for one of the offices listed in Subsection A of this section in the primary election shall file with the proper filing officer a declaration of intent to be a write-in candidate. Such declaration of intent shall be filed between 9:00 a.m. and 5:00 p.m.',
    },
  ],
};
