// The election authorities' published calendars and handbook which the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the contests of a
// county office in an election year: each party's preferential primary and general primary, the
// general election and the county runoff.
import type { ContestRef, RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const HANDBOOK_2022: FixtureSource = {
  title:
    'State Board of Election Commissioners with the Secretary of State and the Ethics Commission, Running for Public Office (2022 Edition)',
  url: 'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf',
  retrievedOn: '2026-12-10',
  sha256: 'f3f403c92a4d0a8667f590551d29189eb76a876d7b27615d520f84dfe5d7741c',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Secretary of State, 2024 Election Dates (web.archive.org capture 20240115231507)',
  url: 'https://www.sos.arkansas.gov/uploads/elections/2024_Election_Calendar_Rev._1-2024_.pdf',
  retrievedOn: '2026-12-10',
  sha256: '9880f0c8fdf199b23869a78dec22f687ccf131c1dddcc8ffa3979ae78c341007',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Secretary of State, 2026 Election Dates, Rev. July 2026',
  url: 'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._7-2026_.pdf',
  retrievedOn: '2026-12-10',
  sha256: 'e0be8bd374b3283838cfb67cfd7573d8b4d682effd370f8d563e52af05058be7',
};

/** Each party's preferential and general primary, the general election and its runoff, in date order. */
export function electedYear(
  preferential: string,
  generalPrimary: string,
  general: string,
  runoff: string,
): readonly ContestRef[] {
  return [
    { date: preferential, kind: 'primary', party: 'democratic' },
    { date: preferential, kind: 'primary', party: 'republican' },
    { date: generalPrimary, kind: 'primary_runoff', party: 'democratic' },
    { date: generalPrimary, kind: 'primary_runoff', party: 'republican' },
    { date: general, kind: 'general', party: null },
    { date: runoff, kind: 'general_runoff', party: null },
  ];
}
