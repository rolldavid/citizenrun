import type { RulesFixture } from '../../../types.ts';
import { GOVERNOR, MEMBER_EVEN_DISTRICT } from './offices.ts';

const GENERAL = { date: '2022-11-08', kind: 'general', party: null } as const;
const PETITION =
  '1-Sep Last day for filing for office by petition. §32-617 September 1';
const WRITE_IN =
  '28-Oct Last day for write-in candidate to file notarized affidavit and filing fee with the filing officer. §32-615 No later than the 2nd Friday prior to the election';

export const fixture: RulesFixture = {
  state: 'NE',
  source: {
    title: '2022 Official Election Calendar, State of Nebraska',
    url: 'https://sos.nebraska.gov/sites/default/files/doc/elections/2022/2022_Election_Calendar.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'cbcc375c3cc7cbeef89247cf90b6ee58116e500692ef3ef936eba393f2b946d6',
  },
  contests: [],
  cases: [
    {
      id: 'ne-2022-general-governor-petition',
      office: GOVERNOR,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2022-09-01', petitionDue: '2022-09-01' }],
      quote: PETITION,
    },
    {
      id: 'ne-2022-general-governor-write-in',
      office: GOVERNOR,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-10-28', closesTime: '17:00' }],
      quote: WRITE_IN,
    },
    {
      id: 'ne-2022-general-legislature-petition',
      office: MEMBER_EVEN_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'independent', closesOn: '2022-09-01', petitionDue: '2022-09-01' }],
      quote: PETITION,
    },
    {
      id: 'ne-2022-general-legislature-write-in',
      office: MEMBER_EVEN_DISTRICT,
      contest: GENERAL,
      expect: [{ track: 'write_in', closesOn: '2022-10-28' }],
      quote: WRITE_IN,
    },
  ],
};
