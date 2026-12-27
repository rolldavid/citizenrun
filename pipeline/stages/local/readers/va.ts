import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  VA_DEMOCRATIC_STEERING_COMMITTEE,
  readVaDemocraticSteeringCommittee,
} from '../../../sources/state-local-rosters/state-party-batch20.ts';
import { VA_CIRCUIT, readVaCircuit } from '../../../sources/state-local-rosters/va-circuit.ts';
import { VA_SHERIFFS, readVaSheriffs } from '../../../sources/state-local-rosters/va-sheriffs.ts';
import {
  VA_GOV_WEBSITES,
  readVaWebsites,
} from '../../../sources/state-local-rosters/va-websites.ts';
import {
  VA_ELECT_SCHEDULES,
  readVirginiaSchedules,
} from '../../../sources/state-local-rosters/va.ts';
import {
  VA_FAIRFAX_SUPERVISORS,
  readFairfaxSupervisors,
} from '../../../sources/state-local-rosters/va-fairfax-supervisors.ts';
import {
  VA_CASC_ATTORNEYS,
  readVaCascAttorneys,
} from '../../../sources/state-local-rosters/va-casc-attorneys.ts';
import {
  VA_VCCA_CLERKS,
  readVaVccaClerks,
} from '../../../sources/state-local-rosters/va-vcca-clerks.ts';
import {
  VA_DCR_SWCD_DIRECTORS,
  readVaDcrSwcdDirectors,
} from '../../../sources/state-local-rosters/va-dcr-swcd-directors.ts';
import {
  VA_FAIRFAX_SCHOOL_BOARD,
  readVaFairfaxSchoolBoard,
} from '../../../sources/state-local-rosters/va-fairfax-school-board.ts';
import {
  VA_VASWCD_WEBSITES,
  readVaVaswcdWebsites,
} from '../../../sources/state-local-rosters/va-conservation-websites.ts';
import {
  VA_ELECTION_WINNERS,
  readVirginiaElectionWinners,
} from '../../../sources/state-local-rosters/va-election-winners.ts';
import {
  VA_LOUDOUN_SUPERVISORS,
  readVaLoudounSupervisors,
} from '../../../sources/state-local-rosters/va-loudoun-supervisors.ts';

export const READERS: readonly DirectoryReader[] = [
  [VA_ELECT_SCHEDULES.key, (ctx) => readVirginiaSchedules(ctx)],
  [VA_CIRCUIT.key, readVaCircuit],
  [VA_SHERIFFS.key, readVaSheriffs],
  [VA_GOV_WEBSITES.key, readVaWebsites],
  [VA_DCR_SWCD_DIRECTORS.key, (ctx) => readVaDcrSwcdDirectors(ctx)],
  [VA_VASWCD_WEBSITES.key, readVaVaswcdWebsites],
  [VA_FAIRFAX_SUPERVISORS.key, readFairfaxSupervisors],
  [VA_VCCA_CLERKS.key, readVaVccaClerks],
  [VA_CASC_ATTORNEYS.key, readVaCascAttorneys],
  [VA_LOUDOUN_SUPERVISORS.key, readVaLoudounSupervisors],
  [VA_FAIRFAX_SCHOOL_BOARD.key, readVaFairfaxSchoolBoard],
  [VA_DEMOCRATIC_STEERING_COMMITTEE.key, (ctx) => readVaDemocraticSteeringCommittee(ctx)],
  [VA_ELECTION_WINNERS.key, (ctx) => readVirginiaElectionWinners(ctx)],
  ...countyLocalDirectoryReaders('VA'),
];

export const GATED_READERS: readonly string[] = [VA_CIRCUIT.key, VA_SHERIFFS.key];
