import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { NY_DOS_HANDBOOK, readNewYorkHandbook } from '../../../sources/state-local-rosters/ny.ts';
import {
  NY_LOCALITY_WEBSITES,
  readNewYorkLocalityWebsites,
} from '../../../sources/state-local-rosters/ny-websites.ts';
import { NYC_COUNCIL, readNycCouncil } from '../../../sources/state-local-rosters/nyc-council.ts';
import {
  NYC_POLICYMAKERS,
  readNycPolicymakers,
} from '../../../sources/state-local-rosters/ny-nyc-policymakers.ts';
import {
  NY_PUBLIC_AUTHORITIES_WEBSITES,
  readNyAuthoritiesWebsites,
} from '../../../sources/state-local-rosters/ny-authorities-websites.ts';
import {
  NY_ONEIDA_REPUBLICAN_COMMITTEE,
  readEvPartyBatch23,
  NY_CATTARAUGUS_REPUBLICAN_COMMITTEE,
  NY_PUTNAM_COUNTY_COMMITTEE,
} from '../../../sources/state-local-rosters/ev-party-batch23.ts';
import {
  NY_ROCKLAND_COUNTY_COMMITTEE,
  readNyRocklandEvCountyCommittee,
  NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE,
  readNyWestchesterEvCountyCommittee,
} from '../../../sources/state-local-rosters/ev-party-batch20.ts';
import { NY_BATCH23_READERS } from '../../../sources/state-local-rosters/ny-officials-batch23.ts';
import {
  NY_MONROE_LEGISLATURE,
  readMonroeLegislature,
} from '../../../sources/state-local-rosters/ny-monroe-legislature.ts';
import {
  NY_NYSSA_SHERIFFS,
  readNyNyssaSheriffs,
} from '../../../sources/state-local-rosters/ny-nyssa-sheriffs.ts';
import {
  NY_MONROE_TOWNS,
  readNyMonroeTowns,
} from '../../../sources/state-local-rosters/plains-greatlakes-townships.ts';
import {
  NY_DEMOCRATIC_STATE_COMMITTEE,
  readStatePartyBatch19,
  NY_DEMOCRATIC_COUNTY_CHAIRS,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  NY_ERIE_LEGISLATURE,
  readNyErieLegislature,
} from '../../../sources/state-local-rosters/ny-erie-legislature.ts';
import {
  NY_DAASNY_DISTRICT_ATTORNEYS,
  readNyDaasnyDistrictAttorneys,
} from '../../../sources/state-local-rosters/ny-daasny-district-attorneys.ts';
import {
  NY_ERIE_SCHOOLS,
  readNyErieSchools,
} from '../../../sources/state-local-rosters/ny-erie-schools.ts';
import {
  NY_SYRACUSE_SCHOOL_BOARD,
  readNySyracuseSchoolBoard,
} from '../../../sources/state-local-rosters/ny-syracuse-school-board.ts';
import {
  NY_STATE_LIBRARY_DISTRICTS,
  readNyStateLibraryDistricts,
} from '../../../sources/ny-libraries.ts';
import {
  NY_FIRE_DISTRICT_WINNERS_2026,
  readNyFireDistrictWinners2026,
} from '../../../sources/state-local-rosters/ny-fire-district-winners.ts';
import {
  NY_TAGHKANIC_ROSTER,
  readNyTaghkanicRoster,
} from '../../../sources/state-local-rosters/ny-taghkanic.ts';
import {
  NYC_EDUCATION_COUNCILS,
  readNycEducationCouncils,
} from '../../../sources/state-local-rosters/nyc-education-councils.ts';
import { NY_TOWN_HIGHWAYS, readNyTownHighways } from '../../../sources/ny-town-highways.ts';
import {
  NY_LWV_EAST_NASSAU,
  readNyLwvEastNassau,
} from '../../../sources/state-local-rosters/small-public-rosters.ts';
import {
  NY_OSC_LOCAL_OFFICIALS,
  readNyOscLocalOfficials,
} from '../../../sources/audit-rosters/ny-osc-local-officials.ts';
import {
  NY_BOCES_SCHOOL_BOARDS,
  readNyBocesSchoolBoards,
} from '../../../sources/state-local-rosters/ny-boces-school-boards.ts';
import {
  NY_LONG_ISLAND_DISTRICTS,
  readNyLongIslandDistricts,
} from '../../../sources/state-local-rosters/ny-long-island-districts.ts';
import {
  LIBRARY_DISTRICT_BOARDS,
  loadLibraryDistrictTargets,
  readLibraryDistrictBoards,
} from '../../../sources/state-local-rosters/library-districts.ts';
import {
  NY_SCHOOL_DISTRICT_GUIDES,
  loadNySchoolDistrictGuideTargets,
  readNySchoolDistrictGuides,
} from '../../../sources/state-local-rosters/ny-district-guides.ts';
import {
  NY_NJ_PARTY_DISTRICTS,
  readNyNjPartyDistricts,
} from '../../../sources/state-local-rosters/party-districts.ts';
import {
  NY_UNCONTESTED_PARTY_POSITIONS,
  readNyUncontestedPartyPositions,
} from '../../../sources/state-local-rosters/ny-uncontested.ts';
export {
  NY_BLOCKED_STATE_CODE_CONTROLS,
  NY_CONFIRMED_TAX_WATCHES,
  NY_COUNTY_FIPS,
  NY_TBGF_URLS,
  classifyNyTaxFamily,
  crosswalkNyTaxTable,
  diffNyTaxTableEditions,
  normalizeNyTaxDistrictKey,
  parseNySpecialDistrictTaxCsv,
  resolveNyCountyFips,
} from '../../../sources/ny-tax-crosswalk.ts';
export {
  parseNyLibraryAnnualReport,
  reconcileNyLibraryAnnualReports,
} from '../../../sources/ny-library-annual-reports.ts';

export const READERS: readonly DirectoryReader[] = [
  [NY_DOS_HANDBOOK.key, (ctx) => readNewYorkHandbook(ctx)],
  [NY_LOCALITY_WEBSITES.key, (ctx) => readNewYorkLocalityWebsites(ctx)],
  [NY_PUBLIC_AUTHORITIES_WEBSITES.key, readNyAuthoritiesWebsites],
  [NYC_COUNCIL.key, readNycCouncil],
  [NYC_POLICYMAKERS.key, readNycPolicymakers],
  [NY_DAASNY_DISTRICT_ATTORNEYS.key, readNyDaasnyDistrictAttorneys],
  [NY_MONROE_LEGISLATURE.key, readMonroeLegislature],
  [NY_MONROE_TOWNS.key, readNyMonroeTowns],
  [NY_NYSSA_SHERIFFS.key, readNyNyssaSheriffs],
  [NY_ERIE_LEGISLATURE.key, readNyErieLegislature],
  [NY_ERIE_SCHOOLS.key, (ctx) => readNyErieSchools(ctx)],
  [NY_SYRACUSE_SCHOOL_BOARD.key, readNySyracuseSchoolBoard],
  [NY_STATE_LIBRARY_DISTRICTS.key, (ctx) => readNyStateLibraryDistricts(ctx)],
  [NY_FIRE_DISTRICT_WINNERS_2026.key, (ctx) => readNyFireDistrictWinners2026(ctx)],
  [NY_TAGHKANIC_ROSTER.key, (ctx) => readNyTaghkanicRoster(ctx)],
  [NYC_EDUCATION_COUNCILS.key, (ctx) => readNycEducationCouncils(ctx)],
  [
    NY_DEMOCRATIC_STATE_COMMITTEE.key,
    (ctx) => readStatePartyBatch19(ctx, 'ny-democratic-state-committee'),
  ],
  [
    NY_DEMOCRATIC_COUNTY_CHAIRS.key,
    (ctx) => readStatePartyBatch19(ctx, 'ny-democratic-county-chairs'),
  ],
  [NY_ROCKLAND_COUNTY_COMMITTEE.key, (ctx) => readNyRocklandEvCountyCommittee(ctx)],
  [
    NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE.key,
    (ctx) => readNyWestchesterEvCountyCommittee(ctx),
  ],
  ...NY_BATCH23_READERS,
  [
    NY_ONEIDA_REPUBLICAN_COMMITTEE.key,
    (ctx) => readEvPartyBatch23(ctx, 'ny-oneida-republican-committee'),
  ],
  [
    NY_CATTARAUGUS_REPUBLICAN_COMMITTEE.key,
    (ctx) => readEvPartyBatch23(ctx, 'ny-cattaraugus-republican-committee'),
  ],
  [NY_PUTNAM_COUNTY_COMMITTEE.key, (ctx) => readEvPartyBatch23(ctx, 'ny-putnam-county-committee')],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'NY')],
  [NY_OSC_LOCAL_OFFICIALS.key, (ctx) => readNyOscLocalOfficials(ctx)],
  [NY_BOCES_SCHOOL_BOARDS.key, (ctx) => readNyBocesSchoolBoards(ctx)],
  [NY_LONG_ISLAND_DISTRICTS.key, (ctx) => readNyLongIslandDistricts(ctx)],
  ...countyLocalDirectoryReaders('NY'),
  [NY_TOWN_HIGHWAYS.key, (ctx) => readNyTownHighways(ctx)],
  [
    LIBRARY_DISTRICT_BOARDS.key,
    (ctx) => readLibraryDistrictBoards(ctx, 'NY', loadLibraryDistrictTargets('NY')),
  ],
  [
    NY_SCHOOL_DISTRICT_GUIDES.key,
    (ctx) => readNySchoolDistrictGuides(ctx, loadNySchoolDistrictGuideTargets()),
  ],
  [NY_NJ_PARTY_DISTRICTS.key, (ctx) => readNyNjPartyDistricts(ctx, 'NY')],
  [NY_UNCONTESTED_PARTY_POSITIONS.key, (ctx) => readNyUncontestedPartyPositions(ctx)],
  [NY_LWV_EAST_NASSAU.key, (ctx) => readNyLwvEastNassau(ctx)],
];

export const GATED_READERS: readonly string[] = [
  NYC_COUNCIL.key,
  NY_DEMOCRATIC_STATE_COMMITTEE.key,
  NY_DEMOCRATIC_COUNTY_CHAIRS.key,
  NY_ROCKLAND_COUNTY_COMMITTEE.key,
  NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE.key,
  NY_ONEIDA_REPUBLICAN_COMMITTEE.key,
  NY_CATTARAUGUS_REPUBLICAN_COMMITTEE.key,
  NY_PUTNAM_COUNTY_COMMITTEE.key,
];
