// The Division of Elections' calendars and pages that the special-districts family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1), and the builder of a
// district office's qualifying case on the general election.
import type { RulesFixture } from '../../../types.ts';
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

/** The days a calendar publishes for the special district qualifying period of a year. */
export type PublishedPeriod = {
  readonly general: string;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly petitionDue: string;
};

/**
 * The nonpartisan and write-in cases of one district office on the general election, each with the
 * period's days and its noon close; the petition in lieu of the fee is due for the first only.
 */
export function qualifyingCase(
  id: string,
  office: FixtureOffice,
  published: PublishedPeriod,
  quote: string,
): FixtureCase {
  const period = {
    opensOn: published.opensOn,
    closesOn: published.closesOn,
    closesTime: '12:00',
  } as const;
  return {
    id,
    office,
    contest: { date: published.general, kind: 'general', party: null },
    expect: [
      { track: 'nonpartisan', ...period, petitionDue: published.petitionDue },
      { track: 'write_in', ...period, petitionDue: null },
    ],
    quote,
  };
}
