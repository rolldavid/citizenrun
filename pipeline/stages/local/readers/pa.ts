import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  PA_SCHOOL_DIRECTORS,
  readPaSchoolDirectors,
} from '../../../sources/state-local-rosters/pa-school-directors.ts';
import {
  PA_ERIE_SCHOOL_DIRECTORS,
  readPaErieSchoolDirectors,
} from '../../../sources/state-local-rosters/pa-erie-school-directors.ts';
import {
  PA_ERIE_ARCGIS_OFFICIALS,
  readPaErieArcgisOfficials,
} from '../../../sources/state-local-rosters/pa-erie-arcgis-officials.ts';
import {
  PA_CLARION_TOWNSHIPS,
  readPaClarionTownships,
} from '../../../sources/state-local-rosters/pa-clarion-townships.ts';
import {
  DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS,
  PA_LIQUID_FUELS_AUDITS,
  readPaLiquidFuelsAudits,
} from '../../../sources/audit-rosters/pa-liquid-fuels-audits.ts';
import { PA_PLEAS, readPaPleas } from '../../../sources/state-local-rosters/pa-common-pleas.ts';
import { PA_MDJ, readPaMdj } from '../../../sources/state-local-rosters/pa-magisterial-judges.ts';
import {
  PA_COUNTY_WEBSITES,
  readPennsylvaniaCountyWebsites,
} from '../../../sources/state-local-rosters/pa-websites.ts';
import {
  PHILADELPHIA_COMMITTEE,
  readPhiladelphiaCommittee,
} from '../../../sources/state-local-rosters/pa-committee.ts';
import {
  ALLEGHENY_COMMITTEE,
  readAlleghenyCommittee,
} from '../../../sources/state-local-rosters/pa-allegheny.ts';
import { philadelphiaReviewActive } from '../../expand/pa-divisions.ts';
import {
  PA_DCED_OFFICIALS,
  readPennsylvaniaOfficials,
} from '../../../sources/state-local-rosters/pa.ts';
import {
  PA_LANCASTER_REPUBLICAN_COMMITTEE,
  readLancasterRepublicanCommittee,
  PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE,
  readChesterDemocraticStateCommittee,
} from '../../../sources/state-local-rosters/pa-party-batch2.ts';
import {
  PA_BERKS_DEMOCRATIC_COMMITTEE,
  readPaBerksDemocraticCommittee,
  PA_BERKS_REPUBLICAN_COMMITTEE,
  readPaBerksRepublicanCommittee,
  PA_CHESTER_DEMOCRATIC_COMMITTEE,
  readPaChesterDemocraticCommittee,
  PA_CHESTER_REPUBLICAN_COMMITTEE,
  readPaChesterRepublicanCommittee,
  PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE,
  readPaNorthamptonDemocraticCommittee,
  PA_NORTHAMPTON_REPUBLICAN_COMMITTEE,
  readPaNorthamptonRepublicanCommittee,
  PA_CENTRE_DEMOCRATIC_COMMITTEE,
  readPaCentreDemocraticCommittee,
} from '../../../sources/state-local-rosters/pa-party-batch17.ts';
import {
  PA_MONTGOMERY_COUNTY_COMMITTEE,
  readPaMontgomeryCountyCommittee,
  PA_BEAVER_DEMOCRATIC_COMMITTEE,
  readPaBeaverDemocraticCommittee,
  PA_LAWRENCE_DEMOCRATIC_COMMITTEE,
  readPaLawrenceDemocraticCommittee,
  PA_MERCER_COUNTY_COMMITTEE,
  readPaMercerCountyCommittee,
} from '../../../sources/state-local-rosters/pa-party-batch21.ts';
import {
  PA_SNYDER_DEMOCRATIC_COMMITTEE,
  readPaSnyderDemocraticCommittee,
  PA_ELK_DEMOCRATIC_COMMITTEE,
  readPaElkDemocraticCommittee,
  PA_SUSQUEHANNA_COUNTY_COMMITTEE,
  readPaSusquehannaCountyCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  PA_ALLEGHENY_REPUBLICAN_COMMITTEE,
  readPaAlleghenyRepublicanCommittee,
  PA_ERIE_DEMOCRATIC_COMMITTEE,
  readPaErieDemocraticCommittee,
  PA_ERIE_REPUBLICAN_COMMITTEE,
  readPaErieRepublicanCommittee,
} from '../../../sources/state-local-rosters/pa-party-batch16.ts';
import {
  PA_DAUPHIN_COUNTY_COMMITTEE,
  readPaDauphinCountyCommittee,
  PA_CUMBERLAND_STATE_COMMITTEE,
  readPaCumberlandStateCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  PA_BUCKS_COUNTY_COMMITTEE,
  readPaBucksCountyCommittee,
  PA_LYCOMING_COUNTY_COMMITTEE,
  readPaLycomingCountyCommittee,
  PA_BLAIR_COUNTY_COMMITTEE,
  readPaBlairCountyCommittee,
  PA_LEBANON_COUNTY_COMMITTEE,
  readPaLebanonCountyCommittee,
  PA_MONROE_COUNTY_COMMITTEE,
  readPaMonroeCountyCommittee,
} from '../../../sources/state-local-rosters/county-primary-party-batch22-pa.ts';
import {
  PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE,
  readLancasterDemocraticStateCommittee,
} from '../../../sources/state-local-rosters/pa-party-batch3.ts';
import {
  PA_STATE_COMMITTEE,
  readPaStateCommittee,
} from '../../../sources/state-local-rosters/pa-state-committee.ts';
import {
  PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS,
  readDelawareDemocraticLocalChairs,
  PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS,
  readDelawareRepublicanLocalLeaders,
} from '../../../sources/state-local-rosters/pa-party-batch14.ts';
import {
  PA_PCCD_CONSTABLES,
  readPaPccdConstables,
} from '../../../sources/state-local-rosters/pa-pccd-constables.ts';
import {
  PA_COUNTY_CONSTABLE_RESULTS_2021,
  PA_ERIE_COURT_CONSTABLES,
  collectPaCountyConstableResults,
  readPaCountyConstableResults,
  readPaErieCourtConstables,
} from '../../../sources/state-local-rosters/pa-constables-2021.ts';
import type { ReadPaCountyConstableOptions } from '../../../sources/state-local-rosters/pa-constables-2021.ts';
import type { RunContext } from '../../../lib/runner.ts';
import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';
import {
  PA_APPELLATE_JUDGES,
  readPaAppellateJudges,
} from '../../../sources/state-local-rosters/pa-appellate-judges.ts';
import {
  PA_PITTSBURGH_COUNCIL,
  readPittsburghCouncil,
} from '../../../sources/state-local-rosters/pa-pittsburgh-council.ts';
import {
  PA_PDAA_ATTORNEYS,
  readPaPdaaAttorneys,
} from '../../../sources/state-local-rosters/pa-pdaa-attorneys.ts';
import {
  PA_PHILADELPHIA_COUNCIL,
  readPaPhiladelphiaCouncil,
} from '../../../sources/state-local-rosters/pa-philadelphia-council.ts';
import {
  PA_LANCASTER_DEMOCRATIC_COMMITTEE,
  readEvPartyBatch19,
} from '../../../sources/state-local-rosters/ev-party-batch19.ts';
import {
  PA_PRODA_RECORDERS,
  readPaProdaRecorders,
} from '../../../sources/state-local-rosters/pa-proda-recorders.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  PA_PACOURTS_CLERKS,
  readPaPacourtsClerks,
} from '../../../sources/state-local-rosters/pa-pacourts-clerks.ts';
import {
  PA_CTAP_TREASURERS,
  readPaCtapTreasurers,
} from '../../../sources/state-local-rosters/pa-ctap-treasurers.ts';
import {
  PA_PACD_CONSERVATION_WEBSITES,
  readPaPacdConservationWebsites,
} from '../../../sources/state-local-rosters/pa-pacd-conservation-websites.ts';
import {
  PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS,
  readAlleghenyRepublicanLocalChairs,
} from '../../../sources/state-local-rosters/pa-party-batch4.ts';
import {
  PA_COUNTY_COMMITTEES_SOURCES,
  readPaCountyCommittee,
} from '../../../sources/state-local-rosters/pa-county-committees.ts';
import type { PaCountyCommitteeSourceId } from '../../../sources/state-local-rosters/pa-county-committees.ts';
import {
  PA_LANCASTER_BOARD_AGENDA,
  PA_PHILADELPHIA_ELECTION_BOARD,
  PA_PRECINCT_OFFICERS,
  readLancasterBoardAgenda,
  readPaPrecinctOfficers,
  readPhiladelphiaElectionBoard,
} from '../../../sources/state-local-rosters/pa-precinct-officers.ts';
import {
  parseNorthumberlandWriteInWinnersLines,
  parsePaCountyAcceptanceRows,
  reconcilePaSummaryAndWriteInWinner,
  toPaAcceptedDirectoryRows,
} from '../../../sources/state-local-rosters/pa-election-board-acceptance.ts';
import type {
  PaAcceptanceParseResult,
  PaCountyWinnerInputRow,
} from '../../../sources/state-local-rosters/pa-election-board-acceptance.ts';
import type { DirectoryRow } from '../../../sources/state-local-rosters/types.ts';

/**
 * Applies the Pennsylvania county election board acceptance guard (Dauphin, Bucks, Northumberland):
 * seats only regular ballot winners and explicitly accepted write-ins, leaves declined write-ins
 * open/vacant, holds unknown-acceptance write-ins, and strips all home addresses before emitting
 * clean `DirectoryRow` records.
 */
export function buildPaAcceptedElectionBoardRows(input: {
  readonly county: string;
  readonly rows: readonly PaCountyWinnerInputRow[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly termEnd?: string;
}): {
  readonly parsed: PaAcceptanceParseResult;
  readonly directoryRows: readonly DirectoryRow[];
} {
  const parsed = parsePaCountyAcceptanceRows(
    input.county,
    input.rows,
    input.termEnd !== undefined ? { termEnd: input.termEnd } : {},
  );
  const directoryRows = toPaAcceptedDirectoryRows(parsed, {
    sourceUrl: input.sourceUrl,
    readOn: input.readOn,
  });
  return { parsed, directoryRows };
}

export { parseNorthumberlandWriteInWinnersLines, reconcilePaSummaryAndWriteInWinner };

/**
 * Standalone reader entry for Pennsylvania county constable result files (2021/2023/2027) and
 * acceptance-gated county write-in constable tallies.
 */
export const PA_COUNTY_CONSTABLE_RESULTS_READER: DirectoryReader = [
  PA_COUNTY_CONSTABLE_RESULTS_2021.key,
  (ctx) => readPaCountyConstableResults(ctx),
];

/**
 * Reads PCCD certified elected constables paired with county election constable winners (including
 * acceptance-gated write-in winners) from `pa-constables-2021.ts`.
 */
export async function readPaPccdWithCountyConstables(
  ctx: RunContext,
  options?: ReadPaCountyConstableOptions,
): Promise<DirectoryRead> {
  const collected = await collectPaCountyConstableResults(ctx, options);
  return readPaPccdConstables(
    ctx,
    collected.countyWinners.length > 0 ? { countyWinners: collected.countyWinners } : undefined,
  );
}

export const READERS: readonly DirectoryReader[] = [
  [PA_PLEAS.key, readPaPleas],
  [PA_APPELLATE_JUDGES.key, readPaAppellateJudges],
  [PA_MDJ.key, readPaMdj],
  [ALLEGHENY_COMMITTEE.key, readAlleghenyCommittee],
  [
    PHILADELPHIA_COMMITTEE.key,
    (ctx) =>
      philadelphiaReviewActive(ctx.today, ctx.now)
        ? readPhiladelphiaCommittee(ctx)
        : Promise.resolve({
            kind: 'not_found',
            directory: PHILADELPHIA_COMMITTEE.key,
            url: PHILADELPHIA_COMMITTEE.url,
          }),
  ],
  [
    PA_DCED_OFFICIALS.key,
    (ctx, browser) =>
      browser === null
        ? Promise.resolve({ kind: 'deferred', directory: PA_DCED_OFFICIALS.key })
        : readPennsylvaniaOfficials(ctx, { session: browser }),
  ],
  [PA_COUNTY_WEBSITES.key, (ctx) => readPennsylvaniaCountyWebsites(ctx)],
  [PA_PITTSBURGH_COUNCIL.key, readPittsburghCouncil],
  [PA_PHILADELPHIA_COUNCIL.key, readPaPhiladelphiaCouncil],
  [PA_CTAP_TREASURERS.key, readPaCtapTreasurers],
  [PA_PACD_CONSERVATION_WEBSITES.key, readPaPacdConservationWebsites],
  [PA_LANCASTER_REPUBLICAN_COMMITTEE.key, readLancasterRepublicanCommittee],
  [PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE.key, readChesterDemocraticStateCommittee],
  [PA_STATE_COMMITTEE.key, readPaStateCommittee],
  [PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS.key, readAlleghenyRepublicanLocalChairs],
  [PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS.key, (ctx) => readDelawareDemocraticLocalChairs(ctx)],
  [PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS.key, (ctx) => readDelawareRepublicanLocalLeaders(ctx)],
  [PA_PDAA_ATTORNEYS.key, readPaPdaaAttorneys],
  [PA_ALLEGHENY_REPUBLICAN_COMMITTEE.key, (ctx) => readPaAlleghenyRepublicanCommittee(ctx)],
  [PA_ERIE_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaErieDemocraticCommittee(ctx)],
  [PA_ERIE_REPUBLICAN_COMMITTEE.key, (ctx) => readPaErieRepublicanCommittee(ctx)],
  [PA_PRODA_RECORDERS.key, readPaProdaRecorders],
  [PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE.key, readLancasterDemocraticStateCommittee],
  [
    PA_LANCASTER_DEMOCRATIC_COMMITTEE.key,
    (ctx) => readEvPartyBatch19(ctx, 'pa-lancaster-democratic-committee'),
  ],
  [PA_BERKS_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaBerksDemocraticCommittee(ctx)],
  [PA_BERKS_REPUBLICAN_COMMITTEE.key, (ctx) => readPaBerksRepublicanCommittee(ctx)],
  [PA_CHESTER_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaChesterDemocraticCommittee(ctx)],
  [PA_CHESTER_REPUBLICAN_COMMITTEE.key, (ctx) => readPaChesterRepublicanCommittee(ctx)],
  [PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaNorthamptonDemocraticCommittee(ctx)],
  [PA_NORTHAMPTON_REPUBLICAN_COMMITTEE.key, (ctx) => readPaNorthamptonRepublicanCommittee(ctx)],
  [PA_CENTRE_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaCentreDemocraticCommittee(ctx)],
  [PA_MONTGOMERY_COUNTY_COMMITTEE.key, (ctx) => readPaMontgomeryCountyCommittee(ctx)],
  [PA_BEAVER_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaBeaverDemocraticCommittee(ctx)],
  [PA_LAWRENCE_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaLawrenceDemocraticCommittee(ctx)],
  [PA_MERCER_COUNTY_COMMITTEE.key, (ctx) => readPaMercerCountyCommittee(ctx)],
  [PA_PACOURTS_CLERKS.key, readPaPacourtsClerks],
  [PA_DAUPHIN_COUNTY_COMMITTEE.key, (ctx) => readPaDauphinCountyCommittee(ctx)],
  [PA_CUMBERLAND_STATE_COMMITTEE.key, (ctx) => readPaCumberlandStateCommittee(ctx)],
  [PA_BUCKS_COUNTY_COMMITTEE.key, (ctx) => readPaBucksCountyCommittee(ctx)],
  [PA_LYCOMING_COUNTY_COMMITTEE.key, (ctx) => readPaLycomingCountyCommittee(ctx)],
  [PA_BLAIR_COUNTY_COMMITTEE.key, (ctx) => readPaBlairCountyCommittee(ctx)],
  [PA_LEBANON_COUNTY_COMMITTEE.key, (ctx) => readPaLebanonCountyCommittee(ctx)],
  [PA_MONROE_COUNTY_COMMITTEE.key, (ctx) => readPaMonroeCountyCommittee(ctx)],
  [PA_SNYDER_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaSnyderDemocraticCommittee(ctx)],
  [PA_ELK_DEMOCRATIC_COMMITTEE.key, (ctx) => readPaElkDemocraticCommittee(ctx)],
  [PA_SUSQUEHANNA_COUNTY_COMMITTEE.key, (ctx) => readPaSusquehannaCountyCommittee(ctx)],
  ...PA_COUNTY_COMMITTEES_SOURCES.map((s): DirectoryReader => [
    s.key,
    (ctx) => readPaCountyCommittee(ctx, s.key as PaCountyCommitteeSourceId),
  ]),
  [PA_PCCD_CONSTABLES.key, (ctx) => readPaPccdWithCountyConstables(ctx)],
  [PA_ERIE_COURT_CONSTABLES.key, readPaErieCourtConstables],
  [PA_SCHOOL_DIRECTORS.key, (ctx) => readPaSchoolDirectors(ctx)],
  [PA_PHILADELPHIA_ELECTION_BOARD.key, (ctx) => readPhiladelphiaElectionBoard(ctx)],
  [PA_PRECINCT_OFFICERS.key, (ctx) => readPaPrecinctOfficers(ctx)],
  [PA_LANCASTER_BOARD_AGENDA.key, (ctx) => readLancasterBoardAgenda(ctx)],
  [PA_ERIE_SCHOOL_DIRECTORS.key, (ctx) => readPaErieSchoolDirectors(ctx)],
  [PA_ERIE_ARCGIS_OFFICIALS.key, (ctx) => readPaErieArcgisOfficials(ctx)],
  [PA_CLARION_TOWNSHIPS.key, (ctx) => readPaClarionTownships(ctx)],
  [
    PA_LIQUID_FUELS_AUDITS.key,
    (ctx) => readPaLiquidFuelsAudits(ctx, { maxReports: DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS }),
  ],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'PA')],
  ...countyLocalDirectoryReaders('PA'),
];

export const GATED_READERS: readonly string[] = [
  PA_PLEAS.key,
  ALLEGHENY_COMMITTEE.key,
  PHILADELPHIA_COMMITTEE.key,
  PA_DCED_OFFICIALS.key,
  PA_LANCASTER_REPUBLICAN_COMMITTEE.key,
  PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE.key,
  PA_STATE_COMMITTEE.key,
  PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS.key,
  PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS.key,
  PA_ALLEGHENY_REPUBLICAN_COMMITTEE.key,
  PA_ERIE_DEMOCRATIC_COMMITTEE.key,
  PA_ERIE_REPUBLICAN_COMMITTEE.key,
  PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE.key,
  PA_LANCASTER_DEMOCRATIC_COMMITTEE.key,
  PA_BERKS_DEMOCRATIC_COMMITTEE.key,
  PA_BERKS_REPUBLICAN_COMMITTEE.key,
  PA_CHESTER_DEMOCRATIC_COMMITTEE.key,
  PA_CHESTER_REPUBLICAN_COMMITTEE.key,
  PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE.key,
  PA_NORTHAMPTON_REPUBLICAN_COMMITTEE.key,
  PA_CENTRE_DEMOCRATIC_COMMITTEE.key,
  PA_MONTGOMERY_COUNTY_COMMITTEE.key,
  PA_BEAVER_DEMOCRATIC_COMMITTEE.key,
  PA_LAWRENCE_DEMOCRATIC_COMMITTEE.key,
  PA_MERCER_COUNTY_COMMITTEE.key,
  PA_DAUPHIN_COUNTY_COMMITTEE.key,
  PA_CUMBERLAND_STATE_COMMITTEE.key,
  PA_BUCKS_COUNTY_COMMITTEE.key,
  PA_LYCOMING_COUNTY_COMMITTEE.key,
  PA_BLAIR_COUNTY_COMMITTEE.key,
  PA_LEBANON_COUNTY_COMMITTEE.key,
  PA_MONROE_COUNTY_COMMITTEE.key,
  PA_SNYDER_DEMOCRATIC_COMMITTEE.key,
  PA_ELK_DEMOCRATIC_COMMITTEE.key,
  PA_SUSQUEHANNA_COUNTY_COMMITTEE.key,
  ...PA_COUNTY_COMMITTEES_SOURCES.map((s) => s.key),
  PA_PHILADELPHIA_ELECTION_BOARD.key,
  PA_PRECINCT_OFFICERS.key,
  PA_LANCASTER_BOARD_AGENDA.key,
];
