// Alaska's municipal family part (D-950): the regular election of a general law city on the first
// Tuesday of October each year (AS 29.26.040), Ketchikan's regular election on its charter's day,
// and no contest for a home rule municipality whose charter date is not read.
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
/** The regular election of the City of Ketchikan (Charter § 10-1). */
export const AK_MUNI_KETCHIKAN = 'ak_muni_ketchikan';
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
const KETCHIKAN_CHARTER =
  'https://www.ketchikan.gov/media/CMO/Ketchikan%20CHARTER%20January%202025.pdf';

function citation(cite: string, sourceUrl: string, quote: string): Citation {
  return { citation: cite, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

const REGULAR_ELECTION = citation(
  'AS 29.26.040',
  TITLE_29,
  'The date of a regular election is the first Tuesday of October annually, unless a different date or interval of years is provided by ordinance.',
);

const KETCHIKAN_REGULAR_ELECTION = citation(
  'Ketchikan City Charter § 10-1',
  KETCHIKAN_CHARTER,
  'Such election shall be held on the first Tuesday in October every year.',
);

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
    case AK_MUNI_KETCHIKAN:
      return [regular(firstTuesdayOfOctober(year), KETCHIKAN_REGULAR_ELECTION)];
    default:
      return [];
  }
}

/** Alaska's municipal family: the regular city elections; no filing track and no run plan. */
export const akMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [AK_MUNI_REGULAR, AK_MUNI_KETCHIKAN, AK_MUNI_CHARTER],
  trackSets: [AK_MUNI_LOCAL],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: () => [],
  certificationDate: () => null,
  runPlan: () => null,
};
