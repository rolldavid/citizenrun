// The Secretary of State's 2026 election calendar and highlights, as Decatur County publishes it:
// the May 19, 2026 general primary, its June 16 runoff, the November 3 election and its December 1
// runoff, for a county office with seats up in 2026; the qualifying week from 9:00 a.m. March 2 to
// noon March 6, 2026; independent candidates' nomination petitions from June 22 to noon July 14;
// and the write-in notice by September 8.
import type { RulesFixture } from '../../../types.ts';
import { STATE_CALENDAR_2026, electedYear } from './calendars.ts';
import { COBB_COMMISSION, COBB_SOLICITOR_GENERAL } from './offices.ts';

const ELECTIONS =
  'General Primary Election/Nonpartisan Election 05/19/2026 04/27/26 – 05/15/26 04/20/2026 General Primary Election/Nonpartisan Runoff 06/16/2026';
const NOVEMBER =
  'General Election/Special Election 11/03/2026 10/13/26 – 10/30/26 10/05/2026 General Election/Special Election Runoff 12/01/2026';
const QUALIFYING =
  'March 2, 2026 – 9AM through March 6, 2026 – 12PM CANDIDATE QUALIFYING WEEK/PERIOD FOR MAY PRIMARY AND NOVEMBER GENERAL The qualifying period for a candidate to file and qualify to appear on the ballot. O.C.G.A. § 21-2-132(d)';
const PETITION_OPENS =
  'June 22, 2026 9:00 am FIRST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE';
const PETITION_DUE =
  'July 14, 2026 12:00 p.m. LAST DAY TO FILE NOMINATION PETITION-POLITICAL BODY/INDEPENDENT CANDIDATE';
const PETITIONS = `${PETITION_OPENS} ${PETITION_DUE}`;
const WRITE_IN =
  'September 8, 2026 DEADLINE FOR WRITE-IN CANDIDATE TO FILE AND PUBLISH NOTICE OF INTENT Last day for write-in candidate to file notice of intent and run publication. O.C.G.A. § 21-2-133(a)';

export const fixture: RulesFixture = {
  state: 'GA',
  source: STATE_CALENDAR_2026,
  contests: [
    {
      id: 'ga-2026-county-commission-contests',
      office: COBB_COMMISSION,
      year: 2026,
      expect: electedYear('2026-05-19', '2026-06-16', '2026-11-03', '2026-12-01'),
      quote: `${ELECTIONS} ${NOVEMBER}`,
    },
  ],
  cases: [
    {
      id: 'ga-2026-general-cobb-commission-independent',
      office: COBB_COMMISSION,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
          petitionOpens: '2026-06-22',
          petitionDue: '2026-07-14',
        },
      ],
      quote: `${QUALIFYING} ${PETITIONS}`,
    },
    {
      id: 'ga-2026-general-cobb-commission-write-in',
      office: COBB_COMMISSION,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [{ track: 'write_in', closesOn: '2026-09-08' }],
      quote: WRITE_IN,
    },
    {
      id: 'ga-2026-general-cobb-solicitor-general-independent',
      office: COBB_SOLICITOR_GENERAL,
      contest: { date: '2026-11-03', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2026-03-02',
          closesOn: '2026-03-06',
          closesTime: '12:00',
          petitionOpens: '2026-06-22',
          petitionDue: '2026-07-14',
        },
      ],
      quote: `${QUALIFYING} ${PETITIONS}`,
    },
  ],
};
