// Maryland's special districts (D-950): the election dates of the two district boards the
// special-district fragment elects. Both are Montgomery County special taxing districts whose
// chapters of the county code have them run their own elections: the Friendship Heights Village
// Council, seven members elected on the second Monday in May of every odd year (§ 66-4), and the
// Drummond Citizens' Committee, three members elected on the first Monday in May of every year
// (§ 65-5). Each election decides the office: one `general` contest with no party. The fragment's
// other kinds are elected by landowners or appointed and name no schedule.
//
// Filing: Friendship Heights' by-laws ask for a nomination petition "at least five weeks prior to
// the election", and the village sets the day in its notice of the election (an earlier day than
// that bound in 2025), and no text read states how Drummond's candidates come forward; so the track
// set gives no track and the day reaches the data through the villages' notices (D-330).
import { MONDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef, TrackKind, TrackOut } from '../../types.ts';

/** The Friendship Heights Village Council's election (Montgomery County Code § 66-4). */
export const MD_DISTRICT_FRIENDSHIP_HEIGHTS = 'md_district_friendship_heights';
/** The Drummond Citizens' Committee's election (Montgomery County Code § 65-5). */
export const MD_DISTRICT_DRUMMOND = 'md_district_drummond';
/** The two villages' candidacies, which neither chapter fixes a day for. */
export const MD_DISTRICT_SPECIAL_TAX_AREA = 'md_district_special_tax_area';

const FRIENDSHIP_HEIGHTS_CODE =
  'https://friendshipheightsmd.gov/wp-content/uploads/2026/04/montgomerycounty-md-1.pdf';
const DRUMMOND_CODE = 'https://drummondmd.gov/wp-content/uploads/2024/10/montgomerycounty-md-1.pdf';

/**
 * § 66-4's history ends with 1994 ch. 81, whose effective day the village's copy does not give, so
 * the cited text applies to elections from 1995 (D-330).
 */
const FRIENDSHIP_HEIGHTS_FROM: IsoDate = '1995-01-01';
/** § 65-5 is unchanged since 1916 ch. 22, § 4; its first election was in 1917. */
const DRUMMOND_FROM: IsoDate = '1917-01-01';

const FRIENDSHIP_HEIGHTS_DATE: Citation = {
  citation: 'Montgomery County Code § 66-4(a)',
  sourceUrl: FRIENDSHIP_HEIGHTS_CODE,
  quote:
    'On the second Monday in May in the year 1923, and on the same date in every second year thereafter, an election shall be held in the village for the election of seven (7) members',
  validFrom: FRIENDSHIP_HEIGHTS_FROM,
  validTo: null,
};
const DRUMMOND_DATE: Citation = {
  citation: 'Montgomery County Code § 65-5',
  sourceUrl: DRUMMOND_CODE,
  quote:
    'On the first Monday in May in the year 1917 and on the same day in each year thereafter, an election shall be held in the said Village of Drummond for the election of three (3) committeemen',
  validFrom: DRUMMOND_FROM,
  validTo: null,
};

function contest(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

/** The second Monday in May of every odd year (1923 and every second year after). */
function friendshipHeights(year: number): readonly ContestOut[] {
  const date = nthWeekdayOfMonth(year, 5, MONDAY, 2);
  if ((year - 1923) % 2 !== 0 || date < FRIENDSHIP_HEIGHTS_FROM) {
    return [];
  }
  return [contest(date, FRIENDSHIP_HEIGHTS_DATE)];
}

/** The first Monday in May of every year (1917 and each year after). */
function drummond(year: number): readonly ContestOut[] {
  const date = nthWeekdayOfMonth(year, 5, MONDAY, 1);
  return date < DRUMMOND_FROM ? [] : [contest(date, DRUMMOND_DATE)];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MD_DISTRICT_FRIENDSHIP_HEIGHTS:
      return friendshipHeights(year);
    case MD_DISTRICT_DRUMMOND:
      return drummond(year);
    default:
      throw new RangeError(`md special districts: unknown schedule ${office.schedule}`);
  }
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet === MD_DISTRICT_SPECIAL_TAX_AREA) {
    // No cited day closes the candidacy (the header above): no track, never a guessed one.
    return [];
  }
  throw new RangeError(`md special districts: unknown track set ${office.trackSet}`);
}

/**
 * No office type of this family files papers on a cited day in Maryland, so no run plan is given
 * and every type falls to the generic template.
 */
const runPlan: (officeTypeId: string, track: TrackKind | null, on: IsoDate) => null = () => null;

export const mdSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MD_DISTRICT_FRIENDSHIP_HEIGHTS, MD_DISTRICT_DRUMMOND],
  trackSets: [MD_DISTRICT_SPECIAL_TAX_AREA],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  // §§ 66-4(c) and 65-5 send the returns to the county council and give no day: D-322.
  certificationDate: () => null,
  runPlan,
};
