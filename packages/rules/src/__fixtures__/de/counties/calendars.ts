// The Department of Elections' election calendars the counties family's fixtures reproduce, each
// downloaded once and hashed (PIPE-rules-fixtures rule 1), and the cases every calendar gives an
// office: its party primaries and general election, the notice of candidacy for the primary, and
// the unaffiliated and write-in filings for the general election.
import type { ContestRef, RulesFixture } from '../../../types.ts';
import type { FixtureOffice } from './offices.ts';

export type FixtureSource = RulesFixture['source'];
type FixtureContest = RulesFixture['contests'][number];
type FixtureCase = RulesFixture['cases'][number];
type TrackExpect = FixtureCase['expect'][number];

export const CALENDAR_2022: FixtureSource = {
  title: 'Delaware Department of Elections, 2022 State of Delaware Election Calendar',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2022ElectionCalendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '071253fa9b725d6044de0e024a998382173c0243b89027a249a930a28effac11',
};

export const CALENDAR_2024: FixtureSource = {
  title: 'Delaware Department of Elections, 2024 State of Delaware Election Calendar',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2024ElectionCalendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '1fcff1a2bdf93fe18e794b4ad60da2d4692e165e99c38f7fe4482ff7801ac115',
};

export const CALENDAR_2026: FixtureSource = {
  title:
    'Delaware Department of Elections, 2026 State of Delaware Election Calendar (Ver. 12/11/2025)',
  url: 'https://elections.delaware.gov/public/calendar/pdfs/2026ElectionCalendar.pdf',
  retrievedOn: '2026-12-15',
  sha256: '52ce2d3a1d551830d929d9354f4be55d576ae6ed110e14dde560b3f4b8071775',
};

/** One calendar year's published dates and the calendar's own words for them. */
export type CalendarYear = {
  readonly year: number;
  readonly primary: string;
  readonly general: string;
  readonly days: string;
  readonly notice: TrackExpect;
  readonly noticeQuote: string;
  readonly unaffiliated: TrackExpect;
  readonly writeIn: TrackExpect;
  readonly generalQuote: string;
};

/** The two major parties' primaries of the day and the general election. */
function electedYear(primary: string, general: string): readonly ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: 'democratic' },
    { date: primary, kind: 'primary', party: 'republican' },
    { date: general, kind: 'general', party: null },
  ];
}

/** The contests and cases of `offices` in one calendar year. */
export function calendarFixture(
  source: FixtureSource,
  calendar: CalendarYear,
  offices: readonly FixtureOffice[],
): RulesFixture {
  const { year } = calendar;
  const contests = offices.map(
    (office): FixtureContest => ({
      id: `de-${String(year)}-contests-${office.templateKey}`,
      office,
      year,
      expect: electedYear(calendar.primary, calendar.general),
      quote: calendar.days,
    }),
  );
  const cases = offices.flatMap((office): FixtureCase[] => [
    {
      id: `de-${String(year)}-primary-${office.templateKey}`,
      office,
      contest: { date: calendar.primary, kind: 'primary', party: 'democratic' },
      expect: [calendar.notice],
      quote: calendar.noticeQuote,
    },
    {
      id: `de-${String(year)}-general-${office.templateKey}`,
      office,
      contest: { date: calendar.general, kind: 'general', party: null },
      expect: [calendar.unaffiliated, calendar.writeIn],
      quote: calendar.generalQuote,
    },
  ]);
  return { state: 'DE', source, contests, cases };
}
