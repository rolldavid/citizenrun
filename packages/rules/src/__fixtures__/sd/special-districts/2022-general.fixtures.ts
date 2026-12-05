// The November 8, 2022 general election: conservation district petitions were due July 1, a Friday.
import type { RulesFixture } from '../../../types.ts';
import { CONSERVATION_DISTRICT_SUPERVISOR } from './offices.ts';

const GENERAL = 'November 8 GENERAL ELECTION DAY';
const PETITIONS =
  'July 1 Last day for conservation district petitions to be filed with the Secretary of State if the district covers multiple counties. Filed with the County Auditor if district covers one county. (SDCL 38-8-39)';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2022 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2022%20Assets/2022ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'd86053df06894dc95bf343ea178996b4380a5a6ef7616f1a5e571595a9ef44f5',
  },
  contests: [
    {
      id: 'sd-2022-contests-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      year: 2022,
      expect: [{ date: '2022-11-08', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'sd-2022-general-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      contest: { date: '2022-11-08', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2022-07-01' }],
      quote: PETITIONS,
    },
  ],
};
