// The Secretary of the State's state election calendars the courts family's fixtures reproduce
// (PIPE-rules-fixtures): each downloaded once, hashed and not committed (TC-15). Quotes join passages
// of one calendar with " … ".
import type { RulesFixture } from '../../../types.ts';

type Source = RulesFixture['source'];

export const CALENDAR_2018: Source = {
  title:
    'Office of the Secretary of the State of Connecticut, 2018 State Election Calendar (Rev. 11/18)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2018_election/2018-calendar-searchable-pdf.pdf',
  retrievedOn: '2026-12-15',
  sha256: '5e3fef34bf9030b14ee5c86e8a6daea2a0444b2e50f969c424c200ca2c4ac617',
};

export const CALENDAR_2022: Source = {
  title:
    'Office of the Secretary of the State of Connecticut, November 8, 2022 State Election Calendar (Rev. 12/21)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2022-election/2022-election-calendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '1cc940aacd9f6d4b25d9147811999b23e6a300a7d72fde302e3a26a67ce9aadd',
};

export const CALENDAR_2024: Source = {
  title: 'Office of the Secretary of the State of Connecticut, 2024 Election Calendar',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2024-election/2024-ec_5-9-24.pdf',
  retrievedOn: '2026-12-15',
  sha256: '274ff9fd232d82948d620901dbe2989ee1e1ad10fb143d682973891ae926fd09',
};

export const CALENDAR_2026: Source = {
  title:
    'Office of the Secretary of the State of Connecticut, 2026 Election Calendar (rev. 05.28.26)',
  url: 'https://portal.ct.gov/-/media/sots/electionservices/calendars/2026-elections/2026-election-calendar-122325.pdf',
  retrievedOn: '2026-12-15',
  sha256: 'c3d95d2253b1e6b9e2bbdb64b461ed19871695493eda2df2226eec5f79f1ef55',
};
