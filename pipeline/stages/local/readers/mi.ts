import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { MI_SOS, readMichiganSos } from '../../../sources/state-local-rosters/mi.ts';
import {
  MI_CALHOUN_PRECINCT_DELEGATES,
  readMiCalhounPrecinctDelegates,
} from '../../../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  MI_BAY_DEMOCRATIC_DELEGATES,
  readMiBayDemocraticDelegates,
  MI_BAY_REPUBLICAN_DELEGATES,
  readMiBayRepublicanDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch17.ts';
import {
  MI_MACOMB_DEMOCRATIC_DELEGATES,
  readMiMacombDemocraticDelegates,
  MI_MACOMB_REPUBLICAN_DELEGATES,
  readMiMacombRepublicanDelegates,
  MI_OTTAWA_DEMOCRATIC_DELEGATES,
  readMiOttawaDemocraticDelegates,
  MI_OTTAWA_REPUBLICAN_DELEGATES,
  readMiOttawaRepublicanDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch16.ts';
import {
  MI_OAKLAND_DEMOCRATIC_DELEGATES,
  readMiOaklandDemocraticDelegates,
  MI_OAKLAND_REPUBLICAN_DELEGATES,
  readMiOaklandRepublicanDelegates,
  MI_LIVINGSTON_DEMOCRATIC_DELEGATES,
  readMiLivingstonDemocraticDelegates,
  MI_LIVINGSTON_REPUBLICAN_DELEGATES,
  readMiLivingstonRepublicanDelegates,
  MI_SAGINAW_DEMOCRATIC_DELEGATES,
  readMiSaginawDemocraticDelegates,
  MI_SAGINAW_REPUBLICAN_DELEGATES,
  readMiSaginawRepublicanDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch14.ts';
import {
  MI_MACDC_DRAIN_COMMISSIONERS,
  readMiMacdcDrainCommissioners,
} from '../../../sources/state-local-rosters/mi-macdc-drain-commissioners.ts';
import { MI_BATCH23_READERS } from '../../../sources/state-local-rosters/wi-mi-il-officials-batch23.ts';
import {
  MI_PAAM_PROSECUTORS,
  readMiPaamProsecutors,
} from '../../../sources/state-local-rosters/mi-paam-prosecutors.ts';
import {
  MI_MACOMB_SCHOOL_BOARDS,
  readMiMacombSchoolBoards,
  MI_MACOMB_TOWNSHIPS,
  readMiMacombTownships,
  MI_LIVINGSTON_TOWNSHIPS,
  readMiLivingstonTownships,
} from '../../../sources/state-local-rosters/mi-county-bulk-rosters.ts';
import { MI_TOWNSHIP_REBUILD_READERS } from '../../../sources/state-local-rosters/mi-county-township-rebuild.ts';
import {
  MI_WAYNE_DEMOCRATIC_DELEGATES,
  readMiWayneDemocraticDelegates,
  MI_WAYNE_REPUBLICAN_DELEGATES,
  readMiWayneRepublicanDelegates,
  MI_ST_CLAIR_DEMOCRATIC_DELEGATES,
  readMiStClairDemocraticDelegates,
  MI_ST_CLAIR_REPUBLICAN_DELEGATES,
  readMiStClairRepublicanDelegates,
  MI_MONTCALM_DEMOCRATIC_DELEGATES,
  readMiMontcalmDemocraticDelegates,
  MI_MONTCALM_REPUBLICAN_DELEGATES,
  readMiMontcalmRepublicanDelegates,
  MI_JACKSON_DEMOCRATIC_DELEGATES,
  readMiJacksonDemocraticDelegates,
  MI_JACKSON_REPUBLICAN_DELEGATES,
  readMiJacksonRepublicanDelegates,
  MI_MUSKEGON_DEMOCRATIC_DELEGATES,
  readMiMuskegonDemocraticDelegates,
  MI_MUSKEGON_REPUBLICAN_DELEGATES,
  readMiMuskegonRepublicanDelegates,
  MI_LENAWEE_DEMOCRATIC_DELEGATES,
  readMiLenaweeDemocraticDelegates,
  MI_LENAWEE_REPUBLICAN_DELEGATES,
  readMiLenaweeRepublicanDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch15.ts';
import {
  MI_KENT_PRECINCT_DELEGATES,
  readEvPartyBatch19,
  MI_KALAMAZOO_PRECINCT_DELEGATES,
  MI_MIDLAND_PRECINCT_DELEGATES,
  MI_MONROE_PRECINCT_DELEGATES,
} from '../../../sources/state-local-rosters/ev-party-batch19.ts';
import {
  MI_MSA_SHERIFFS,
  readMiMsaSheriffs,
} from '../../../sources/state-local-rosters/mi-msa-sheriffs.ts';
import {
  MI_MAC_COUNTY_WEBSITES,
  readMiMacCountyWebsites,
} from '../../../sources/state-local-rosters/mi-mac-county-websites.ts';
import {
  MI_OAKLAND_COMMISSION,
  readMiOaklandCommission,
} from '../../../sources/state-local-rosters/mi-oakland-commission.ts';
import {
  MI_DETROIT_COUNCIL,
  readMiDetroitCouncil,
} from '../../../sources/state-local-rosters/mi-detroit-council.ts';
import {
  MI_WASHTENAW_DEMOCRATIC_DELEGATES,
  readMiWashtenawDemocraticDelegates,
  MI_WASHTENAW_REPUBLICAN_DELEGATES,
  readMiWashtenawRepublicanDelegates,
  MI_CLINTON_DEMOCRATIC_DELEGATES,
  readMiClintonDemocraticDelegates,
  MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES,
  readMiGrandTraverseDemocraticDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch1.ts';
import {
  MI_OAKLAND_DEMOCRATIC_OFFICERS,
  readOaklandDemocraticOfficers,
} from '../../../sources/state-local-rosters/mi-party-batch2.ts';
import {
  MI_EV_PRECINCT_DELEGATES,
  readMiEvPrecinctDelegates,
} from '../../../sources/state-local-rosters/mi-party-batch3.ts';
import {
  MI_TREASURY_F65,
  readMiTreasuryF65,
} from '../../../sources/audit-rosters/mi-treasury-f65.ts';
import {
  MI_MML_WEBSITES,
  readMiMmlWebsites,
} from '../../../sources/state-local-rosters/mi-mml-websites.ts';
import {
  MI_COURTS_DIRECTORY,
  readMiCourtsDirectory,
} from '../../../sources/state-local-rosters/mi-courts-directory.ts';

const MI_REBUILD_KEYS: ReadonlySet<string> = new Set(
  MI_TOWNSHIP_REBUILD_READERS.map(([key]) => key),
);

export const READERS: readonly DirectoryReader[] = [
  [MI_SOS.key, () => Promise.resolve(readMichiganSos())],
  [MI_MAC_COUNTY_WEBSITES.key, readMiMacCountyWebsites],
  [MI_MACOMB_SCHOOL_BOARDS.key, readMiMacombSchoolBoards],
  [MI_MACOMB_TOWNSHIPS.key, readMiMacombTownships],
  [MI_LIVINGSTON_TOWNSHIPS.key, readMiLivingstonTownships],
  ...MI_TOWNSHIP_REBUILD_READERS,
  [MI_WASHTENAW_DEMOCRATIC_DELEGATES.key, readMiWashtenawDemocraticDelegates],
  [MI_WASHTENAW_REPUBLICAN_DELEGATES.key, readMiWashtenawRepublicanDelegates],
  [MI_CLINTON_DEMOCRATIC_DELEGATES.key, readMiClintonDemocraticDelegates],
  [MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES.key, readMiGrandTraverseDemocraticDelegates],
  [MI_PAAM_PROSECUTORS.key, readMiPaamProsecutors],
  [MI_MSA_SHERIFFS.key, readMiMsaSheriffs],
  [MI_WAYNE_DEMOCRATIC_DELEGATES.key, (ctx) => readMiWayneDemocraticDelegates(ctx)],
  [MI_WAYNE_REPUBLICAN_DELEGATES.key, (ctx) => readMiWayneRepublicanDelegates(ctx)],
  [MI_ST_CLAIR_DEMOCRATIC_DELEGATES.key, (ctx) => readMiStClairDemocraticDelegates(ctx)],
  [MI_ST_CLAIR_REPUBLICAN_DELEGATES.key, (ctx) => readMiStClairRepublicanDelegates(ctx)],
  [MI_MONTCALM_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMontcalmDemocraticDelegates(ctx)],
  [MI_MONTCALM_REPUBLICAN_DELEGATES.key, (ctx) => readMiMontcalmRepublicanDelegates(ctx)],
  [MI_JACKSON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiJacksonDemocraticDelegates(ctx)],
  [MI_JACKSON_REPUBLICAN_DELEGATES.key, (ctx) => readMiJacksonRepublicanDelegates(ctx)],
  [MI_MUSKEGON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMuskegonDemocraticDelegates(ctx)],
  [MI_MUSKEGON_REPUBLICAN_DELEGATES.key, (ctx) => readMiMuskegonRepublicanDelegates(ctx)],
  [MI_LENAWEE_DEMOCRATIC_DELEGATES.key, (ctx) => readMiLenaweeDemocraticDelegates(ctx)],
  [MI_LENAWEE_REPUBLICAN_DELEGATES.key, (ctx) => readMiLenaweeRepublicanDelegates(ctx)],
  [MI_MACOMB_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMacombDemocraticDelegates(ctx)],
  [MI_MACOMB_REPUBLICAN_DELEGATES.key, (ctx) => readMiMacombRepublicanDelegates(ctx)],
  [MI_OTTAWA_DEMOCRATIC_DELEGATES.key, (ctx) => readMiOttawaDemocraticDelegates(ctx)],
  [MI_OTTAWA_REPUBLICAN_DELEGATES.key, (ctx) => readMiOttawaRepublicanDelegates(ctx)],
  [MI_OAKLAND_DEMOCRATIC_OFFICERS.key, readOaklandDemocraticOfficers],
  [MI_OAKLAND_DEMOCRATIC_DELEGATES.key, (ctx) => readMiOaklandDemocraticDelegates(ctx)],
  [MI_OAKLAND_REPUBLICAN_DELEGATES.key, (ctx) => readMiOaklandRepublicanDelegates(ctx)],
  [MI_LIVINGSTON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiLivingstonDemocraticDelegates(ctx)],
  [MI_LIVINGSTON_REPUBLICAN_DELEGATES.key, (ctx) => readMiLivingstonRepublicanDelegates(ctx)],
  [MI_SAGINAW_DEMOCRATIC_DELEGATES.key, (ctx) => readMiSaginawDemocraticDelegates(ctx)],
  [MI_SAGINAW_REPUBLICAN_DELEGATES.key, (ctx) => readMiSaginawRepublicanDelegates(ctx)],
  [MI_MACDC_DRAIN_COMMISSIONERS.key, (ctx) => readMiMacdcDrainCommissioners(ctx)],
  [MI_BAY_DEMOCRATIC_DELEGATES.key, (ctx) => readMiBayDemocraticDelegates(ctx)],
  [MI_BAY_REPUBLICAN_DELEGATES.key, (ctx) => readMiBayRepublicanDelegates(ctx)],
  [MI_OAKLAND_COMMISSION.key, readMiOaklandCommission],
  [MI_DETROIT_COUNCIL.key, readMiDetroitCouncil],
  [MI_EV_PRECINCT_DELEGATES.key, readMiEvPrecinctDelegates],
  [MI_KENT_PRECINCT_DELEGATES.key, (ctx) => readEvPartyBatch19(ctx, 'mi-kent-precinct-delegates')],
  [
    MI_KALAMAZOO_PRECINCT_DELEGATES.key,
    (ctx) => readEvPartyBatch19(ctx, 'mi-kalamazoo-precinct-delegates'),
  ],
  [
    MI_MIDLAND_PRECINCT_DELEGATES.key,
    (ctx) => readEvPartyBatch19(ctx, 'mi-midland-precinct-delegates'),
  ],
  [
    MI_MONROE_PRECINCT_DELEGATES.key,
    (ctx) => readEvPartyBatch19(ctx, 'mi-monroe-precinct-delegates'),
  ],
  ...MI_BATCH23_READERS,
  [MI_CALHOUN_PRECINCT_DELEGATES.key, (ctx) => readMiCalhounPrecinctDelegates(ctx)],
  [MI_TREASURY_F65.key, (ctx) => readMiTreasuryF65(ctx)],
  [MI_MML_WEBSITES.key, (ctx) => readMiMmlWebsites(ctx)],
  [MI_COURTS_DIRECTORY.key, (ctx) => readMiCourtsDirectory(ctx)],
  ...countyLocalDirectoryReaders('MI').filter(([key]) => !MI_REBUILD_KEYS.has(key)),
  civicPatchVerifiedReader('MI'),
];

export const GATED_READERS: readonly string[] = [
  MI_WAYNE_DEMOCRATIC_DELEGATES.key,
  MI_WAYNE_REPUBLICAN_DELEGATES.key,
  MI_ST_CLAIR_DEMOCRATIC_DELEGATES.key,
  MI_ST_CLAIR_REPUBLICAN_DELEGATES.key,
  MI_MONTCALM_DEMOCRATIC_DELEGATES.key,
  MI_MONTCALM_REPUBLICAN_DELEGATES.key,
  MI_JACKSON_DEMOCRATIC_DELEGATES.key,
  MI_JACKSON_REPUBLICAN_DELEGATES.key,
  MI_MUSKEGON_DEMOCRATIC_DELEGATES.key,
  MI_MUSKEGON_REPUBLICAN_DELEGATES.key,
  MI_LENAWEE_DEMOCRATIC_DELEGATES.key,
  MI_LENAWEE_REPUBLICAN_DELEGATES.key,
  MI_MACOMB_DEMOCRATIC_DELEGATES.key,
  MI_MACOMB_REPUBLICAN_DELEGATES.key,
  MI_OTTAWA_DEMOCRATIC_DELEGATES.key,
  MI_OTTAWA_REPUBLICAN_DELEGATES.key,
  MI_OAKLAND_DEMOCRATIC_DELEGATES.key,
  MI_OAKLAND_REPUBLICAN_DELEGATES.key,
  MI_LIVINGSTON_DEMOCRATIC_DELEGATES.key,
  MI_LIVINGSTON_REPUBLICAN_DELEGATES.key,
  MI_SAGINAW_DEMOCRATIC_DELEGATES.key,
  MI_SAGINAW_REPUBLICAN_DELEGATES.key,
  MI_BAY_DEMOCRATIC_DELEGATES.key,
  MI_BAY_REPUBLICAN_DELEGATES.key,
  MI_KENT_PRECINCT_DELEGATES.key,
  MI_KALAMAZOO_PRECINCT_DELEGATES.key,
  MI_MIDLAND_PRECINCT_DELEGATES.key,
  MI_MONROE_PRECINCT_DELEGATES.key,
  MI_CALHOUN_PRECINCT_DELEGATES.key,
];
