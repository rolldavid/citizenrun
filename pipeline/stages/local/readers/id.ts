import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  LIBRARY_DISTRICT_BOARDS,
  loadLibraryDistrictTargets,
  readLibraryDistrictBoards,
} from '../../../sources/state-local-rosters/library-districts.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  ID_TRIAL_JUDGES,
  readIdTrialJudges,
} from '../../../sources/state-local-rosters/id-trial-judges.ts';
import {
  NEZ_PERCE_COMMITTEE,
  readNezPerceCommittee,
} from '../../../sources/state-local-rosters/id-nez-perce.ts';
import {
  BINGHAM_COMMITTEE,
  readBinghamCommittee,
} from '../../../sources/state-local-rosters/id-bingham.ts';
import {
  ID_COUNTY_WEBSITES,
  readIdCountyWebsites,
} from '../../../sources/state-local-rosters/id-websites.ts';
import { idRegisters, readIdParty } from '../../../sources/state-local-rosters/id-party.ts';
import { TWIN_FALLS, readTwinFalls } from '../../../sources/state-local-rosters/id-twin-falls.ts';
import {
  ID_EV_PRECINCT_COMMITTEEMEN,
  readIdEvPrecinctCommitteemen,
} from '../../../sources/state-local-rosters/ev-party-batch20.ts';
import {
  CASSIA_COMMITTEE,
  readCassiaCommittee,
} from '../../../sources/state-local-rosters/id-cassia.ts';
import {
  MADISON_ID_COMMITTEE,
  readMadisonIdCommittee,
} from '../../../sources/state-local-rosters/id-madison.ts';
import {
  ID_KOOTENAI_REPUBLICAN_COMMITTEE,
  readKootenaiRepublicanCommitteemen,
} from '../../../sources/state-local-rosters/id-party-batch2.ts';
import {
  ID_SOS_CLERKS,
  readIdCountyClerks,
} from '../../../sources/state-local-rosters/id-sos-clerks.ts';
import {
  ID_APPELLATE_JUDGES,
  readIdAppellateJudges,
} from '../../../sources/state-local-rosters/id-appellate-judges.ts';
import {
  ID_BOISE_COUNCIL,
  readIdBoiseCouncil,
} from '../../../sources/state-local-rosters/id-boise-council.ts';
import {
  ID_ISA_SHERIFFS,
  readIdIsaSheriffs,
} from '../../../sources/state-local-rosters/id-isa-sheriffs.ts';
import {
  ID_IAC_COUNTY_WEBSITES,
  readIdIacCountyWebsites,
} from '../../../sources/state-local-rosters/id-iac-county-websites.ts';
import {
  ID_DEMOCRATIC_COUNTY_OFFICERS,
  readIdDemocraticCountyOfficers,
  ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS,
  readIdDemocraticDistrictChairs,
} from '../../../sources/state-local-rosters/id-party-batch3.ts';
import {
  ID_SOIL_WATER,
  readIdSoilWater,
} from '../../../sources/state-local-rosters/id-soil-water.ts';
import {
  ID_BONNER_UNOPPOSED_PRESS,
  readIdBonnerUnopposedPress,
} from '../../../sources/state-local-rosters/id-bonner-unopposed-press.ts';

export const READERS: readonly DirectoryReader[] = [
  [TWIN_FALLS.key, readTwinFalls],
  [ID_SOS_CLERKS.key, readIdCountyClerks],
  [ID_IAC_COUNTY_WEBSITES.key, readIdIacCountyWebsites],
  [ID_COUNTY_WEBSITES.key, readIdCountyWebsites],
  [NEZ_PERCE_COMMITTEE.key, readNezPerceCommittee],
  [BINGHAM_COMMITTEE.key, readBinghamCommittee],
  [ID_TRIAL_JUDGES.key, readIdTrialJudges],
  [CASSIA_COMMITTEE.key, readCassiaCommittee],
  [MADISON_ID_COMMITTEE.key, readMadisonIdCommittee],
  [ID_KOOTENAI_REPUBLICAN_COMMITTEE.key, readKootenaiRepublicanCommitteemen],
  ...idRegisters.map((s): DirectoryReader => [s.key, (ctx) => readIdParty(ctx, s)]),
  [ID_DEMOCRATIC_COUNTY_OFFICERS.key, readIdDemocraticCountyOfficers],
  [ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS.key, readIdDemocraticDistrictChairs],
  [ID_APPELLATE_JUDGES.key, readIdAppellateJudges],
  [ID_ISA_SHERIFFS.key, readIdIsaSheriffs],
  [ID_BOISE_COUNCIL.key, readIdBoiseCouncil],
  [ID_EV_PRECINCT_COMMITTEEMEN.key, (ctx) => readIdEvPrecinctCommitteemen(ctx)],
  [ID_SOIL_WATER.key, (ctx) => readIdSoilWater(ctx)],
  [ID_BONNER_UNOPPOSED_PRESS.key, (ctx) => readIdBonnerUnopposedPress(ctx)],
  ...countyLocalDirectoryReaders('ID'),
  civicPatchVerifiedReader('ID'),
  [
    LIBRARY_DISTRICT_BOARDS.key,
    (ctx) => readLibraryDistrictBoards(ctx, 'ID', loadLibraryDistrictTargets('ID')),
  ],
];

export const GATED_READERS: readonly string[] = [
  TWIN_FALLS.key,
  NEZ_PERCE_COMMITTEE.key,
  BINGHAM_COMMITTEE.key,
  CASSIA_COMMITTEE.key,
  MADISON_ID_COMMITTEE.key,
  ID_KOOTENAI_REPUBLICAN_COMMITTEE.key,
  ...idRegisters.map((s) => s.key),
  ID_EV_PRECINCT_COMMITTEEMEN.key,
];
