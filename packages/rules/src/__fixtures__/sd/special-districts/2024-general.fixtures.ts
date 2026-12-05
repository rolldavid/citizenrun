// The November 5, 2024 general election: conservation district petitions were due July 1, a Monday.
import type { RulesFixture } from '../../../types.ts';
import { CONSERVATION_DISTRICT_SUPERVISOR } from './offices.ts';

const GENERAL = 'November 5 GENERAL ELECTION DAY';
export const PETITIONS_2024 =
  'On or before July 1 Last day for conservation district petitions to be filed with the Secretary of State if the district covers multiple counties. Filed with the County Auditor if district covers one county. (SDCL 38-8-39)';

export const fixture: RulesFixture = {
  state: 'SD',
  source: {
    title: 'South Dakota Secretary of State: 2024 South Dakota Election Calendar',
    url: 'https://sdsos.gov/elections-voting/assets/Archive/2024%20Assets/2024ElectionCALENDAR.pdf',
    retrievedOn: '2026-12-04',
    sha256: 'a76f631d0fb4b9c2321bf930dde61c14630f4aa7a66da3ba88327e9845977083',
  },
  contests: [
    {
      id: 'sd-2024-contests-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      year: 2024,
      expect: [{ date: '2024-11-05', kind: 'general', party: null }],
      quote: GENERAL,
    },
  ],
  cases: [
    {
      id: 'sd-2024-general-conservationDistrictSupervisors',
      office: CONSERVATION_DISTRICT_SUPERVISOR,
      contest: { date: '2024-11-05', kind: 'general', party: null },
      expect: [{ track: 'nonpartisan', closesOn: '2024-07-01' }],
      quote: PETITIONS_2024,
    },
  ],
};
