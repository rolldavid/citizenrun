// The published documents of Oregon's statewide fixtures, each downloaded once and hashed
// (PIPE-rules-fixtures rule 1): the Secretary of State's 2018 election timeline and the State
// Candidate Manuals of 2022, 2024 and 2026. The 2018 timeline and the 2022 and 2024 manuals are no
// longer on the Secretary of State's site; each is cited at its original address and was read from
// the web.archive.org capture its title names (D-955).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const TIMELINE_2018: FixtureSource = {
  title:
    'Oregon Secretary of State, Elections Division: 2018 Primary and General Election Deadlines (web.archive.org capture 20180127190227)',
  url: 'https://sos.oregon.gov/elections/Documents/2018-election-timeline.pdf',
  retrievedOn: '2026-12-09',
  sha256: 'e9c305635536a7451b747da638ee3d4fb027e3739ba8254e23734350b534a0b3',
};

export const MANUAL_2022: FixtureSource = {
  title:
    'Oregon Secretary of State, State Candidate Manual, Rev. 01/2022 (web.archive.org capture 20220203042110)',
  url: 'https://sos.oregon.gov/elections/Documents/statecandidates.pdf',
  retrievedOn: '2026-12-09',
  sha256: '53235be35f10645435602f9ebe0cf75e93d88b841526477b4a67c905ee343e43',
};

export const MANUAL_2024: FixtureSource = {
  title:
    'Oregon Secretary of State, State Candidate Manual, Rev. 01/2024 (web.archive.org capture 20240212190106)',
  url: 'https://sos.oregon.gov/elections/Documents/statecandidates.pdf',
  retrievedOn: '2026-12-09',
  sha256: '351d79db785d784630569ffa7c08f9cc100a7b507b99e1101da2e349a6c451b9',
};

export const MANUAL_2026: FixtureSource = {
  title: 'Oregon Secretary of State, State Candidate Manual, Rev. 11/2025',
  url: 'https://sos.oregon.gov/elections/Documents/statecandidates.pdf',
  retrievedOn: '2026-12-09',
  sha256: 'd169d2c4185f5c5a17ea6d9d44c8845194c670c72fcd6448828d86bab0ff630c',
};
