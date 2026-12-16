// The 2021-11-02 municipal election, as the Secretary of the State's November 2, 2021 municipal
// election calendar publishes it (PIPE-rules-fixtures): the September 14 primary (moved a week off
// the Tuesday after Labor Day), primary petitions filed with the registrars by 4:00 p.m. on
// August 11, nominating petitions by 4:00 p.m. on August 4 (forms issued from January 4), and the
// write-in registration from August 4 to 4:00 p.m. on October 19.
import type { RulesFixture } from '../../../types.ts';
import { HARTFORD_BOARD, TOWN_BOARD, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Secretary of the State of Connecticut, November 2, 2021 Municipal Election Calendar (Rev. 1/14/21)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2021election/2021---nov-calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '44c6dda2adf88b84a36f19c34a54c1ab113a39ab5af8c6415ee033e3f9069eb9',
} as const;

const DATES =
  'NOVEMBER 2, 2021 MUNICIPAL ELECTION CALENDAR … Primary (6:00 a.m. -- 8:00 p.m.): September 14, 2021** **Primary Day moved from September 7, 2021 to September 14, 2021. “If the day fixed for any primary falls on the Tuesday immediately following Labor Day, the primary shall be held on the next succeeding Tuesday.” (Sec. 9-376).';

const PRIMARY_QUOTE =
  'AUGUST 11, 2021 (Wednesday) 4:00 p.m. REGISTRARS PRIMARY PETITIONS -- FILING. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.';

const GENERAL_QUOTE =
  'JANUARY 4, 2021 (Monday) NOMINATING PETITION FORMS. Secretary of the State may begin issuing nominating petition forms for offices to be contested at the regular election. (Sec. 9-453b) … AUGUST 4, 2021 (Wednesday) WRITE-IN CANDIDATES WRITE-IN REGISTRATION. First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. (Sec. 9-373a) AUGUST 4, 2021 (Wednesday) TOWN CLERK NOMINATING PETITIONS. Last day for filing with town clerk or the Secretary of the State. Deadline 4:00 p.m. … OCTOBER 19, 2021 (Tuesday) 4:00 p.m. WRITE-IN CANDIDATES WRITE-IN REGISTRATION. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

const CONTESTS = [
  { date: '2021-09-14', kind: 'primary', party: 'democratic' },
  { date: '2021-09-14', kind: 'primary', party: 'republican' },
  { date: '2021-11-02', kind: 'general', party: null },
] as const;

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [TOWN_BOARD, HARTFORD_BOARD].map((office) => ({
    id: `ct-schools-2021-${caseKey(office)}-contests`,
    office,
    year: 2021,
    expect: CONTESTS,
    quote: DATES,
  })),
  cases: [TOWN_BOARD, HARTFORD_BOARD].flatMap((office) => [
    {
      id: `ct-schools-2021-primary-${caseKey(office)}`,
      office,
      contest: { date: '2021-09-14', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2021-08-11',
          closesOn: '2021-08-11',
          closesTime: '16:00',
        },
      ],
      quote: PRIMARY_QUOTE,
    },
    {
      id: `ct-schools-2021-general-${caseKey(office)}`,
      office,
      contest: { date: '2021-11-02', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent' as const,
          petitionOpens: '2021-01-04',
          petitionDue: '2021-08-04',
          closesOn: '2021-08-04',
          closesTime: '16:00',
        },
        {
          track: 'write_in' as const,
          opensOn: '2021-08-04',
          closesOn: '2021-10-19',
          closesTime: '16:00',
        },
      ],
      quote: GENERAL_QUOTE,
    },
  ]),
};
