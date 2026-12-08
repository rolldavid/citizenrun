// The Missouri Secretary of State's published election calendars the counties family's fixtures
// reproduce, each downloaded once and hashed (PIPE-rules-fixtures rule 1).
import type { RulesFixture } from '../../../types.ts';

export type FixtureSource = RulesFixture['source'];

export const CALENDAR_2022: FixtureSource = {
  title: 'Missouri Secretary of State, 2022 Missouri Election Calendar',
  url: 'https://www.sos.mo.gov/elections/calendar/2022cal',
  retrievedOn: '2026-12-07',
  sha256: 'a4d0b9d8e172503af5798d3030702db12be6bba757bde98f458ae4fbd0b4f2eb',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Missouri Secretary of State, 2024 Missouri Election Calendar',
  url: 'https://www.sos.mo.gov/elections/calendar/2024cal',
  retrievedOn: '2026-12-07',
  sha256: '4121eb5ae6807096727f8998e72bf6131f6d1380b458c72f31cde6b37b3d19ba',
};

export const CALENDAR_2026: FixtureSource = {
  title: 'Missouri Secretary of State, 2026 Missouri Election Calendar',
  url: 'https://www.sos.mo.gov/elections/calendar/2026cal',
  retrievedOn: '2026-12-07',
  sha256: 'd0009d2ad42a0cba0ec1a0191576ed37308585ae8d379d26f0761fe84a63b7ba',
};

/** The calendar's sentences on independent candidates' petitions, for the given date. */
export function independentQuote(date: string): string {
  return `The final date for new party and independent candidates to submit their petitions to the Secretary of State is 5:00 p.m., ${date}. Independent candidates for county offices and those wishing to form a new party within a county must submit their petition to the local election authority (county clerk or election board) by 5:00 p.m., ${date}.`;
}
