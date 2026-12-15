// The State Board of Elections' 2024 calendar: the May 21, 2024 primary and the November 5 general
// election of the circuit court clerks and Commonwealth's attorneys (Ky. Const. sec. 97); party
// candidates' nomination papers from November 8, 2023 to 4:00 pm Friday January 5, 2024; the
// independent candidate's statement of candidacy by 4:00 pm Monday April 1 and petition by 4:00 pm
// June 4, 2024.
import type { RulesFixture } from '../../../types.ts';
import {
  CALENDAR_2024,
  electedYear,
  electionDaysLine,
  openingLine,
  petitionLine,
  statementLine,
} from './calendars.ts';
import { COMMONWEALTHS_ATTORNEY_CIRCUIT_8, WARREN_CIRCUIT_COURT_CLERK } from './offices.ts';

const OPENING = openingLine('Wednesday 11/8/23', 2024);
const PARTY_DEADLINE =
  'Friday 1/5 4:00 PM Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement-of-candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January). ... KRS 118.165';
const STATEMENT = statementLine('Monday');

export const fixture: RulesFixture = {
  state: 'KY',
  source: CALENDAR_2024,
  contests: [
    {
      id: 'ky-2024-circuit-court-clerk-contests',
      office: WARREN_CIRCUIT_COURT_CLERK,
      year: 2024,
      expect: electedYear('2024-05-21', '2024-11-05'),
      quote: electionDaysLine('5/21', '11/5'),
    },
    {
      id: 'ky-2024-commonwealths-attorney-contests',
      office: COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
      year: 2024,
      expect: electedYear('2024-05-21', '2024-11-05'),
      quote: electionDaysLine('5/21', '11/5'),
    },
  ],
  cases: [
    {
      id: 'ky-2024-primary-warren-circuit-court-clerk',
      office: WARREN_CIRCUIT_COURT_CLERK,
      contest: { date: '2024-05-21', kind: 'primary', party: 'democratic' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-08',
          closesOn: '2024-01-05',
          closesTime: '16:00',
        },
      ],
      quote: `${OPENING} ${PARTY_DEADLINE}`,
    },
    {
      id: 'ky-2024-general-warren-circuit-court-clerk-independent',
      office: WARREN_CIRCUIT_COURT_CLERK,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2023-11-08',
          closesOn: '2024-04-01',
          closesTime: '16:00',
          petitionOpens: '2023-11-08',
          petitionDue: '2024-06-04',
        },
      ],
      quote: `${OPENING} ${STATEMENT} ${petitionLine('6/4')}`,
    },
    {
      id: 'ky-2024-primary-commonwealths-attorney-circuit-8',
      office: COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
      contest: { date: '2024-05-21', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          opensOn: '2023-11-08',
          closesOn: '2024-01-05',
          closesTime: '16:00',
        },
      ],
      quote: `${OPENING} ${PARTY_DEADLINE}`,
    },
    {
      id: 'ky-2024-general-commonwealths-attorney-circuit-8-independent',
      office: COMMONWEALTHS_ATTORNEY_CIRCUIT_8,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          opensOn: '2023-11-08',
          closesOn: '2024-04-01',
          closesTime: '16:00',
          petitionOpens: '2023-11-08',
          petitionDue: '2024-06-04',
        },
      ],
      quote: `${OPENING} ${STATEMENT} ${petitionLine('6/4')}`,
    },
  ],
};
