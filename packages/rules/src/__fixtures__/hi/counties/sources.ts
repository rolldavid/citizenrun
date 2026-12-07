// The Office of Elections' publications the counties family's fixtures reproduce, each downloaded
// once and hashed (PIPE-rules-fixtures rule 1): the proclamation of each election, which fixes its
// primary and general days and the county offices elected, and the candidate's manual of each
// election, which publishes the filing dates.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const PROCLAMATION_2022: FixtureSource = {
  title: 'State of Hawaii Office of Elections, 2022 Proclamation',
  url: 'https://elections.hawaii.gov/main/2022-proclamation/',
  retrievedOn: '2026-12-07',
  sha256: '3a21eef5524c0e0bae312ba3fa48f2a99b8ad80facb0a14546ae99ae729b289c',
};

export const PROCLAMATION_2024: FixtureSource = {
  title: 'State of Hawaii Office of Elections, 2024 Proclamation',
  url: 'https://elections.hawaii.gov/main/2024-proclamation/',
  retrievedOn: '2026-12-07',
  sha256: '5fb61330987f02290b916b65f8de10ef331df09dbde19de6a4ed3fc799cb4875',
};

export const PROCLAMATION_2026: FixtureSource = {
  title: 'State of Hawaii Office of Elections, 2026 Proclamation',
  url: 'https://elections.hawaii.gov/2026-proclamation/',
  retrievedOn: '2026-12-07',
  sha256: '74babdc86a11a02c00b04c03f7ee396ed31a033041f3b0f9b32aeecf3a456bc2',
};

export const MANUAL_2022: FixtureSource = {
  title: "State of Hawaii Office of Elections, Candidate's Manual, 2022 Elections",
  url: 'https://elections.hawaii.gov/wp-content/uploads/Candidates-Manual-2022.pdf',
  retrievedOn: '2026-12-07',
  sha256: '5133194a049e256b4bb14fd9120fc0238b004f2dba92b1bd9faebf8dfb9503ce',
};

export const MANUAL_2024: FixtureSource = {
  title: "State of Hawaii Office of Elections, Candidate's Manual, 2024 Elections",
  url: 'https://elections.hawaii.gov/wp-content/uploads/2024-Candidates-Manual.pdf',
  retrievedOn: '2026-12-07',
  sha256: '8ab1ac717aed83979a77b4edb42f46dae8b4c77726dab05de231a06694c1fd16',
};

export const MANUAL_2026: FixtureSource = {
  title: "State of Hawaii Office of Elections, Candidate's Manual, 2026 Elections",
  url: 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf',
  retrievedOn: '2026-12-07',
  sha256: '30c4af1451509b38e05e6e26863e86b30d3df292f4f2a9d2a83e0309fdca3345',
};

/** The nonpartisan county contests of an election year: the primary, then the general. */
export function countyContests(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
