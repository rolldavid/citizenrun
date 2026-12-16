// The 2025-11-04 municipal election, as the Secretary of the State's November 4, 2025 municipal
// election calendar publishes it (PIPE-rules-fixtures): the September 9 primary, primary petitions
// filed with the registrars by 4:00 p.m. on August 6, nominating petitions with the town clerk by
// 4:00 p.m. on August 6 (forms issued from January 2), and the write-in registration from August 6
// to 4:00 p.m. on October 6, the fourteenth day before early voting began on October 20.
import type { RulesFixture } from '../../../types.ts';
import { HARTFORD_BOARD, TOWN_BOARD, caseKey } from './offices.ts';

const SOURCE = {
  title:
    'Office of the Connecticut Secretary of the State, November 4, 2025, Municipal Election Calendar (10/30/2025)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2025-election/2025-ec_12-20-24.pdf',
  retrievedOn: '2026-12-15',
  sha256: '80ca513f6123f8d031a0d493a21a84a94779a5583265f0ae53813b4c472e3f7d',
} as const;

const DATES =
  'Key Dates Party endorsements: July 15 - 22, 2025 Certification of endorsements: July 23, 2025 (4:00 p.m.) Nominating petitions filed by: August 6, 2025 (4:00 p.m.) Primary petitions filed by: August 6, 2025 (4:00 p.m.) Early Voting-Primary: September 2 - 7, 2025 Primary (6:00 a.m. – 8:00 p.m.): September 9, 2025 Early Voting -Election: October 20 - November 2, 2025 General Election: November 4, 2025';

const PRIMARY_QUOTE =
  'August 6, 2025 (Wednesday at 4:00 p.m.) Registrars Primary Petitions – Filing. Primary petitions for opposition candidates of a major party for municipal offices must be submitted to respective registrars by 4:00 p.m. of this day.';

const GENERAL_QUOTE =
  'January 2, 2025 (Thursday) … Nominating Petition Forms. Secretary of the State may begin issuing nominating petition forms for offices to be contested at the regular election. (Sec. 9-453b) … Nominating petitions filed by: August 6, 2025 (4:00 p.m.) … August 6, 2025 (Wednesday) … Write-In Registration. First day that write-in candidates for any office being contested at election, may register as write-in candidates with Secretary of the State. (Sec. 9-373a) … October 6, 2025 (Monday at 4:00 p.m.) Write-In Candidates Write-In Registration. Last day that write-in candidates for any office being contested at election may register with Secretary of the State.';

const CONTESTS = [
  { date: '2025-09-09', kind: 'primary', party: 'democratic' },
  { date: '2025-09-09', kind: 'primary', party: 'republican' },
  { date: '2025-11-04', kind: 'general', party: null },
] as const;

export const fixture: RulesFixture = {
  state: 'CT',
  source: SOURCE,
  contests: [TOWN_BOARD, HARTFORD_BOARD].map((office) => ({
    id: `ct-schools-2025-${caseKey(office)}-contests`,
    office,
    year: 2025,
    expect: CONTESTS,
    quote: DATES,
  })),
  cases: [TOWN_BOARD, HARTFORD_BOARD].flatMap((office) => [
    {
      id: `ct-schools-2025-primary-${caseKey(office)}`,
      office,
      contest: { date: '2025-09-09', kind: 'primary', party: 'democratic' } as const,
      expect: [
        {
          track: 'party_primary' as const,
          petitionDue: '2025-08-06',
          closesOn: '2025-08-06',
          closesTime: '16:00',
        },
      ],
      quote: PRIMARY_QUOTE,
    },
    {
      id: `ct-schools-2025-general-${caseKey(office)}`,
      office,
      contest: { date: '2025-11-04', kind: 'general', party: null } as const,
      expect: [
        {
          track: 'independent' as const,
          petitionOpens: '2025-01-02',
          petitionDue: '2025-08-06',
          closesOn: '2025-08-06',
          closesTime: '16:00',
        },
        {
          track: 'write_in' as const,
          opensOn: '2025-08-06',
          closesOn: '2025-10-06',
          closesTime: '16:00',
        },
      ],
      quote: GENERAL_QUOTE,
    },
  ]),
};
