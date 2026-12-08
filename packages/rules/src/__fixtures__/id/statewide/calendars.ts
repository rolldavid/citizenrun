// The published documents of Idaho's statewide fixtures, each downloaded once and hashed
// (PIPE-rules-fixtures rule 1): the Secretary of State's 2026 election calendar, and Twin Falls
// County's notices of the 2022 and 2024 elections, which give the filing deadline of the Secretary
// of State's primary and of its independent candidates (the Secretary of State's own calendars of
// those years are no longer published).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'Twin Falls County, Idaho, Election Calendar 2022 (notice under Idaho Code § 34-1405)',
  url: 'https://twinfallscounty.org/wp-content/uploads/Election-Calendar-2022.pdf',
  retrievedOn: '2026-12-07',
  sha256: '429fe19dcddf0232b591841947a5b077824f663edee19a685948040b3f6c057f',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Twin Falls County, Idaho, Election Calendar 2024 (notice under Idaho Code § 34-1405)',
  url: 'https://twinfallscounty.org/wp-content/uploads/Election-Calendar-2024.pdf',
  retrievedOn: '2026-12-07',
  sha256: '2e4d6e93d30553caf2cbb6843d2a35ad3caeb06ad28bfc1274ca0900663ea95e',
};

export const CALENDAR_2026: FixtureSource = {
  title: '2026 Election Calendar, prepared by the Idaho Secretary of State (revised 08/06/2026)',
  url: 'https://archive.voteidaho.gov/download/2026-election-calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'b99375459dc098005553bae8200d7b72d43d0213fab153ba17360c755f556cc8',
};
