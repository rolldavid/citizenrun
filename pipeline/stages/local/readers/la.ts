import type { DirectoryReader } from './types.ts';
import {
  LA_LOCAL_OFFICIALS,
  readLaLocalOfficials,
} from '../../../sources/state-local-rosters/la-officials.ts';
import { LA_JUDGES, readLaJudges } from '../../../sources/state-local-rosters/la-judges.ts';
import { laSources, readLaOfficials } from '../../../sources/state-local-rosters/la-parishes.ts';
import {
  LA_MUNICIPAL_MAYORS,
  readLouisianaMunicipalMayors,
} from '../../../sources/state-local-rosters/la-mayors.ts';
import {
  LA_EBR_COUNCILS,
  readLaEbrCouncils,
} from '../../../sources/state-local-rosters/la-ebr-councils.ts';
import {
  LA_EBR_SCHOOL_BOARDS,
  readLaEbrSchoolBoards,
} from '../../../sources/state-local-rosters/la-ebr-school-boards.ts';
import {
  LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  readLaDemocraticStateCentralCommittee,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  LA_LDAA_ATTORNEYS,
  readLaLdaaAttorneys,
} from '../../../sources/state-local-rosters/la-ldaa-attorneys.ts';
import {
  LA_NEW_ORLEANS_COUNCIL,
  readLaNewOrleansCouncil,
} from '../../../sources/state-local-rosters/la-new-orleans-council.ts';
import {
  LA_LCCA_CLERKS,
  readLaLccaClerks,
} from '../../../sources/state-local-rosters/la-lcca-clerks.ts';
import {
  LA_LSA_SHERIFFS,
  readLaLsaSheriffs,
} from '../../../sources/state-local-rosters/la-lsa-sheriffs.ts';
import {
  LA_LAA_ASSESSORS,
  readLaLaaAssessors,
} from '../../../sources/state-local-rosters/la-laa-assessors.ts';
import {
  LA_PARTY_COMMITTEE_CONFIGS,
  readLaPartyCommittee,
} from '../../../sources/state-local-rosters/la-party-committees.ts';
import {
  LA_SOIL_DISTRICTS_SOURCE,
  readLaSoilDistricts,
} from '../../../sources/state-local-rosters/la-soil-districts.ts';

export const READERS: readonly DirectoryReader[] = [
  ...laSources.map((s): DirectoryReader => [s.key, (ctx) => readLaOfficials(ctx, s)]),
  ...LA_PARTY_COMMITTEE_CONFIGS.map((cfg): DirectoryReader => [
    cfg.key,
    (ctx) => readLaPartyCommittee(ctx, cfg),
  ]),
  [LA_MUNICIPAL_MAYORS.key, (ctx) => readLouisianaMunicipalMayors(ctx)],
  [LA_LOCAL_OFFICIALS.key, (ctx) => readLaLocalOfficials(ctx)],
  [LA_JUDGES.key, (ctx) => readLaJudges(ctx)],
  [LA_EBR_SCHOOL_BOARDS.key, (ctx) => readLaEbrSchoolBoards(ctx)],
  [LA_EBR_COUNCILS.key, (ctx) => readLaEbrCouncils(ctx)],
  [LA_NEW_ORLEANS_COUNCIL.key, (ctx) => readLaNewOrleansCouncil(ctx)],
  [LA_LCCA_CLERKS.key, (ctx) => readLaLccaClerks(ctx)],
  [LA_LSA_SHERIFFS.key, (ctx) => readLaLsaSheriffs(ctx)],
  [LA_LDAA_ATTORNEYS.key, (ctx) => readLaLdaaAttorneys(ctx)],
  [LA_LAA_ASSESSORS.key, (ctx) => readLaLaaAssessors(ctx)],
  [LA_SOIL_DISTRICTS_SOURCE.key, (ctx) => readLaSoilDistricts(ctx)],
  [LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key, (ctx) => readLaDemocraticStateCentralCommittee(ctx)],
];

export const GATED_READERS: readonly string[] = [
  ...laSources.map((s) => s.key),
  ...LA_PARTY_COMMITTEE_CONFIGS.map((cfg) => cfg.key),
  LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key,
];
