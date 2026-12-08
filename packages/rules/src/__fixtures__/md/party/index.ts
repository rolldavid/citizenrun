// Every fixture of Maryland's party family, in file-name order (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';
import { fixture as primary2018 } from './2018-primary-party.fixtures.ts';
import { fixture as primary2022 } from './2022-primary-party.fixtures.ts';
import { fixture as primary2024 } from './2024-primary-party.fixtures.ts';
import { fixture as primary2026 } from './2026-primary-party.fixtures.ts';

export const MD_PARTY_FIXTURES: readonly RulesFixture[] = [
  primary2018,
  primary2022,
  primary2024,
  primary2026,
];

/**
 * Cases the family test leaves to the state test, which runs them with Maryland's holidays: the
 * 2018 case, which the federal holiday list (from 2021) does not reach. No published date moved.
 */
export const MD_PARTY_STATE_TEST_CASES: readonly string[] = ['md-2018-primary-centralCommitteeMember'];
