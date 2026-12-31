import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { ndTownships, readNdTownships } from '../../../sources/state-local-rosters/nd-townships.ts';
import {
  ND_COURTS_OFFICERS,
  readNorthDakotaCourtOfficers,
} from '../../../sources/state-local-rosters/nd-courts.ts';
import {
  ND_CITY_WEBSITES,
  readNorthDakotaCityWebsites,
} from '../../../sources/state-local-rosters/nd-websites.ts';
import {
  ND_COUNTY_AUDITORS,
  readNdCountyAuditors,
} from '../../../sources/state-local-rosters/nd-auditors.ts';
import { ND_JUDGES, readNdJudges } from '../../../sources/state-local-rosters/nd-judges.ts';
import { ND_BATCH23_READERS } from '../../../sources/state-local-rosters/nd-townships-batch23.ts';
import {
  ND_BARNES_TOWNSHIPS,
  readNdBarnesTownships,
} from '../../../sources/state-local-rosters/plains-greatlakes-townships.ts';
import {
  ND_REPUBLICAN_EXECUTIVE_COMMITTEE,
  readStatePartyBatch19,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  ND_NDACO_COMMISSIONERS,
  readNdNdacoCommissioners,
} from '../../../sources/state-local-rosters/nd-ndaco-commissioners.ts';
import {
  ND_NDACO_COUNTY_WEBSITES,
  readNdNdacoCountyWebsites,
} from '../../../sources/state-local-rosters/nd-ndaco-county-websites.ts';
import {
  ND_NEWSPAPER_NOTICES,
  readNdNewspaperNotices,
} from '../../../sources/state-local-rosters/nd-newspaper-notices.ts';
import {
  ND_DPI_SCHOOL_PRESIDENTS,
  readNdDpiSchoolPresidents,
} from '../../../sources/state-local-rosters/nd-dpi-school-presidents.ts';

export const READERS: readonly DirectoryReader[] = [
  ...ndTownships.map((s): DirectoryReader => [s.key, (ctx) => readNdTownships(ctx, s)]),
  [ND_BARNES_TOWNSHIPS.key, readNdBarnesTownships],
  [ND_CITY_WEBSITES.key, (ctx) => readNorthDakotaCityWebsites(ctx)],
  [ND_COURTS_OFFICERS.key, (ctx) => readNorthDakotaCourtOfficers(ctx)],
  [ND_JUDGES.key, readNdJudges],
  [ND_COUNTY_AUDITORS.key, (ctx) => readNdCountyAuditors(ctx)],
  [ND_NDACO_COMMISSIONERS.key, readNdNdacoCommissioners],
  [ND_NDACO_COUNTY_WEBSITES.key, readNdNdacoCountyWebsites],
  [ND_DPI_SCHOOL_PRESIDENTS.key, readNdDpiSchoolPresidents],
  [
    ND_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
    (ctx) => readStatePartyBatch19(ctx, 'nd-republican-executive-committee'),
  ],
  ...ND_BATCH23_READERS,
  ...countyLocalDirectoryReaders('ND'),
  civicPatchVerifiedReader('ND'),
  [ND_NEWSPAPER_NOTICES.key, (ctx) => readNdNewspaperNotices(ctx)],
];

export const GATED_READERS: readonly string[] = [
  ...ndTownships.map((s) => s.key),
  ND_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
];
