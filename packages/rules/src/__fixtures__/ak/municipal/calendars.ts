// The published election documents the municipal family's fixtures reproduce, each downloaded once
// and hashed (PIPE-rules-fixtures rule 1). No state calendar publishes a municipal election date,
// so each is the electing government's own publication on its own host.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const WASILLA_2024: FixtureSource = {
  title: 'City of Wasilla, Official Results, October 1, 2024, Regular Election',
  url: 'https://www.cityofwasilla.gov/DocumentCenter/View/8139/2024-Regular-Election-PDF',
  retrievedOn: '2026-12-15',
  sha256: 'da29d04aaf30dcf314182059d16f41a0dd73582e2175c167d9359151cb48bac9',
};

export const WASILLA_2025: FixtureSource = {
  title: 'City of Wasilla, Official Results, October 7, 2025, Regular Election',
  url: 'https://www.cityofwasilla.gov/DocumentCenter/View/8404/2025-Regular-Election---October-7-2025-Official-Results',
  retrievedOn: '2026-12-15',
  sha256: '139f0b656e1361797edb864efe5c205b08ddb39cdd101b003db6272116c69e4e',
};

export const WASILLA_2026: FixtureSource = {
  title: 'City of Wasilla, Official Results, October 6, 2026, Regular Election',
  url: 'https://www.cityofwasilla.gov/DocumentCenter/View/8934/2026-Regular-Election---October-6-2026-Official-Results',
  retrievedOn: '2026-12-15',
  sha256: '16d177bdbca76a72541f8bc5d06138fcbd2604c146d0ddac71d9afde4ed3fe7c',
};

export const JUNEAU_2024: FixtureSource = {
  title: 'City and Borough of Juneau, Certified Municipal Candidates 2024',
  url: 'https://juneau.org/clerk/elections/clerk-certified-municipal-candidates-2024',
  retrievedOn: '2026-12-15',
  sha256: '99846fb9d973517eb82bf0200a0ae2e978690c1429e93a416775172f36dde63d',
};

export const JUNEAU_2025: FixtureSource = {
  title:
    'City and Borough of Juneau, Municipal Clerk, Finalized Timelines for October 7, 2025, Regular Municipal Election (17 March 2025)',
  url: 'https://juneau.org/wp-content/uploads/2025/03/2025-03-17-Finalized-Timeframe-Memo-to-Assembly-for-October-7-2025-Regular-Election-Final.pdf',
  retrievedOn: '2026-12-15',
  sha256: '00c40cf15cb2ca722088d6512098e76c7bdb9e45cb5ab72a41547f1821671040',
};

export const JUNEAU_2026: FixtureSource = {
  title: 'City and Borough of Juneau, Municipal Clerk, Elections',
  url: 'https://juneau.org/clerk/elections',
  retrievedOn: '2026-12-15',
  sha256: '2838dcd80e7f73330af46b165a5e4029a28f955e4ff7e2937b6cd3d1055720d5',
};

/** One page that publishes each year's regular election date; the three fixtures share it. */
export const ANCHORAGE_RESULTS: FixtureSource = {
  title: 'Municipality of Anchorage, Municipal Clerk, Election Results and Data',
  url: 'https://www.muni.org/departments/municipal_clerk/elections/election_results_and_data.php',
  retrievedOn: '2026-12-15',
  sha256: 'e24c9702ffdf911804041f7b18d90e623dc952af24486c5d53025bfdbaf0095c',
};
