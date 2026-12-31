import type { DirectoryReader } from './types.ts';
import { OH_COURTS, readOhCourts } from '../../../sources/state-local-rosters/oh-courts.ts';
import {
  OH_SUPREME_COURT,
  readOhSupremeCourt,
} from '../../../sources/state-local-rosters/oh-supreme-court.ts';
import {
  ohioCommitteeSources,
  readOhioCommittee,
} from '../../../sources/state-local-rosters/oh-committee.ts';
import {
  ohioBatch5Sources,
  readOhioBatch5,
} from '../../../sources/state-local-rosters/oh-committee-batch5.ts';
import {
  ohioBatch4Sources,
  readOhioBatch4,
} from '../../../sources/state-local-rosters/oh-committee-batch4.ts';
import {
  ohioBatch7Sources,
  readOhioBatch7,
} from '../../../sources/state-local-rosters/oh-party-batch7.ts';
import {
  ohioBatch8Sources,
  readOhioBatch8,
} from '../../../sources/state-local-rosters/oh-party-batch8.ts';
import {
  HENRY_OH_COMMITTEE,
  readHenryCommittee,
} from '../../../sources/state-local-rosters/oh-henry.ts';
import { OH_SOS_BOARDS, readOhioBoards } from '../../../sources/state-local-rosters/oh.ts';
import {
  OH_LAKE_DEMOCRATIC_COMMITTEE,
  readLakeDemocraticCommittee,
  OH_LAKE_REPUBLICAN_COMMITTEE,
  readLakeRepublicanCommittee,
} from '../../../sources/state-local-rosters/oh-party-batch6.ts';
import {
  OH_MAHONING_CENTRAL_COMMITTEE,
  readOhMahoningCentralCommittee,
  OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE,
  readOhStarkDemocraticCentralCommittee,
  OH_SANDUSKY_CENTRAL_COMMITTEE,
  readOhSanduskyCentralCommittee,
  OH_OTTAWA_CENTRAL_COMMITTEE,
  readOhOttawaCentralCommittee,
} from '../../../sources/state-local-rosters/oh-party-batch21.ts';
import {
  OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE,
  readOhFranklinRepublicanCentralCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  OH_CLERMONT_CENTRAL_COMMITTEE,
  readOhClermontCentralCommittee,
  OH_TRUMBULL_CENTRAL_COMMITTEE,
  readOhTrumbullCentralCommittee,
  OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE,
  readOhWoodDemocraticCentralCommittee,
  OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE,
  readOhWoodRepublicanCentralCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch22-oh.ts';
import {
  OH_DEMOCRATIC_OFFICERS,
  readOhDemocraticOfficers,
} from '../../../sources/state-local-rosters/state-party-batch22.ts';
import {
  OH_HARDIN_DEMOCRATIC_COMMITTEE,
  readHardinDemocraticCommittee,
  OH_HARDIN_REPUBLICAN_COMMITTEE,
  readHardinRepublicanCommittee,
} from '../../../sources/state-local-rosters/oh-party-batch14.ts';
import {
  OH_CCAO_COUNTY_OFFICIALS,
  readOhCcaoCountyOfficials,
} from '../../../sources/state-local-rosters/oh-ccao-county-officials.ts';
import {
  OH_AG_SHERIFFS,
  readOhAgSheriffs,
} from '../../../sources/state-local-rosters/oh-ag-sheriffs.ts';
import {
  OH_CLEVELAND_COUNCIL,
  readClevelandCouncil,
} from '../../../sources/state-local-rosters/oh-cleveland-council.ts';
import { OH_BATCH23_READERS } from '../../../sources/state-local-rosters/oh-officials-batch23.ts';
import {
  OH_CINCINNATI_COUNCIL,
  readCincinnatiCouncil,
} from '../../../sources/state-local-rosters/oh-cincinnati-council.ts';
import {
  OH_OPAA_PROSECUTORS,
  readOhOpaaProsecutors,
} from '../../../sources/state-local-rosters/oh-opaa-prosecutors.ts';
import {
  OH_CAAO_AUDITORS,
  readOhCaaoAuditors,
} from '../../../sources/state-local-rosters/oh-caao-auditors.ts';
import {
  OH_COLUMBUS_COUNCIL,
  readOhColumbusCouncil,
} from '../../../sources/state-local-rosters/oh-columbus-council.ts';
import {
  OH_TOLEDO_COUNCIL,
  readOhToledoCouncil,
} from '../../../sources/state-local-rosters/oh-toledo-council.ts';
import {
  OH_STARK_OFFICIALS,
  readOhStarkOfficials,
  OH_TRUMBULL_TOWNSHIPS,
  readOhTrumbullTownships,
  OH_MEDINA_OFFICIALS,
  readOhMedinaOfficials,
} from '../../../sources/state-local-rosters/oh-county-bulk-rosters.ts';
import {
  OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE,
  readEvPartyBatch19,
} from '../../../sources/state-local-rosters/ev-party-batch19.ts';
import {
  OH_CTAO_TREASURERS,
  readOhCtaoTreasurers,
} from '../../../sources/state-local-rosters/oh-ctao-treasurers.ts';
import {
  OH_BOE_LOOKUP,
  readOhioBoeLookup,
} from '../../../sources/state-local-rosters/oh-boe-lookup.ts';
import {
  OH_OCCA_CLERKS,
  readOhOccaClerks,
} from '../../../sources/state-local-rosters/oh-occa-clerks.ts';
import {
  OH_DEMOCRATIC_COUNTY_CHAIRS,
  readOhioDemocraticChairs,
} from '../../../sources/state-local-rosters/oh-party-batch9.ts';
import {
  OH_AUDITOR_HINKLE,
  readOhAuditorHinkle,
} from '../../../sources/audit-rosters/oh-auditor-hinkle.ts';
import {
  OH_ASHTABULA_TOWNSHIPS,
  OH_FRANKLIN_TOWNSHIPS,
  readOhAshtabulaTownships,
  readOhFranklinTownships,
} from '../../../sources/state-local-rosters/oh-county-directories.ts';

export const READERS: readonly DirectoryReader[] = [
  [OH_COURTS.key, readOhCourts],
  [OH_SUPREME_COURT.key, readOhSupremeCourt],
  [OH_SOS_BOARDS.key, (ctx) => readOhioBoards(ctx)],
  [OH_AG_SHERIFFS.key, readOhAgSheriffs],
  [OH_OCCA_CLERKS.key, readOhOccaClerks],
  [OH_CLEVELAND_COUNCIL.key, readClevelandCouncil],
  [OH_CINCINNATI_COUNCIL.key, (ctx) => readCincinnatiCouncil(ctx)],
  [OH_COLUMBUS_COUNCIL.key, readOhColumbusCouncil],
  [OH_TOLEDO_COUNCIL.key, readOhToledoCouncil],
  [OH_STARK_OFFICIALS.key, readOhStarkOfficials],
  [OH_TRUMBULL_TOWNSHIPS.key, readOhTrumbullTownships],
  [OH_MEDINA_OFFICIALS.key, readOhMedinaOfficials],
  [OH_OPAA_PROSECUTORS.key, readOhOpaaProsecutors],
  [OH_CAAO_AUDITORS.key, readOhCaaoAuditors],
  [OH_CTAO_TREASURERS.key, (ctx) => readOhCtaoTreasurers(ctx)],
  [OH_CCAO_COUNTY_OFFICIALS.key, (ctx) => readOhCcaoCountyOfficials(ctx)],
  [OH_BOE_LOOKUP.key, (ctx) => readOhioBoeLookup(ctx)],
  ...ohioCommitteeSources.map((s): DirectoryReader => [s.key, (ctx) => readOhioCommittee(ctx, s)]),
  ...ohioBatch5Sources.map((s): DirectoryReader => [s.key, (ctx) => readOhioBatch5(ctx, s)]),
  ...ohioBatch7Sources.map((s): DirectoryReader => [s.key, (ctx) => readOhioBatch7(ctx, s)]),
  [HENRY_OH_COMMITTEE.key, readHenryCommittee],
  [OH_LAKE_DEMOCRATIC_COMMITTEE.key, readLakeDemocraticCommittee],
  [OH_LAKE_REPUBLICAN_COMMITTEE.key, readLakeRepublicanCommittee],
  [OH_DEMOCRATIC_COUNTY_CHAIRS.key, readOhioDemocraticChairs],
  [OH_HARDIN_DEMOCRATIC_COMMITTEE.key, (ctx) => readHardinDemocraticCommittee(ctx)],
  [OH_HARDIN_REPUBLICAN_COMMITTEE.key, (ctx) => readHardinRepublicanCommittee(ctx)],
  ...ohioBatch4Sources.map((s): DirectoryReader => [s.key, (ctx) => readOhioBatch4(ctx, s)]),
  ...ohioBatch8Sources.map((s): DirectoryReader => [s.key, (ctx) => readOhioBatch8(ctx, s)]),
  [
    OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readEvPartyBatch19(ctx, 'oh-cuyahoga-democratic-central-committee'),
  ],
  [
    OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE.key,
    (ctx) => readOhFranklinRepublicanCentralCommittee(ctx),
  ],
  [OH_MAHONING_CENTRAL_COMMITTEE.key, (ctx) => readOhMahoningCentralCommittee(ctx)],
  [OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readOhStarkDemocraticCentralCommittee(ctx)],
  [OH_SANDUSKY_CENTRAL_COMMITTEE.key, (ctx) => readOhSanduskyCentralCommittee(ctx)],
  [OH_OTTAWA_CENTRAL_COMMITTEE.key, (ctx) => readOhOttawaCentralCommittee(ctx)],
  [OH_CLERMONT_CENTRAL_COMMITTEE.key, (ctx) => readOhClermontCentralCommittee(ctx)],
  [OH_TRUMBULL_CENTRAL_COMMITTEE.key, (ctx) => readOhTrumbullCentralCommittee(ctx)],
  [OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readOhWoodDemocraticCentralCommittee(ctx)],
  [OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE.key, (ctx) => readOhWoodRepublicanCentralCommittee(ctx)],
  [OH_DEMOCRATIC_OFFICERS.key, (ctx) => readOhDemocraticOfficers(ctx)],
  ...OH_BATCH23_READERS,
  [OH_AUDITOR_HINKLE.key, (ctx) => readOhAuditorHinkle(ctx)],
  [OH_ASHTABULA_TOWNSHIPS.key, (ctx) => readOhAshtabulaTownships(ctx)],
  [OH_FRANKLIN_TOWNSHIPS.key, (ctx) => readOhFranklinTownships(ctx)],
];

export const GATED_READERS: readonly string[] = [
  OH_COURTS.key,
  ...ohioCommitteeSources.map((s) => s.key),
  ...ohioBatch5Sources.map((s) => s.key),
  ...ohioBatch7Sources.map((s) => s.key),
  HENRY_OH_COMMITTEE.key,
  OH_LAKE_DEMOCRATIC_COMMITTEE.key,
  OH_LAKE_REPUBLICAN_COMMITTEE.key,
  OH_HARDIN_DEMOCRATIC_COMMITTEE.key,
  OH_HARDIN_REPUBLICAN_COMMITTEE.key,
  ...ohioBatch4Sources.map((s) => s.key),
  ...ohioBatch8Sources.map((s) => s.key),
  OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE.key,
  OH_MAHONING_CENTRAL_COMMITTEE.key,
  OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  OH_SANDUSKY_CENTRAL_COMMITTEE.key,
  OH_OTTAWA_CENTRAL_COMMITTEE.key,
  OH_CLERMONT_CENTRAL_COMMITTEE.key,
  OH_TRUMBULL_CENTRAL_COMMITTEE.key,
  OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE.key,
];
