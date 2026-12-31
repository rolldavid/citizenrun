import type { DirectoryReader } from './types.ts';
import {
  CA_STREAMLINE_DISTRICTS,
  readCaStreamlineDistricts,
} from '../../../sources/state-local-rosters/ca-streamline-districts.ts';
import {
  RURAL_WATER_IMPACT_SOURCE,
  readRuralWaterImpactBoards,
} from '../../../sources/state-local-rosters/rural-water-impact.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  CA_LA_COUNTY_ELECTIONS,
  readCaLaCountyElections,
} from '../../../sources/state-local-rosters/ca-la-county-elections.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { CA_ROSTER, readCaliforniaRoster } from '../../../sources/state-local-rosters/ca.ts';
import {
  CA_COUNTY_ELECTIONS,
  readCaCountyElections,
} from '../../../sources/state-local-rosters/ca-county-elections.ts';
import {
  CA_SANJOSE_COUNCIL,
  readSanJoseCouncil,
} from '../../../sources/state-local-rosters/ca-sanjose-council.ts';
import { caCountySources, readCaCounty } from '../../../sources/state-local-rosters/ca-county.ts';
import {
  CA_SF_OFFICIALS,
  readSfOfficials,
} from '../../../sources/state-local-rosters/ca-sf-officials.ts';
import {
  CA_LA_OFFICIALS,
  readLaCityOfficials,
} from '../../../sources/state-local-rosters/ca-la-officials.ts';
import {
  CA_ALAMEDA_SUPERVISORS,
  readAlamedaSupervisors,
} from '../../../sources/state-local-rosters/ca-alameda-supervisors.ts';
import {
  CA_ALAMEDA_YOLO_ROSTERS,
  readCaAlamedaYoloRosters,
} from '../../../sources/state-local-rosters/ca-alameda-yolo.ts';
import {
  CA_RIVERSIDE_COUNCIL,
  readRiversideCouncil,
} from '../../../sources/state-local-rosters/ca-riverside-council.ts';
import {
  CA_SANDIEGO_SUPERVISORS,
  readSanDiegoSupervisors,
} from '../../../sources/state-local-rosters/ca-sandiego-supervisors.ts';
import {
  CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE,
  readCaSanDiegoDemocraticCentralCommittee,
  CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE,
  readCaSanMateoDemocraticCentralCommittee,
} from '../../../sources/state-local-rosters/ca-party-batch17.ts';
import {
  CA_ALAMEDA_CENTRAL_COMMITTEE,
  CA_COUNTY_CENTRAL_COMMITTEE_SOURCES,
  CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE,
  CA_PARTY_PAGE_CONFIGS,
  CA_RIVERSIDE_CENTRAL_COMMITTEE,
  CA_SAN_BERNARDINO_CENTRAL_COMMITTEE,
  CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE,
  CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE,
  readCaAlamedaCentralCommittee,
  readCaKernDemocraticCentralCommittee,
  readCaOrangeDemocraticCentralCommittee,
  readCaOrangeRepublicanCentralCommittee,
  readCaPartyPage,
  readCaRiversideCentralCommittee,
  readCaSanBernardinoCentralCommittee,
  readCaSanDiegoRepublicanCentralCommittee,
  readCaVenturaRepublicanCentralCommittee,
} from '../../../sources/state-local-rosters/ca-party-county-committees.ts';
import {
  CA_CIVERA_PARTY_SPECS,
  readCaCiveraCentralCommittee,
} from '../../../sources/state-local-rosters/ca-civera-party.ts';
import {
  CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE,
  readLaDemocraticCentralCommittee,
  CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE,
  readSfDemocraticCentralCommittee,
  CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE,
  readSantaClaraDemocraticCentralCommittee,
  CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE,
  readSacramentoDemocraticCentralCommittee,
} from '../../../sources/state-local-rosters/ca-party-batch14.ts';
import {
  CA_ALAMEDA_JUDGES,
  readCaAlamedaJudges,
} from '../../../sources/state-local-rosters/ca-alameda-judges.ts';
import {
  CA_APPELLATE_JUDGES,
  readCaAppellateJudges,
} from '../../../sources/state-local-rosters/ca-appellate-judges.ts';
import {
  CA_FRESNO_JUDGES,
  readCaFresnoJudges,
} from '../../../sources/state-local-rosters/ca-fresno-judges.ts';
import {
  CA_MARIN_JUDGES,
  readCaMarinJudges,
} from '../../../sources/state-local-rosters/ca-marin-judges.ts';
import {
  CA_MONTEREY_JUDGES,
  readCaMontereyJudges,
} from '../../../sources/state-local-rosters/ca-monterey-judges.ts';
import { CA_OC_JUDGES, readCaOcJudges } from '../../../sources/state-local-rosters/ca-oc-judges.ts';
import {
  CA_STANISLAUS_JUDGES,
  readCaStanislausJudges,
} from '../../../sources/state-local-rosters/ca-stanislaus-judges.ts';
import {
  CA_GOV_JUDICIAL_APPOINTMENTS,
  readCaGovJudicialAppointments,
} from '../../../sources/state-local-rosters/ca-gov-judicial-appointments.ts';
import {
  CA_FRESNO_COUNCIL,
  readFresnoCouncil,
} from '../../../sources/state-local-rosters/ca-fresno-council.ts';
import {
  CA_LONGBEACH_OFFICIALS,
  readLongBeachOfficials,
} from '../../../sources/state-local-rosters/ca-longbeach-council.ts';
import {
  CA_SACRAMENTO_COUNCIL,
  readSacramentoCouncil,
} from '../../../sources/state-local-rosters/ca-sacramento-council.ts';
import {
  CA_CDAA_ATTORNEYS,
  readCaCdaaAttorneys,
} from '../../../sources/state-local-rosters/ca-cdaa-attorneys.ts';
import {
  CA_CAA_OFFICERS,
  readCaCaaOfficers,
} from '../../../sources/state-local-rosters/ca-caa-officers.ts';
import {
  CA_CACTTC_COUNTY_WEBSITES,
  readCaCacttcCountyWebsites,
} from '../../../sources/state-local-rosters/ca-cacttc-county-websites.ts';
import {
  CA_LAFCO_DISTRICTS,
  readCaLafcoDistricts,
} from '../../../sources/state-local-rosters/ca-lafco-districts.ts';
import {
  CA_BOE_OFFICERS,
  readCaBoeOfficers,
} from '../../../sources/state-local-rosters/ca-boe-officers.ts';
import {
  CA_BART_BOARD,
  readCaBartBoard,
} from '../../../sources/state-local-rosters/ca-bart-board.ts';
import {
  CA_CDIAC_BOND_STATEMENTS,
  readCaCdiacBondStatements,
} from '../../../sources/state-local-rosters/ca-cdiac-bond-statements.ts';
import {
  CA_SACRAMENTO_SUPERVISORS,
  readCaSacramentoSupervisors,
} from '../../../sources/state-local-rosters/ca-sacramento-supervisors.ts';
import {
  CA_SANMATEO_JUDGES,
  readCaSanMateoJudges,
} from '../../../sources/state-local-rosters/ca-sanmateo-judges.ts';
import {
  CA_SANTABARBARA_JUDGES,
  readCaSantaBarbaraJudges,
} from '../../../sources/state-local-rosters/ca-santabarbara-judges.ts';
import {
  CA_SANTACRUZ_JUDGES,
  readCaSantaCruzJudges,
} from '../../../sources/state-local-rosters/ca-santacruz-judges.ts';
import {
  CA_SDUSD_BOARD,
  readCaSdusdBoard,
} from '../../../sources/state-local-rosters/ca-sdusd-board.ts';
import {
  CA_SFUSD_BOARD,
  readCaSfusdBoard,
} from '../../../sources/state-local-rosters/ca-sfusd-board.ts';
import {
  CA_SOLANO_JUDGES,
  readCaSolanoJudges,
} from '../../../sources/state-local-rosters/ca-solano-judges.ts';
import {
  CA_SONOMA_JUDGES,
  readCaSonomaJudges,
} from '../../../sources/state-local-rosters/ca-sonoma-judges.ts';
import {
  CA_OCDE_SCHOOL_BOARDS,
  readCaOcdeSchoolBoards,
} from '../../../sources/state-local-rosters/ca-ocde-school-boards.ts';
import {
  CA_KERN_JUDGES,
  readCaKernJudges,
} from '../../../sources/state-local-rosters/ca-kern-judges.ts';
import {
  CA_VENTURA_JUDGES,
  readCaVenturaJudges,
} from '../../../sources/state-local-rosters/ca-ventura-judges.ts';
import {
  CA_BUTTE_JUDGES,
  CA_GLENN_JUDGES,
  CA_PLACER_JUDGES,
  CA_SANTACLARA_JUDGES,
  CA_SF_JUDGES,
  CA_TUOLUMNE_JUDGES,
  readCaButteJudges,
  readCaGlennJudges,
  readCaPlacerJudges,
  readCaSantaClaraJudges,
  readCaSfJudges,
  readCaTuolumneJudges,
} from '../../../sources/state-local-rosters/ca-superior-judges-extra.ts';
import {
  CA_SANDIEGO_COUNCIL,
  readCaSanDiegoCouncil,
} from '../../../sources/state-local-rosters/ca-sandiego-council.ts';
import {
  CA_DEM_DELEGATES,
  readCaDemDelegates,
} from '../../../sources/state-local-rosters/ca-dem-delegates.ts';
import {
  CA_CEDA_2024_WINNERS,
  readCaCeda2024Winners,
} from '../../../sources/state-local-rosters/ca-ceda-winners.ts';
import {
  CA_CFMR009_UNOPPOSED,
  readCaCfmr009Unopposed,
} from '../../../sources/state-local-rosters/ca-cfmr009-unopposed.ts';
import {
  CA_SAN_DIEGO_ELECTIONS,
  readCaSanDiegoElections,
} from '../../../sources/state-local-rosters/ca-san-diego.ts';
import {
  CA_HUMBOLDT_DISCLOSURE_BOARDS,
  CA_SOLANO_DISCLOSURE_BOARDS,
  readCaHumboldtDisclosureBoards,
  readCaSolanoDisclosureBoards,
} from '../../../sources/state-local-rosters/ca-disclosure-docs.ts';
import {
  LA_NEIGHBORHOOD_COUNCILS,
  readLaNeighborhoodCouncils,
} from '../../../sources/state-local-rosters/la-neighborhood-councils.ts';
import {
  CA_COE_SCHOOL_BOARDS,
  readCaCoeSchoolBoards,
} from '../../../sources/state-local-rosters/ca-coe-school-boards.ts';

export const READERS: readonly DirectoryReader[] = [
  [CA_ROSTER.key, (ctx) => readCaliforniaRoster(ctx)],
  [CA_COUNTY_ELECTIONS.key, (ctx) => readCaCountyElections(ctx)],
  [CA_SANJOSE_COUNCIL.key, (ctx) => readSanJoseCouncil(ctx)],
  [CA_BOE_OFFICERS.key, readCaBoeOfficers],
  ...caCountySources.map((s): DirectoryReader => [s.key, (ctx) => readCaCounty(ctx, s)]),
  [CA_SF_OFFICIALS.key, readSfOfficials],
  [CA_LA_OFFICIALS.key, readLaCityOfficials],
  [CA_FRESNO_COUNCIL.key, readFresnoCouncil],
  [CA_LONGBEACH_OFFICIALS.key, readLongBeachOfficials],
  [CA_SACRAMENTO_COUNCIL.key, readSacramentoCouncil],
  [CA_SACRAMENTO_SUPERVISORS.key, readCaSacramentoSupervisors],
  [CA_SANDIEGO_SUPERVISORS.key, readSanDiegoSupervisors],
  [CA_ALAMEDA_SUPERVISORS.key, readAlamedaSupervisors],
  [CA_RIVERSIDE_COUNCIL.key, readRiversideCouncil],
  [CA_SFUSD_BOARD.key, readCaSfusdBoard],
  [CA_SDUSD_BOARD.key, readCaSdusdBoard],
  [CA_OCDE_SCHOOL_BOARDS.key, readCaOcdeSchoolBoards],
  [CA_BART_BOARD.key, readCaBartBoard],
  [CA_SANMATEO_JUDGES.key, readCaSanMateoJudges],
  [CA_SANTABARBARA_JUDGES.key, readCaSantaBarbaraJudges],
  [CA_SOLANO_JUDGES.key, readCaSolanoJudges],
  [CA_SANTACRUZ_JUDGES.key, readCaSantaCruzJudges],
  [CA_SONOMA_JUDGES.key, readCaSonomaJudges],
  [CA_CDAA_ATTORNEYS.key, readCaCdaaAttorneys],
  [CA_CAA_OFFICERS.key, readCaCaaOfficers],
  [CA_CACTTC_COUNTY_WEBSITES.key, readCaCacttcCountyWebsites],
  [CA_LAFCO_DISTRICTS.key, (ctx) => readCaLafcoDistricts(ctx)],
  [CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readLaDemocraticCentralCommittee(ctx)],
  [CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readSfDemocraticCentralCommittee(ctx)],
  [
    CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readSantaClaraDemocraticCentralCommittee(ctx),
  ],
  [
    CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readSacramentoDemocraticCentralCommittee(ctx),
  ],
  [CA_APPELLATE_JUDGES.key, (ctx) => readCaAppellateJudges(ctx)],
  [CA_KERN_JUDGES.key, readCaKernJudges],
  [CA_VENTURA_JUDGES.key, readCaVenturaJudges],
  [CA_SANDIEGO_COUNCIL.key, readCaSanDiegoCouncil],
  [CA_OC_JUDGES.key, (ctx) => readCaOcJudges(ctx)],
  [CA_ALAMEDA_JUDGES.key, (ctx) => readCaAlamedaJudges(ctx)],
  [CA_FRESNO_JUDGES.key, (ctx) => readCaFresnoJudges(ctx)],
  [CA_STANISLAUS_JUDGES.key, (ctx) => readCaStanislausJudges(ctx)],
  [CA_MONTEREY_JUDGES.key, (ctx) => readCaMontereyJudges(ctx)],
  [CA_MARIN_JUDGES.key, (ctx) => readCaMarinJudges(ctx)],
  [CA_SF_JUDGES.key, (ctx) => readCaSfJudges(ctx)],
  [CA_SANTACLARA_JUDGES.key, (ctx) => readCaSantaClaraJudges(ctx)],
  [CA_PLACER_JUDGES.key, (ctx) => readCaPlacerJudges(ctx)],
  [CA_BUTTE_JUDGES.key, (ctx) => readCaButteJudges(ctx)],
  [CA_TUOLUMNE_JUDGES.key, (ctx) => readCaTuolumneJudges(ctx)],
  [CA_GLENN_JUDGES.key, (ctx) => readCaGlennJudges(ctx)],
  [
    CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readCaSanDiegoDemocraticCentralCommittee(ctx),
  ],
  [
    CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readCaSanMateoDemocraticCentralCommittee(ctx),
  ],
  ...CA_PARTY_PAGE_CONFIGS.map((cfg): DirectoryReader => [
    cfg.key,
    (ctx) => readCaPartyPage(ctx, cfg),
  ]),
  [
    CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE.key,
    (ctx) => readCaOrangeRepublicanCentralCommittee(ctx),
  ],
  [
    CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE.key,
    (ctx) => readCaOrangeDemocraticCentralCommittee(ctx),
  ],
  [CA_RIVERSIDE_CENTRAL_COMMITTEE.key, (ctx) => readCaRiversideCentralCommittee(ctx)],
  [CA_ALAMEDA_CENTRAL_COMMITTEE.key, (ctx) => readCaAlamedaCentralCommittee(ctx)],
  [CA_SAN_BERNARDINO_CENTRAL_COMMITTEE.key, (ctx) => readCaSanBernardinoCentralCommittee(ctx)],
  [
    CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE.key,
    (ctx) => readCaSanDiegoRepublicanCentralCommittee(ctx),
  ],
  [
    CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE.key,
    (ctx) => readCaVenturaRepublicanCentralCommittee(ctx),
  ],
  [CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readCaKernDemocraticCentralCommittee(ctx)],
  ...CA_CIVERA_PARTY_SPECS.map((spec): DirectoryReader => [
    spec.key,
    (ctx) => readCaCiveraCentralCommittee(ctx, spec),
  ]),
  [CA_GOV_JUDICIAL_APPOINTMENTS.key, (ctx) => readCaGovJudicialAppointments(ctx)],
  [CA_DEM_DELEGATES.key, (ctx) => readCaDemDelegates(ctx)],
  [CA_CEDA_2024_WINNERS.key, (ctx) => readCaCeda2024Winners(ctx)],
  [CA_CFMR009_UNOPPOSED.key, (ctx) => readCaCfmr009Unopposed(ctx)],
  [CA_LA_COUNTY_ELECTIONS.key, (ctx) => readCaLaCountyElections(ctx)],
  [CA_SAN_DIEGO_ELECTIONS.key, (ctx) => readCaSanDiegoElections(ctx)],
  [CA_SOLANO_DISCLOSURE_BOARDS.key, (ctx) => readCaSolanoDisclosureBoards(ctx)],
  [CA_HUMBOLDT_DISCLOSURE_BOARDS.key, (ctx) => readCaHumboldtDisclosureBoards(ctx)],
  [LA_NEIGHBORHOOD_COUNCILS.key, (ctx) => readLaNeighborhoodCouncils(ctx)],
  [CA_STREAMLINE_DISTRICTS.key, (ctx) => readCaStreamlineDistricts(ctx)],
  [RURAL_WATER_IMPACT_SOURCE.key, (ctx) => readRuralWaterImpactBoards(ctx, 'CA')],
  [CA_ALAMEDA_YOLO_ROSTERS.key, (ctx) => readCaAlamedaYoloRosters(ctx)],
  [CA_COE_SCHOOL_BOARDS.key, (ctx) => readCaCoeSchoolBoards(ctx)],
  ...countyLocalDirectoryReaders('CA'),
  civicPatchVerifiedReader('CA'),
  [CA_CDIAC_BOND_STATEMENTS.key, (ctx) => readCaCdiacBondStatements(ctx)],
];

export const GATED_READERS: readonly string[] = [
  ...caCountySources.map((s) => s.key),
  CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
  ...CA_COUNTY_CENTRAL_COMMITTEE_SOURCES.map((s) => s.key),
  CA_DEM_DELEGATES.key,
  ...CA_CIVERA_PARTY_SPECS.map((s) => s.key),
];
