// The 2023-11-07 municipal election, as the Secretary of the State's November 7, 2023 municipal
// election calendar publishes it (PIPE-rules-fixtures): the September 12 primary, primary petitions
// filed with the registrars by 4:00 p.m. on August 9, nominating petitions by 4:00 p.m. on August 9
// (forms issued from January 3), and the write-in registration from August 9 to 4:00 p.m. on
// October 24. Hartford elects no board member in 2023.
import type { RulesFixture } from '../../../types.ts';
import { HARTFORD_BOARD, TOWN_BOARD, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 7, 2023 Municipal Election Calendar (Rev. 11/22)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/2023/2023-election-calendar/2023---november-election-calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c6422e68acd0e1d312dc6dab0c8e73baf0156634884c96546d7229e4801bf2d0',
} as const;

const DATES =
  'NOVEMBER 7, 2023 MUNICIPAL ELECTION CALENDAR … Party endorsements: July 18-25, 2023 Certification of endorsements: July 26, 2023 (4:00 p.m.) Nominating petitions filed by: August 9, 2023 (4:00 p.m.) Primary petitions filed by: August 9, 2023 (4:00 p.m.) Primary (6:00 a.m. -- 8:00 p.m.): September 12, 2023';

const PRIMARY_QUOTE =
  'AUGUST 9, 2023 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.';

const GENERAL_QUOTE =
  'JANUARY 3, 2023 (Tuesday) NOMINATING PETITION FORMS. Secretary of the State may begin issuing nominating petition forms for offices to be contested at the regular election. (Sec. 9-453b) … AUGUST 9, 2023 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION. First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. (Sec. 9-373a) AUGUST 9, 2023 (Wednesday) TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State. Deadline 4:00 p.m. … OCTOBER 24, 2023 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [
    {
      id: `ct-schools-2023-${caseKey(TOWN_BOARD)}-contests`,
      office: TOWN_BOARD,
      year: 2023,
      expect: [
        { date: '2023-09-12', kind: 'primary', party: 'democratic' },
        { date: '2023-09-12', kind: 'primary', party: 'republican' },
        { date: '2023-11-07', kind: 'general', party: null },
      ],
      quote: DATES,
    },
    {
      id: `ct-schools-2023-${caseKey(HARTFORD_BOARD)}-contests`,
      office: HARTFORD_BOARD,
      year: 2023,
      expect: [],
      quote: DATES,
    },
  ],
  cases: [
    {
      id: `ct-schools-2023-primary-${caseKey(TOWN_BOARD)}`,
      office: TOWN_BOARD,
      contest: { date: '2023-09-12', kind: 'primary', party: 'republican' },
      expect: [
        {
          track: 'party_primary',
          petitionDue: '2023-08-09',
          closesOn: '2023-08-09',
          closesTime: '16:00',
        },
      ],
      quote: PRIMARY_QUOTE,
    },
    {
      id: `ct-schools-2023-general-${caseKey(TOWN_BOARD)}`,
      office: TOWN_BOARD,
      contest: { date: '2023-11-07', kind: 'general', party: null },
      expect: [
        {
          track: 'independent',
          petitionOpens: '2023-01-03',
          petitionDue: '2023-08-09',
          closesOn: '2023-08-09',
          closesTime: '16:00',
        },
        {
          track: 'write_in',
          opensOn: '2023-08-09',
          closesOn: '2023-10-24',
          closesTime: '16:00',
        },
      ],
      quote: GENERAL_QUOTE,
    },
  ],
};
