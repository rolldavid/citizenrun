// Alaska's municipal family part (D-950): the regular election of a general law city on the first
// Tuesday of October each year (AS 29.26.040), the regular elections of the home rule
// municipalities whose dates this part reads (Juneau by its charter, Anchorage by its clerk's
// published dates), and no contest for a home rule municipality whose charter date is not read.
//
// AS 29.26.040 does not bind a home rule municipality (AS 29.10.200 does not list it), so a home
// rule city's offices are on a schedule of its own or on `ak_muni_charter`, which has no contest
// (D-330). A city's candidates file as its own ordinance provides (AS 29.26.020): the code fixes no
// filing day, so the one track set returns no track and the deadlines read "not known yet". A runoff
// is held within three weeks after certification (AS 29.26.060(c)), a day no section fixes, so no
// runoff contest is returned; the governing body certifies at its first meeting to canvass
// (AS 29.26.070(c)), which has no computable date (D-322).
import type { StateRulesPart } from '../../compose.ts';
import { TUESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef } from '../../types.ts';

/** The regular election of a general law (first or second class) city. */
export const AK_MUNI_REGULAR = 'ak_muni_regular';
/** The regular election of the City and Borough of Juneau (Charter § 6.1). */
export const AK_MUNI_JUNEAU = 'ak_muni_juneau';
/** The regular elections of the Municipality of Anchorage, as its clerk publishes them. */
export const AK_MUNI_ANCHORAGE = 'ak_muni_anchorage';
/** A home rule municipality whose charter sets the date and was not read: no contest (D-330). */
export const AK_MUNI_CHARTER = 'ak_muni_charter';
/** Nomination as each municipality's ordinance provides (AS 29.26.020): no track the code fixes. */
export const AK_MUNI_LOCAL = 'ak_muni_local';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2024-01-01';

const TITLE_29 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=29.26.010&secEnd=29.26.350';
const JUNEAU_MEMO =
  'https://juneau.org/wp-content/uploads/2025/03/2025-03-17-Finalized-Timeframe-Memo-to-Assembly-for-October-7-2025-Regular-Election-Final.pdf';
const ANCHORAGE_RESULTS =
  'https://www.muni.org/departments/municipal_clerk/elections/election_results_and_data.php';
const ANCHORAGE_ABOUT =
  'https://www.muni.org/departments/municipal_clerk/elections/about_moa_elections.php';

function citation(cite: string, sourceUrl: string, quote: string): Citation {
  return { citation: cite, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

const REGULAR_ELECTION = citation(
  'AS 29.26.040',
  TITLE_29,
  'The date of a regular election is the first Tuesday of October annually, unless a different date or interval of years is provided by ordinance.',
);

const JUNEAU_REGULAR_ELECTION = citation(
  'CBJ Charter § 6.1',
  JUNEAU_MEMO,
  'A regular election shall be held annually on the first Tuesday in October, or such other date as the assembly may provide by ordinance.',
);

/**
 * Anchorage's regular elections as the Municipal Clerk publishes them. The charter section that
 * sets the day was not readable (its code host refused both reading methods), so no rule is
 * computed: a year with no published date has no contest.
 */
const ANCHORAGE_DATES: Readonly<Record<number, { date: IsoDate; citation: Citation }>> = {
  2024: {
    date: '2024-04-02',
    citation: citation(
      'Municipality of Anchorage, Election Results',
      ANCHORAGE_RESULTS,
      'April 2, 2024',
    ),
  },
  2025: {
    date: '2025-04-01',
    citation: citation(
      'Municipality of Anchorage, Election Results',
      ANCHORAGE_RESULTS,
      'April 1, 2025',
    ),
  },
  2026: {
    date: '2026-04-07',
    citation: citation(
      'Municipality of Anchorage, Election Results',
      ANCHORAGE_RESULTS,
      'April 7, 2026 Regular Municipal Election',
    ),
  },
  2027: {
    date: '2027-04-06',
    citation: citation(
      'Municipality of Anchorage, About MOA Elections',
      ANCHORAGE_ABOUT,
      'The next Regular Municipal Election is on Tuesday, April 6, 2027.',
    ),
  },
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ak municipal: no rules for ${String(year)}`);
  }
}

function regular(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

/** The first Tuesday of October. */
function firstTuesdayOfOctober(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 10, TUESDAY, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case AK_MUNI_REGULAR:
      return [regular(firstTuesdayOfOctober(year), REGULAR_ELECTION)];
    case AK_MUNI_JUNEAU:
      return [regular(firstTuesdayOfOctober(year), JUNEAU_REGULAR_ELECTION)];
    case AK_MUNI_ANCHORAGE: {
      const published = ANCHORAGE_DATES[year];
      return published === undefined ? [] : [regular(published.date, published.citation)];
    }
    default:
      return [];
  }
}

/** Alaska's municipal family: the regular city elections; no filing track and no run plan. */
export const akMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [AK_MUNI_REGULAR, AK_MUNI_JUNEAU, AK_MUNI_ANCHORAGE, AK_MUNI_CHARTER],
  trackSets: [AK_MUNI_LOCAL],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
