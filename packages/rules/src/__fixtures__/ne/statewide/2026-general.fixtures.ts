import type { RulesFixture } from '../../../types.ts';
import {
  ATTORNEY_GENERAL,
  AUDITOR_OF_PUBLIC_ACCOUNTS,
  COMMISSIONER_DISTRICT_2,
  GOVERNOR,
  MEMBER_EVEN_DISTRICT,
  SECRETARY_OF_STATE,
  STATE_TREASURER,
} from './offices.ts';

const GENERAL = { date: '2026-11-03', kind: 'general', party: null } as const;
// 1 August 2026 was a Saturday.
const PARTISAN_PETITION =
  '3-Aug At 5 PM - last day for filing for partisan office by petition. §32-617 August 1 (2025 Update - LB521)';
const NONPARTISAN_PETITION =
  '1-Sep At 5 PM - last day for filing for nonpartisan office by petition. §32-617 September 1 (2025 Update - LB521)';
const WRITE_IN =
  '23-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer or to withdraw a previously filed write-in affidavit. §32-615 No later than the 2nd Friday prior to the election';

const PARTISAN = [
  ['governor', GOVERNOR],
  ['secretary-of-state', SECRETARY_OF_STATE],
  ['attorney-general', ATTORNEY_GENERAL],
  ['state-treasurer', STATE_TREASURER],
  ['auditor', AUDITOR_OF_PUBLIC_ACCOUNTS],
  ['commissioner', COMMISSIONER_DISTRICT_2],
] as const;

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2026 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2026/2026_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'eaed3cbc0ed98b22335afb280de9fd89f4ec66c2e8892a46c78add3b7ab11dba',
  },
  contests: [],
  cases: [
    ...PARTISAN.flatMap(([name, office]) => [
      {
        id: `ne-2026-general-${name}-petition`,
        office,
        contest: GENERAL,
        expect: [
          { track: 'independent', closesOn: '2026-08-03', petitionDue: '2026-08-03', closesTime: '17:00' },
        ],
        quote: PARTISAN_PETITION,
      } as const,
      {
        id: `ne-2026-general-${name}-write-in`,
        office,
        contest: GENERAL,
        expect: [{ track: 'write_in', closesOn: '2026-10-23', opensOn: '2026-01-05' }],
        quote: WRITE_IN,
      } as const,
    ]),
    {
      id: 'ne-2026-general-legislature-petition',
      office: MEMBER_EVEN_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2026-09-01', petitionDue: '2026-09-01' }],
      quote: NONPARTISAN_PETITION,
    },
    {
      id: 'ne-2026-general-legislature-write-in',
      office: MEMBER_EVEN_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2026-10-23' }],
      quote: WRITE_IN,
    },
  ],
};
