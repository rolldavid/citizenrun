import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  CO_OSA_EXEMPTIONS,
  extractCoOsaPdfPages,
  readCoOsaExemptions,
} from '../../../sources/audit-rosters/co-osa-exemptions.ts';
import { CO_COURTS, readCoCourts } from '../../../sources/state-local-rosters/co-courts.ts';
import {
  CO_DOLA_WEBSITES,
  readCoDolaWebsites,
} from '../../../sources/state-local-rosters/co-dola-websites.ts';
import {
  CO_DENVER_COURTS,
  readDenverCourtJudges,
} from '../../../sources/state-local-rosters/co-denver-courts.ts';
import {
  CO_DEMOCRATIC_COUNTY_CHAIRS,
  readCoDemocraticCountyChairs,
  CO_DEMOCRATIC_OFFICERS,
  readCoDemocraticOfficers,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  CO_CML_MUNICIPAL,
  readCoCmlMunicipal,
} from '../../../sources/state-local-rosters/co-cml-municipal.ts';
import {
  CO_DENVER_COUNCIL,
  readDenverCouncil,
} from '../../../sources/state-local-rosters/co-denver-council.ts';
import {
  CO_APPELLATE_JUDGES,
  readCoAppellateJudges,
} from '../../../sources/state-local-rosters/co-appellate-judges.ts';
import {
  CO_AURORA_COUNCIL,
  readAuroraCouncil,
} from '../../../sources/state-local-rosters/co-aurora-council.ts';
import { CO_SPECIAL_DISTRICT_BOARD_READERS } from '../../../sources/state-local-rosters/co-special-district-boards.ts';
import {
  CO_CCCA_CLERKS,
  readCoCccaClerks,
} from '../../../sources/state-local-rosters/co-ccca-clerks.ts';
import {
  CO_CCI_COMMISSIONERS,
  readCoCciCommissioners,
} from '../../../sources/state-local-rosters/co-cci-commissioners.ts';
import {
  CO_CCTPTA_TREASURERS,
  readCoCctptaTreasurers,
} from '../../../sources/state-local-rosters/co-cctpta-treasurers.ts';
import {
  CO_OSA_FILINGS,
  readCoOsaFilings,
} from '../../../sources/state-local-rosters/co-osa-filings.ts';
import {
  CO_BID_ROSTERS,
  readCoBidRosters,
} from '../../../sources/state-local-rosters/co-bid-rosters.ts';
import {
  CO_MANAGEMENT_NOTICES,
  readCoManagementNotices,
} from '../../../sources/state-local-rosters/co-management-notices.ts';

export const READERS: readonly DirectoryReader[] = [
  [CO_COURTS.key, readCoCourts],
  [CO_DENVER_COURTS.key, readDenverCourtJudges],
  [CO_APPELLATE_JUDGES.key, readCoAppellateJudges],
  [CO_DOLA_WEBSITES.key, readCoDolaWebsites],
  [CO_DENVER_COUNCIL.key, readDenverCouncil],
  [CO_CCTPTA_TREASURERS.key, readCoCctptaTreasurers],
  [CO_AURORA_COUNCIL.key, readAuroraCouncil],
  [CO_CCCA_CLERKS.key, (ctx) => readCoCccaClerks(ctx)],
  [CO_CCI_COMMISSIONERS.key, (ctx) => readCoCciCommissioners(ctx)],
  [CO_CML_MUNICIPAL.key, (ctx) => readCoCmlMunicipal(ctx)],
  ...CO_SPECIAL_DISTRICT_BOARD_READERS,
  [CO_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readCoDemocraticCountyChairs(ctx)],
  [CO_DEMOCRATIC_OFFICERS.key, (ctx) => readCoDemocraticOfficers(ctx)],
  [CO_MANAGEMENT_NOTICES.key, (ctx) => readCoManagementNotices(ctx)],
  [
    CO_OSA_EXEMPTIONS.key,
    (ctx, _browser, units) =>
      readCoOsaExemptions(ctx, {
        ...(units !== undefined ? { units } : {}),
        extractPages: extractCoOsaPdfPages,
      }),
  ],
  [
    CO_OSA_FILINGS.key,
    (ctx, _browser, units) => readCoOsaFilings(ctx, units !== undefined ? { units } : {}),
  ],
  [CO_BID_ROSTERS.key, (ctx) => readCoBidRosters(ctx)],
  civicPatchVerifiedReader('CO'),
];

export const GATED_READERS: readonly string[] = [
  CO_COURTS.key,
  CO_DENVER_COURTS.key,
  CO_DEMOCRATIC_COUNTY_CHAIRS.key,
  CO_DEMOCRATIC_OFFICERS.key,
];
