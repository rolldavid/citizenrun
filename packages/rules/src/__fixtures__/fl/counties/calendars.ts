// The Division of Elections' calendars and qualifying pages and the Miami-Dade Elections
// Department's qualifying documents that the counties family's fixtures reproduce, each downloaded
// once and hashed (PIPE-rules-fixtures rule 1), and the builders of an office's contests and filing
// cases in an election year.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureCase = RulesFixture['cases'][number];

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

export const ELECTION_DATES_2026: FixtureSource = {
  title: 'Florida Division of Elections, Election Dates (Key Election Dates for 2026)',
  url: 'https://dos.fl.gov/elections/for-voters/election-dates/',
  retrievedOn: '2026-12-14',
  sha256: '1435b2977369cc5907caa7948b42ca7dff1bb3b45f99ceac3fba53df391c5518',
};

export const QUALIFYING_2026: FixtureSource = {
  title: 'Florida Division of Elections, Qualifying (Qualifying Dates for 2026)',
  url: 'https://dos.fl.gov/elections/candidates-committees/qualifying/',
  retrievedOn: '2026-12-14',
  sha256: '35d6f7f59d681fbb8727d6424c0572c965a64159230eedc012dc5185d02a52de',
};

export const MIAMI_DADE_2022: FixtureSource = {
  title:
    'Miami-Dade Elections Department, Summary of 2022 Qualifying Information for Miami-Dade County Candidates',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/qualifying-dates.pdf',
  retrievedOn: '2026-12-14',
  sha256: '4072022e49ceb5031d590c418d412a979eb64aca856702999e615adbe40e0589',
};

export const MIAMI_DADE_MAYOR_2024: FixtureSource = {
  title: 'Miami-Dade Elections Department, 2024 Mayor Candidate Qualifying Information',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/county-mayor.pdf',
  retrievedOn: '2026-12-14',
  sha256: '26b7f248542f0435fa88597150400ed21a7bf9cd410cfb15b9929e40febfea9c',
};

export const MIAMI_DADE_COMMISSIONERS_2026: FixtureSource = {
  title:
    'Miami-Dade Elections Department, 2026 Board of County Commissioners Candidate Qualifying Information',
  url: 'https://www.miamidade.gov/elections/library/qualifying-handbook/county-commissioners.pdf',
  retrievedOn: '2026-12-14',
  sha256: '1707e7dbfa70d6d010940068bea1279443a9634821c98a420cfe2cf01bc7832b',
};

const PARTIES = ['democratic', 'republican'] as const;

/** Each party's primary, then the general election, in date order. */
export function partisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** A Miami-Dade charter office's nonpartisan primary and the general election that holds its runoff. */
export function nonpartisanYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}

/** The dates a calendar publishes for one qualifying period of a year. */
export type PublishedPeriod = {
  readonly primary: string;
  readonly general: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly petitionDue: string;
};

/**
 * The party-primary case on the Republican primary, and the no-party and write-in cases on the
 * general election, each with the period's dates and its noon close; the petition deadline for the
 * two filers whom a petition can excuse from the fee.
 */
export function partisanCases(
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
      id: `${prefix}-primary`,
      office,
      contest: { date: published.primary, kind: 'primary', party: 'republican' },
      expect: [{ track: 'party_primary', ...period, petitionDue: published.petitionDue }],
      quote,
    },
    {
      id: `${prefix}-general`,
      office,
      contest: { date: published.general, kind: 'general', party: null },
      expect: [
        { track: 'independent', ...period, petitionDue: published.petitionDue },
        { track: 'write_in', ...period, petitionDue: null },
      ],
      quote,
    },
  ];
}

/** The nonpartisan case of a Miami-Dade charter office on its primary. */
export function nonpartisanCase(
  id: string,
  office: FixtureOffice,
  published: Omit<PublishedPeriod, 'general' | 'petitionDue'> & {
    readonly petitionDue?: string;
  },
  quote: string,
): FixtureCase {
  return {
    id,
    office,
    contest: { date: published.primary, kind: 'primary', party: null },
    expect: [
      {
        track: 'nonpartisan',
        opensOn: published.opensOn,
        closesOn: published.closesOn,
        closesTime: '12:00',
        ...(published.petitionDue === undefined ? {} : { petitionDue: published.petitionDue }),
      },
    ],
    quote,
  };
}
