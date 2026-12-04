import type { RulesFixture } from '../../../types.ts';
import { COMMISSIONER_DISTRICT_1, MEMBER_ODD_DISTRICT } from './offices.ts';

const GENERAL = { date: '2024-11-05', kind: 'general', party: null } as const;
// 1 September 2024 was a Sunday and 2 September Labor Day.
const PETITION = '3-Sep At 5 PM - last day for filing for office by petition. §32-617September 1';
const WRITE_IN =
  '25-Oct At 5 PM - last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615 No later than the 2nd Friday prior to the election';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2024 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2024/2024%20Election%20Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: '85bbbd02faca66d12c536ef80968b8d29488f7e970a9a0a6b24e29549fbee79a',
  },
  contests: [],
  cases: [
    {
      id: 'ne-2024-general-commissioner-petition',
      office: COMMISSIONER_DISTRICT_1,
      contest: GENERAL,
      expect: [
        { track: 'independent', closesOn: '2024-09-03', petitionDue: '2024-09-03', closesTime: '17:00' },
      ],
      quote: PETITION,
    },
    {
      id: 'ne-2024-general-commissioner-write-in',
      office: COMMISSIONER_DISTRICT_1,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-10-25' }],
      quote: WRITE_IN,
    },
    {
      id: 'ne-2024-general-legislature-petition',
      office: MEMBER_ODD_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2024-09-03', petitionDue: '2024-09-03' }],
      quote: PETITION,
    },
    {
      id: 'ne-2024-general-legislature-write-in',
      office: MEMBER_ODD_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2024-10-25' }],
      quote: WRITE_IN,
    },
  ],
};
