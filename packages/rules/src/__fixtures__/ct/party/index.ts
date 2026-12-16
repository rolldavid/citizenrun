// Every fixture of Connecticut's party family, in file-name order (PIPE-rules-fixtures rule 1): the
// town committee primaries of 2018, 2020, 2022, 2024 and 2026 as the Secretary of the State's state
// election calendars publish them.
import type { RuleDeclaration } from '../../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../../types.ts';
import { fixture as townCommittee2018 } from './2018-town-committee.fixtures.ts';
import { fixture as townCommittee2020 } from './2020-town-committee.fixtures.ts';
import { fixture as townCommittee2022 } from './2022-town-committee.fixtures.ts';
import { fixture as townCommittee2024 } from './2024-town-committee.fixtures.ts';
import { fixture as townCommittee2026 } from './2026-town-committee.fixtures.ts';

export const CT_PARTY_FIXTURES: readonly RulesFixture[] = [
  townCommittee2018,
  townCommittee2020,
  townCommittee2022,
  townCommittee2024,
  townCommittee2026,
];

const PETITION_NEVER =
  'The primary petition is due at the registrars at 4:00 p.m. on the thirty-fourth day before the town committee primary (Conn. Gen. Stat. s. 9-405(a)(1)), held on the first Tuesday in March of the even years (s. 9-425, 1 to 7 March), so the day is a Wednesday from 26 January to 1 February (27 January to 2 February in a leap year). No legal holiday of s. 1-4 or the federal list falls on a Wednesday in that range, observed days included (Martin Luther King, Jr. Day is a Monday from 15 to 21 January, Lincoln Day 12 February): s. 9-2 moves no date.';

/** One declaration per track set and track the fixtures exercise (P7 item 2). */
export const CT_PARTY_DECLARED_RULES: readonly RuleDeclaration[] = [
  {
    id: 'ct.ct_party_town_committee.party_primary',
    trackSet: 'ct_party_town_committee',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PETITION_NEVER },
  },
];

/** The cases whose published date moved over a Connecticut holiday the federal list lacks: none (D-950). */
export const CT_PARTY_STATE_TEST_CASES: readonly string[] = [];
