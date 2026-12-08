// The published documents of Nevada's statewide fixtures, each downloaded once and hashed
// (PIPE-rules-fixtures rule 1): the Secretary of State's 2022 and 2024 Campaign Guides, as the
// Nevada State Library's state-publications depository holds them (the Secretary of State's own
// host refuses automated requests), and Clark County Election Department's dates of the 2026
// elections.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const GUIDE_2022: FixtureSource = {
  title: '2022 Campaign Guide, published by the Office of the Nevada Secretary of State',
  url: 'https://epubs.nsla.nv.gov/statepubs/epubs/628797-2022.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'cadb11473f428fcbfbfdb0b0587aa1e616fe4b2c9ccb9237395fc8df4f9b26c9',
};

export const GUIDE_2024: FixtureSource = {
  title: '2024 Campaign Guide, published by the Office of the Nevada Secretary of State',
  url: 'https://epubs.nsla.nv.gov/statepubs/epubs/628797-2024.pdf',
  retrievedOn: '2026-12-08',
  sha256: 'e06c8f4f96cc36b7681fb38785e6f72d9e981bc72727d04e01ab38981c38c85a',
};

export const CLARK_2026: FixtureSource = {
  title: 'Key Important Dates for the 2026 Elections, Clark County, NV (updated 11/26/2025)',
  url: 'https://www.clarkcountynv.gov/adobe/assets/urn:aaid:aem:a5950eb8-cb6d-404e-a533-b4856da8aa86/original/as/2026-dates.pdf',
  retrievedOn: '2026-12-08',
  sha256: '5bbe25913dc4b71c6f2ec05f98fcc042a454fdc551b960c7555700293b5d2334',
};
