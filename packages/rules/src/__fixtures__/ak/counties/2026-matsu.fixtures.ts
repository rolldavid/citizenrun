// The Matanuska-Susitna Borough's 2024, 2025 and 2026 regular elections, as the Borough Clerk's
// elections page lists them (PIPE-rules-fixtures rule 6). The borough's filing period is set by its
// code (MSB 25.15.030), which was not read, so no case is fixtured.
import type { RulesFixture } from '../../../types.ts';
import { MATSU_ASSEMBLY } from './offices.ts';

const ELECTIONS: readonly (readonly [number, string, string])[] = [
  [2024, '2024-11-05', 'November 5, 2024, Regular Election'],
  [2025, '2025-11-04', 'November 4, 2025, Regular Election'],
  [2026, '2026-11-03', 'November 3, 2026, Regular Election'],
];

export const fixture: RulesFixture = {
  state: 'AK',
  source: {
    title: 'Matanuska-Susitna Borough, Borough Clerk, Elections',
    url: 'https://matsu.gov/elections',
    retrievedOn: '2026-12-15',
    sha256: '86f0302a8b791e7da5941f48f9bcf3ac9bf8f58a765acbc11cbfce6e7d8cc01d',
  },
  contests: ELECTIONS.map(([year, date, quote]) => ({
    id: `ak-${String(year)}-matsu-assembly-contests`,
    office: MATSU_ASSEMBLY,
    year,
    expect: [{ date, kind: 'general' as const, party: null }],
    quote,
  })),
  cases: [],
};
