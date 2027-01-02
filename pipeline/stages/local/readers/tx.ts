import type { DirectoryReader } from './types.ts';
import {
  RURAL_WATER_IMPACT_SOURCE,
  readRuralWaterImpactBoards,
} from '../../../sources/state-local-rosters/rural-water-impact.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  TX_STATUTORY,
  readTexasStatutoryJudges,
} from '../../../sources/state-local-rosters/tx-statutory.ts';
import {
  TX_DISTRICT,
  readTexasDistrictJudges,
} from '../../../sources/state-local-rosters/tx-district.ts';
import {
  TX_COURTS,
  readTexasCountyCourts,
} from '../../../sources/state-local-rosters/tx-courts.ts';
import {
  TX_DALLAS_COUNCIL,
  readDallasCouncil,
} from '../../../sources/state-local-rosters/tx-dallas-council.ts';
import {
  TX_TARRANT_OFFICIALS,
  readTarrantOfficials,
} from '../../../sources/state-local-rosters/tx-tarrant-officials.ts';
import {
  TX_DEMOCRATIC_CHAIRS,
  readTexasDemocraticChairs,
} from '../../../sources/state-local-rosters/tx-party.ts';
import { txChairs } from '../../../sources/state-local-rosters/tx-precinct-scope.ts';
import { readTxChair } from '../../../sources/state-local-rosters/tx-precinct.ts';
import {
  TX_DENTON_REPUBLICAN_CHAIRS,
  readDentonParty,
} from '../../../sources/state-local-rosters/tx-denton-party.ts';
import {
  TX_MCLENNAN_REPUBLICAN_CHAIRS,
  readMcLennanParty,
} from '../../../sources/state-local-rosters/tx-mclennan-party.ts';
import {
  TX_BASTROP_REPUBLICAN_CHAIRS,
  readBastropParty,
} from '../../../sources/state-local-rosters/tx-bastrop-party.ts';
import {
  TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  readTxDemocraticStateExecutiveCommittee,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  TX_LUBBOCK_REPUBLICAN_CHAIRS,
  readLubbockParty,
  TX_GILLESPIE_REPUBLICAN_CHAIRS,
  readGillespieParty,
  TX_ATASCOSA_REPUBLICAN_CHAIRS,
  readAtascosaParty,
  TX_HAYS_DEMOCRATIC_CHAIRS,
  readHaysDemParty,
  TX_ROCKWALL_REPUBLICAN_CHAIRS,
  readRockwallParty,
} from '../../../sources/state-local-rosters/tx-party-batch4.ts';
import {
  TX_DALLAS_DEMOCRATIC_CHAIRS,
  readDallasDemocraticChairs,
  TX_FORT_BEND_REPUBLICAN_CHAIRS,
  readFortBendRepublicanChairs,
} from '../../../sources/state-local-rosters/tx-party-batch5.ts';
import {
  TX_COMAL_DEMOCRATIC_CHAIRS,
  readComalParty,
} from '../../../sources/state-local-rosters/tx-comal-party.ts';
import {
  TX_BEXAR_REPUBLICAN_CHAIRS,
  readBexarGopParty,
  TX_BRAZOS_REPUBLICAN_CHAIRS,
  readBrazosGopParty,
  TX_SMITH_REPUBLICAN_CHAIRS,
  readSmithGopParty,
  TX_ELLIS_REPUBLICAN_CHAIRS,
  readEllisGopParty,
  TX_RANDALL_REPUBLICAN_CHAIRS,
  readRandallGopParty,
  TX_KENDALL_REPUBLICAN_CHAIRS,
  readKendallGopParty,
} from '../../../sources/state-local-rosters/tx-party-batch2.ts';
import {
  TX_PARTY_BATCH3_CONFIGS,
  readTxPartyBatch3,
} from '../../../sources/state-local-rosters/tx-party-batch3.ts';
import {
  TX_TARRANT_DEMOCRATIC_CHAIRS,
  readTarrantDemocraticChairs,
  TX_DALLAS_REPUBLICAN_CHAIRS,
  readDallasRepublicanChairs,
  TX_GRAYSON_REPUBLICAN_CHAIRS,
  readGraysonRepublicanChairs,
  TX_HAYS_REPUBLICAN_CHAIRS,
  readHaysRepublicanChairs,
} from '../../../sources/state-local-rosters/tx-party-batch6.ts';
import {
  TX_SOS_COUNTY_WEBSITES,
  readTxCountyWebsites,
} from '../../../sources/state-local-rosters/tx-websites.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  readTxSosCountyOfficers,
} from '../../../sources/state-local-rosters/tx-sos-county-officers.ts';
import {
  TX_SOS_PRECINCT_CHAIRS,
  TX_SOS_REPUBLICAN_COUNTY_CHAIRS,
  readTxSosPrecinctChairs,
  readTxSosRepublicanCountyChairs,
} from '../../../sources/state-local-rosters/tx-sos-precinct-chairs.ts';
import {
  TX_OCA_ATTORNEYS,
  readTxOcaAttorneys,
} from '../../../sources/state-local-rosters/tx-oca-attorneys.ts';
import { TX_JP, readTexasJusticesOfThePeace } from '../../../sources/state-local-rosters/tx-jp.ts';
import {
  TX_CONSTABLES,
  readTexasConstables,
} from '../../../sources/state-local-rosters/tx-constables.ts';
import {
  TX_ESD_GCD_ROSTERS,
  readTxEsdGcdRosters,
} from '../../../sources/state-local-rosters/tx-esd-gcd-rosters.ts';
import {
  TX_TML_MUNICIPAL,
  readTexasTmlMunicipal,
} from '../../../sources/state-local-rosters/tx-tml.ts';
import {
  TX_HOUSTON_COUNCIL,
  readHoustonCouncil,
} from '../../../sources/state-local-rosters/tx-houston-council.ts';
import {
  TX_MUNICIPAL_WEBSITES,
  readTxMunicipalWebsites,
} from '../../../sources/state-local-rosters/tx-city-websites.ts';
import {
  TX_SAN_ANTONIO_COUNCIL,
  readSanAntonioCouncil,
} from '../../../sources/state-local-rosters/tx-san-antonio-council.ts';
import {
  TX_APPELLATE_JUDGES,
  readTxAppellateJudges,
} from '../../../sources/state-local-rosters/tx-appellate-judges.ts';
import {
  TX_TRAVIS_COMMISSION,
  readTravisCommission,
} from '../../../sources/state-local-rosters/tx-travis-commission.ts';
import {
  TX_DALLAS_COMMISSION,
  readDallasCommission,
} from '../../../sources/state-local-rosters/tx-dallas-commission.ts';
import {
  TX_HARRIS_OFFICIALS,
  readTxHarrisOfficials,
} from '../../../sources/state-local-rosters/tx-harris-officials.ts';
import {
  TX_SAT_SHERIFFS,
  readTxSatSheriffs,
} from '../../../sources/state-local-rosters/tx-sat-sheriffs.ts';
import {
  TX_TEA_SCHOOL_BOARDS,
  readTxTeaSchoolBoards,
} from '../../../sources/state-local-rosters/tx-tea-school-boards.ts';
import {
  TX_ASKTED_SCHOOL_WEBSITES,
  readTxSchoolWebsites,
} from '../../../sources/state-local-rosters/tx-school-websites.ts';
import {
  TX_CTAT_TREASURERS,
  readTxCtatTreasurers,
} from '../../../sources/state-local-rosters/tx-ctat-treasurers.ts';
import {
  TX_DENTON_DEMOCRATIC_CHAIRS,
  readTxDentonDemocraticChairs,
  TX_WILLIAMSON_DEMOCRATIC_CHAIRS,
  readTxWilliamsonDemocraticChairs,
} from '../../../sources/state-local-rosters/tx-party-batch7.ts';
import {
  TX_DISTRICT_DIRECTORIES,
  readTxDistrictDirectories,
} from '../../../sources/state-local-rosters/tx-district-directories.ts';
import {
  TX_CENSUS_DISTRICT_SITES,
  TX_DALLAS_TAX_DISTRICTS,
  TX_MONTGOMERY_TAX_DISTRICTS,
  TX_WILLIAMSON_DISTRICTS,
  readTxCensusDistrictSites,
  readTxDallasTaxDistricts,
  readTxMontgomeryTaxDistricts,
  readTxWilliamsonDistricts,
} from '../../../sources/state-local-rosters/tx-county-tax-districts.ts';
import {
  TX_APPRAISAL_DIRECTORS,
  readTxAppraisalDirectors,
} from '../../../sources/state-local-rosters/tx-appraisal-directors.ts';
import {
  TX_APPRAISAL_OPENELECTIONS,
  readTxAppraisalOpenElections,
} from '../../../sources/state-local-rosters/tx-appraisal-openelections.ts';
import {
  TX_CANCELLED_ELECTIONS,
  readTxCancelledElections,
} from '../../../sources/state-local-rosters/tx-cancelled-elections.ts';
import {
  TX_SOS_MIN_TOTAL_ROWS,
  deriveTxSosUnlistedChairs,
  type TxSosChairRecord,
  type TxUnlistedAnalysis,
} from '../../../sources/state-local-rosters/tx-sos-unlisted.ts';

export const READERS: readonly DirectoryReader[] = [
  [TX_DEMOCRATIC_CHAIRS.key, readTexasDemocraticChairs],
  [TX_SOS_PRECINCT_CHAIRS.key, readTxSosPrecinctChairs],
  [TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key, readTxSosRepublicanCountyChairs],
  ...txChairs.map((s): DirectoryReader => [s.key, (ctx) => readTxChair(ctx, s)]),
  [TX_DENTON_REPUBLICAN_CHAIRS.key, readDentonParty],
  [TX_MCLENNAN_REPUBLICAN_CHAIRS.key, readMcLennanParty],
  [TX_BASTROP_REPUBLICAN_CHAIRS.key, readBastropParty],
  [TX_COMAL_DEMOCRATIC_CHAIRS.key, readComalParty],
  [TX_DENTON_DEMOCRATIC_CHAIRS.key, readTxDentonDemocraticChairs],
  [TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key, readTxWilliamsonDemocraticChairs],
  [TX_BEXAR_REPUBLICAN_CHAIRS.key, readBexarGopParty],
  [TX_BRAZOS_REPUBLICAN_CHAIRS.key, readBrazosGopParty],
  [TX_SMITH_REPUBLICAN_CHAIRS.key, readSmithGopParty],
  [TX_ELLIS_REPUBLICAN_CHAIRS.key, readEllisGopParty],
  [TX_RANDALL_REPUBLICAN_CHAIRS.key, readRandallGopParty],
  [TX_KENDALL_REPUBLICAN_CHAIRS.key, readKendallGopParty],
  ...TX_PARTY_BATCH3_CONFIGS.map((s): DirectoryReader => [
    s.key,
    (ctx) => readTxPartyBatch3(ctx, s),
  ]),
  [TX_LUBBOCK_REPUBLICAN_CHAIRS.key, readLubbockParty],
  [TX_GILLESPIE_REPUBLICAN_CHAIRS.key, readGillespieParty],
  [TX_ATASCOSA_REPUBLICAN_CHAIRS.key, readAtascosaParty],
  [TX_HAYS_DEMOCRATIC_CHAIRS.key, readHaysDemParty],
  [TX_ROCKWALL_REPUBLICAN_CHAIRS.key, readRockwallParty],
  [TX_DALLAS_DEMOCRATIC_CHAIRS.key, readDallasDemocraticChairs],
  [TX_FORT_BEND_REPUBLICAN_CHAIRS.key, readFortBendRepublicanChairs],
  [TX_TARRANT_DEMOCRATIC_CHAIRS.key, readTarrantDemocraticChairs],
  [TX_DALLAS_REPUBLICAN_CHAIRS.key, readDallasRepublicanChairs],
  [TX_GRAYSON_REPUBLICAN_CHAIRS.key, readGraysonRepublicanChairs],
  [TX_HAYS_REPUBLICAN_CHAIRS.key, readHaysRepublicanChairs],
  [TX_COURTS, (ctx) => readTexasCountyCourts(ctx)],
  [TX_DISTRICT, (ctx) => readTexasDistrictJudges(ctx)],
  [TX_STATUTORY, (ctx) => readTexasStatutoryJudges(ctx)],
  [TX_SOS_COUNTY_OFFICERS.key, readTxSosCountyOfficers],
  [TX_SOS_COUNTY_WEBSITES.key, readTxCountyWebsites],
  [TX_MUNICIPAL_WEBSITES.key, readTxMunicipalWebsites],
  [TX_OCA_ATTORNEYS.key, readTxOcaAttorneys],
  [TX_APPELLATE_JUDGES.key, readTxAppellateJudges],
  [TX_HOUSTON_COUNCIL.key, readHoustonCouncil],
  [TX_SAN_ANTONIO_COUNCIL.key, readSanAntonioCouncil],
  [TX_DALLAS_COUNCIL.key, readDallasCouncil],
  [TX_TARRANT_OFFICIALS.key, readTarrantOfficials],
  [TX_TRAVIS_COMMISSION.key, readTravisCommission],
  [TX_DALLAS_COMMISSION.key, readDallasCommission],
  [TX_HARRIS_OFFICIALS.key, readTxHarrisOfficials],
  [TX_SAT_SHERIFFS.key, readTxSatSheriffs],
  [TX_ASKTED_SCHOOL_WEBSITES.key, readTxSchoolWebsites],
  [TX_CTAT_TREASURERS.key, readTxCtatTreasurers],
  [
    TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readTxDemocraticStateExecutiveCommittee(ctx),
  ],
  [TX_JP.key, (ctx) => readTexasJusticesOfThePeace(ctx)],
  [TX_CONSTABLES.key, (ctx) => readTexasConstables(ctx)],
  [TX_TML_MUNICIPAL.key, (ctx) => readTexasTmlMunicipal(ctx)],
  [TX_TEA_SCHOOL_BOARDS.key, (ctx) => readTxTeaSchoolBoards(ctx)],
  [TX_DISTRICT_DIRECTORIES.key, (ctx) => readTxDistrictDirectories(ctx)],
  [TX_WILLIAMSON_DISTRICTS.key, (ctx) => readTxWilliamsonDistricts(ctx)],
  [TX_DALLAS_TAX_DISTRICTS.key, (ctx) => readTxDallasTaxDistricts(ctx)],
  [TX_MONTGOMERY_TAX_DISTRICTS.key, (ctx) => readTxMontgomeryTaxDistricts(ctx)],
  [TX_CENSUS_DISTRICT_SITES.key, (ctx) => readTxCensusDistrictSites(ctx)],
  [TX_APPRAISAL_DIRECTORS.key, (ctx) => readTxAppraisalDirectors(ctx)],
  [TX_APPRAISAL_OPENELECTIONS.key, (ctx) => readTxAppraisalOpenElections(ctx)],
  [TX_CANCELLED_ELECTIONS.key, (ctx) => readTxCancelledElections(ctx)],
  [RURAL_WATER_IMPACT_SOURCE.key, (ctx) => readRuralWaterImpactBoards(ctx, 'TX')],
  [TX_ESD_GCD_ROSTERS.key, (ctx) => readTxEsdGcdRosters(ctx)],
  ...countyLocalDirectoryReaders('TX'),
  civicPatchVerifiedReader('TX'),
];

export const GATED_READERS: readonly string[] = [
  TX_DEMOCRATIC_CHAIRS.key,
  TX_SOS_PRECINCT_CHAIRS.key,
  TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key,
  ...txChairs.map((s) => s.key),
  TX_DENTON_REPUBLICAN_CHAIRS.key,
  TX_MCLENNAN_REPUBLICAN_CHAIRS.key,
  TX_BASTROP_REPUBLICAN_CHAIRS.key,
  TX_COMAL_DEMOCRATIC_CHAIRS.key,
  TX_DENTON_DEMOCRATIC_CHAIRS.key,
  TX_BEXAR_REPUBLICAN_CHAIRS.key,
  TX_BRAZOS_REPUBLICAN_CHAIRS.key,
  TX_SMITH_REPUBLICAN_CHAIRS.key,
  TX_ELLIS_REPUBLICAN_CHAIRS.key,
  TX_RANDALL_REPUBLICAN_CHAIRS.key,
  TX_KENDALL_REPUBLICAN_CHAIRS.key,
  ...TX_PARTY_BATCH3_CONFIGS.map((s) => s.key),
  TX_LUBBOCK_REPUBLICAN_CHAIRS.key,
  TX_GILLESPIE_REPUBLICAN_CHAIRS.key,
  TX_ATASCOSA_REPUBLICAN_CHAIRS.key,
  TX_HAYS_DEMOCRATIC_CHAIRS.key,
  TX_ROCKWALL_REPUBLICAN_CHAIRS.key,
  TX_DALLAS_DEMOCRATIC_CHAIRS.key,
  TX_FORT_BEND_REPUBLICAN_CHAIRS.key,
  TX_TARRANT_DEMOCRATIC_CHAIRS.key,
  TX_DALLAS_REPUBLICAN_CHAIRS.key,
  TX_GRAYSON_REPUBLICAN_CHAIRS.key,
  TX_HAYS_REPUBLICAN_CHAIRS.key,
  TX_COURTS,
  TX_DISTRICT,
  TX_STATUTORY,
  TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
];

/**
 * Evaluates Texas Secretary of State precinct chair export rows against the loaded Texas precinct
 * map via `deriveTxSosUnlistedChairs`, enforcing the 7,000-row alarm floor, unknown-stays-unknown
 * guard, map parity hold, name clash hold, and zero-PII contract.
 */
export function evaluateTxSosUnlistedPrecinctChairs(input: {
  readonly stateRows: readonly TxSosChairRecord[];
  readonly mapPrecinctsByCounty: ReadonlyMap<string, readonly string[]>;
  readonly asOf: string;
  readonly minTotalRows?: number;
  readonly sourceUrl?: string;
}): TxUnlistedAnalysis {
  return deriveTxSosUnlistedChairs({
    stateRows: input.stateRows,
    mapPrecinctsByCounty: input.mapPrecinctsByCounty,
    asOf: input.asOf,
    minTotalRows: input.minTotalRows ?? TX_SOS_MIN_TOTAL_ROWS,
    ...(input.sourceUrl !== undefined ? { sourceUrl: input.sourceUrl } : {}),
  });
}
