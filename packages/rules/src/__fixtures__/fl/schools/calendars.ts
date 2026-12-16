// The Miami-Dade Supervisor of Elections' school board qualifying documents and the Division of
// Elections' calendars that the schools family's fixtures reproduce, each downloaded once and hashed
// (PIPE-rules-fixtures rule 1), the statute page of the superintendent's statute cases, and the
// builders of a year's contests and filing cases.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureCase = RulesFixture['cases'][number];

export const MIAMI_DADE_BOARD_2020: FixtureSource = {
  title: 'Miami-Dade Elections Department, 2020 School Board Member Candidate Qualifying Information',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/school-board.pdf',
  retrievedOn: '2026-12-14',
  sha256: '5d356ad9bcd44ca3b4555df0108edaed8198f6fda4214cfc41a742fba6357741',
};

export const MIAMI_DADE_SUMMARY_2022: FixtureSource = {
  title:
    'Miami-Dade County Elections Department, Summary of 2022 Qualifying Information for Miami-Dade County Candidates',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/qualifying-dates.pdf',
  retrievedOn: '2026-12-14',
  sha256: '4072022e49ceb5031d590c418d412a979eb64aca856702999e615adbe40e0589',
};

export const MIAMI_DADE_BOARD_2024: FixtureSource = {
  title:
    'Miami-Dade Elections Department, 2024 School Board Member Candidate Qualifying Information (web.archive.org capture 20240221143939)',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/school-board-members.pdf',
  retrievedOn: '2026-12-14',
  sha256: '923ee06fe526f4e93fe056162c02d3fbf45edeab5122c2b62e934b0289f072d7',
};

export const MIAMI_DADE_BOARD_2026: FixtureSource = {
  title:
    'Miami-Dade Office of the Supervisor of Elections, 2026 School Board Member Candidate Forms and Additional Resources',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/school-board-members.pdf',
  retrievedOn: '2026-12-14',
  sha256: '24834174782bde3b1b4ac94e24cd879e2cc0414e9465eec801ef773862606647',
};

export const CALENDAR_2020: FixtureSource = {
  title: 'Florida Division of Elections, Election Dates and Activities Calendar (updated 08/2020)',
  url: 'https://dos.fl.gov/media/703440/final-elections-calendar-2019-2021-updated-20200821-complete.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'bc1704c626858261bd6ad9e334d7984165576d7a104c3f746057b132b51fc279',
};

export const CALENDAR_2022: FixtureSource = {
  title:
    'Florida Division of Elections, Election Dates and Activities Calendar 2022-2023 (updated 06/2022)',
  url: 'https://dos.fl.gov/media/705483/final-2022-2023-calendar-20220607.pdf',
  retrievedOn: '2026-12-14',
  sha256: '0bd41b26233c85162ede668db2f474ce5551945190fc4f82b9557891f8bf3f53',
};

export const CALENDAR_2024: FixtureSource = {
  title:
    'Florida Division of Elections, Election Dates and Activities Calendar 2024-2025 (updated 04/2024)',
  url: 'https://dos.fl.gov/media/708546/2024-25-election-dates-activities-20240822-rev.pdf',
  retrievedOn: '2026-12-14',
  sha256: 'fa854ae5aafdef3abe932d8e80c00a7956b76f511460aa97557d7a9cf887ef0a',
};

export const SECTION_99_061: FixtureSource = {
  title: 'The Florida Statutes, section 99.061 (Online Sunshine)',
  url: 'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0000-0099/0099/Sections/0099.061.html',
  retrievedOn: '2026-12-14',
  sha256: '76d2f32338ebdbdccc58efaaad1c1a4dff8f89deea76dd4a0786408ec6dab9d0',
};

/** A school board's nonpartisan primary and the general election that holds its runoff. */
export function boardYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}

const PARTIES = ['democratic', 'republican'] as const;

/** Each party's primary, then the general election, in date order. */
export function partisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** The dates a document publishes for one qualifying period of a year. */
export type PublishedPeriod = {
  readonly primary: string;
  readonly general: string;
  readonly opensOn: string;
  readonly closesOn: string;
  /** Absent where the document gives no petition deadline. */
  readonly petitionDue?: string;
};

function petition(published: PublishedPeriod): { readonly petitionDue?: string } {
  return published.petitionDue === undefined ? {} : { petitionDue: published.petitionDue };
}

/**
 * A school board candidate's case on the primary and a write-in candidate's on the general
 * election, each with the period's dates and its noon close.
 */
export function boardCases(
  prefix: string,
  office: FixtureOffice,
  published: PublishedPeriod,
  quote: string,
  writeInQuote: string,
): readonly FixtureCase[] {
  const period = {
    opensOn: published.opensOn,
    closesOn: published.closesOn,
    closesTime: '12:00',
  } as const;
  return [
    {
      id: `${prefix}-nonpartisan`,
      office,
      contest: { date: published.primary, kind: 'primary', party: null },
      expect: [{ track: 'nonpartisan', ...period, ...petition(published) }],
      quote,
    },
    {
      id: `${prefix}-write-in`,
      office,
      contest: { date: published.general, kind: 'general', party: null },
      expect: [{ track: 'write_in', ...period, petitionDue: null }],
      quote: `${quote} … ${writeInQuote}`,
    },
  ];
}

/**
 * The party-primary case on the Republican primary, and the no-party and write-in cases on the
 * general election, each with the county period's dates and its noon close.
 */
export function superintendentCases(
  prefix: string,
  office: FixtureOffice,
  published: PublishedPeriod,
  quote: string,
): readonly FixtureCase[] {
  const period = {
    opensOn: published.opensOn,
    closesOn: published.closesOn,
    closesTime: '12:00',
  } as const;
  return [
    {
      id: `${prefix}-party-primary`,
      office,
      contest: { date: published.primary, kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...period, ...petition(published) }],
      quote,
    },
    {
      id: `${prefix}-general`,
      office,
      contest: { date: published.general, kind: 'general', party: null },
      expect: [
        { track: 'independent', ...period, ...petition(published) },
        { track: 'write_in', ...period, petitionDue: null },
      ],
      quote,
    },
  ];
}
