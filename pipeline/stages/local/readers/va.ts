import type { RunContext } from '../../../lib/runner.ts';
import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';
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
import {
  VA_PURCELLVILLE_COUNCIL,
  readVaPurcellvilleCouncil,
} from '../../../sources/state-local-rosters/va-purcellville-council.ts';

const scheduleReadByCtx = new WeakMap<RunContext, Promise<DirectoryRead>>();

/**
 * Reads the Virginia Department of Elections local seat schedules once per `RunContext` and shares
 * the parsed rows with both the schedules reader and the election-winners reader so 2-year terms,
 * printed 4-year council terms, and off-cycle mayor rest-of-term dates resolve without fetching the
 * PDFs twice.
 */
export function readVirginiaSchedulesOnce(ctx: RunContext): Promise<DirectoryRead> {
  const existing = scheduleReadByCtx.get(ctx);
  if (existing !== undefined) return existing;
  const pending = readVirginiaSchedules(ctx);
  scheduleReadByCtx.set(ctx, pending);
  return pending;
}

export const READERS: readonly DirectoryReader[] = [
  [VA_ELECT_SCHEDULES.key, (ctx) => readVirginiaSchedulesOnce(ctx)],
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
  [
    VA_ELECTION_WINNERS.key,
    async (ctx) => {
      const schedules = await readVirginiaSchedulesOnce(ctx);
      return readVirginiaElectionWinners(
        ctx,
        schedules.kind === 'ok' ? { scheduleRows: schedules.rows } : {},
      );
    },
  ],
  [VA_PURCELLVILLE_COUNCIL.key, (ctx) => readVaPurcellvilleCouncil(ctx)],
  ...countyLocalDirectoryReaders('VA'),
];

export const GATED_READERS: readonly string[] = [VA_CIRCUIT.key, VA_SHERIFFS.key];
