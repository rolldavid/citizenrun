// The Texas party offices the party family's fixtures run the rules on, with every OfficeRef key the
// rules read, and the Secretary of State's calendars they reproduce.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type FixtureSource = RulesFixture['source'];

/** A precinct chair, elected at the general primary (Elec. Code § 171.022(a)(2)). */
export const PRECINCT_CHAIR: FixtureOffice = {
  templateKey: 'precinct-chair',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'tx_party_primary',
  trackSet: 'tx_party_office',
  partisan: true,
  termYears: 2,
};

/** A county chair, elected at the general primary (Elec. Code § 171.022(a)(1)). */
export const COUNTY_CHAIR: FixtureOffice = {
  templateKey: 'county-chair',
  officeTypeId: 'party-committee',
  jurisdictionKind: 'party',
  schedule: 'tx_party_primary',
  trackSet: 'tx_party_office',
  partisan: true,
  termYears: 2,
};

/** The parties that nominate by primary, each with a primary and a runoff primary (§ 172.001). */
export const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The 2024 calendar, taken down from the Secretary of State's site; its archived copy (D-955). */
export const CALENDAR_2024: FixtureSource = {
  title:
    'Important Dates for the Party Conventions, Primary Elections and General Election, 2024 (web.archive.org capture 20240301134016)',
  url: 'https://www.sos.texas.gov/elections/candidates/guide/2024/dates2024.shtml',
  retrievedOn: '2026-12-09',
  sha256: '62f9f7d1aedc11709536cc1892c785012c655aa208dee6c3c8b9eb2a829a7ab1',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Candidate’s Guide to Nomination and General Election for 2026',
  url: 'https://www.sos.texas.gov/elections/candidates-guide-2026',
  retrievedOn: '2026-12-09',
  sha256: '2bfe83be5597a0534f563cf2ee608615c710af0825c21cab264134b0f7a6e3e6',
};

export const CALENDAR_2028: FixtureSource = {
  title: 'Important Election Dates',
  url: 'https://www.sos.texas.gov/elections/important-election-dates',
  retrievedOn: '2026-12-09',
  sha256: 'cb4d22e63871ab35761e4f73958d8cd4398ab664578fbb1a3dd2c16ba7dcffd0',
};
