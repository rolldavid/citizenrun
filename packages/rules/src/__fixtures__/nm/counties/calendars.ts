// The election officials' publications the counties family's fixtures reproduce, each downloaded
// once and hashed (PIPE-rules-fixtures rule 1). The Secretary of State's own 2020 and 2024
// publications are no longer on its host; the Santa Fe County Clerk's copies stand in for them.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const SANTA_FE_GUIDE_2020: FixtureSource = {
  title: 'Santa Fe County Clerk, 2020 Primary Election Candidate Information Guide',
  url: 'https://www.santafecountynm.gov/media/files/2020%20Candidate%20Information%20Guide_Jan30th.pdf',
  retrievedOn: '2026-12-07',
  sha256: '96cd04f7fcfa908dd14248f1c5e59272b1f24e936ef8c3050e767e2f30fa834e',
};

export const SOS_GENERAL_PAGE_2022: FixtureSource = {
  title: 'New Mexico Secretary of State, 2022 General Election Candidate Information',
  url: 'https://www.sos.nm.gov/2022-general-election-candidate-information/',
  retrievedOn: '2026-12-07',
  sha256: '150f3706201e20eec83f697c867f5aae306c2cf513baaedc7c344b237ca885d3',
};

export const SANTA_FE_PROCLAMATION_2024: FixtureSource = {
  title: 'Santa Fe County Clerk, 2024 General Election Proclamation',
  url: 'https://www.santafecountynm.gov/uploads/documents/2024_Proclamation_English.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'd59f5749996b2bee0d4fcfbbf2aab10770a6f210563bd1f5e4c7dc13e314a89a',
};

export const SOS_PROCLAMATION_2026: FixtureSource = {
  title: 'New Mexico Secretary of State, 2026 General Election Proclamation (filed January 26, 2026)',
  url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-General-Election-Proclamation-English.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a0efc2d279ebb3414ab92afee77e8e583c2cc3302026fbfc8ed5ea65ae492cc4',
};

export const SOS_GUIDE_2026: FixtureSource = {
  title: 'New Mexico Secretary of State, 2026 Candidate Information Guide',
  url: 'https://www.sos.nm.gov/wp-content/uploads/2026/04/2026-Primary-Candidate-Guide_Final-.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'a2930bb60f45fe7cc5422d898bf9fcf3b1d81f30c4c9f682ff6d8649448b3787',
};
