// The April 4, 2023 consolidated election: nonpartisan, independent and new-party papers, before the 2024 acts.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, NONPARTISAN_OFFICES, casesFor } from './offices.ts';

const FILING =
  "Tuesday, April 4, 2023 – Consolidated Election … Monday, December 12 – Monday, December 19: Petition filing period for nomination petitions of new political parties, nonpartisan and independent candidates";
const WRITE_IN =
  "Thursday, February 2: Last day to file a notarized declaration of intent to be a write–in candidate";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: Tuesday, April 4, 2023 – Consolidated Election, Important Dates",
    url: "https://www.cookcountyclerkil.gov/sites/default/files/pdfs/Important%20Dates%20April%204%202023%20Consolidated%20Election.pdf",
    retrievedOn: '2026-12-01',
    sha256: 'a62e7e2166d4cdea793b059b01fcff17a1af89b2a795cce8a1cdfcb1177cf69b',
  },
  contests: [],
  cases: [
    ...casesFor('il-2023-consolidated', MUNICIPAL_PARTISAN_OFFICES, { date: '2023-04-04', kind: 'general', party: null }, [{ track: 'independent', opensOn: '2022-12-12', closesOn: '2022-12-19' }], FILING),
    ...casesFor('il-2023-consolidated', NONPARTISAN_OFFICES, { date: '2023-04-04', kind: 'general', party: null }, [{ track: 'nonpartisan', opensOn: '2022-12-12', closesOn: '2022-12-19' }, { track: 'write_in', closesOn: '2023-02-02' }], `${FILING} … ${WRITE_IN}`),
  ],
};
