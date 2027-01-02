import type { DirectoryReader } from './types.ts';
import {
  DEFAULT_NE_BUDGET_MAX_REPORTS,
  NE_BUDGET_MINUTES,
  readNeBudgetMinutes,
} from '../../../sources/audit-rosters/ne-budget-minutes.ts';
import {
  NE_DOR_ASSESSORS,
  readNeDorAssessors,
} from '../../../sources/state-local-rosters/ne-dor-assessors.ts';
import {
  NE_LONM_WEBSITES,
  readNeLonmWebsites,
} from '../../../sources/state-local-rosters/ne-lonm-websites.ts';
import {
  NE_JUDICIAL_JUDGES,
  readNeJudicialJudges,
} from '../../../sources/state-local-rosters/ne-judicial-judges.ts';
import {
  NE_DEMOCRATIC_COUNTY_CHAIRS,
  readStatePartyBatch19,
} from '../../../sources/state-local-rosters/state-party-batch19.ts';
import {
  NE_JUDICIAL_DISTRICT_CLERKS,
  readNeJudicialDistrictClerks,
} from '../../../sources/state-local-rosters/ne-judicial-district-clerks.ts';
import {
  NE_NECAA_COUNTY_ATTORNEYS,
  readNeNecaaCountyAttorneys,
} from '../../../sources/state-local-rosters/ne-necaa-county-attorneys.ts';
import {
  NE_NSA_SHERIFFS,
  readNeNsaSheriffs,
} from '../../../sources/state-local-rosters/ne-nsa-sheriffs.ts';
import {
  NE_KNOX_TOWNSHIPS,
  readNeKnoxTownships,
} from '../../../sources/state-local-rosters/ne-townships.ts';
import {
  NE_OMAHA_SCHOOLS_SOURCE,
  readNeOmahaSchools,
} from '../../../sources/state-local-rosters/ne-omaha-schools.ts';

export const READERS: readonly DirectoryReader[] = [
  [NE_DOR_ASSESSORS.key, readNeDorAssessors],
  [NE_NECAA_COUNTY_ATTORNEYS.key, readNeNecaaCountyAttorneys],
  [NE_NSA_SHERIFFS.key, readNeNsaSheriffs],
  [NE_LONM_WEBSITES.key, readNeLonmWebsites],
  [NE_JUDICIAL_DISTRICT_CLERKS.key, readNeJudicialDistrictClerks],
  [NE_JUDICIAL_JUDGES.key, readNeJudicialJudges],
  [
    NE_DEMOCRATIC_COUNTY_CHAIRS.key,
    (ctx) => readStatePartyBatch19(ctx, 'ne-democratic-county-chairs'),
  ],
  [
    NE_BUDGET_MINUTES.key,
    (ctx) =>
      readNeBudgetMinutes(ctx, {
        multiYearFireFallback: true,
        maxReports: DEFAULT_NE_BUDGET_MAX_REPORTS,
      }),
  ],
  [NE_KNOX_TOWNSHIPS.key, (ctx) => readNeKnoxTownships(ctx)],
  [NE_OMAHA_SCHOOLS_SOURCE.key, (ctx) => readNeOmahaSchools(ctx)],
];

export const GATED_READERS: readonly string[] = [NE_DEMOCRATIC_COUNTY_CHAIRS.key];
