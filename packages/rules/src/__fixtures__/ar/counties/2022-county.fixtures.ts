// The 2022 edition of the State Board's candidate handbook: the May 24, 2022 preferential primary,
// the June 21 general primary, the November 8 general election and the December 6 runoff; the
// party filing period from noon February 22 to noon March 1, 2022, in which independent candidates
// also file their notice, with petitions circulated from January 31, 2022. The handbook prints the
// petition deadline as May 1, 2022, a Sunday, so no case states that date (D-962: the newest
// calendar's rule moves it). The prosecuting attorneys' nonpartisan general election on May 24 and
// its runoff on November 8; their filing fee period from 3:00 p.m. February 22 to 3:00 p.m. March 1,
// 2022, and their petitions circulated from November 8, 2021 and due at noon January 7, 2022.
import type { RulesFixture } from '../../../types.ts';
import { HANDBOOK_2022, electedYear } from './calendars.ts';
import {
  CALHOUN_COUNTY_CLERK,
  PROSECUTOR_DISTRICT_6,
  PULASKI_COUNTY_JUDGE,
  PULASKI_SHERIFF,
} from './offices.ts';

const DATES =
  'May 24, 2022 Preferential Primary Election and Nonpartisan General Election June 21, 2022 General Primary (Runoff) Election November 8, 2022 General Election and Nonpartisan General Runoff Election December 6, 2022 General Runoff Election';
const PARTY_FILING =
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.';
const INDEPENDENT =
  'An independent candidate for state, federal (except president), district, township and county office seeking election at the November 8, 2022 General Election may circulate a petition no earlier than January 31, 2022. The candidate must file a political practices pledge, affidavit of eligibility, and notice of candidacy during regular office hours between noon on February 22, 2022 and noon on March 1, 2022.';

const NONPARTISAN =
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the May 24, 2022 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on February 22, 2022 and ends at 3:00 p.m. on March 1, 2022. A nonpartisan judicial or prosecutorial candidate seeking election at the May 24, 2022 Nonpartisan General Election and running by means of filing a petition may circulate a petition no earlier than November 8, 2021. A nonpartisan judicial candidate seeking election at the May 24, 2022 Nonpartisan General Election and running by means of filing a petition must file between noon on December 31, 2021 and noon on January 7, 2022.';

export const fixture: RulesFixture = {
  state: 'AR',
  source: HANDBOOK_2022,
  contests: [
    {
      id: 'ar-2022-county-office-contests',
      office: PULASKI_COUNTY_JUDGE,
      year: 2022,
      expect: electedYear('2022-05-24', '2022-06-21', '2022-11-08', '2022-12-06'),
      quote: DATES,
    },
    {
      id: 'ar-2022-county-clerk-contests',
      office: CALHOUN_COUNTY_CLERK,
      year: 2022,
      expect: electedYear('2022-05-24', '2022-06-21', '2022-11-08', '2022-12-06'),
      quote: DATES,
    },
    {
      id: 'ar-2022-prosecuting-attorney-contests',
      office: PROSECUTOR_DISTRICT_6,
      year: 2022,
      expect: [
        { date: '2022-05-24', kind: 'primary', party: null },
        { date: '2022-11-08', kind: 'general', party: null },
      ],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: 'ar-2022-primary-pulaski-county-judge',
      office: PULASKI_COUNTY_JUDGE,
      contest: { date: '2022-05-24', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2022-02-22',
          closesOn: '2022-03-01',
          closesTime: '12:00',
        },
      ],
      quote: PARTY_FILING,
    },
    {
      id: 'ar-2022-general-pulaski-sheriff-independent',
      office: PULASKI_SHERIFF,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2022-02-22',
          closesOn: '2022-03-01',
          closesTime: '12:00',
          petitionOpens: '2022-01-31',
        },
      ],
      quote: INDEPENDENT,
    },
    {
      id: 'ar-2022-primary-prosecuting-attorney-district-6',
      office: PROSECUTOR_DISTRICT_6,
      contest: { date: '2022-05-24', kind: 'primary', party: null },
      expect: [
        {
          track: 'nonpartisan',
          opensOn: '2022-02-22',
          closesOn: '2022-03-01',
          closesTime: '15:00',
          petitionOpens: '2021-11-08',
          petitionDue: '2022-01-07',
        },
      ],
      quote: NONPARTISAN,
    },
  ],
};
