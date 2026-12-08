// The Maryland party offices the party family's fixtures run the rules on, with every OfficeRef key
// the part reads, and the State Board of Elections calendars the fixtures reproduce.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

/** A party's central committee members in Baltimore City (24510), on the placeholder entry. */
export const CENTRAL_COMMITTEE_MEMBER: FixtureOffice = {
  templateKey: 'county-central-committee-member',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'md_party_central_committee',
  trackSet: 'md_party_central_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '24510',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** Carroll County's (24013) Republican Party Central Committee, nine members at large. */
export const CARROLL_REPUBLICAN_CENTRAL_COMMITTEE: FixtureOffice = {
  templateKey: 'carroll-republican-central-committee',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'md_party_central_committee',
  trackSet: 'md_party_central_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '24013',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

export const CALENDAR_2018: FixtureSource = {
  title: 'Maryland State Board of Elections, 2018 Gubernatorial Election Calendar',
  url: 'https://elections.maryland.gov/elections/archive/2018/2018_Election_Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: 'e0b0549e06854e2e9b45dbbcb199d1fcff0e5fa19b7fcd679785d84223d8ddd5',
};

export const CALENDAR_2022: FixtureSource = {
  title: 'Maryland State Board of Elections, 2022 Gubernatorial Election Calendar',
  url: 'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '78091c1f1c2ada5b7cfd85f92c025d8466a390573c9b1459c4482cd654fd256e',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Maryland State Board of Elections, 2024 Presidential Election Calendar',
  url: 'https://elections.maryland.gov/elections/archive/2024/2024_Elections_Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '23ab7b0c4ef5b4420e5cad70ac293ee57d262b5714bbfea484920a04b943d89e',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Maryland State Board of Elections, 2026 Gubernatorial Election Calendar',
  url: 'https://elections.maryland.gov/elections/2026/2026_Election_Calendar.pdf',
  retrievedOn: '2026-12-07',
  sha256: '8319b01f12e0c257210bbfde622e209beea4a9e3ce145e6433c3040ec9237ae0',
};
