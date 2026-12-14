// The State Board of Election Commissioners' handbooks for candidates which the courts family's
// fixtures reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests
// of a judicial office in an election year: the nonpartisan general election on the preferential
// primary's day and the nonpartisan runoff at the November general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const HANDBOOK_2022: FixtureSource = {
  title:
    'State Board of Election Commissioners with the Secretary of State and the Ethics Commission, Running for Public Office (2022 Edition)',
  url: 'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
};

export const HANDBOOK_2024: FixtureSource = {
  title:
    'State Board of Election Commissioners with the Secretary of State and the Ethics Commission, Running for Public Office (2024 Edition)',
  url: 'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf',
  retrievedOn: '2026-12-14',
  sha256: '1a439f56c5e7648ab78169e364a1cdb8a52a5eb9031e86ec1a9eb516ebbdc2a3',
};

export const HANDBOOK_2026: FixtureSource = {
  title:
    'State Board of Election Commissioners with the Secretary of State and the Ethics Commission, Running for Public Office (2026 Edition)',
  url: 'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'e6f036f74a53686ca948c1455495e89191b5c6ba4072cb7c370cbce52b143d4a',
};

/** The nonpartisan general election and its November runoff, in date order. */
export function judicialYear(general: string, runoff: string): readonly ContestRef[] {
  return [
    { date: general, kind: 'primary', party: null },
    { date: runoff, kind: 'general', party: null },
  ];
}
