// The February 28, 2023 consolidated primary: municipal party petitions, before the 2024 acts.
import type { RulesFixture } from '../../types.ts';
import { MUNICIPAL_PARTISAN_OFFICES, casesFor } from './offices.ts';

const FILING =
  "Tuesday, February 28, 2023 – Consolidated Primary Election … Monday, November 21 – Monday, November 28: Petition filing period for established political party candidates & nonpartisan candidates (municipalities)";

export const fixture: RulesFixture = {
  state: 'IL',
  source: {
    title: "Cook County Clerk: Tuesday, February 28, 2023 – Consolidated Primary Election, Important Dates",
    url: "https://www.cookcountyclerkil.gov/sites/default/files/pdfs/Important%20Dates%20February%2028%202023%20Consolidated%20Primary%20Election.pdf",
    retrievedOn: '2026-12-01',
    sha256: '9601622f96770a7a057f08e8d09afb3bb58e051bd9ac96f4b9ce9814384a4677',
  },
  contests: [],
  cases: [
    ...casesFor('il-2023-consolidated-primary', MUNICIPAL_PARTISAN_OFFICES, { date: '2023-02-28', kind: 'primary', party: 'democratic' }, [{ track: 'party_primary', opensOn: '2022-11-21', closesOn: '2022-11-28' }], FILING),
  ],
};
