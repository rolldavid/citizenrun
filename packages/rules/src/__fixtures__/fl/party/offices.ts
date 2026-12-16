// The Florida party offices the party family's fixtures run the rules on, with every OfficeRef key
// the part reads, and the official documents the fixtures reproduce: the Division of Elections'
// calendars and the Miami-Dade County Elections Department's qualifying information.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOffice = RulesFixture['contests'][number]['office'];
export type FixtureSource = RulesFixture['source'];

/** Miami-Dade County's executive committee members of either party (Miami-Dade is 12086). */
export const PRECINCT_COMMITTEE: FixtureOffice = {
  templateKey: 'precinct-committee-member',
  officeTypeId: 'party-precinct-committee',
  jurisdictionKind: 'party',
  schedule: 'fl_party_executive_committee',
  trackSet: 'fl_party_executive_committee',
  termYears: 4,
  staggerGroup: null,
  countyGeoid: '12086',
  partisan: true,
  payAnnualCents: null,
  population: null,
};

/** Miami-Dade County's Republican state committeeman and committeewoman. */
export const STATE_COMMITTEE: FixtureOffice = {
  ...PRECINCT_COMMITTEE,
  templateKey: 'state-committee-member',
  officeTypeId: 'party-committee',
};

export const CALENDAR_2020: FixtureSource = {
  title:
    'Florida Department of State, Division of Elections, Election Dates and Activities Calendar 2019-2021, updated 08/2020 (web.archive.org capture 20210509041245)',
  url: 'https://files.floridados.gov/media/703440/final-elections-calendar-2019-2021-updated-20200821-complete.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'bc1704c626858261bd6ad9e334d7984165576d7a104c3f746057b132b51fc279',
};

export const MIAMI_DADE_2020: FixtureSource = {
  title:
    'Miami-Dade County Elections Department, Summary of 2020 Qualifying Information for Miami-Dade County Candidates, last updated 05/21/2020 (web.archive.org capture 20200728091939)',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/qualifying-dates.pdf',
  retrievedOn: '2026-12-14',
  sha256: '2fcc0e3759c547f4dfcd023d2585bcc243dbba4de9cddc2944005ebf24897b3f',
};

export const MIAMI_DADE_REPUBLICAN_2024: FixtureSource = {
  title:
    'Miami-Dade County Elections Department, 2024 Republican Executive Committeemen/Committeewomen Candidate Qualifying Information (05/28/2024)',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/rep-exec-committee.pdf',
  retrievedOn: '2026-12-14',
  sha256: '65efa1823b9be3ac8613190cece2309174eb2b777d121793b07833bde807eff3',
};

export const MIAMI_DADE_DEMOCRATIC_2024: FixtureSource = {
  title:
    'Miami-Dade County Elections Department, 2024 Democratic Executive Committeemen/Committeewomen Candidate Qualifying Information (06/05/2024)',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/DEM-exec-committee.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'a8de984676e116d3657d336253afdc40482c277822ca619eac2ed420fb6d658f',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'Florida Department of State, Division of Elections, Election Dates and Activities Calendar, 2026 Election Cycle',
  url: 'https://files.floridados.gov/media/711204/2026-calendar-20260713.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'b270bd8a473ed4d92f267188d4bec9c3ba826184e52ae2507c42a8077949e01f',
};
