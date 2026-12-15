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

/** The 2024 and 2025 Ketchikan election documents are no longer on the city's host (404). */
export const KETCHIKAN_2026: FixtureSource = {
  title: 'City of Ketchikan, City Clerk, Elections/Voting (the 2026 Election Calendar)',
  url: 'https://www.ketchikan.gov/electionsvoting',
  retrievedOn: '2026-12-15',
  sha256: '3ad8ed6875cd4d7a4356caf73b198e91cf903df5c31d8ad3ad8805a397243490',
};
