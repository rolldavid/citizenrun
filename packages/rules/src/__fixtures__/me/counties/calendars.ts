// The Secretary of State's Candidate's Guides to Ballot Access the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1). The Secretary of State's
// own host refused automated reading, so each guide is the copy the Maine State Law and Legislative
// Reference Library keeps in its digital collection of state documents.
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const GUIDE_2022: FixtureSource = {
  title: "Maine Secretary of State, 2022 State of Maine Candidate's Guide to Ballot Access",
  url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2022.pdf',
  retrievedOn: '2026-12-04',
  sha256: '90d4de518b1cbd384069638a32facc33fba4ef8fe520fd7f2ede0bf3f7c9a5c1',
};

export const GUIDE_2024: FixtureSource = {
  title: "Maine Secretary of State, 2024 State of Maine Candidate's Guide to Ballot Access",
  url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2024.pdf',
  retrievedOn: '2026-12-04',
  sha256: '99f2f9772d460396903d7728265e4e53e5d69bb43109b17b002515caae108df1',
};

export const GUIDE_2026: FixtureSource = {
  title: "Maine Secretary of State, 2026 State of Maine Candidate's Guide to Ballot Access",
  url: 'https://lldc.mainelegislature.org/Open/Rpts/kf4920_z99m235_2026.pdf',
  retrievedOn: '2026-12-04',
  sha256: '6935518580f96eb5461e1008cfbc98a0400438f9d74ae74628069bf3de256695',
};
