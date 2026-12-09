// The Secretary of State's 2024 election calendar, as Decatur County publishes it: the May 21, 2024
// general primary, its June 18 runoff, the November 5 election and its December 3 runoff, for a
// county office on the 2024 cycle; candidate qualifying from 9:00 a.m. March 4 to noon March 8, 2024
// and independent candidates' nomination petitions from June 24 to noon July 9.
import type { RulesFixture } from '../../../types.ts';
import { STATE_CALENDAR_2024, electedYear } from './calendars.ts';
import { CLAYTON_SHERIFF, DEKALB_CHIEF_EXECUTIVE } from './offices.ts';

const PRIMARY = 'General Primary / Nonpartisan Election May 21, 2024';
const PRIMARY_RUNOFF = 'General Primary / Nonpartisan Runoff June 18, 2024';
const NOVEMBER = 'General Election November 5, 2024';
const NOVEMBER_RUNOFF = 'December 3, 2024 ELECTION DAY DATE OF GENERAL ELECTION RUNOFF';
const QUALIFYING_OPENS =
  'March 4, 2024 9:00 am FIRST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL';
const QUALIFYING_CLOSES =
  'March 8, 2024 12:00 noon LAST DAY OF CANDIDATE QUALIFYING FOR MAY PRIMARY AND NOVEMBER GENERAL';
const QUALIFYING = `${QUALIFYING_OPENS} ${QUALIFYING_CLOSES}`;
const PETITION_OPENS =
  'June 24, 2024 9:00 am FIRST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE';
const PETITION_DUE =
  'July 9, 2024 12:00 p.m. LAST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE';
const PETITIONS = `${PETITION_OPENS} ${PETITION_DUE}`;

export const fixture: RulesFixture = {
  state: 'GA',
  source: STATE_CALENDAR_2024,
  contests: [
    {
      id: 'ga-2024-county-office-contests',
      office: CLAYTON_SHERIFF,
      year: 2024,
      expect: electedYear('2024-05-21', '2024-06-18', '2024-11-05', '2024-12-03'),
      quote: `${PRIMARY} ${PRIMARY_RUNOFF} ${NOVEMBER} ${NOVEMBER_RUNOFF}`,
    },
  ],
  cases: [
    {
      id: 'ga-2024-primary-dekalb-chief-executive',
      office: DEKALB_CHIEF_EXECUTIVE,
      contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2024-03-04',
          closesOn: '2024-03-08',
          closesTime: '12:00',
        },
      ],
      quote: QUALIFYING,
    },
    {
      id: 'ga-2024-general-dekalb-chief-executive-independent',
      office: DEKALB_CHIEF_EXECUTIVE,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2024-03-04',
          closesOn: '2024-03-08',
          closesTime: '12:00',
          petitionOpens: '2024-06-24',
          petitionDue: '2024-07-09',
        },
      ],
      quote: `${QUALIFYING} ${PETITIONS}`,
    },
  ],
};
