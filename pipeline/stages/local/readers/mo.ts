import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';
import type { DirectoryReader } from './types.ts';
import {
  MO_EDCOUNSEL_SCHOOL_BOARDS,
  readMoEdcounselSchoolBoards,
} from '../../../sources/state-local-rosters/mo-edcounsel-school-boards.ts';
import { MO_MANUAL, readMissouriManual } from '../../../sources/state-local-rosters/mo.ts';
import {
  MO_CLAY_CENTRAL_COMMITTEE,
  readMoClayEvCentralCommittee,
} from '../../../sources/state-local-rosters/ev-party-batch20.ts';
import {
  MO_JACKSON_CENTRAL_COMMITTEE,
  readMoJacksonCentralCommittee,
  MO_GREENE_CENTRAL_COMMITTEE,
  readMoGreeneCentralCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch22-mo.ts';
import {
  MO_ST_CHARLES_REPUBLICAN_COMMITTEE,
  readMoStCharlesRepublicanCommittee,
  MO_ST_CHARLES_DEMOCRATIC_COMMITTEE,
  readMoStCharlesDemocraticCommittee,
} from '../../../sources/state-local-rosters/mo-st-charles-party.ts';
import {
  MO_DPS_SHERIFFS,
  readMoDpsSheriffs,
} from '../../../sources/state-local-rosters/mo-dps-sheriffs.ts';
import {
  MO_JACKSON_OFFICIALS,
  readJacksonOfficials,
} from '../../../sources/state-local-rosters/mo-jackson-officials.ts';
import {
  MO_STLOUIS_OFFICIALS,
  readStLouisOfficials,
} from '../../../sources/state-local-rosters/mo-stlouis-officials.ts';
import {
  MO_APPELLATE_JUDGES,
  readMoAppellateJudges,
} from '../../../sources/state-local-rosters/mo-appellate-judges.ts';
import {
  MO_STC_OFFICERS,
  readMoStcCountyOfficers,
} from '../../../sources/state-local-rosters/mo-stc-county-officers.ts';
import {
  MO_MAPA_PROSECUTORS,
  readMoMapaProsecutors,
} from '../../../sources/state-local-rosters/mo-mapa-prosecutors.ts';
import {
  MO_DNR_SWCD_WEBSITES,
  readMoSwcdWebsites,
} from '../../../sources/state-local-rosters/mo-swcd-websites.ts';
import {
  MO_MACCEA_CLERKS,
  readMoMacceaClerks,
} from '../../../sources/state-local-rosters/mo-maccea-clerks.ts';
import {
  MO_CIRCUIT_JUDGES,
  readMoCircuitJudges,
} from '../../../sources/state-local-rosters/mo-circuit-judges.ts';
import {
  MO_SOS_ROSTER,
  readMoSosRoster,
} from '../../../sources/state-local-rosters/mo-sos-roster.ts';
import {
  MO_RECORDERS,
  readMoRecorders,
} from '../../../sources/state-local-rosters/mo-recorders.ts';
import {
  MO_MCMEA_CORONERS,
  readMoMcmeaCoroners,
} from '../../../sources/state-local-rosters/mo-mcmea-coroners.ts';
import {
  MO_AUDITOR_AFR,
  readMoAuditorAfrs,
} from '../../../sources/audit-rosters/mo-auditor-afr.ts';
import {
  MO_MCTA_TREASURERS,
  readMoMctaTreasurers,
} from '../../../sources/state-local-rosters/mo-mcta-treasurers.ts';
import {
  MO_EXTENSION_COUNCILS,
  readMoExtensionCouncils,
} from '../../../sources/state-local-rosters/mo-extension-councils.ts';
import {
  RURAL_WATER_IMPACT_SOURCE,
  readRuralWaterImpactBoards,
} from '../../../sources/state-local-rosters/rural-water-impact.ts';
import {
  MO_MARKTWAINCOG_DIRECTORY,
  MO_NWMORCOG_DIRECTORY,
  MO_OFRPC_DIRECTORY,
  readMoMarkTwainCogDirectory,
  readMoNwmorcogDirectory,
  readMoOfrpcDirectory,
} from '../../../sources/state-local-rosters/mo-rpc-municipal-directories.ts';
import { MO_OATH_NEWS, readMoOathNews } from '../../../sources/state-local-rosters/mo-oath-news.ts';
import {
  MO_SPECIAL_DISTRICTS,
  readMoSpecialDistricts,
} from '../../../sources/state-local-rosters/mo-special-districts.ts';
export {
  MO_HELD_ELECTION_HOSTS,
  deduplicateMoCallawayHistoricalOcr,
  getMoHeldElectionHost,
  isMoElectionHostHeld,
  normalizeMoElectionHost,
  parseMoStCharlesNonElectionSection,
} from '../../../sources/state-local-rosters/unopposed-winners.ts';

/**
 * Omits county-section rows from the Missouri SOS Roster reader while its
 * two-column county layout can mix adjacent counties; mo-stc-county-officers
 * supplies county officers, while statewide and judicial roster rows remain.
 */
export function withoutMoSosCountyRows(read: DirectoryRead): DirectoryRead {
  if (read.kind !== 'ok') return read;
  return {
    ...read,
    rows: read.rows.filter(
      (row) => row.role !== null || (row.unit.kind !== 'county' && row.unit.kind !== 'city'),
    ),
  };
}

export const READERS: readonly DirectoryReader[] = [
  [MO_MANUAL.key, (ctx) => readMissouriManual(ctx)],
  [MO_DPS_SHERIFFS.key, readMoDpsSheriffs],
  [MO_STLOUIS_OFFICIALS.key, readStLouisOfficials],
  [MO_JACKSON_OFFICIALS.key, readJacksonOfficials],
  [MO_STC_OFFICERS.key, (ctx) => readMoStcCountyOfficers(ctx)],
  [MO_DNR_SWCD_WEBSITES.key, readMoSwcdWebsites],
  [MO_MAPA_PROSECUTORS.key, readMoMapaProsecutors],
  [MO_MACCEA_CLERKS.key, readMoMacceaClerks],
  [MO_APPELLATE_JUDGES.key, (ctx) => readMoAppellateJudges(ctx)],
  [MO_MCTA_TREASURERS.key, readMoMctaTreasurers],
  [MO_CIRCUIT_JUDGES.key, (ctx) => readMoCircuitJudges(ctx)],
  [MO_SOS_ROSTER.key, async (ctx) => withoutMoSosCountyRows(await readMoSosRoster(ctx))],
  [MO_RECORDERS.key, (ctx) => readMoRecorders(ctx)],
  [MO_MCMEA_CORONERS.key, (ctx) => readMoMcmeaCoroners(ctx).then((r) => r.read)],
  [MO_CLAY_CENTRAL_COMMITTEE.key, (ctx) => readMoClayEvCentralCommittee(ctx)],
  [MO_JACKSON_CENTRAL_COMMITTEE.key, (ctx) => readMoJacksonCentralCommittee(ctx)],
  [MO_GREENE_CENTRAL_COMMITTEE.key, (ctx) => readMoGreeneCentralCommittee(ctx)],
  [MO_EDCOUNSEL_SCHOOL_BOARDS.key, (ctx) => readMoEdcounselSchoolBoards(ctx)],
  [
    MO_AUDITOR_AFR.key,
    (ctx) =>
      readMoAuditorAfrs(ctx, {
        districtSubtypes: ['e911'],
        enforceElectedE911Guard: true,
        includeMunicipalities: true,
      }),
  ],
  [MO_ST_CHARLES_REPUBLICAN_COMMITTEE.key, (ctx) => readMoStCharlesRepublicanCommittee(ctx)],
  [MO_ST_CHARLES_DEMOCRATIC_COMMITTEE.key, (ctx) => readMoStCharlesDemocraticCommittee(ctx)],
  [MO_EXTENSION_COUNCILS.key, (ctx) => readMoExtensionCouncils(ctx)],
  [RURAL_WATER_IMPACT_SOURCE.key, (ctx) => readRuralWaterImpactBoards(ctx, 'MO')],
  [MO_NWMORCOG_DIRECTORY.key, (ctx) => readMoNwmorcogDirectory(ctx)],
  [MO_MARKTWAINCOG_DIRECTORY.key, (ctx) => readMoMarkTwainCogDirectory(ctx)],
  [MO_OFRPC_DIRECTORY.key, (ctx) => readMoOfrpcDirectory(ctx)],
  [MO_OATH_NEWS.key, (ctx) => readMoOathNews(ctx)],
  [MO_SPECIAL_DISTRICTS.key, (ctx) => readMoSpecialDistricts(ctx)],
];

export const GATED_READERS: readonly string[] = [
  MO_MANUAL.key,
  MO_CLAY_CENTRAL_COMMITTEE.key,
  MO_JACKSON_CENTRAL_COMMITTEE.key,
  MO_GREENE_CENTRAL_COMMITTEE.key,
  MO_ST_CHARLES_REPUBLICAN_COMMITTEE.key,
  MO_ST_CHARLES_DEMOCRATIC_COMMITTEE.key,
];

export * from '../../../sources/state-local-rosters/mo-pwsd-filings.ts';
