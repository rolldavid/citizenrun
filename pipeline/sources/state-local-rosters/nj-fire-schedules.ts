// New Jersey fire district election-schedule classifier (February vs. November under N.J.S.A.
// 40A:14-72 and 40A:14-72.1).
//
// By statute, a New Jersey Board of Fire Commissioners holds its annual election either on the
// third Saturday in February (default, N.J.S.A. 40A:14-72(a), petition due 29 days prior under
// N.J.S.A. 40A:14-71(a)) OR at the November general election if the board moved the election by
// resolution (N.J.S.A. 40A:14-72.1, petition due 4:00 p.m. on the last Monday in July with the
// county clerk under N.J.S.A. 40A:14-71(b)).
//
// This module:
// 1. Lists fire districts whose November election schedule is proven by official notices or
//    November county general election canvass files.
// 2. Lists fire districts whose February election schedule is proven by official February county
//    results or February petition notices.
// 3. Extracts fire districts appearing on November county election results so future November
//    canvasses keep the November list current.
// 4. For any district whose election month is not yet proven, preserves the February default
//    alongside explicit guidance noting the district may vote in November under N.J.S.A. 40A:14-72
//    and linking the district's official page.
import {
  NJ_DISTRICT_FIRE,
  NJ_DISTRICT_FIRE_NOVEMBER,
  novemberFireElection,
  novemberFirePetitionDue,
} from '@citizenrun/rules/states/nj/special-districts';
import type { ContestTally } from '../state-results/types.ts';
import { normalizeNjFireDistrictName } from './nj-fire-districts.ts';
import type { NjFireDistrictSiteEntry } from './nj-fire-district-sites.ts';

export const NJ_FIRE_CHRON_2027_URL =
  'https://www.nj.gov/state/elections/assets/pdf/chrons/2027-chron-fire-election.pdf';

export type NjFireScheduleProof = {
  readonly unitKey: string;
  readonly board: string;
  readonly county: string;
  readonly schedule: typeof NJ_DISTRICT_FIRE | typeof NJ_DISTRICT_FIRE_NOVEMBER;
  readonly sourceUrl: string;
  readonly basis: string;
};

const ATLANTIC_NOV_2026_URL = 'https://results.enr.clarityelections.com/NJ/Atlantic/127487/';
const BURLINGTON_NOV_2026_URL =
  'https://www.burlingtoncountynj.gov/DocumentCenter/View/26254/2026-General-Election-Election-Summary-Report-PDF';
const CAMDEN_NOV_2026_URL =
  'https://www.camdencounty.com/wp-content/elections/general2026/2026_General_Election_Canvasser.pdf';
const GLOUCESTER_NOV_2026_URL = 'https://results.enr.clarityelections.com/NJ/Gloucester/127298/';
const HUNTERDON_NOV_2026_URL = 'https://www.co.hunterdon.nj.us/DocumentCenter/View/21201';
const MERCER_NOV_2026_URL = 'https://results.enr.clarityelections.com/NJ/Mercer/127554/';
const MONMOUTH_NOV_2026_URL = 'https://results.enr.clarityelections.com/NJ/Monmouth/127586/';
const OCEAN_NOV_2026_URL = 'https://results.enr.clarityelections.com/NJ/Ocean/127556/';

/** Fire districts proven to hold their annual commissioner election at the November general election. */
export const NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS: readonly NjFireScheduleProof[] = Object.freeze([
  // Atlantic County (1)
  {
    unitKey: 'census:250755',
    board: 'Weymouth Township Fire District No. 1',
    county: 'Atlantic County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: ATLANTIC_NOV_2026_URL,
    basis: 'Atlantic County official November 3, 2026 General Election results (Clarity ENR)',
  },
  // Burlington County (14)
  {
    unitKey: 'census:109189',
    board: 'Beverly Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152273',
    board: 'Bordentown Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:130924',
    board: 'Bordentown Fire District 2',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:190909',
    board: 'Chesterfield and Hamilton Townships Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:109187',
    board: 'Cinnaminson Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152267',
    board: 'Delanco Township Fire District',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152281',
    board: 'Delran Township Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152282',
    board: 'Eastampton Fire District',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:109184',
    board: 'Edgewater Park Township Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152268',
    board: 'Evesham Township Fire District No 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:130928',
    board: 'Florence Township Fire District',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:217025',
    board: 'Mount Holly Township Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:152274',
    board: 'Mount Laurel Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  {
    unitKey: 'census:130923',
    board: 'Riverside Township Fire District 1',
    county: 'Burlington County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: BURLINGTON_NOV_2026_URL,
    basis: 'Burlington County Clerk official November 3, 2026 General Election Summary Report',
  },
  // Camden County (5)
  {
    unitKey: 'census:152286',
    board: 'Berlin Township Fire District 1',
    county: 'Camden County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: CAMDEN_NOV_2026_URL,
    basis:
      'Camden County Board of Canvassers official November 3, 2026 general election canvasser PDF',
  },
  {
    unitKey: 'census:152293',
    board: 'Cherry Hill Township Fire District 13',
    county: 'Camden County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: CAMDEN_NOV_2026_URL,
    basis:
      'Camden County Board of Canvassers official November general election results (2024-2026)',
  },
  {
    unitKey: 'census:109192',
    board: 'Lindenwold Fire District 1',
    county: 'Camden County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: CAMDEN_NOV_2026_URL,
    basis:
      'Camden County Board of Canvassers official November 3, 2026 general election canvasser PDF',
  },
  {
    unitKey: 'census:109191',
    board: 'Pine Hill Borough Fire District 1',
    county: 'Camden County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: CAMDEN_NOV_2026_URL,
    basis:
      'Camden County Board of Canvassers official November 3, 2026 general election canvasser PDF',
  },
  {
    unitKey: 'census:192763',
    board: 'Winslow Township Fire District 1',
    county: 'Camden County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: CAMDEN_NOV_2026_URL,
    basis:
      'Camden County Board of Canvassers official November 3, 2026 general election canvasser PDF',
  },
  // Gloucester County (3)
  {
    unitKey: 'census:235786',
    board: 'Mantua Twp Fire Dist 1',
    county: 'Gloucester County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: GLOUCESTER_NOV_2026_URL,
    basis: 'Gloucester County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152343',
    board: 'Washington Township Fire District',
    county: 'Gloucester County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: GLOUCESTER_NOV_2026_URL,
    basis: 'Gloucester County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:192766',
    board: 'Westville Borough Fire District 1',
    county: 'Gloucester County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: GLOUCESTER_NOV_2026_URL,
    basis: 'Gloucester County official November 3, 2026 General Election results (Clarity ENR)',
  },
  // Hunterdon County (3)
  {
    unitKey: 'census:130961',
    board: 'East Amwell Township Fire District 1',
    county: 'Hunterdon County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: HUNTERDON_NOV_2026_URL,
    basis: 'Hunterdon County Clerk official November 3, 2026 General Election Summary PDF',
  },
  {
    unitKey: 'census:217023',
    board: 'Franklin Township Fire District 1',
    county: 'Hunterdon County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: HUNTERDON_NOV_2026_URL,
    basis: 'Hunterdon County Clerk official November 3, 2026 General Election Summary PDF',
  },
  {
    unitKey: 'census:152361',
    board: 'Lambertville Fire District 1',
    county: 'Hunterdon County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: HUNTERDON_NOV_2026_URL,
    basis: 'Hunterdon County Clerk official November 3, 2026 General Election Summary PDF',
  },
  // Mercer County (3)
  {
    unitKey: 'census:130964',
    board: 'Hopewell Borough Fire District 1',
    county: 'Mercer County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MERCER_NOV_2026_URL,
    basis: 'Mercer County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:109212',
    board: 'Hopewell Township Fire District 1',
    county: 'Mercer County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MERCER_NOV_2026_URL,
    basis: 'Mercer County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152372',
    board: 'Pennington Borough Fire District 1',
    county: 'Mercer County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MERCER_NOV_2026_URL,
    basis: 'Mercer County official November 3, 2026 General Election results (Clarity ENR)',
  },
  // Monmouth County (11)
  {
    unitKey: 'census:152407',
    board: 'Hazlet Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152418',
    board: 'Manalapan Township Fire District 2',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152419',
    board: 'Marlboro Township Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152409',
    board: 'Millstone Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:130971',
    board: 'Ocean Township Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152401',
    board: 'Ocean Township Fire District 2',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152406',
    board: 'Tinton Falls Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:109225',
    board: 'Tinton Falls Fire District 2',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152402',
    board: 'Wall Township Fire District 1',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:109224',
    board: 'Wall Township Fire District 2',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:130970',
    board: 'Wall Township Fire District 3',
    county: 'Monmouth County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: MONMOUTH_NOV_2026_URL,
    basis: 'Monmouth County official November 3, 2026 General Election results (Clarity ENR)',
  },
  // Ocean County (2)
  {
    unitKey: 'census:130989',
    board: 'Lakewood Township Fire District 1',
    county: 'Ocean County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: OCEAN_NOV_2026_URL,
    basis: 'Ocean County official November 3, 2026 General Election results (Clarity ENR)',
  },
  {
    unitKey: 'census:152449',
    board: 'Plumsted Township Fire District 1',
    county: 'Ocean County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl: OCEAN_NOV_2026_URL,
    basis: 'Ocean County official November 3, 2026 General Election results (Clarity ENR)',
  },
  // Somerset County (1)
  {
    unitKey: 'census:109243',
    board: 'Hillsborough Township Fire District',
    county: 'Somerset County',
    schedule: NJ_DISTRICT_FIRE_NOVEMBER,
    sourceUrl:
      'https://hillsboroughfiresafety.com/download/42/public-notices/4446/general-notice-of-election-2026.pdf',
    basis: 'Official 2026 General Notice of Election & Somerset County Clarity ENR (127569)',
  },
]);

/** Fire districts proven to hold their annual commissioner election on the third Saturday in February. */
export const NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS: readonly NjFireScheduleProof[] = Object.freeze([
  {
    unitKey: 'census:152383',
    board: 'Woodbridge Township Fire District 7',
    county: 'Middlesex County',
    schedule: NJ_DISTRICT_FIRE,
    sourceUrl:
      'https://www.fordsfire.org/content/notice/2026%20NOTICE_FEB%20ELECTION%20PETITION.pdf',
    basis: 'Official 2026 February Fire District Election Petition Notice',
  },
  {
    unitKey: 'census:109198',
    board: 'Dennis Township Fire District 1',
    county: 'Cape May County',
    schedule: NJ_DISTRICT_FIRE,
    sourceUrl: 'https://www.capemaycountyvotes.com/election-information/2026-election-results/',
    basis: 'Cape May County Clerk official February fire district election results',
  },
  {
    unitKey: 'census:152317',
    board: 'Lower Township Fire District 2',
    county: 'Cape May County',
    schedule: NJ_DISTRICT_FIRE,
    sourceUrl: 'https://www.capemaycountyvotes.com/election-information/2026-election-results/',
    basis: 'Cape May County Clerk official February fire district election results',
  },
]);

const PROVEN_NOVEMBER_BY_UNIT: ReadonlyMap<string, NjFireScheduleProof> = new Map(
  NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS.map((d) => [d.unitKey, d]),
);
const PROVEN_FEBRUARY_BY_UNIT: ReadonlyMap<string, NjFireScheduleProof> = new Map(
  NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS.map((d) => [d.unitKey, d]),
);

const FIRE_CONTEST_RE = /\b(?:board\s+of\s+)?fire\s+commissioners?\b|\bfire\s+dist(?:rict|\.)?\b/iu;
const FIRE_QUESTION_RE =
  /\b(?:public\s+question|ballot\s+question|referendum|budget|appropriation|capital\s+funds|losap|question\s*(?:#|no\.?)?\s*\d*)\b/iu;

function canonicalBoardKey(raw: string): string {
  return normalizeNjFireDistrictName(raw)
    .toLowerCase()
    .replace(/\bno\.\s*/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Extracts normalized fire district board names standing on a November general election county
 * result file (such as November 3, 2026). Ballot/budget questions are excluded so only fire
 * commissioner candidate contests classify a district onto the November schedule.
 */
export function extractNjNovemberFireDistrictsFromResults(
  tallies: readonly Pick<ContestTally, 'contestName' | 'candidates'>[],
  electionDate: string,
): readonly string[] {
  if (!/^\d{4}-11-\d{2}$/u.test(electionDate)) return [];
  const found = new Map<string, string>();
  for (const tally of tallies) {
    const name = tally.contestName.trim();
    if (!FIRE_CONTEST_RE.test(name) || FIRE_QUESTION_RE.test(name)) continue;
    const choices = tally.candidates.map((c) => c.name.trim().toUpperCase());
    if (choices.length > 0 && choices.every((c) => c === 'YES' || c === 'NO')) continue;
    const normalized = normalizeNjFireDistrictName(name);
    if (normalized === '') continue;
    const key = canonicalBoardKey(normalized);
    if (!found.has(key)) found.set(key, normalized);
  }
  return [...found.values()].sort();
}

export type NjFireScheduleStatus =
  'proven_november' | 'proven_february' | 'unverified_default_february';

export type NjFireScheduleResolution = {
  readonly unitKey: string;
  readonly board: string;
  readonly schedule: typeof NJ_DISTRICT_FIRE | typeof NJ_DISTRICT_FIRE_NOVEMBER;
  readonly trackSet: typeof NJ_DISTRICT_FIRE | typeof NJ_DISTRICT_FIRE_NOVEMBER;
  readonly status: NjFireScheduleStatus;
  readonly electionDate: string;
  readonly petitionDue: string;
  readonly officialPageUrl: string;
  readonly guidanceNote: string | null;
};

function thirdSaturdayInFebruary(year: number): string {
  const feb1 = new Date(Date.UTC(year, 1, 1));
  const offset = (6 - feb1.getUTCDay() + 7) % 7;
  const day = 1 + offset + 14;
  return `${String(year)}-02-${String(day).padStart(2, '0')}`;
}

function subtractDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`) - days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export const NJ_FIRE_UNVERIFIED_GUIDANCE_PREFIX =
  'This fire district may vote at the November general election instead of in February under N.J.S.A. 40A:14-72.';

/**
 * Resolves the annual election schedule, filing deadline, and candidate guidance for a New Jersey
 * fire district in `year` (default 2027). Districts proven in `NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS`
 * or observed in November county result files take the November rule; proven February districts
 * keep the February rule cleanly; unverified districts keep the February default with explicit
 * N.J.S.A. 40A:14-72 guidance linking the district's official page.
 */
export function resolveNjFireDistrictSchedule(input: {
  readonly unitKey: string;
  readonly board: string;
  readonly year?: number | undefined;
  readonly districtSiteUrl?: string | null | undefined;
  readonly novemberResultDistricts?: readonly string[] | undefined;
}): NjFireScheduleResolution {
  const year = input.year ?? 2027;
  const provenNov = PROVEN_NOVEMBER_BY_UNIT.get(input.unitKey);
  const novMatch =
    provenNov !== undefined ||
    (input.novemberResultDistricts !== undefined &&
      input.novemberResultDistricts.some(
        (d) => canonicalBoardKey(d) === canonicalBoardKey(input.board),
      ));

  if (novMatch) {
    return {
      unitKey: input.unitKey,
      board: input.board,
      schedule: NJ_DISTRICT_FIRE_NOVEMBER,
      trackSet: NJ_DISTRICT_FIRE_NOVEMBER,
      status: 'proven_november',
      electionDate: novemberFireElection(year),
      petitionDue: novemberFirePetitionDue(year),
      officialPageUrl: input.districtSiteUrl ?? provenNov?.sourceUrl ?? NJ_FIRE_CHRON_2027_URL,
      guidanceNote: null,
    };
  }

  const febElection = thirdSaturdayInFebruary(year);
  const febPetition = subtractDaysIso(febElection, 29);
  const provenFeb = PROVEN_FEBRUARY_BY_UNIT.get(input.unitKey);
  if (provenFeb !== undefined) {
    return {
      unitKey: input.unitKey,
      board: input.board,
      schedule: NJ_DISTRICT_FIRE,
      trackSet: NJ_DISTRICT_FIRE,
      status: 'proven_february',
      electionDate: febElection,
      petitionDue: febPetition,
      officialPageUrl: input.districtSiteUrl ?? provenFeb.sourceUrl,
      guidanceNote: null,
    };
  }

  const officialPageUrl = input.districtSiteUrl ?? NJ_FIRE_CHRON_2027_URL;
  return {
    unitKey: input.unitKey,
    board: input.board,
    schedule: NJ_DISTRICT_FIRE,
    trackSet: NJ_DISTRICT_FIRE,
    status: 'unverified_default_february',
    electionDate: febElection,
    petitionDue: febPetition,
    officialPageUrl,
    guidanceNote: `${NJ_FIRE_UNVERIFIED_GUIDANCE_PREFIX} Confirm the district's election month on its official page (${officialPageUrl}).`,
  };
}

/** Resolves schedules across a list of NJ fire district site entries (e.g. `data/nj-fire-district-sites.json`). */
export function resolveAllNjFireDistrictSchedules(
  sites: readonly Pick<NjFireDistrictSiteEntry, 'unitKey' | 'board' | 'url'>[],
  opts?: {
    readonly year?: number;
    readonly novemberResultDistricts?: readonly string[];
  },
): readonly NjFireScheduleResolution[] {
  return sites.map((site) =>
    resolveNjFireDistrictSchedule({
      unitKey: site.unitKey,
      board: site.board,
      year: opts?.year,
      districtSiteUrl: site.url,
      novemberResultDistricts: opts?.novemberResultDistricts,
    }),
  );
}
