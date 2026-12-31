import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { SC_DNR, readScDnr } from '../../../sources/state-local-rosters/sc-conservation.ts';
import { SC_DIRECTORY, readScDirectory } from '../../../sources/state-local-rosters/sc-county.ts';
import {
  SC_EC_WINNERS,
  readScEcWinners,
} from '../../../sources/state-local-rosters/sc-ec-winners.ts';
import {
  SC_DEMOCRATIC_CHAIRS,
  readSouthCarolinaDemocraticChairs,
} from '../../../sources/state-local-rosters/sc-party.ts';
import {
  SC_SPD_ELECTED_DIRECTORY,
  readScSpdElectedDirectory,
} from '../../../sources/state-local-rosters/sc-spd-directory.ts';
import {
  SC_ETHICS_LOCAL,
  readScEthicsLocal,
} from '../../../sources/state-local-rosters/sc-ethics-local.ts';
import {
  SC_SCSA_SHERIFFS,
  readScScsaSheriffs,
} from '../../../sources/state-local-rosters/sc-scsa-sheriffs.ts';
import {
  SC_SEC_WEBSITES,
  readScSecWebsites,
} from '../../../sources/state-local-rosters/sc-sec-websites.ts';
import {
  SC_SCCA_CORONERS,
  readScSccaCoroners,
} from '../../../sources/state-local-rosters/sc-scca-coroners.ts';
import {
  SC_SCATT_OFFICERS,
  readScScattOfficers,
} from '../../../sources/state-local-rosters/sc-scatt-officers.ts';
import {
  SC_SIC_SCHOOL_COUNCILS,
  readScSchoolCouncils,
} from '../../../sources/state-local-rosters/sc-school-councils.ts';
import {
  SC_CPC_SOLICITORS,
  readScCpcSolicitors,
} from '../../../sources/state-local-rosters/sc-cpc-solicitors.ts';
import {
  SC_SCSBA_BOARD_FACTS,
  readScScsbaBoardFacts,
} from '../../../sources/state-local-rosters/sc-scsba-board-facts.ts';

export const READERS: readonly DirectoryReader[] = [
  [SC_DEMOCRATIC_CHAIRS.key, readSouthCarolinaDemocraticChairs],
  [SC_DIRECTORY.key, (ctx) => readScDirectory(ctx)],
  [SC_EC_WINNERS.key, (ctx) => readScEcWinners(ctx)],
  [SC_DNR.key, (ctx) => readScDnr(ctx)],
  [SC_SCSA_SHERIFFS.key, readScScsaSheriffs],
  [SC_SCCA_CORONERS.key, readScSccaCoroners],
  [SC_SEC_WEBSITES.key, readScSecWebsites],
  [SC_CPC_SOLICITORS.key, (ctx) => readScCpcSolicitors(ctx)],
  [SC_SCATT_OFFICERS.key, readScScattOfficers],
  [SC_SPD_ELECTED_DIRECTORY.key, (ctx) => readScSpdElectedDirectory(ctx)],
  [SC_ETHICS_LOCAL.key, (ctx) => readScEthicsLocal(ctx)],
  [SC_SIC_SCHOOL_COUNCILS.key, (ctx) => readScSchoolCouncils(ctx)],
  ...countyLocalDirectoryReaders('SC'),
  civicPatchVerifiedReader('SC'),
  [SC_SCSBA_BOARD_FACTS.key, (ctx) => readScScsbaBoardFacts(ctx)],
];

export const GATED_READERS: readonly string[] = [
  SC_DEMOCRATIC_CHAIRS.key,
  SC_DIRECTORY.key,
  SC_DNR.key,
];
