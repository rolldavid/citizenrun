// The 2022 cycle from the Secretary of State's 2022 Election Information Guide, as the State
// Library's publications archive holds it: the non-judicial filing period of 293.177 and the
// primary and general election dates. A general improvement district trustee files in that period.
import type { RulesFixture } from '../../../types.ts';
import { GID_TRUSTEE } from './offices.ts';

const PRIMARY_2022 = { date: '2022-06-14', kind: 'primary', party: null } as const;
const GENERAL_2022 = { date: '2022-11-08', kind: 'general', party: null } as const;

export const fixture: RulesFixture = {
  state: 'NV',
  source: {
    title: 'Nevada Secretary of State: 2022 Election Information Guide',
    url: 'https://epubs.nsla.nv.gov/statepubs/epubs/779609-2022.pdf',
    retrievedOn: '2026-12-08',
    sha256: '8aa614870f8584cae0acc40fd890312338702a43ad23b5b6d0ab23f9179c74e7',
  },
  contests: [
    {
      id: 'nv-2022-contests-gidTrustee',
      office: GID_TRUSTEE,
      year: 2022,
      expect: [PRIMARY_2022, GENERAL_2022],
      quote:
        'Date of Primary Election … June 14, 2022 (NRS 293.175) … Date of General Election … November 8, 2022 (NRS 293.12755)',
    },
  ],
  cases: [
    {
      id: 'nv-2022-primary-gidTrustee',
      office: GID_TRUSTEE,
      contest: PRIMARY_2022,
      expect: [{ track: 'nonpartisan', opensOn: '2022-03-07', closesOn: '2022-03-18' }],
      quote:
        'CANDIDATE FILING DATES – NON-JUDICIAL OFFICES MARCH 7, 2022 – MARCH 18, 2022 (NRS 293.177)',
    },
  ],
};
