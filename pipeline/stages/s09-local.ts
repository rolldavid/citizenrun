// Stage 9b (PIPE-local-bodies, D-945: daily): local officeholders, vacancy statements and meeting
// times from the office records and events of each discovered Legistar client's main body, local
// mayors and county executives from Wikidata `P39`, and their Commons photos (D-333, D-942).
// One process a day spends at most 700 requests on webapi.legistar.com (D-770); clients
// are read oldest first, and a client not read today keeps the holders of its stored records.
// With its roster readers (PIPE-known-bodies step 3; D-1016, D-1017 B4) it also places the state
// judges, the special-district directors, the state directories' local officials, the governing
// bodies' members and stage 6's roster holders, merges them with the Legistar and Wikidata holders
// by PIPE-confidence, and adds the facts the directories, body pages, charters and pension reports
// state. A roster source is read again when it is due; its stored read is re-matched every day.
import { wikidataReceipts } from './local/wikidata-retention.ts';
import { directoryCheck, directoryDetail, directorySchedule } from './local/directory-access.ts';
import {
  CARRIED_DIRECTORY_OUTCOMES,
  LOCAL_TERM_END_HOLD_DAYS,
  evaluateLocalTermHold,
  isRosterReadKept,
  shouldKeepPreviousDirectoryRows,
  type LocalTermHoldResult,
} from './local/roster-retention.ts';
import {
  BElectionSchema,
  BResultSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  SafeUrlSchema,
  looksPersonal,
  nameKey,
  parseName,
  personSlug,
} from '@citizenrun/shared';
import type {
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  FieldMetaRow,
  MeetingTime,
  PhotoRecord,
} from '@citizenrun/shared';
import { z } from 'zod';
import { loadBodiesRegisters } from '../crawl/bodies-discover.ts';
import type { SiteCandidate } from '../crawl/bodies-discover.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { seatKey, seatLabelOf } from '../crawlers/parsers/bodies/index.ts';
import { meetingClassesOf } from '../crawlers/parsers/bodies/sentences.ts';
import { contactFreeQuote, termEndDate } from '../extract/holder-details.ts';
import { HolderRowSchema, S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import type { HolderRow } from '../extract/stage6-files.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { loadSources } from '../lib/data-files.ts';
import { loadLegistarDiscovery } from '../lib/data-files-local.ts';
import type { LegistarDiscovery, LegistarDiscoveryClient } from '../lib/data-files-local.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { createCorpusLawClient } from '../lib/fetch/recipes/corpus-law.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { repoRoot } from '../lib/paths.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule, StageResult } from '../lib/runner.ts';
import { stateByCode } from '../lib/states.ts';
import {
  ATTEMPTS_FILE,
  evidenceDigest,
  fieldDigest,
  zeroYieldDigest,
} from '../ops/collection/attempts.ts';
import type { Attempt } from '../ops/collection/attempts.ts';
import { CAPACITY_FILE, capacityCheck } from '../ops/collection/roster-capacity.ts';
import type { CapacityCheck } from '../ops/collection/roster-capacity.ts';
import { combineJudges, readAocDirectories } from '../sources/aoc-rosters.ts';
import {
  CoopElectionRowSchema,
  PENSION_SYSTEMS,
  coopTargets,
  dueTargets,
  pensionElectorate,
  pensionTargets,
  readElectionTargets,
} from '../sources/coop-elections.ts';
import { COOP_SITES_FILE, CoopSiteLeadSchema, withCoopSites } from '../sources/coop-sites.ts';
import type { CoopElectionRow, CoopSite, PensionEntry } from '../sources/coop-elections.ts';
import {
  CharterRecordSchema,
  charterOfficePatch,
  hydrateCharters,
  matchCharterUnit,
  recordsOfState,
} from '../sources/corpus-charters.ts';
import type { CharterPassResult, CharterRecord, CharterUnit } from '../sources/corpus-charters.ts';
import {
  COURTLISTENER_BULK_ORIGIN,
  courtListenerJudges,
  judgeHolderRows,
  placeJudges,
} from '../sources/courtlistener.ts';
import type { JudgeRecord } from '../sources/courtlistener.ts';
import { DatasetFileMissingError, DatasetUnavailableError } from '../sources/dataset.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import {
  LEGISTAR_HOST,
  LEGISTAR_PERSONS_PER_CALL,
  LegistarError,
  legistarBodies,
  legistarEvents,
  legistarOfficeRecords,
  legistarPersons,
  legistarUrl,
} from '../sources/legistar.ts';
import type { LegistarEvent, LegistarPerson } from '../sources/legistar.ts';
import { registeredFireDistrictSites } from '../sources/fire-district-sites.ts';
import {
  SdDistrictSchema,
  SdHeaderError,
  SdHolderRowSchema,
  linkSdHolders,
  loadDolaDistricts,
  loadSpdpidRoster,
  sdHolderProof,
  sdSiteCandidates,
} from '../sources/sd-rosters.ts';
import type { SdDistrict, SdHolderRow, SdLink, SdOffice } from '../sources/sd-rosters.ts';
import {
  PA_PLEAS,
  paPleasPeriod,
  readPaPleas,
} from '../sources/state-local-rosters/pa-common-pleas.ts';
import {
  OH_COURTS,
  ohCourtPeriod,
  readOhCourts,
} from '../sources/state-local-rosters/oh-courts.ts';
import {
  AK_COUNCILS,
  akCouncilPeriod,
  readAkCouncils,
} from '../sources/state-local-rosters/ak-councils.ts';
import { akCouncilSeats } from './local/ak-councils.ts';
import { IN_AIM, aimPeriod, readInAim } from '../sources/state-local-rosters/in-aim.ts';
import { aimSeats } from './local/in-aim.ts';
import {
  KY_COURTS,
  kyCourtPeriod,
  loadKyDistrictBaseline,
  readKyCourts,
} from '../sources/state-local-rosters/ky-courts.ts';
import { kyCourtSeats } from './local/ky-courts.ts';
import { ohSeats } from './local/oh-courts.ts';
import { CO_COURTS, coPeriod, readCoCourts } from '../sources/state-local-rosters/co-courts.ts';
import {
  CO_DOLA_WEBSITES,
  readCoDolaWebsites,
} from '../sources/state-local-rosters/co-dola-websites.ts';
import { coSeats } from './local/co-courts.ts';
import {
  wvOffices,
  wvOfficeDay,
  isWvOffice,
  readWvOfficers,
} from '../sources/state-local-rosters/wv-officers.ts';
import { WV_COURTS, wvPeriod, readWvCourts } from '../sources/state-local-rosters/wv-courts.ts';
import { wvSeats } from './local/wv-courts.ts';
import { paPleasSeats } from './local/pa-common-pleas.ts';
import {
  AZ_APPELLATE_JUDGES,
  readAzAppellateJudges,
} from '../sources/state-local-rosters/az-appellate-judges.ts';
import {
  AZ_MARICOPA_JUDGES,
  readAzMaricopaJudges,
} from '../sources/state-local-rosters/az-maricopa-judges.ts';
import {
  GA_APPELLATE_JUDGES,
  readGaAppellateJudges,
} from '../sources/state-local-rosters/ga-appellate-judges.ts';
import {
  ID_TRIAL_JUDGES,
  readIdTrialJudges,
} from '../sources/state-local-rosters/id-trial-judges.ts';
import {
  IL_SUPREME_COURT,
  readIlSupremeCourt,
} from '../sources/state-local-rosters/il-supreme-court.ts';
import {
  KY_APPELLATE_JUDGES,
  readKyAppellateJudges,
} from '../sources/state-local-rosters/ky-appellate-judges.ts';
import {
  MT_SUPREME_COURT,
  readMtSupremeCourt,
} from '../sources/state-local-rosters/mt-supreme-court.ts';
import {
  OH_SUPREME_COURT,
  readOhSupremeCourt,
} from '../sources/state-local-rosters/oh-supreme-court.ts';
import { OR_JUDGES, readOrJudges } from '../sources/state-local-rosters/or-judges.ts';
import { PA_MDJ, readPaMdj } from '../sources/state-local-rosters/pa-magisterial-judges.ts';
import {
  SD_SUPREME_COURT,
  readSdSupremeCourt,
} from '../sources/state-local-rosters/sd-supreme-court.ts';
import { WA_COURTS, readWaCourts } from '../sources/state-local-rosters/wa-courts.ts';
import {
  hasStateJudgeBatch2,
  isStateJudgeBatch2Directory,
  stateJudgeSeatsBatch2,
} from './local/state-judges-batch2.ts';
import {
  CA_ROSTER,
  holdStaleCaliforniaCityBlocks,
  readCaliforniaRoster,
} from '../sources/state-local-rosters/ca.ts';
import {
  AR_CIRCUITS,
  circuitPeriod,
  readCircuitJudges,
} from '../sources/state-local-rosters/ar-courts.ts';
import { arCircuitSeats } from './local/ar-courts.ts';
import {
  arCounties,
  arPeriod,
  AR_COUNTY_TERM_END,
  readArkansas,
} from '../sources/state-local-rosters/ar.ts';
import {
  KY_COUNTY_TERM_END,
  kyPeriod,
  kySources,
  readKentucky,
} from '../sources/state-local-rosters/ky.ts';
import {
  KY_PVA_NEW_TERM_START,
  kentuckySeats,
  kyCertifiedNov2026WinnersByOffice,
  kyKacoRowAcceptedAfterTurnover,
  type KyCertifiedNov2026Winners,
} from './local/kentucky.ts';
import {
  conservationDay,
  conservationGroups,
  readConservation,
} from '../sources/state-local-rosters/ky-conservation.ts';
import { weeklyRotation } from '../sources/state-local-rosters/weekly.ts';
import { SC_DNR, scDnrPeriod, readScDnr } from '../sources/state-local-rosters/sc-conservation.ts';
import { scDnrSeats } from './local/sc-conservation.ts';
import { conservationSeats } from './local/ky-conservation.ts';
import { arkansasSeats } from './local/arkansas.ts';
import { okCounties, okCurrent, readOklahoma } from '../sources/state-local-rosters/ok.ts';
import { oklahomaSeats } from './local/oklahoma.ts';
import {
  leagueFallback,
  municipalMayorTargets,
  municipalMayorSeats,
  isMunicipalMayor,
  leagueRotation,
  retainLeague,
} from './local/municipal-mayors.ts';
import {
  extensionDays,
  extensionDay,
  readExtensionGroups,
} from '../sources/state-local-rosters/ia-extension.ts';
import { leagueDays, readIaGroups } from '../sources/state-local-rosters/ia-league.ts';
import type { LeagueTarget } from '../sources/state-local-rosters/municipal-profiles.ts';
import { mascDays, readMascGroups } from '../sources/state-local-rosters/sc-masc.ts';
import { iowaDirectories, readIowaOfficials } from '../sources/state-local-rosters/ia.ts';
import {
  mnTownships,
  readTownships,
  townshipYear,
} from '../sources/state-local-rosters/mn-townships.ts';
import { IASB_INDEX } from '../sources/state-local-rosters/il-iasb.ts';
import { checkIasb } from './local/il-iasb.ts';
import { IL_UNITS } from '../sources/state-local-rosters/il-comptroller.ts';
import {
  IllinoisState,
  checkIllinois,
  illinoisTargets,
  illinoisHoldings,
  isIllinoisTownshipSupervisorRef,
  isIllinoisTownshipYearbookDirectory,
  pendingIllinois,
  inIllinoisPeriod,
  reconcileIllinoisSupervisors,
} from './local/illinois.ts';
import { pennsylvaniaSeats } from './local/pennsylvania.ts';
import { townshipSeats } from './local/minnesota.ts';
import {
  TX_STATUTORY,
  readTexasStatutoryJudges,
} from '../sources/state-local-rosters/tx-statutory.ts';
import { texasDistrictSeats } from './local/texas-district.ts';
import {
  TX_DISTRICT,
  readTexasDistrictJudges,
} from '../sources/state-local-rosters/tx-district.ts';
import { retainTaxCheck, txTaxRotation, txTaxSeats, txTaxTargets } from './local/texas-tax.ts';
import {
  isTxTax,
  readTexasTaxGroups,
  txTaxDays,
  type TaxTarget,
} from '../sources/state-local-rosters/tx-tax.ts';
import { louisianaSeats } from './local/louisiana.ts';
import {
  LA_LOCAL_OFFICIALS,
  readLaLocalOfficials,
} from '../sources/state-local-rosters/la-officials.ts';
import { LA_JUDGES, readLaJudges } from '../sources/state-local-rosters/la-judges.ts';
import {
  OR_BLUEBOOK_CITIES,
  readOrBlueBookCities,
} from '../sources/state-local-rosters/or-cities.ts';
import {
  VT_CLERKS_TREASURERS,
  readVtClerksTreasurers,
  vtClerkTreasurerTitle,
} from '../sources/state-local-rosters/vt-clerks.ts';
import {
  CA_COUNTY_ELECTIONS,
  caCountyClerkTitle,
  readCaCountyElections,
} from '../sources/state-local-rosters/ca-county-elections.ts';
import {
  CA_SANJOSE_COUNCIL,
  readSanJoseCouncil,
} from '../sources/state-local-rosters/ca-sanjose-council.ts';
import {
  CO_DENVER_COURTS,
  readDenverCourtJudges,
} from '../sources/state-local-rosters/co-denver-courts.ts';
import { coDenverSeats } from './local/co-denver-courts.ts';
import {
  laSources,
  readLaOfficials,
  laPeriod,
} from '../sources/state-local-rosters/la-parishes.ts';
import { ksSeats } from './local/kansas.ts';
import {
  ksTownships,
  ksPeriod,
  readKsTownships,
} from '../sources/state-local-rosters/ks-townships.ts';
import {
  KS_EVEN_YEAR_CITIES_SOURCE,
  readKsEvenYearCities,
} from '../sources/state-local-rosters/ks-even-year-cities.ts';
import { ndSeats } from './local/north-dakota.ts';
import {
  ndTownships,
  readNdTownships,
  ndPeriod,
} from '../sources/state-local-rosters/nd-townships.ts';
import { texasCourtSeats } from './local/texas-courts.ts';
import {
  TX_COURTS,
  TX_COURT_TERM_END,
  txCourtPeriod,
  txDistrictCourtPeriod,
  txStatutoryCourtPeriod,
  readTexasCountyCourts,
} from '../sources/state-local-rosters/tx-courts.ts';
import { mississippiSeats } from './local/mississippi.ts';
import { MS_DIRECTORY, msCurrent, readMississippi } from '../sources/state-local-rosters/ms.ts';
import { iowaSeats, iowaCountyConflicts } from './local/iowa.ts';
import { njMayorSeats } from './local/nj-mayors.ts';
import {
  SUSSEX_COMMITTEE,
  readSussex,
  sussexPeriod,
} from '../sources/state-local-rosters/nj-sussex.ts';
import { sussexSeats } from './local/nj-sussex.ts';
import { NJ_DCA, njPeriod, readNjMayors } from '../sources/state-local-rosters/nj-mayors.ts';
import {
  NJ_DOS_COUNTY_CLERKS,
  njCountyClerkTitle,
  readNjCountyClerks,
} from '../sources/state-local-rosters/nj-county-clerks.ts';
import { NJ_GOV_WEBSITES, readNjWebsites } from '../sources/state-local-rosters/nj-websites.ts';
import { isSiteKey, siteDay, sitesFor } from '../sources/state-local-rosters/officer-sites.ts';
import { unitHosts } from '../sources/state-local-rosters/official-site.ts';
import { readOfficerSite } from '../sources/state-local-rosters/site-officers.ts';
import { directOfficerSeats, sameOfficerSite } from './local/officer-sites.ts';
import {
  GA_SHERIFFS,
  readGaSheriffs,
  gaCurrent,
} from '../sources/state-local-rosters/ga-sheriffs.ts';
import { GA_TAX, gaTaxPeriod, readGaTax } from '../sources/state-local-rosters/ga-tax.ts';
import { GA_CLERKS, readGaClerks } from '../sources/state-local-rosters/ga-clerks.ts';
import { singleCountySeats, singleCountySource, singleCountyParty } from './local/single-county.ts';
import {
  caCountySources,
  readCaCounty,
  caCountyPeriod,
} from '../sources/state-local-rosters/ca-county.ts';
import { FL_DOS, readFloridaDos } from '../sources/state-local-rosters/fl.ts';
import { MD_MANUAL, readMarylandManual } from '../sources/state-local-rosters/md.ts';
import { mtaTargets, mtaSeats, mtaRotation, retainMta } from './local/mi-mta.ts';
import {
  isMta,
  mtaDays,
  readMtaGroups,
  type MtaTarget,
} from '../sources/state-local-rosters/mi-mta.ts';
import { MI_SOS, readMichiganSos } from '../sources/state-local-rosters/mi.ts';
import {
  illinoisTownships,
  readIllinoisTownships,
  ilTownPeriod,
  isIllinoisTownship,
} from '../sources/state-local-rosters/il-townships.ts';
import {
  rockIsland,
  registerPeriod,
  readIllinoisRegister,
} from '../sources/state-local-rosters/il-register.ts';
import { registerSeats } from './local/il-register.ts';
import { illinoisTownSeats } from './local/il-townships.ts';
import {
  IL_CIRCUIT_CLERKS,
  readIllinoisCircuitClerks,
  inIllinoisClerkScope,
  illinoisClerkOfficeTitle,
} from '../sources/state-local-rosters/il-clerks.ts';
import {
  SC_DIRECTORY,
  scPeriod,
  readScDirectory,
} from '../sources/state-local-rosters/sc-county.ts';
import { SC_EC_WINNERS, readScEcWinners } from '../sources/state-local-rosters/sc-ec-winners.ts';
import {
  SC_DEMOCRATIC_CHAIRS,
  readSouthCarolinaDemocraticChairs,
  southCarolinaChairUnit,
  southCarolinaChairOfficeTitle,
} from '../sources/state-local-rosters/sc-party.ts';
import { MN_SOS, readMinnesotaSos } from '../sources/state-local-rosters/mn.ts';
import {
  MO_MANUAL,
  inManualHoldPeriod,
  inManualPeriod,
  manualOfficeTitle,
  manualRoleStop,
  missouriManualDue,
  readMissouriManual,
} from '../sources/state-local-rosters/mo.ts';
import {
  AL_COUNTY_OFFICERS,
  alabamaOfficerTitle,
  readAlabamaCountyOfficers,
} from '../sources/state-local-rosters/al-officers.ts';
import {
  KS_COUNTY_CLERKS,
  kansasCountyClerkTitle,
  readKansasCountyClerks,
} from '../sources/state-local-rosters/ks-clerks.ts';
import {
  KY_COUNTY_WEBSITES,
  readKentuckyCountyWebsites,
} from '../sources/state-local-rosters/ky-websites.ts';
import {
  LA_MUNICIPAL_MAYORS,
  readLouisianaMunicipalMayors,
} from '../sources/state-local-rosters/la-mayors.ts';
import {
  MT_DISTRICT_CLERKS,
  montanaDistrictClerkTitle,
  readMontanaDistrictClerks,
} from '../sources/state-local-rosters/mt-clerks.ts';
import {
  NC_COUNTY_WEBSITES,
  readNorthCarolinaCountyWebsites,
} from '../sources/state-local-rosters/nc-websites.ts';
import {
  ND_COURTS_OFFICERS,
  northDakotaCourtOfficerTitle,
  readNorthDakotaCourtOfficers,
} from '../sources/state-local-rosters/nd-courts.ts';
import {
  NM_COUNTY_CLERKS,
  newMexicoClerkTitle,
  readNewMexicoCountyClerks,
} from '../sources/state-local-rosters/nm-clerks.ts';
import {
  OR_BLUEBOOK_COUNTIES,
  oregonBlueBookTitle,
  readOregonBlueBookCounties,
} from '../sources/state-local-rosters/or-bluebook.ts';
import {
  PA_COUNTY_WEBSITES,
  readPennsylvaniaCountyWebsites,
} from '../sources/state-local-rosters/pa-websites.ts';
import {
  UT_COUNTY_WEBSITES,
  readUtahCountyWebsites,
} from '../sources/state-local-rosters/ut-websites.ts';
import {
  WY_COUNTY_CLERKS,
  readWyomingCountyClerks,
  wyomingClerkTitle,
} from '../sources/state-local-rosters/wy-clerks.ts';
import { NC_SOG_FORMS, readNorthCarolinaForms } from '../sources/state-local-rosters/nc.ts';
import { NY_DOS_HANDBOOK, readNewYorkHandbook } from '../sources/state-local-rosters/ny.ts';
import {
  NY_LOCALITY_WEBSITES,
  readNewYorkLocalityWebsites,
} from '../sources/state-local-rosters/ny-websites.ts';
import {
  DE_LOCAL_WEBSITES,
  readDelawareLocalWebsites,
} from '../sources/state-local-rosters/de-websites.ts';
import {
  IA_LOCAL_WEBSITES,
  readIowaLocalWebsites,
} from '../sources/state-local-rosters/ia-websites.ts';
import {
  ND_CITY_WEBSITES,
  readNorthDakotaCityWebsites,
} from '../sources/state-local-rosters/nd-websites.ts';
import {
  RI_MUNICIPAL_WEBSITES,
  readRhodeIslandMunicipalWebsites,
} from '../sources/state-local-rosters/ri-websites.ts';
import {
  WA_PDC_OFFICIALS,
  readWaPdcOfficials,
  waPdcRowOfficeTitle,
} from '../sources/state-local-rosters/wa-pdc-officials.ts';
import {
  ohioCommitteeSources,
  ohioCommitteeSource,
  ohioCommitteeTitle,
  ohioCommitteeUnit,
  readOhioCommittee,
} from '../sources/state-local-rosters/oh-committee.ts';
import {
  ohioBatch5District,
  ohioBatch5Source,
  ohioBatch5Sources,
  ohioBatch5Title,
  ohioBatch5Unit,
  readOhioBatch5,
} from '../sources/state-local-rosters/oh-committee-batch5.ts';
import {
  ohioBatch4Sources,
  ohioBatch4Source,
  ohioBatch4Title,
  ohioBatch4District,
  ohioBatch4Unit,
  readOhioBatch4,
} from '../sources/state-local-rosters/oh-committee-batch4.ts';
import {
  ohioBatch7District,
  ohioBatch7Source,
  ohioBatch7Sources,
  ohioBatch7Title,
  ohioBatch7Unit,
  readOhioBatch7,
} from '../sources/state-local-rosters/oh-party-batch7.ts';
import {
  ohioBatch8Sources,
  ohioBatch8Source,
  ohioBatch8Title,
  ohioBatch8District,
  ohioBatch8Unit,
  readOhioBatch8,
} from '../sources/state-local-rosters/oh-party-batch8.ts';
import {
  SANGAMON_COMMITTEE,
  readSangamon,
  sangamonTitle,
  sangamonUnit,
} from '../sources/state-local-rosters/il-committee.ts';
import {
  MCHENRY_DEMOCRATIC_PCS,
  mchenryPeriod,
  mchenryTitle,
  mchenryUnit,
  readMcHenryDemocraticPcs,
} from '../sources/state-local-rosters/il-mchenry.ts';
import {
  MACON_DEMOCRATIC_PCS,
  maconDistrict,
  maconPeriod,
  maconTitle,
  maconUnit,
  readMaconDemocraticPcs,
} from '../sources/state-local-rosters/il-macon.ts';
import {
  WINNEBAGO_REPUBLICAN_PCS,
  winnebagoDistrict,
  winnebagoPeriod,
  winnebagoTitle,
  winnebagoUnit,
  readWinnebagoRepublicanPcs,
} from '../sources/state-local-rosters/il-winnebago.ts';
import {
  NEZ_PERCE_COMMITTEE,
  nezPerceDistrict,
  nezPercePeriod,
  nezPerceTitle,
  nezPerceUnit,
  readNezPerceCommittee,
} from '../sources/state-local-rosters/id-nez-perce.ts';
import {
  BINGHAM_COMMITTEE,
  binghamDistrict,
  binghamPeriod,
  binghamTitle,
  binghamUnit,
  readBinghamCommittee,
} from '../sources/state-local-rosters/id-bingham.ts';
import {
  HENRY_OH_COMMITTEE,
  henryDistrict,
  henryPeriod,
  henryTitle,
  henryUnit,
  readHenryCommittee,
} from '../sources/state-local-rosters/oh-henry.ts';
import {
  MD_CARROLL_PARTY,
  carrollPartyPeriod,
  readCarrollParty,
} from '../sources/state-local-rosters/md-carroll-party.ts';
import {
  MD_CALVERT_REPUBLICAN_COMMITTEE,
  MD_PARTY_BATCH2_SOURCES,
  mdBatch2Period,
  readCalvertParty,
} from '../sources/state-local-rosters/md-party-batch2.ts';
import { carrollPartySeats } from './local/md-carroll-party.ts';
import {
  KANE_COMMITTEE,
  kaneTitle,
  kaneUnit,
  kaneDistrict,
  readKane,
} from '../sources/state-local-rosters/il-kane.ts';
import {
  loadTexasWater,
  TX_WATER_PAGE,
  TX_WATER_SOURCE,
  TexasWaterSchema,
} from '../sources/tx-water.ts';
import { MANHATTAN } from '../sources/ny-manhattan.ts';
import { cityEd } from '../sources/nyc-precincts.ts';
import {
  ManhattanReadSchema,
  readManhattanMembers,
} from '../sources/state-local-rosters/ny-manhattan-review.ts';
import type { ManhattanRead } from '../sources/state-local-rosters/ny-manhattan-review.ts';
import { manhattanSeats } from './local/ny-manhattan.ts';
import { savedSpokane, spokane } from '../sources/state-local-rosters/wa-spokane.ts';
import { spokaneSeats } from './local/wa-spokane.ts';
import {
  ksConservation,
  savedKsConservation,
} from '../sources/state-local-rosters/ks-conservation.ts';
import { ksConservationSeats } from './local/ks-conservation.ts';
import {
  GA_SWCC_SUPERVISORS,
  readGaSwccSupervisors,
} from '../sources/state-local-rosters/ga-swcc.ts';
import { OR_ODA_SWCD, readOrOdaSwcd } from '../sources/state-local-rosters/or-swcd.ts';
import {
  ND_COUNTY_AUDITORS,
  ndCountyAuditorTitle,
  readNdCountyAuditors,
} from '../sources/state-local-rosters/nd-auditors.ts';
import {
  ID_COUNTY_WEBSITES,
  readIdCountyWebsites,
} from '../sources/state-local-rosters/id-websites.ts';
import {
  NV_SCHOOL_WEBSITES,
  readNvSchoolWebsites,
} from '../sources/state-local-rosters/nv-school-websites.ts';
import {
  SD_SCHOOL_WEBSITES,
  readSdSchoolWebsites,
} from '../sources/state-local-rosters/sd-school-websites.ts';
import {
  OK_SCHOOL_WEBSITES,
  readOkSchoolWebsites,
} from '../sources/state-local-rosters/ok-school-websites.ts';
import {
  AR_SCHOOL_WEBSITES,
  readArSchoolWebsites,
} from '../sources/state-local-rosters/ar-school-websites.ts';
import {
  NC_BOE_WEBSITES,
  readNcBoeWebsites,
} from '../sources/state-local-rosters/nc-boe-websites.ts';
import {
  waElectedSources,
  waElectedSource,
  waElectedPeriod,
  readWaElected,
} from '../sources/state-local-rosters/wa-elected.ts';
import { washingtonPrecinct } from '../sources/wa-precincts.ts';
import {
  waElectedSeats,
  waElectionFallback,
  waInactiveReports,
  waRosterDistrict,
} from './local/wa-elected.ts';
import { savedOhioReports } from '../sources/state-local-rosters/oh-committee-save.ts';
import { savedOhioOfficials } from '../sources/state-local-rosters/oh-officials-save.ts';
import {
  ohioBoeOfficerTitle,
  ohioBoeUnit,
  oneCountyForEachOffice,
  withoutReplacedOfficers,
} from './local/oh-boe-unit.ts';
import {
  NYC_BOE_ED,
  NYC_DCP_ED,
  NycDistrictInventorySchema,
  readNycDistrictInventory,
  nycDistrictCounts,
} from '../sources/state-local-rosters/nyc-election-districts.ts';
import { nycLegistarToken } from '../env.ts';
import {
  nycCouncilTermsUrl,
  readNycCouncilTerms,
} from '../sources/state-local-rosters/nyc-council-terms.ts';
import { NYC_COUNCIL, readNycCouncil } from '../sources/state-local-rosters/nyc-council.ts';
import {
  NYC_POLICYMAKERS,
  nycPolicymakersOfficeTitle,
  readNycPolicymakers,
} from '../sources/state-local-rosters/ny-nyc-policymakers.ts';
import {
  CA_SF_OFFICIALS,
  readSfOfficials,
} from '../sources/state-local-rosters/ca-sf-officials.ts';
import {
  CA_LA_OFFICIALS,
  laCityOfficeTitle,
  readLaCityOfficials,
} from '../sources/state-local-rosters/ca-la-officials.ts';
import {
  AZ_MARICOPA_SUPERVISORS,
  readMaricopaSupervisors,
} from '../sources/state-local-rosters/az-maricopa-supervisors.ts';
import {
  AZ_TUCSON_COUNCIL,
  readTucsonCouncil,
} from '../sources/state-local-rosters/az-tucson-council.ts';
import {
  AZ_CHANDLER_COUNCIL,
  readChandlerCouncil,
} from '../sources/state-local-rosters/az-chandler-council.ts';
import {
  AZ_SCOTTSDALE_COUNCIL,
  readScottsdaleCouncil,
} from '../sources/state-local-rosters/az-scottsdale-council.ts';
import {
  CA_ALAMEDA_SUPERVISORS,
  readAlamedaSupervisors,
} from '../sources/state-local-rosters/ca-alameda-supervisors.ts';
import {
  CA_RIVERSIDE_COUNCIL,
  readRiversideCouncil,
} from '../sources/state-local-rosters/ca-riverside-council.ts';
import {
  CA_SANDIEGO_SUPERVISORS,
  readSanDiegoSupervisors,
} from '../sources/state-local-rosters/ca-sandiego-supervisors.ts';
import {
  DE_SCHOOL_WEBSITES,
  readDeSchoolWebsites,
} from '../sources/state-local-rosters/de-school-websites.ts';
import {
  FL_HILLSBOROUGH_COMMISSION,
  readHillsboroughCommission,
} from '../sources/state-local-rosters/fl-hillsborough-commission.ts';
import {
  FL_PALMBEACH_COMMISSION,
  readPalmBeachCommission,
} from '../sources/state-local-rosters/fl-palmbeach-commission.ts';
import {
  LA_EBR_COUNCILS,
  readLaEbrCouncils,
} from '../sources/state-local-rosters/la-ebr-councils.ts';
import {
  LA_EBR_SCHOOL_BOARDS,
  readLaEbrSchoolBoards,
} from '../sources/state-local-rosters/la-ebr-school-boards.ts';
import {
  NY_PUBLIC_AUTHORITIES_WEBSITES,
  readNyAuthoritiesWebsites,
} from '../sources/state-local-rosters/ny-authorities-websites.ts';
import {
  OR_MULTNOMAH_COMMISSION,
  readMultnomahCommission,
} from '../sources/state-local-rosters/or-multnomah-commission.ts';
import {
  TX_DALLAS_COUNCIL,
  readDallasCouncil,
} from '../sources/state-local-rosters/tx-dallas-council.ts';
import {
  TX_TARRANT_OFFICIALS,
  readTarrantOfficials,
  txTarrantOfficeTitle,
} from '../sources/state-local-rosters/tx-tarrant-officials.ts';
import {
  NV_CLARK_COMMISSION,
  readClarkCommission,
} from '../sources/state-local-rosters/nv-clark-commission.ts';
import {
  GA_FULTON_COMMISSION,
  fultonCommissionOfficeTitle,
  readFultonCommission,
} from '../sources/state-local-rosters/ga-fulton-commission.ts';
import { OH_SOS_BOARDS, readOhioBoards } from '../sources/state-local-rosters/oh.ts';
import {
  isPublicPartyReader,
  officialPartyLabel,
  verifiedOfficialParty,
} from '../sources/state-local-rosters/official-affiliation.ts';
import {
  PHILADELPHIA_COMMITTEE,
  readPhiladelphiaCommittee,
} from '../sources/state-local-rosters/pa-committee.ts';
import {
  ALLEGHENY_COMMITTEE,
  readAlleghenyCommittee,
} from '../sources/state-local-rosters/pa-allegheny.ts';
import {
  MULTNOMAH_PCP,
  multnomahPeriod,
  readMultnomah,
} from '../sources/state-local-rosters/or-multnomah.ts';
import { idahoReview } from '../sources/id-precincts.ts';
import { idRegisters, idRegister, readIdParty } from '../sources/state-local-rosters/id-party.ts';
import { idPartySeats } from './local/id-party.ts';
import {
  TWIN_FALLS,
  TWIN_FALLS_TERM_END,
  readTwinFalls,
  twinFallsTitle,
  twinFallsDistrict,
  twinFallsUnit,
  twinFallsPeriod,
  twinFallsOffice,
} from '../sources/state-local-rosters/id-twin-falls.ts';
import { MARION_PCP, marionPeriod, readMarion } from '../sources/state-local-rosters/or-marion.ts';
import { LANE_PCP, lanePeriod, readLane } from '../sources/state-local-rosters/or-lane.ts';
import { oregonCommittee, oregonCommitteeSeats } from './local/or-multnomah.ts';
import { alleghenySeats } from './local/pa-allegheny.ts';
import { alleghenyReviewActive } from './expand/pa-allegheny.ts';
import { philadelphiaSeats } from './local/pa-committee.ts';
import { philadelphiaReviewActive } from './expand/pa-divisions.ts';
import { PA_DCED_OFFICIALS, readPennsylvaniaOfficials } from '../sources/state-local-rosters/pa.ts';
import type { PaExportSession } from '../sources/state-local-rosters/pa.ts';
import {
  DC_ANC,
  inAncPeriod,
  inAncScope,
  readAncDirectory,
} from '../sources/state-local-rosters/dc-anc.ts';
import {
  readRegistryRosters,
  SC_SPD_DIRECTORY,
} from '../sources/state-local-rosters/registries.ts';
import { holderName } from '../sources/state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow } from '../sources/state-local-rosters/types.ts';
import {
  TN_COMPTROLLER,
  TN_SHERIFFS,
  inTennesseeScope,
  tennesseeOfficeTitle,
  readTennesseeComptroller,
  readTennesseeSheriffs,
} from '../sources/state-local-rosters/tn.ts';
import {
  SD_MANUAL,
  inSouthDakotaManualHoldPeriod,
  inSouthDakotaManualPeriod,
  readSouthDakotaManual,
  southDakotaOfficeTitle,
  southDakotaRoleStop,
} from '../sources/state-local-rosters/sd.ts';
import {
  TX_DEMOCRATIC_CHAIRS,
  readTexasDemocraticChairs,
  texasChairUnit,
  texasChairOfficeTitle,
} from '../sources/state-local-rosters/tx-party.ts';
import {
  txChairs,
  txChairPeriod,
  txChairFallback,
} from '../sources/state-local-rosters/tx-precinct-scope.ts';
import {
  readTxChair,
  txChairDistrict,
  txChairTitle,
  txChairUnit,
  txChairOffices,
  txChairSource,
} from '../sources/state-local-rosters/tx-precinct.ts';
import {
  TX_COUNTY_PARTY_CONFIGS,
  txCountyPartyConfig,
  txCountyPartyDistrict,
  txCountyPartyFallback,
  txCountyPartyOffices,
  txCountyPartyPeriod,
  txCountyPartyTitle,
  txCountyPartyUnit,
} from '../sources/state-local-rosters/tx-county-party.ts';
import {
  TX_DENTON_REPUBLICAN_CHAIRS,
  readDentonParty,
} from '../sources/state-local-rosters/tx-denton-party.ts';
import {
  TX_MCLENNAN_REPUBLICAN_CHAIRS,
  readMcLennanParty,
} from '../sources/state-local-rosters/tx-mclennan-party.ts';
import {
  TX_BASTROP_REPUBLICAN_CHAIRS,
  readBastropParty,
} from '../sources/state-local-rosters/tx-bastrop-party.ts';
import {
  FL_BROWARD_DEMOCRATIC_COMMITTEE,
  FL_BROWARD_REPUBLICAN_COMMITTEE,
  FL_PARTY_BATCH1_SOURCES,
  flBrowardPeriod,
  readBrowardDemocraticCommittee,
  readBrowardRepublicanCommittee,
} from '../sources/state-local-rosters/fl-party-batch1.ts';
import {
  IL_DEKALB_COMMITTEE,
  IL_LIVINGSTON_COMMITTEE,
  IL_PARTY_BATCH3_META,
  IL_PARTY_BATCH3_SOURCES,
  IL_RANDOLPH_COMMITTEE,
  ilBatch3District,
  ilBatch3Period,
  ilBatch3Title,
  ilBatch3Unit,
  readDeKalbCommittee,
  readLivingstonCommittee,
  readRandolphCommittee,
} from '../sources/state-local-rosters/il-party-batch3.ts';
import {
  MD_ANNE_ARUNDEL_PARTY,
  MD_FREDERICK_PARTY,
  MD_PARTY_BATCH1_SOURCES,
  mdBatch1Period,
  readAnneArundelParty,
  readFrederickParty,
} from '../sources/state-local-rosters/md-party-batch1.ts';
import {
  OH_LAKE_DEMOCRATIC_COMMITTEE,
  OH_LAKE_REPUBLICAN_COMMITTEE,
  OH_PARTY_BATCH6_SOURCES,
  ohLakeDistrict,
  ohLakePeriod,
  ohLakeTitle,
  ohLakeUnit,
  readLakeDemocraticCommittee,
  readLakeRepublicanCommittee,
} from '../sources/state-local-rosters/oh-party-batch6.ts';
import {
  PA_CHESTER_DEMOCRATIC_STATE_COMMITTEE,
  PA_LANCASTER_REPUBLICAN_COMMITTEE,
  PA_PARTY_BATCH2_SOURCES,
  paBatch2Period,
  readChesterDemocraticStateCommittee,
  readLancasterRepublicanCommittee,
} from '../sources/state-local-rosters/pa-party-batch2.ts';
import {
  PA_BERKS_DEMOCRATIC_COMMITTEE,
  PA_BERKS_REPUBLICAN_COMMITTEE,
  PA_CENTRE_DEMOCRATIC_COMMITTEE,
  PA_CHESTER_DEMOCRATIC_COMMITTEE,
  PA_CHESTER_REPUBLICAN_COMMITTEE,
  PA_NORTHAMPTON_DEMOCRATIC_COMMITTEE,
  PA_NORTHAMPTON_REPUBLICAN_COMMITTEE,
  PA_PARTY_BATCH17_SOURCES,
  paPartyBatch17Period,
  readPaBerksDemocraticCommittee,
  readPaBerksRepublicanCommittee,
  readPaCentreDemocraticCommittee,
  readPaChesterDemocraticCommittee,
  readPaChesterRepublicanCommittee,
  readPaNorthamptonDemocraticCommittee,
  readPaNorthamptonRepublicanCommittee,
} from '../sources/state-local-rosters/pa-party-batch17.ts';
import {
  EV_PARTY_BATCH21_SOURCES,
  RI_EV_PARTY_COMMITTEES,
  WA_EV_PCOS,
  readRiEvPartyCommittees,
  readWaEvPcos,
  riEvPartyPeriod,
  waEvPcosPeriod,
} from '../sources/state-local-rosters/ev-party-batch21.ts';
import {
  PA_BEAVER_DEMOCRATIC_COMMITTEE,
  PA_LAWRENCE_DEMOCRATIC_COMMITTEE,
  PA_MERCER_COUNTY_COMMITTEE,
  PA_MONTGOMERY_COUNTY_COMMITTEE,
  PA_PARTY_BATCH21_SOURCES,
  paPartyBatch21Period,
  readPaBeaverDemocraticCommittee,
  readPaLawrenceDemocraticCommittee,
  readPaMercerCountyCommittee,
  readPaMontgomeryCountyCommittee,
} from '../sources/state-local-rosters/pa-party-batch21.ts';
import {
  OH_MAHONING_CENTRAL_COMMITTEE,
  OH_OTTAWA_CENTRAL_COMMITTEE,
  OH_PARTY_BATCH21_SOURCES,
  OH_SANDUSKY_CENTRAL_COMMITTEE,
  OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE,
  ohPartyBatch21Period,
  readOhMahoningCentralCommittee,
  readOhOttawaCentralCommittee,
  readOhSanduskyCentralCommittee,
  readOhStarkDemocraticCentralCommittee,
} from '../sources/state-local-rosters/oh-party-batch21.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH21_SOURCES,
  IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS,
  IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS,
  OR_BENTON_DEMOCRATIC_PCP,
  OR_BENTON_REPUBLICAN_PCP,
  OR_POLK_DEMOCRATIC_PCP,
  OR_POLK_REPUBLICAN_PCP,
  OR_TILLAMOOK_DEMOCRATIC_PCP,
  OR_TILLAMOOK_REPUBLICAN_PCP,
  OR_UMATILLA_REPUBLICAN_PCP,
  WY_PARK_PRECINCT_COMMITTEE,
  ilPartyBatch21Period,
  orPartyBatch21Period,
  readIlMontgomeryDemocraticCommitteepersons,
  readIlMontgomeryRepublicanCommitteepersons,
  readOrBentonDemocraticPcp,
  readOrBentonRepublicanPcp,
  readOrPolkDemocraticPcp,
  readOrPolkRepublicanPcp,
  readOrTillamookDemocraticPcp,
  readOrTillamookRepublicanPcp,
  readOrUmatillaRepublicanPcp,
  readWyParkPrecinctCommittee,
  wyPartyBatch21Period,
} from '../sources/state-local-rosters/county-primary-party-batch21.ts';
import {
  WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES,
  WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES,
  WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES,
  WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES,
  WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  WV_SOS_PARTY_BATCH23_SOURCES,
  readWvDemocraticCountyExecutiveCommittees,
  readWvDemocraticDistrictExecutiveCommittees,
  readWvDemocraticStateExecutiveCommittee,
  readWvRepublicanCountyExecutiveCommittees,
  readWvRepublicanDistrictExecutiveCommittees,
  readWvRepublicanStateExecutiveCommittee,
  wvSosPartyBatch23Period,
} from '../sources/state-local-rosters/wv-sos-party-batch23.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH23_SOURCES,
  MI_CALHOUN_PRECINCT_DELEGATES,
  OR_CLATSOP_PCP,
  PA_ELK_DEMOCRATIC_COMMITTEE,
  PA_SNYDER_DEMOCRATIC_COMMITTEE,
  PA_SUSQUEHANNA_COUNTY_COMMITTEE,
  WY_SWEETWATER_PRECINCT_COMMITTEE,
  countyPrimaryBatch23Period,
  readMiCalhounPrecinctDelegates,
  readOrClatsopPcp,
  readPaElkDemocraticCommittee,
  readPaSnyderDemocraticCommittee,
  readPaSusquehannaCountyCommittee,
  readWySweetwaterPrecinctCommittee,
} from '../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  EV_PARTY_BATCH23_SOURCES,
  NY_CATTARAUGUS_REPUBLICAN_COMMITTEE,
  NY_ONEIDA_REPUBLICAN_COMMITTEE,
  NY_PUTNAM_COUNTY_COMMITTEE,
  evPartyBatch23Period,
  readEvPartyBatch23,
} from '../sources/state-local-rosters/ev-party-batch23.ts';
import {
  CO_DEMOCRATIC_COUNTY_CHAIRS,
  CO_DEMOCRATIC_OFFICERS,
  LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  NC_DEMOCRATIC_OFFICERS,
  NC_REPUBLICAN_OFFICERS,
  NH_DEMOCRATIC_OFFICERS,
  NM_DEMOCRATIC_COUNTY_OFFICERS,
  STATE_PARTY_BATCH23_SOURCES,
  TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  readCoDemocraticCountyChairs,
  readCoDemocraticOfficers,
  readLaDemocraticStateCentralCommittee,
  readNcDemocraticOfficers,
  readNcRepublicanOfficers,
  readNhDemocraticOfficers,
  readNmDemocraticCountyOfficers,
  readTxDemocraticStateExecutiveCommittee,
  statePartyBatch23Period,
} from '../sources/state-local-rosters/state-party-batch23.ts';
import {
  NJ_OCEAN_DEMOCRATIC_COMMITTEE,
  NJ_OCEAN_REPUBLICAN_COMMITTEE,
  NJ_PARTY_BATCH17_SOURCES,
  njPartyBatch17Period,
  readNjOceanDemocraticCommittee,
  readNjOceanRepublicanCommittee,
} from '../sources/state-local-rosters/nj-party-batch17.ts';
import {
  MI_BAY_DEMOCRATIC_DELEGATES,
  MI_BAY_REPUBLICAN_DELEGATES,
  MI_PARTY_BATCH17_SOURCES,
  miPartyBatch17Period,
  readMiBayDemocraticDelegates,
  readMiBayRepublicanDelegates,
} from '../sources/state-local-rosters/mi-party-batch17.ts';
import {
  IL_PARTY_BATCH17_SOURCES,
  IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS,
  IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS,
  ilPartyBatch17Period,
  readIlTazewellDemocraticCommitteepersons,
  readIlWilliamsonDemocraticCommitteepersons,
  readIlWilliamsonRepublicanCommitteepersons,
} from '../sources/state-local-rosters/il-party-batch17.ts';
import {
  CA_PARTY_BATCH17_SOURCES,
  CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE,
  caPartyBatch17Period,
  readCaSanDiegoDemocraticCentralCommittee,
  readCaSanMateoDemocraticCentralCommittee,
} from '../sources/state-local-rosters/ca-party-batch17.ts';
import {
  MI_MACOMB_DEMOCRATIC_DELEGATES,
  MI_MACOMB_REPUBLICAN_DELEGATES,
  MI_OTTAWA_DEMOCRATIC_DELEGATES,
  MI_OTTAWA_REPUBLICAN_DELEGATES,
  MI_PARTY_BATCH16_SOURCES,
  miPartyBatch16Period,
  readMiMacombDemocraticDelegates,
  readMiMacombRepublicanDelegates,
  readMiOttawaDemocraticDelegates,
  readMiOttawaRepublicanDelegates,
} from '../sources/state-local-rosters/mi-party-batch16.ts';
import {
  NJ_CUMBERLAND_REPUBLICAN_COMMITTEE,
  NJ_ESSEX_DEMOCRATIC_COMMITTEE,
  NJ_PARTY_BATCH16_SOURCES,
  NJ_SOMERSET_DEMOCRATIC_COMMITTEE,
  njPartyBatch16Period,
  readNjCumberlandRepublicanCommittee,
  readNjEssexDemocraticCommittee,
  readNjSomersetDemocraticCommittee,
} from '../sources/state-local-rosters/nj-party-batch16.ts';
import {
  IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS,
  IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS,
  IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS,
  IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS,
  IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS,
  IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS,
  IL_MADISON_REPUBLICAN_COMMITTEEPERSONS,
  IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS,
  IL_PARTY_BATCH16_SOURCES,
  ilPartyBatch16Period,
  readIlBloomingtonDemocraticCommitteepersons,
  readIlBloomingtonRepublicanCommitteepersons,
  readIlDuPageDemocraticCommitteepersons,
  readIlDuPageRepublicanCommitteepersons,
  readIlKankakeeDemocraticCommitteepersons,
  readIlKankakeeRepublicanCommitteepersons,
  readIlMadisonDemocraticCommitteepersons,
  readIlMadisonRepublicanCommitteepersons,
  readIlMcHenryRepublicanCommitteepersons,
} from '../sources/state-local-rosters/il-party-batch16.ts';
import {
  PA_ALLEGHENY_REPUBLICAN_COMMITTEE,
  PA_ERIE_DEMOCRATIC_COMMITTEE,
  PA_ERIE_REPUBLICAN_COMMITTEE,
  PA_PARTY_BATCH16_SOURCES,
  paPartyBatch16Period,
  readPaAlleghenyRepublicanCommittee,
  readPaErieDemocraticCommittee,
  readPaErieRepublicanCommittee,
} from '../sources/state-local-rosters/pa-party-batch16.ts';
import {
  EV_PARTY_BATCH20_SOURCES,
  ID_EV_PRECINCT_COMMITTEEMEN,
  IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS,
  MO_CLAY_CENTRAL_COMMITTEE,
  NY_ROCKLAND_COUNTY_COMMITTEE,
  NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE,
  evPartyBatch20Period,
  readIdEvPrecinctCommitteemen,
  readIlWilliamsonEvCommitteepersons,
  readMoClayEvCentralCommittee,
  readNyRocklandEvCountyCommittee,
  readNyWestchesterEvCountyCommittee,
} from '../sources/state-local-rosters/ev-party-batch20.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH20_SOURCES,
  KS_JEFFERSON_PRECINCT_COMMITTEE,
  KS_SALINE_PRECINCT_COMMITTEE,
  OH_FRANKLIN_REPUBLICAN_CENTRAL_COMMITTEE,
  OR_JACKSON_DEMOCRATIC_PCP,
  OR_JACKSON_REPUBLICAN_PCP,
  OR_YAMHILL_PCP,
  PA_CUMBERLAND_STATE_COMMITTEE,
  PA_DAUPHIN_COUNTY_COMMITTEE,
  WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE,
  WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE,
  countyPrimaryBatch20Period,
  readKsJeffersonPrecinctCommittee,
  readKsSalinePrecinctCommittee,
  readOhFranklinRepublicanCentralCommittee,
  readOrJacksonDemocraticPcp,
  readOrJacksonRepublicanPcp,
  readOrYamhillPcp,
  readPaCumberlandStateCommittee,
  readPaDauphinCountyCommittee,
  readWyLaramieDemocraticPrecinctCommittee,
  readWyLaramieRepublicanPrecinctCommittee,
} from '../sources/state-local-rosters/county-primary-party-batch20.ts';
import {
  DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  GA_DEMOCRATIC_OFFICERS,
  NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  NV_REPUBLICAN_COUNTY_CHAIRS,
  STATE_PARTY_BATCH20_SOURCES,
  VA_DEMOCRATIC_STEERING_COMMITTEE,
  readDeDemocraticStateExecutiveCommittee,
  readGaDemocraticOfficers,
  readNvDemocraticStateCentralCommittee,
  readNvRepublicanCountyChairs,
  readVaDemocraticSteeringCommittee,
} from '../sources/state-local-rosters/state-party-batch20.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES,
  PA_BLAIR_COUNTY_COMMITTEE,
  PA_BUCKS_COUNTY_COMMITTEE,
  PA_LEBANON_COUNTY_COMMITTEE,
  PA_LYCOMING_COUNTY_COMMITTEE,
  PA_MONROE_COUNTY_COMMITTEE,
  paPrimaryBatch22Period,
  readPaBlairCountyCommittee,
  readPaBucksCountyCommittee,
  readPaLebanonCountyCommittee,
  readPaLycomingCountyCommittee,
  readPaMonroeCountyCommittee,
} from '../sources/state-local-rosters/county-primary-party-batch22-pa.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES,
  OH_CLERMONT_CENTRAL_COMMITTEE,
  OH_TRUMBULL_CENTRAL_COMMITTEE,
  OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE,
  OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE,
  ohPrimaryBatch22Period,
  readOhClermontCentralCommittee,
  readOhTrumbullCentralCommittee,
  readOhWoodDemocraticCentralCommittee,
  readOhWoodRepublicanCentralCommittee,
} from '../sources/state-local-rosters/county-primary-party-batch22-oh.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES,
  KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE,
  KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE,
  KS_CRAWFORD_PRECINCT_COMMITTEE,
  KS_FRANKLIN_PRECINCT_COMMITTEE,
  WY_CAMPBELL_PRECINCT_COMMITTEE,
  WY_CARBON_PRECINCT_COMMITTEE,
  WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE,
  WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE,
  readKsCowleyDemocraticPrecinctCommittee,
  readKsCowleyRepublicanPrecinctCommittee,
  readKsCrawfordPrecinctCommittee,
  readKsFranklinPrecinctCommittee,
  readWyCampbellPrecinctCommittee,
  readWyCarbonPrecinctCommittee,
  readWyTetonDemocraticPrecinctCommittee,
  readWyTetonRepublicanPrecinctCommittee,
  westPrimaryBatch22Period,
} from '../sources/state-local-rosters/county-primary-party-batch22-west.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES,
  MO_GREENE_CENTRAL_COMMITTEE,
  MO_JACKSON_CENTRAL_COMMITTEE,
  moPrimaryBatch22Period,
  readMoGreeneCentralCommittee,
  readMoJacksonCentralCommittee,
} from '../sources/state-local-rosters/county-primary-party-batch22-mo.ts';
import {
  IA_DEMOCRATIC_COUNTY_CHAIRS,
  IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  OH_DEMOCRATIC_OFFICERS,
  STATE_PARTY_BATCH22_SOURCES,
  readIaDemocraticCountyChairs,
  readIaDemocraticStateCentralCommittee,
  readOhDemocraticOfficers,
} from '../sources/state-local-rosters/state-party-batch22.ts';
import {
  TX_ATASCOSA_REPUBLICAN_CHAIRS,
  TX_GILLESPIE_REPUBLICAN_CHAIRS,
  TX_HAYS_DEMOCRATIC_CHAIRS,
  TX_LUBBOCK_REPUBLICAN_CHAIRS,
  TX_PARTY_BATCH4_CONFIGS,
  TX_ROCKWALL_REPUBLICAN_CHAIRS,
  readAtascosaParty,
  readGillespieParty,
  readHaysDemParty,
  readLubbockParty,
  readRockwallParty,
  txBatch4Config,
  txBatch4District,
  txBatch4Fallback,
  txBatch4Offices,
  txBatch4Period,
  txBatch4Title,
  txBatch4Unit,
} from '../sources/state-local-rosters/tx-party-batch4.ts';
import {
  WA_LD38_DEMOCRATIC_PCOS,
  readWaLd38DemocraticPcos,
  waBatch3Period,
  waBatch3Title,
  waBatch3Unit,
} from '../sources/state-local-rosters/wa-party-batch3.ts';
import {
  TX_DALLAS_DEMOCRATIC_CHAIRS,
  TX_FORT_BEND_REPUBLICAN_CHAIRS,
  TX_PARTY_BATCH5_CONFIGS,
  TX_PARTY_BATCH5_SOURCES,
  readDallasDemocraticChairs,
  readFortBendRepublicanChairs,
  txBatch5Config,
  txBatch5Period,
  txBatch5Title,
  txBatch5Unit,
} from '../sources/state-local-rosters/tx-party-batch5.ts';
import {
  TX_COMAL_DEMOCRATIC_CHAIRS,
  readComalParty,
} from '../sources/state-local-rosters/tx-comal-party.ts';
import {
  TX_BEXAR_REPUBLICAN_CHAIRS,
  TX_BRAZOS_REPUBLICAN_CHAIRS,
  TX_ELLIS_REPUBLICAN_CHAIRS,
  TX_KENDALL_REPUBLICAN_CHAIRS,
  TX_RANDALL_REPUBLICAN_CHAIRS,
  TX_SMITH_REPUBLICAN_CHAIRS,
  readBexarGopParty,
  readBrazosGopParty,
  readEllisGopParty,
  readKendallGopParty,
  readRandallGopParty,
  readSmithGopParty,
} from '../sources/state-local-rosters/tx-party-batch2.ts';
import {
  TX_PARTY_BATCH3_CONFIGS,
  readTxPartyBatch3,
  txPartyBatch3Config,
  txPartyBatch3District,
  txPartyBatch3Fallback,
  txPartyBatch3Offices,
  txPartyBatch3Unit,
} from '../sources/state-local-rosters/tx-party-batch3.ts';
import {
  WILL_COMMITTEE,
  readWillCommittee,
  willDistrict,
  willTitle,
  willUnit,
} from '../sources/state-local-rosters/il-will.ts';
import {
  ST_CLAIR_DEMOCRATIC_PCS,
  readStClairCommittee,
  stClairDistrict,
  stClairPeriod,
  stClairTitle,
  stClairUnit,
} from '../sources/state-local-rosters/il-stclair.ts';
import {
  CASSIA_COMMITTEE,
  cassiaDistrict,
  cassiaTitle,
  cassiaUnit,
  readCassiaCommittee,
} from '../sources/state-local-rosters/id-cassia.ts';
import {
  MADISON_ID_COMMITTEE,
  madisonIdDistrict,
  madisonIdPeriod,
  madisonIdTitle,
  madisonIdUnit,
  readMadisonIdCommittee,
} from '../sources/state-local-rosters/id-madison.ts';
import {
  WA_KING_LD37_DEM_PCOS,
  WA_PARTY_BATCH2_SOURCES,
  WA_WALLAWALLA_DEM_PCOS,
  WA_WHATCOM_DEM_PCOS,
  isWaPartyBatch2,
  readKingLd37Pcos,
  readWallaWallaPcos,
  readWhatcomPcos,
  waPartyBatch2Period,
  waPartyBatch2Seats,
} from '../sources/state-local-rosters/wa-party-batch2.ts';
import {
  TX_DALLAS_REPUBLICAN_CHAIRS,
  TX_GRAYSON_REPUBLICAN_CHAIRS,
  TX_HAYS_REPUBLICAN_CHAIRS,
  TX_PARTY_BATCH6_CONFIGS,
  TX_PARTY_BATCH6_SOURCES,
  TX_TARRANT_DEMOCRATIC_CHAIRS,
  readDallasRepublicanChairs,
  readGraysonRepublicanChairs,
  readHaysRepublicanChairs,
  readTarrantDemocraticChairs,
  txBatch6Config,
  txBatch6District,
  txBatch6Offices,
  txBatch6Period,
  txBatch6Title,
  txBatch6Unit,
} from '../sources/state-local-rosters/tx-party-batch6.ts';
import {
  NJ_ATLANTIC_DEMOCRATIC_COMMITTEE,
  NJ_ATLANTIC_REPUBLICAN_COMMITTEE,
  NJ_HUNTERDON_DEMOCRATIC_CHAIRS,
  NJ_MORRIS_DEMOCRATIC_COMMITTEE,
  NJ_MORRIS_REPUBLICAN_COMMITTEE,
  NJ_PARTY_BATCH2_SOURCES,
  njBatch2Period,
  readAtlanticDemocraticCommittee,
  readAtlanticRepublicanCommittee,
  readHunterdonDemocraticChairs,
  readMorrisDemocraticCommittee,
  readMorrisRepublicanCommittee,
} from '../sources/state-local-rosters/nj-party-batch2.ts';
import {
  MD_BALTIMORE_GOP_PARTY,
  MD_MONTGOMERY_DEM_PARTY,
  MD_PARTY_BATCH3_SOURCES,
  MD_WORCESTER_DEM_PARTY,
  mdBatch3Period,
  readBaltimoreRepublicanCommittee,
  readMontgomeryDemocraticCommittee,
  readWorcesterDemocraticCommittee,
} from '../sources/state-local-rosters/md-party-batch3.ts';
import {
  ID_KOOTENAI_REPUBLICAN_COMMITTEE,
  ID_PARTY_BATCH2_SOURCES,
  idBatch2Period,
  readKootenaiRepublicanCommitteemen,
} from '../sources/state-local-rosters/id-party-batch2.ts';
import {
  WA_ISLAND_REPUBLICAN_PCOS,
  WA_PARTY_BATCH5_SOURCES,
  readIslandRepublicanPcos,
  waBatch5Period,
  waBatch5Title,
  waBatch5Unit,
} from '../sources/state-local-rosters/wa-party-batch5.ts';
import {
  PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE,
  PA_PARTY_BATCH3_SOURCES,
  paBatch3Period,
  readLancasterDemocraticStateCommittee,
} from '../sources/state-local-rosters/pa-party-batch3.ts';
import {
  VA_CIRCUIT,
  vaCircuitPeriod,
  readVaCircuit,
} from '../sources/state-local-rosters/va-circuit.ts';
import {
  VA_SHERIFFS,
  readVaSheriffs,
  vaSheriffPeriod,
} from '../sources/state-local-rosters/va-sheriffs.ts';
import { VA_GOV_WEBSITES, readVaWebsites } from '../sources/state-local-rosters/va-websites.ts';
import { VA_ELECT_SCHEDULES, readVirginiaSchedules } from '../sources/state-local-rosters/va.ts';
import {
  CLARK_PCOS,
  CLARK_DEMOCRATIC_PCOS,
  readClarkDemocratic,
  clarkUnit,
  clarkDistrict,
  clarkTitle,
  readClark,
} from '../sources/state-local-rosters/wa-clark.ts';
import {
  CLALLAM_PCOS,
  clallamUnit,
  clallamDistrict,
  clallamTitle,
  inClallamTerm,
  readClallam,
} from '../sources/state-local-rosters/wa-pco.ts';
import {
  WA_KITSAP_DEMOCRATIC_PCOS,
  readKitsapDemocraticPcos,
  waBatch4District,
  waBatch4Period,
  waBatch4Title,
  waBatch4Unit,
} from '../sources/state-local-rosters/wa-party-batch4.ts';
import {
  AZ_MARICOPA_REPUBLICAN_LD_CHAIRS,
  AZ_PARTY_BATCH14_SOURCES,
  readMaricopaRepublicanLdChairs,
} from '../sources/state-local-rosters/az-party-batch14.ts';
import {
  CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_PARTY_BATCH14_SOURCES,
  CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE,
  readLaDemocraticCentralCommittee,
  readSacramentoDemocraticCentralCommittee,
  readSantaClaraDemocraticCentralCommittee,
  readSfDemocraticCentralCommittee,
} from '../sources/state-local-rosters/ca-party-batch14.ts';
import {
  IL_DEMOCRATIC_COUNTY_CHAIRS,
  IL_PARTY_BATCH14_SOURCES,
  readIlDemocraticCountyChairs,
} from '../sources/state-local-rosters/il-party-batch14.ts';
import {
  MI_LIVINGSTON_DEMOCRATIC_DELEGATES,
  MI_LIVINGSTON_REPUBLICAN_DELEGATES,
  MI_OAKLAND_DEMOCRATIC_DELEGATES,
  MI_OAKLAND_REPUBLICAN_DELEGATES,
  MI_PARTY_BATCH14_SOURCES,
  MI_SAGINAW_DEMOCRATIC_DELEGATES,
  MI_SAGINAW_REPUBLICAN_DELEGATES,
  readMiLivingstonDemocraticDelegates,
  readMiLivingstonRepublicanDelegates,
  readMiOaklandDemocraticDelegates,
  readMiOaklandRepublicanDelegates,
  readMiSaginawDemocraticDelegates,
  readMiSaginawRepublicanDelegates,
} from '../sources/state-local-rosters/mi-party-batch14.ts';
import {
  OH_HARDIN_DEMOCRATIC_COMMITTEE,
  OH_HARDIN_REPUBLICAN_COMMITTEE,
  OH_PARTY_BATCH14_SOURCES,
  readHardinDemocraticCommittee,
  readHardinRepublicanCommittee,
} from '../sources/state-local-rosters/oh-party-batch14.ts';
import {
  PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS,
  PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS,
  PA_PARTY_BATCH14_SOURCES,
  readDelawareDemocraticLocalChairs,
  readDelawareRepublicanLocalLeaders,
} from '../sources/state-local-rosters/pa-party-batch14.ts';
import {
  WA_MRSC_PROFILES,
  WA_SOS_COUNTY_OFFICES,
  readWashingtonCountyOffices,
  readWashingtonMrsc,
} from '../sources/state-local-rosters/wa.ts';
import {
  WI_CIRCUIT_CLERKS,
  WI_CIRCUIT_TERM_END,
  readWisconsinCircuitClerks,
  wisconsinCircuitClerkTitle,
  inWisconsinCircuitPeriod,
  inWisconsinCircuitScope,
} from '../sources/state-local-rosters/wi-circuit.ts';
import {
  WI_COUNTY_OFFICERS,
  readWisconsinCountyOfficers,
  wiCountyOfficeType,
  wiCountyPeriod,
  wiCountyTitle,
  wiCountyScope,
} from '../sources/state-local-rosters/wi-county.ts';
import {
  wiTownBooks,
  wiTownBook,
  wiTownPeriod,
  readWiTownBoards,
} from '../sources/state-local-rosters/wi-towns.ts';
import {
  CT_OPM_CEOS,
  ctOpmCeoOfficeTitle,
  readCtOpmCeos,
} from '../sources/state-local-rosters/ct-opm-ceos.ts';
import { CT_OPM_FORMS, readCtOpmForms } from '../sources/state-local-rosters/ct-opm-forms.ts';
import {
  CT_OPM_TAX_COLLECTORS,
  ctOpmTaxCollectorTitle,
  readCtOpmTaxCollectors,
} from '../sources/state-local-rosters/ct-opm-tax-collectors.ts';
import { CT_GOV_WEBSITES, readCtWebsites } from '../sources/state-local-rosters/ct-websites.ts';
import {
  TX_SOS_COUNTY_WEBSITES,
  readTxCountyWebsites,
} from '../sources/state-local-rosters/tx-websites.ts';
import {
  ctBooks,
  ctPeriod,
  isCtBook,
  readCtTown,
} from '../sources/state-local-rosters/ct-towns.ts';
import { ctHoldings } from './local/ct-towns.ts';
import { vtBook, vtBooks, vtPeriod, readVtTown } from '../sources/state-local-rosters/vt-towns.ts';
import { vtHoldings } from './local/vt-towns.ts';
import {
  VT_JP,
  justicePeriod,
  readVtJustices,
} from '../sources/state-local-rosters/vt-justices.ts';
import { vtJusticeHoldings } from './local/vt-justices.ts';
import {
  IL_COOK_WEBSITES,
  readCookMunicipalWebsites,
} from '../sources/state-local-rosters/il-cook-websites.ts';
import {
  MO_DPS_SHERIFFS,
  moDpsSheriffTitle,
  readMoDpsSheriffs,
} from '../sources/state-local-rosters/mo-dps-sheriffs.ts';
import {
  MO_JACKSON_OFFICIALS,
  jacksonOfficialTitle,
  readJacksonOfficials,
} from '../sources/state-local-rosters/mo-jackson-officials.ts';
import {
  MO_STLOUIS_OFFICIALS,
  readStLouisOfficials,
  stLouisOfficialTitle,
} from '../sources/state-local-rosters/mo-stlouis-officials.ts';
import {
  WV_BERKELEY_COMMISSION,
  readBerkeleyCommission,
} from '../sources/state-local-rosters/wv-berkeley-commission.ts';
import {
  ID_SOS_CLERKS,
  idSosClerkTitle,
  readIdCountyClerks,
} from '../sources/state-local-rosters/id-sos-clerks.ts';
import {
  WV_SOS_CLERKS,
  readWvCountyClerks,
  wvSosClerkTitle,
} from '../sources/state-local-rosters/wv-sos-clerks.ts';
import {
  AR_AAC_COUNTY_OFFICERS,
  arAacOfficerTitle,
  readArAacCountyOfficers,
} from '../sources/state-local-rosters/ar-aac-county-officers.ts';
import {
  AR_DISTRICT_JUDGES,
  readArDistrictJudges,
} from '../sources/state-local-rosters/ar-district-judges.ts';
import {
  CA_ALAMEDA_JUDGES,
  readCaAlamedaJudges,
} from '../sources/state-local-rosters/ca-alameda-judges.ts';
import {
  CA_APPELLATE_JUDGES,
  readCaAppellateJudges,
} from '../sources/state-local-rosters/ca-appellate-judges.ts';
import {
  CA_FRESNO_JUDGES,
  readCaFresnoJudges,
} from '../sources/state-local-rosters/ca-fresno-judges.ts';
import {
  CA_MARIN_JUDGES,
  readCaMarinJudges,
} from '../sources/state-local-rosters/ca-marin-judges.ts';
import {
  CA_MONTEREY_JUDGES,
  readCaMontereyJudges,
} from '../sources/state-local-rosters/ca-monterey-judges.ts';
import { CA_OC_JUDGES, readCaOcJudges } from '../sources/state-local-rosters/ca-oc-judges.ts';
import {
  CA_STANISLAUS_JUDGES,
  readCaStanislausJudges,
} from '../sources/state-local-rosters/ca-stanislaus-judges.ts';
import {
  FL_11CIR_JUDGES,
  readFl11CirJudges,
} from '../sources/state-local-rosters/fl-11cir-judges.ts';
import {
  FL_12CIR_JUDGES,
  readFl12CirJudges,
} from '../sources/state-local-rosters/fl-12cir-judges.ts';
import {
  FL_19CIR_JUDGES,
  readFl19CirJudges,
} from '../sources/state-local-rosters/fl-19cir-judges.ts';
import { FL_9CIR_JUDGES, readFl9CirJudges } from '../sources/state-local-rosters/fl-9cir-judges.ts';
import {
  AL_ALACOURT_JUDGES,
  readAlAlacourtJudges,
} from '../sources/state-local-rosters/al-alacourt-judges.ts';
import { FL_1CIR_JUDGES, readFl1CirJudges } from '../sources/state-local-rosters/fl-1cir-judges.ts';
import { FL_2CIR_JUDGES, readFl2CirJudges } from '../sources/state-local-rosters/fl-2cir-judges.ts';
import {
  MD_MSA_APPELLATE_JUDGES,
  readMdMsaAppellateJudges,
} from '../sources/state-local-rosters/md-msa-appellate-judges.ts';
import {
  MD_MSA_CIRCUIT_JUDGES,
  readMdMsaCircuitJudges,
} from '../sources/state-local-rosters/md-msa-circuit-judges.ts';
import {
  MD_MSA_COURT_OFFICERS,
  mdMsaCourtOfficerTitle,
  readMdMsaCourtOfficers,
} from '../sources/state-local-rosters/md-msa-court-officers.ts';
import {
  NM_DISTRICT_JUDGES,
  readNmDistrictJudges,
} from '../sources/state-local-rosters/nm-district-judges.ts';
import {
  NM_METRO_JUDGES,
  readNmMetroJudges,
} from '../sources/state-local-rosters/nm-metro-judges.ts';
import {
  OH_CCAO_COUNTY_OFFICIALS,
  ohCcaoCountyOfficialTitle,
  readOhCcaoCountyOfficials,
} from '../sources/state-local-rosters/oh-ccao-county-officials.ts';
import {
  OK_SEB_COUNTY_OFFICERS,
  okSebCountyOfficerTitle,
  readOkSebCountyOfficers,
} from '../sources/state-local-rosters/ok-seb-county-officers.ts';
import { OK_SEB_JUDGES, readOkSebJudges } from '../sources/state-local-rosters/ok-seb-judges.ts';
import {
  IA_IDALS_SWCD_COMMISSIONERS,
  readIaIdalsSwcdCommissioners,
} from '../sources/state-local-rosters/ia-idals-swcd-commissioners.ts';
import {
  MI_MACDC_DRAIN_COMMISSIONERS,
  miMacdcDrainTitle,
  readMiMacdcDrainCommissioners,
} from '../sources/state-local-rosters/mi-macdc-drain-commissioners.ts';
import {
  MO_APPELLATE_JUDGES,
  readMoAppellateJudges,
} from '../sources/state-local-rosters/mo-appellate-judges.ts';
import {
  WY_WAM_MUNICIPAL,
  readWyWamMunicipal,
} from '../sources/state-local-rosters/wy-wam-municipal.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  readTxSosCountyOfficers,
  txSosCountyOfficerTitle,
} from '../sources/state-local-rosters/tx-sos-county-officers.ts';
import {
  OH_AG_SHERIFFS,
  ohAgSheriffTitle,
  readOhAgSheriffs,
} from '../sources/state-local-rosters/oh-ag-sheriffs.ts';
import {
  WI_DOJ_SHERIFFS,
  readWiDojSheriffs,
  wiDojSheriffTitle,
} from '../sources/state-local-rosters/wi-doj-sheriffs.ts';
import {
  TX_OCA_ATTORNEYS,
  readTxOcaAttorneys,
  txOcaAttorneyTitle,
} from '../sources/state-local-rosters/tx-oca-attorneys.ts';
import { TX_JP, readTexasJusticesOfThePeace } from '../sources/state-local-rosters/tx-jp.ts';
import {
  TX_CONSTABLES,
  readTexasConstables,
} from '../sources/state-local-rosters/tx-constables.ts';
import { TX_TML_MUNICIPAL, readTexasTmlMunicipal } from '../sources/state-local-rosters/tx-tml.ts';
import {
  KS_KSDE_SCHOOL_BOARDS,
  readKansasKsdeSchoolBoards,
} from '../sources/state-local-rosters/ks-ksde-schools.ts';
import {
  FL_VOTER_FOCUS_KEY,
  readFlVoterFocus,
} from '../sources/state-local-rosters/fl-voter-focus.ts';
import {
  PA_PCCD_CONSTABLES,
  readPaPccdConstables,
} from '../sources/state-local-rosters/pa-pccd-constables.ts';
import {
  SC_SPD_ELECTED_DIRECTORY,
  readScSpdElectedDirectory,
} from '../sources/state-local-rosters/sc-spd-directory.ts';
import {
  FL_FAC_COUNTIES,
  readFlFacCounties,
} from '../sources/state-local-rosters/fl-fac-counties.ts';
import {
  CA_GOV_JUDICIAL_APPOINTMENTS,
  readCaGovJudicialAppointments,
} from '../sources/state-local-rosters/ca-gov-judicial-appointments.ts';
import {
  stripTrailingOfficeRole,
  validateRosterRead,
} from '../sources/state-local-rosters/straighten.ts';
import { readSharedSystemDirectories } from './local/shared-systems.ts';
import {
  TX_HOUSTON_COUNCIL,
  readHoustonCouncil,
  txHoustonCouncilTitle,
} from '../sources/state-local-rosters/tx-houston-council.ts';
import {
  FL_JACKSONVILLE_COUNCIL,
  readJacksonvilleCouncil,
} from '../sources/state-local-rosters/fl-jacksonville-council.ts';
import {
  NJ_DOE_SCHOOL_ETHICS,
  readNjDoeSchoolEthics,
} from '../sources/state-local-rosters/nj-doe-school-ethics.ts';
import { NJ_DCA_FDS, readNjDcaFds } from '../sources/state-local-rosters/nj-dca-fds.ts';
import {
  AL_ALM_MUNICIPAL,
  readAlAlmMunicipal,
} from '../sources/state-local-rosters/al-alm-municipal.ts';
import {
  OR_OGEC_OFFICIALS,
  readOrOgecOfficials,
} from '../sources/state-local-rosters/or-ogec-officials.ts';
import {
  MT_OPI_TRUSTEES,
  readMtOpiTrustees,
} from '../sources/state-local-rosters/mt-opi-trustees.ts';
import {
  CT_SOTS_REGISTER,
  readCtSotsRegister,
} from '../sources/state-local-rosters/ct-sots-register.ts';
import {
  AR_ADE_SCHOOL_BOARDS,
  readArAdeSchoolBoards,
} from '../sources/state-local-rosters/ar-ade-school-boards.ts';
import {
  CO_CML_MUNICIPAL,
  readCoCmlMunicipal,
} from '../sources/state-local-rosters/co-cml-municipal.ts';
import {
  MN_CFB_OFFICIALS,
  readMnCfbOfficials,
} from '../sources/state-local-rosters/mn-cfb-officials.ts';
import {
  GA_ETHICS_LOCAL_FILINGS,
  readGaEthicsLocalFilings,
} from '../sources/state-local-rosters/ga-ethics-local-filings.ts';
import {
  CO_DENVER_COUNCIL,
  readDenverCouncil,
} from '../sources/state-local-rosters/co-denver-council.ts';
import {
  AL_DOR_OFFICERS,
  alDorOfficerTitle,
  readAlDorOfficers,
} from '../sources/state-local-rosters/al-dor-officers.ts';
import {
  NE_DOR_ASSESSORS,
  neDorAssessorTitle,
  readNeDorAssessors,
} from '../sources/state-local-rosters/ne-dor-assessors.ts';
import {
  OK_DAC_ATTORNEYS,
  okDacDistrictTitle,
  readOkDacAttorneys,
} from '../sources/state-local-rosters/ok-dac-attorneys.ts';
import {
  VT_MUNICIPAL_WEBSITES,
  readVtMunicipalWebsites,
} from '../sources/state-local-rosters/vt-websites.ts';
import {
  TX_MUNICIPAL_WEBSITES,
  readTxMunicipalWebsites,
} from '../sources/state-local-rosters/tx-city-websites.ts';
import {
  TX_SAN_ANTONIO_COUNCIL,
  readSanAntonioCouncil,
  txSanAntonioCouncilTitle,
} from '../sources/state-local-rosters/tx-san-antonio-council.ts';
import {
  NV_LAS_VEGAS_COUNCIL,
  readLasVegasCouncil,
} from '../sources/state-local-rosters/nv-las-vegas-council.ts';
import {
  CA_FRESNO_COUNCIL,
  caFresnoCouncilTitle,
  readFresnoCouncil,
} from '../sources/state-local-rosters/ca-fresno-council.ts';
import {
  FL_TAMPA_COUNCIL,
  readTampaCouncil,
} from '../sources/state-local-rosters/fl-tampa-council.ts';
import {
  OH_CLEVELAND_COUNCIL,
  readClevelandCouncil,
} from '../sources/state-local-rosters/oh-cleveland-council.ts';
import {
  MN_STPAUL_COUNCIL,
  readStPaulCouncil,
} from '../sources/state-local-rosters/mn-stpaul-council.ts';
import {
  FL_STPETE_COUNCIL,
  readStPeteCouncil,
} from '../sources/state-local-rosters/fl-stpete-council.ts';
import { AK_JUDGES, readAkJudges } from '../sources/state-local-rosters/ak-judges.ts';
import {
  AL_APPELLATE_JUDGES,
  readAlAppellateJudges,
} from '../sources/state-local-rosters/al-appellate-judges.ts';
import {
  AR_APPELLATE_JUDGES,
  readArAppellateJudges,
} from '../sources/state-local-rosters/ar-appellate-judges.ts';
import {
  CO_APPELLATE_JUDGES,
  readCoAppellateJudges,
} from '../sources/state-local-rosters/co-appellate-judges.ts';
import {
  CT_PROBATE_JUDGES,
  readCtProbateJudges,
} from '../sources/state-local-rosters/ct-probate-judges.ts';
import {
  IA_APPELLATE_JUDGES,
  readIaAppellateJudges,
} from '../sources/state-local-rosters/ia-appellate-judges.ts';
import {
  ID_APPELLATE_JUDGES,
  readIdAppellateJudges,
} from '../sources/state-local-rosters/id-appellate-judges.ts';
import { ND_JUDGES, readNdJudges } from '../sources/state-local-rosters/nd-judges.ts';
import {
  NM_APPELLATE_JUDGES,
  readNmAppellateJudges,
} from '../sources/state-local-rosters/nm-appellate-judges.ts';
import {
  PA_APPELLATE_JUDGES,
  readPaAppellateJudges,
} from '../sources/state-local-rosters/pa-appellate-judges.ts';
import { SD_JUDGES, readSdJudges } from '../sources/state-local-rosters/sd-judges.ts';
import {
  TX_APPELLATE_JUDGES,
  readTxAppellateJudges,
} from '../sources/state-local-rosters/tx-appellate-judges.ts';
import { UT_JUDGES, readUtJudges } from '../sources/state-local-rosters/ut-judges.ts';
import { WI_JUDGES, readWiJudges } from '../sources/state-local-rosters/wi-judges.ts';
import {
  WV_APPELLATE_JUDGES,
  readWvAppellateJudges,
} from '../sources/state-local-rosters/wv-appellate-judges.ts';
import { WY_JUDGES, readWyJudges } from '../sources/state-local-rosters/wy-judges.ts';
import { STATE_JUDGE_DIRECTORIES, stateJudgeSeats } from './local/state-judges.ts';
import {
  MO_STC_OFFICERS,
  moStcOfficerTitle,
  readMoStcCountyOfficers,
} from '../sources/state-local-rosters/mo-stc-county-officers.ts';
import {
  KY_DOR_PVA,
  kyDorPvaTitle,
  readKyDorPva,
} from '../sources/state-local-rosters/ky-dor-pva.ts';
import {
  DE_SCHOOL_BOARDS,
  readDeSchoolBoards,
} from '../sources/state-local-rosters/de-school-boards.ts';
import {
  WA_DOR_COUNTY_WEBSITES,
  readWaDorCountyWebsites,
} from '../sources/state-local-rosters/wa-dor-county-websites.ts';
import {
  CA_LONGBEACH_OFFICIALS,
  caLongBeachOfficeTitle,
  readLongBeachOfficials,
} from '../sources/state-local-rosters/ca-longbeach-council.ts';
import {
  CO_AURORA_COUNCIL,
  readAuroraCouncil,
} from '../sources/state-local-rosters/co-aurora-council.ts';
import { CO_SPECIAL_DISTRICT_BOARD_READERS } from '../sources/state-local-rosters/co-special-district-boards.ts';
import { MN_BATCH23_READERS } from '../sources/state-local-rosters/mn-townships-batch23.ts';
import { ND_BATCH23_READERS } from '../sources/state-local-rosters/nd-townships-batch23.ts';
import { NY_BATCH23_READERS } from '../sources/state-local-rosters/ny-officials-batch23.ts';
import { OH_BATCH23_READERS } from '../sources/state-local-rosters/oh-officials-batch23.ts';
import {
  IL_BATCH23_READERS,
  MI_BATCH23_READERS,
  WI_BATCH23_READERS,
} from '../sources/state-local-rosters/wi-mi-il-officials-batch23.ts';
import {
  MD_MONTGOMERY_COUNCIL,
  readMontgomeryCouncil,
} from '../sources/state-local-rosters/md-montgomery-council.ts';
import {
  VA_FAIRFAX_SUPERVISORS,
  readFairfaxSupervisors,
} from '../sources/state-local-rosters/va-fairfax-supervisors.ts';
import {
  OH_CINCINNATI_COUNCIL,
  readCincinnatiCouncil,
} from '../sources/state-local-rosters/oh-cincinnati-council.ts';
import {
  PA_PITTSBURGH_COUNCIL,
  readPittsburghCouncil,
} from '../sources/state-local-rosters/pa-pittsburgh-council.ts';
import {
  CA_SACRAMENTO_COUNCIL,
  caSacramentoOfficeTitle,
  readSacramentoCouncil,
} from '../sources/state-local-rosters/ca-sacramento-council.ts';
import {
  OK_TULSA_COUNCIL,
  readTulsaCouncil,
} from '../sources/state-local-rosters/ok-tulsa-council.ts';
import {
  FL_MIAMI_OFFICIALS,
  readMiamiOfficials,
} from '../sources/state-local-rosters/fl-miami-officials.ts';
import {
  NC_SWCD_SUPERVISORS,
  readNcSwcdSupervisors,
} from '../sources/state-local-rosters/nc-swcd.ts';
import {
  MT_CONSERVATION_SUPERVISORS,
  readMtConservationSupervisors,
} from '../sources/state-local-rosters/mt-conservation.ts';
import {
  WV_CONSERVATION_SUPERVISORS,
  readWvConservationSupervisors,
} from '../sources/state-local-rosters/wv-conservation.ts';
import {
  WA_CONSERVATION_DISTRICTS,
  readWaConservationDistricts,
} from '../sources/state-local-rosters/wa-conservation.ts';
import {
  WY_CONSERVATION_WEBSITES,
  readWyConservationWebsites,
} from '../sources/state-local-rosters/wy-conservation-websites.ts';
import {
  WI_MADISON_COUNCIL,
  readMadisonCouncil,
} from '../sources/state-local-rosters/wi-madison-council.ts';
import {
  MO_MAPA_PROSECUTORS,
  moMapaProsecutorTitle,
  readMoMapaProsecutors,
} from '../sources/state-local-rosters/mo-mapa-prosecutors.ts';
import {
  WI_MILWAUKEE_COUNCIL,
  readMilwaukeeCouncil,
} from '../sources/state-local-rosters/wi-milwaukee-council.ts';
import {
  MA_BOSTON_COUNCIL,
  readBostonCouncil,
} from '../sources/state-local-rosters/ma-boston-council.ts';
import {
  MN_MINNEAPOLIS_COUNCIL,
  mnMinneapolisTitle,
  readMinneapolisCouncil,
} from '../sources/state-local-rosters/mn-minneapolis-council.ts';
import {
  OR_PORTLAND_COUNCIL,
  readPortlandCouncil,
} from '../sources/state-local-rosters/or-portland-council.ts';
import {
  NC_CHARLOTTE_COUNCIL,
  readCharlotteCouncil,
} from '../sources/state-local-rosters/nc-charlotte-council.ts';
import {
  IA_IDALS_SWCD_WEBSITES,
  readIaSwcdWebsites,
} from '../sources/state-local-rosters/ia-swcd-websites.ts';
import {
  MO_DNR_SWCD_WEBSITES,
  readMoSwcdWebsites,
} from '../sources/state-local-rosters/mo-swcd-websites.ts';
import {
  AR_ARACD_MEETINGS,
  readArArcdMeetings,
} from '../sources/state-local-rosters/ar-aracd-meetings.ts';
import {
  NY_MONROE_LEGISLATURE,
  readMonroeLegislature,
} from '../sources/state-local-rosters/ny-monroe-legislature.ts';
import {
  TN_MEMPHIS_COUNCIL,
  readMemphisCouncil,
} from '../sources/state-local-rosters/tn-memphis-council.ts';
import {
  HI_HONOLULU_COUNCIL,
  readHonoluluCouncil,
} from '../sources/state-local-rosters/hi-honolulu-council.ts';
import {
  DE_SUSSEX_COUNCIL,
  readSussexCouncil,
} from '../sources/state-local-rosters/de-sussex-council.ts';
import {
  HI_KAUAI_COUNCIL,
  readKauaiCouncil,
} from '../sources/state-local-rosters/hi-kauai-council.ts';
import {
  UT_SLCO_COUNCIL,
  readSlcoCouncil,
} from '../sources/state-local-rosters/ut-slco-council.ts';
import {
  AK_JUNEAU_ASSEMBLY,
  readJuneauAssembly,
} from '../sources/state-local-rosters/ak-juneau-assembly.ts';
import {
  AK_MATSU_ASSEMBLY,
  readMatsuAssembly,
} from '../sources/state-local-rosters/ak-matsu-assembly.ts';
import {
  NJ_JERSEYCITY_COUNCIL,
  readJerseyCityCouncil,
} from '../sources/state-local-rosters/nj-jerseycity-council.ts';
import {
  GA_DEKALB_COMMISSION,
  readDeKalbCommission,
} from '../sources/state-local-rosters/ga-dekalb-commission.ts';
import {
  FL_ORLANDO_COUNCIL,
  readOrlandoCouncil,
} from '../sources/state-local-rosters/fl-orlando-council.ts';
import {
  TX_TRAVIS_COMMISSION,
  readTravisCommission,
} from '../sources/state-local-rosters/tx-travis-commission.ts';
import {
  TX_DALLAS_COMMISSION,
  readDallasCommission,
} from '../sources/state-local-rosters/tx-dallas-commission.ts';
import {
  OH_OPAA_PROSECUTORS,
  ohOpaaProsecutorTitle,
  readOhOpaaProsecutors,
} from '../sources/state-local-rosters/oh-opaa-prosecutors.ts';
import {
  OH_CAAO_AUDITORS,
  ohCaaoAuditorTitle,
  readOhCaaoAuditors,
} from '../sources/state-local-rosters/oh-caao-auditors.ts';
import {
  MI_PAAM_PROSECUTORS,
  miPaamProsecutorTitle,
  readMiPaamProsecutors,
} from '../sources/state-local-rosters/mi-paam-prosecutors.ts';
import {
  PA_PDAA_ATTORNEYS,
  paPdaaAttorneyTitle,
  readPaPdaaAttorneys,
} from '../sources/state-local-rosters/pa-pdaa-attorneys.ts';
import {
  FL_FSA_SHERIFFS,
  flFsaSheriffTitle,
  readFlFsaSheriffs,
} from '../sources/state-local-rosters/fl-fsa-sheriffs.ts';
import {
  FL_FSE_SUPERVISORS,
  flFseSupervisorTitle,
  readFlFseSupervisors,
} from '../sources/state-local-rosters/fl-fse-supervisors.ts';
import {
  NC_NCSA_SHERIFFS,
  ncNcsaSheriffTitle,
  readNcNcsaSheriffs,
} from '../sources/state-local-rosters/nc-ncsa-sheriffs.ts';
import {
  NY_NYSSA_SHERIFFS,
  nyNyssaSheriffTitle,
  readNyNyssaSheriffs,
} from '../sources/state-local-rosters/ny-nyssa-sheriffs.ts';
import {
  CA_CDAA_ATTORNEYS,
  caCdaaAttorneyTitle,
  readCaCdaaAttorneys,
} from '../sources/state-local-rosters/ca-cdaa-attorneys.ts';
import {
  CA_CAA_OFFICERS,
  caCaaOfficerTitle,
  readCaCaaOfficers,
} from '../sources/state-local-rosters/ca-caa-officers.ts';
import {
  IA_ICAA_ATTORNEYS,
  iaIcaaAttorneyTitle,
  readIaIcaaAttorneys,
} from '../sources/state-local-rosters/ia-icaa-attorneys.ts';
import {
  SC_SCSA_SHERIFFS,
  readScScsaSheriffs,
  scScsaSheriffTitle,
} from '../sources/state-local-rosters/sc-scsa-sheriffs.ts';
import {
  AZ_ASA_SHERIFFS,
  azAsaSheriffTitle,
  readAzAsaSheriffs,
} from '../sources/state-local-rosters/az-asa-sheriffs.ts';
import {
  UT_USBE_SCHOOL_WEBSITES,
  readUtUsbeSchoolWebsites,
} from '../sources/state-local-rosters/ut-usbe-school-websites.ts';
import {
  GA_ACCG_COUNTY_WEBSITES,
  readGaAccgCountyWebsites,
} from '../sources/state-local-rosters/ga-accg-county-websites.ts';
import {
  CA_CACTTC_COUNTY_WEBSITES,
  readCaCacttcCountyWebsites,
} from '../sources/state-local-rosters/ca-cacttc-county-websites.ts';
import {
  OK_OKC_COUNCIL,
  okOkcTitle,
  readOkcCouncil,
} from '../sources/state-local-rosters/ok-okc-council.ts';
import {
  CA_BOE_OFFICERS,
  caBoeOfficerTitle,
  readCaBoeOfficers,
} from '../sources/state-local-rosters/ca-boe-officers.ts';
import {
  FL_DOR_WEBSITES,
  readFlDorWebsites,
} from '../sources/state-local-rosters/fl-dor-websites.ts';
import {
  SC_SEC_WEBSITES,
  readScSecWebsites,
} from '../sources/state-local-rosters/sc-sec-websites.ts';
import {
  NM_MUNICIPAL_WEBSITES,
  readNmMunicipalWebsites,
} from '../sources/state-local-rosters/nm-municipal-websites.ts';
import {
  TX_HARRIS_OFFICIALS,
  readTxHarrisOfficials,
  txHarrisOfficialTitle,
} from '../sources/state-local-rosters/tx-harris-officials.ts';
import {
  KY_KACO_OFFICIALS,
  kyCommonwealthAttorneyTitle,
  kyKacoOfficialTitle,
  readKyKacoOfficials,
} from '../sources/state-local-rosters/ky-kaco-officials.ts';
import {
  NC_NCARD_REGISTERS,
  ncNcardRegisterTitle,
  readNcNcardRegisters,
} from '../sources/state-local-rosters/nc-ncard-registers.ts';
import {
  NV_NACO_OFFICIALS,
  nvNacoOfficialTitle,
  readNvNacoOfficials,
} from '../sources/state-local-rosters/nv-naco-officials.ts';
import {
  VA_CASC_ATTORNEYS,
  readVaCascAttorneys,
  vaCascAttorneyTitle,
} from '../sources/state-local-rosters/va-casc-attorneys.ts';
import {
  MS_MSA_SHERIFFS,
  msMsaSheriffTitle,
  readMsMsaSheriffs,
} from '../sources/state-local-rosters/ms-msa-sheriffs.ts';
import {
  CO_CCCA_CLERKS,
  coCccaClerkTitle,
  readCoCccaClerks,
} from '../sources/state-local-rosters/co-ccca-clerks.ts';
import { MN_AMC_CHAIRS, readMnAmcChairs } from '../sources/state-local-rosters/mn-amc-chairs.ts';
import {
  MN_AMC_WEBSITES,
  readMnAmcWebsites,
} from '../sources/state-local-rosters/mn-amc-websites.ts';
import {
  AL_OPS_ATTORNEYS,
  alOpsAttorneyTitle,
  readAlOpsAttorneys,
} from '../sources/state-local-rosters/al-ops-attorneys.ts';
import {
  NC_NCCDA_ATTORNEYS,
  ncNccdaAttorneyTitle,
  readNcNccdaAttorneys,
} from '../sources/state-local-rosters/nc-nccda-attorneys.ts';
import {
  LA_LDAA_ATTORNEYS,
  laLdaaAttorneyTitle,
  readLaLdaaAttorneys,
} from '../sources/state-local-rosters/la-ldaa-attorneys.ts';
import {
  MD_MSA_SHERIFFS,
  mdMsaSheriffTitle,
  readMdMsaSheriffs,
} from '../sources/state-local-rosters/md-msa-sheriffs.ts';
import {
  MD_MML_WEBSITES,
  readMdMmlWebsites,
} from '../sources/state-local-rosters/md-mml-websites.ts';
import {
  NE_LONM_WEBSITES,
  readNeLonmWebsites,
} from '../sources/state-local-rosters/ne-lonm-websites.ts';
import {
  IL_COOK_OFFICIALS,
  ilCookOfficialTitle,
  readIlCookOfficials,
} from '../sources/state-local-rosters/il-cook-officials.ts';
import {
  PA_PHILADELPHIA_COUNCIL,
  readPaPhiladelphiaCouncil,
} from '../sources/state-local-rosters/pa-philadelphia-council.ts';
import {
  ME_MPA_DISTRICT_ATTORNEYS,
  meMpaAnchorCounty,
  meMpaDistrictAttorneyTitle,
  readMeMpaDistrictAttorneys,
} from '../sources/state-local-rosters/me-mpa-district-attorneys.ts';
import {
  ME_MACD_CONSERVATION_WEBSITES,
  readMeMacdConservationWebsites,
} from '../sources/state-local-rosters/me-macd-conservation-websites.ts';
import {
  ME_MRDA_DEEDS_WEBSITES,
  readMeMrdaDeedsWebsites,
} from '../sources/state-local-rosters/me-mrda-deeds-websites.ts';
import {
  NH_NHSA_SHERIFFS,
  nhNhsaSheriffTitle,
  readNhNhsaSheriffs,
} from '../sources/state-local-rosters/nh-nhsa-sheriffs.ts';
import {
  NH_NHDEEDS_REGISTERS,
  nhNhdeedsRegisterTitle,
  readNhNhdeedsRegisters,
} from '../sources/state-local-rosters/nh-nhdeeds-registers.ts';
import {
  NH_CONCORD_COUNCIL,
  readNhConcordCouncil,
} from '../sources/state-local-rosters/nh-concord-council.ts';
import {
  MA_MSA_SHERIFFS,
  maMsaSheriffTitle,
  readMaMsaSheriffs,
} from '../sources/state-local-rosters/ma-msa-sheriffs.ts';
import {
  MA_SOMERVILLE_COUNCIL,
  readMaSomervilleCouncil,
} from '../sources/state-local-rosters/ma-somerville-council.ts';
import {
  RI_PAWTUCKET_COUNCIL,
  readRiPawtucketCouncil,
} from '../sources/state-local-rosters/ri-pawtucket-council.ts';
import {
  RI_EASTPROV_COUNCIL,
  readRiEastProvidenceCouncil,
} from '../sources/state-local-rosters/ri-eastprovidence-council.ts';
import {
  DC_DEMOCRATIC_STATE_COMMITTEE,
  readDcDemocraticStateCommittee,
} from '../sources/state-local-rosters/dc-democratic-state-committee.ts';
import {
  VT_SAS_STATES_ATTORNEYS,
  readVtSasStatesAttorneys,
  vtSasOfficerTitle,
} from '../sources/state-local-rosters/vt-sas-states-attorneys.ts';
import {
  IN_ICAA_ASSESSORS,
  inIcaaAssessorTitle,
  readInIcaaAssessors,
} from '../sources/state-local-rosters/in-icaa-assessors.ts';
import {
  IN_CARMEL_COUNCIL,
  readInCarmelCouncil,
} from '../sources/state-local-rosters/in-carmel-council.ts';
import {
  MS_JACKSON_COUNCIL,
  readMsJacksonCouncil,
} from '../sources/state-local-rosters/ms-jackson-council.ts';
import {
  MS_BILOXI_COUNCIL,
  readMsBiloxiCouncil,
} from '../sources/state-local-rosters/ms-biloxi-council.ts';
import {
  SC_SCCA_CORONERS,
  readScSccaCoroners,
  scSccaCoronerTitle,
} from '../sources/state-local-rosters/sc-scca-coroners.ts';
import {
  HI_JUDICIARY_JUDGES,
  readHiJudiciaryJudges,
} from '../sources/state-local-rosters/hi-judiciary-judges.ts';
import {
  NE_JUDICIAL_JUDGES,
  readNeJudicialJudges,
} from '../sources/state-local-rosters/ne-judicial-judges.ts';
import {
  KS_KSA_SHERIFFS,
  ksKsaSheriffTitle,
  readKsKsaSheriffs,
} from '../sources/state-local-rosters/ks-ksa-sheriffs.ts';
import {
  OH_COLUMBUS_COUNCIL,
  readOhColumbusCouncil,
} from '../sources/state-local-rosters/oh-columbus-council.ts';
import {
  WA_SEATTLE_COUNCIL,
  readWaSeattleCouncil,
} from '../sources/state-local-rosters/wa-seattle-council.ts';
import {
  AL_HUNTSVILLE_COUNCIL,
  readAlHuntsvilleCouncil,
} from '../sources/state-local-rosters/al-huntsville-council.ts';
import { CA_BART_BOARD, readCaBartBoard } from '../sources/state-local-rosters/ca-bart-board.ts';
import {
  CA_SACRAMENTO_SUPERVISORS,
  readCaSacramentoSupervisors,
} from '../sources/state-local-rosters/ca-sacramento-supervisors.ts';
import {
  CA_SANMATEO_JUDGES,
  readCaSanMateoJudges,
} from '../sources/state-local-rosters/ca-sanmateo-judges.ts';
import {
  CA_SANTABARBARA_JUDGES,
  readCaSantaBarbaraJudges,
} from '../sources/state-local-rosters/ca-santabarbara-judges.ts';
import {
  CA_SANTACRUZ_JUDGES,
  readCaSantaCruzJudges,
} from '../sources/state-local-rosters/ca-santacruz-judges.ts';
import { CA_SDUSD_BOARD, readCaSdusdBoard } from '../sources/state-local-rosters/ca-sdusd-board.ts';
import { CA_SFUSD_BOARD, readCaSfusdBoard } from '../sources/state-local-rosters/ca-sfusd-board.ts';
import {
  CA_SOLANO_JUDGES,
  readCaSolanoJudges,
} from '../sources/state-local-rosters/ca-solano-judges.ts';
import {
  CA_SONOMA_JUDGES,
  readCaSonomaJudges,
} from '../sources/state-local-rosters/ca-sonoma-judges.ts';
import { FL_5CIR_JUDGES, readFl5CirJudges } from '../sources/state-local-rosters/fl-5cir-judges.ts';
import { FL_8CIR_JUDGES, readFl8CirJudges } from '../sources/state-local-rosters/fl-8cir-judges.ts';
import {
  FL_20CIR_JUDGES,
  readFl20CirJudges,
} from '../sources/state-local-rosters/fl-20cir-judges.ts';
import {
  ID_BOISE_COUNCIL,
  readIdBoiseCouncil,
} from '../sources/state-local-rosters/id-boise-council.ts';
import {
  ID_ISA_SHERIFFS,
  idIsaSheriffTitle,
  readIdIsaSheriffs,
} from '../sources/state-local-rosters/id-isa-sheriffs.ts';
import {
  NM_ALBUQUERQUE_COUNCIL,
  readNmAlbuquerqueCouncil,
} from '../sources/state-local-rosters/nm-albuquerque-council.ts';
import {
  OH_TOLEDO_COUNCIL,
  readOhToledoCouncil,
} from '../sources/state-local-rosters/oh-toledo-council.ts';
import {
  OR_METRO_COUNCIL,
  readOrMetroCouncil,
} from '../sources/state-local-rosters/or-metro-council.ts';
import {
  WA_TACOMA_COUNCIL,
  readWaTacomaCouncil,
} from '../sources/state-local-rosters/wa-tacoma-council.ts';
import {
  WI_DANE_SUPERVISORS,
  readWiDaneSupervisors,
} from '../sources/state-local-rosters/wi-dane-supervisors.ts';
import {
  OK_OSDE_BOARD_PRESIDENTS,
  readOkOsdeBoardPresidents,
} from '../sources/state-local-rosters/ok-osde-board-presidents.ts';
import {
  CA_OCDE_SCHOOL_BOARDS,
  readCaOcdeSchoolBoards,
} from '../sources/state-local-rosters/ca-ocde-school-boards.ts';
import {
  OH_MEDINA_OFFICIALS,
  OH_STARK_OFFICIALS,
  OH_TRUMBULL_TOWNSHIPS,
  readOhMedinaOfficials,
  readOhStarkOfficials,
  readOhTrumbullTownships,
} from '../sources/state-local-rosters/oh-county-bulk-rosters.ts';
import {
  MI_LIVINGSTON_TOWNSHIPS,
  MI_MACOMB_SCHOOL_BOARDS,
  MI_MACOMB_TOWNSHIPS,
  readMiLivingstonTownships,
  readMiMacombSchoolBoards,
  readMiMacombTownships,
} from '../sources/state-local-rosters/mi-county-bulk-rosters.ts';
import { MI_TOWNSHIP_REBUILD_READERS } from '../sources/state-local-rosters/mi-county-township-rebuild.ts';
import {
  MN_BENTON_TOWNSHIPS,
  MN_CLAY_TOWNSHIPS,
  MN_CROWWING_TOWNSHIPS,
  MN_FILLMORE_TOWNSHIPS,
  MN_FREEBORN_TOWNSHIPS,
  MN_MURRAY_TOWNSHIPS,
  MN_SIBLEY_TOWNSHIPS,
  readMnBentonTownships,
  readMnClayTownships,
  readMnCrowWingTownships,
  readMnFillmoreTownships,
  readMnFreebornTownships,
  readMnMurrayTownships,
  readMnSibleyTownships,
} from '../sources/state-local-rosters/mn-county-townships-batch2.ts';
import {
  IL_DEKALB_TOWNSHIPS,
  IL_WHITESIDE_TOWNSHIPS,
  readIlDeKalbTownships,
  readIlWhitesideTownships,
} from '../sources/state-local-rosters/il-county-townships-batch2.ts';
import {
  ND_BARNES_TOWNSHIPS,
  NY_MONROE_TOWNS,
  SD_BROOKINGS_TOWNSHIPS,
  WI_VILAS_TOWNS,
  readNdBarnesTownships,
  readNyMonroeTowns,
  readSdBrookingsTownships,
  readWiVilasTowns,
} from '../sources/state-local-rosters/plains-greatlakes-townships.ts';
import {
  LA_NEW_ORLEANS_COUNCIL,
  readLaNewOrleansCouncil,
} from '../sources/state-local-rosters/la-new-orleans-council.ts';
import {
  MI_JACKSON_DEMOCRATIC_DELEGATES,
  MI_JACKSON_REPUBLICAN_DELEGATES,
  MI_LENAWEE_DEMOCRATIC_DELEGATES,
  MI_LENAWEE_REPUBLICAN_DELEGATES,
  MI_MONTCALM_DEMOCRATIC_DELEGATES,
  MI_MONTCALM_REPUBLICAN_DELEGATES,
  MI_MUSKEGON_DEMOCRATIC_DELEGATES,
  MI_MUSKEGON_REPUBLICAN_DELEGATES,
  MI_PARTY_BATCH15_SOURCES,
  MI_ST_CLAIR_DEMOCRATIC_DELEGATES,
  MI_ST_CLAIR_REPUBLICAN_DELEGATES,
  MI_WAYNE_DEMOCRATIC_DELEGATES,
  MI_WAYNE_REPUBLICAN_DELEGATES,
  miPartyBatch15Period,
  readMiJacksonDemocraticDelegates,
  readMiJacksonRepublicanDelegates,
  readMiLenaweeDemocraticDelegates,
  readMiLenaweeRepublicanDelegates,
  readMiMontcalmDemocraticDelegates,
  readMiMontcalmRepublicanDelegates,
  readMiMuskegonDemocraticDelegates,
  readMiMuskegonRepublicanDelegates,
  readMiStClairDemocraticDelegates,
  readMiStClairRepublicanDelegates,
  readMiWayneDemocraticDelegates,
  readMiWayneRepublicanDelegates,
} from '../sources/state-local-rosters/mi-party-batch15.ts';
import {
  NJ_BURLINGTON_DEMOCRATIC_COMMITTEE,
  NJ_CAMDEN_REPUBLICAN_COMMITTEE,
  NJ_HUNTERDON_DEMOCRATIC_COMMITTEE,
  NJ_HUNTERDON_REPUBLICAN_COMMITTEE,
  NJ_PARTY_BATCH15_SOURCES,
  njPartyBatch15Period,
  readNjBurlingtonDemocraticCommittee,
  readNjCamdenRepublicanCommittee,
  readNjHunterdonDemocraticCommittee,
  readNjHunterdonRepublicanCommittee,
} from '../sources/state-local-rosters/nj-party-batch15.ts';
import {
  AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN,
  EV_PARTY_BATCH19_SOURCES,
  MI_KALAMAZOO_PRECINCT_DELEGATES,
  MI_KENT_PRECINCT_DELEGATES,
  MI_MIDLAND_PRECINCT_DELEGATES,
  MI_MONROE_PRECINCT_DELEGATES,
  OH_CUYAHOGA_DEMOCRATIC_CENTRAL_COMMITTEE,
  PA_LANCASTER_DEMOCRATIC_COMMITTEE,
  evPartyBatch19Period,
  readEvPartyBatch19,
} from '../sources/state-local-rosters/ev-party-batch19.ts';
import {
  KS_JOHNSON_PRECINCT_COMMITTEE,
  KS_OR_PARTY_BATCH19_SOURCES,
  KS_SEDGWICK_PRECINCT_COMMITTEE,
  OR_CLACKAMAS_PCP,
  ksOrPartyBatch19Period,
  readKsJohnsonPrecinctCommittee,
  readKsSedgwickPrecinctCommittee,
  readOrClackamasPcp,
} from '../sources/state-local-rosters/ks-or-primary-party-batch19.ts';
import {
  AR_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  ND_REPUBLICAN_EXECUTIVE_COMMITTEE,
  NE_DEMOCRATIC_COUNTY_CHAIRS,
  NY_DEMOCRATIC_COUNTY_CHAIRS,
  NY_DEMOCRATIC_STATE_COMMITTEE,
  OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
  OR_DEMOCRATIC_OFFICERS,
  STATE_PARTY_BATCH19_SOURCES,
  VT_DEMOCRATIC_STATE_COMMITTEE,
  WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS,
  WI_DEMOCRATIC_OFFICERS,
  WI_REPUBLICAN_EXECUTIVE_COMMITTEE,
  readStatePartyBatch19,
} from '../sources/state-local-rosters/state-party-batch19.ts';
import {
  GA_CPCJ_PROBATE_JUDGES,
  gaCpcjProbateJudgeTitle,
  readGaCpcjProbateJudges,
} from '../sources/state-local-rosters/ga-cpcj-probate-judges.ts';
import {
  IA_ILR_RECORDERS,
  iaIlrRecorderTitle,
  readIaIlrRecorders,
} from '../sources/state-local-rosters/ia-ilr-recorders.ts';
import {
  IL_ISA_SHERIFFS,
  ilIsaSheriffTitle,
  readIlIsaSheriffs,
} from '../sources/state-local-rosters/il-isa-sheriffs.ts';
import {
  LA_LCCA_CLERKS,
  laLccaClerkTitle,
  readLaLccaClerks,
} from '../sources/state-local-rosters/la-lcca-clerks.ts';
import {
  LA_LSA_SHERIFFS,
  laLsaSheriffTitle,
  readLaLsaSheriffs,
} from '../sources/state-local-rosters/la-lsa-sheriffs.ts';
import {
  MI_MSA_SHERIFFS,
  miMsaSheriffTitle,
  readMiMsaSheriffs,
} from '../sources/state-local-rosters/mi-msa-sheriffs.ts';
import {
  MO_MACCEA_CLERKS,
  moMacceaClerkTitle,
  readMoMacceaClerks,
} from '../sources/state-local-rosters/mo-maccea-clerks.ts';
import {
  OR_OSSA_SHERIFFS,
  orOssaSheriffTitle,
  readOrOssaSheriffs,
} from '../sources/state-local-rosters/or-ossa-sheriffs.ts';
import {
  SD_SDSA_SHERIFFS,
  readSdSdsaSheriffs,
  sdSdsaSheriffTitle,
} from '../sources/state-local-rosters/sd-sdsa-sheriffs.ts';
import {
  TN_TNDAGC_ATTORNEYS,
  readTnTndagcAttorneys,
  tnTndagcAttorneyTitle,
} from '../sources/state-local-rosters/tn-tndagc-attorneys.ts';
import {
  TX_SAT_SHERIFFS,
  readTxSatSheriffs,
  txSatSheriffTitle,
} from '../sources/state-local-rosters/tx-sat-sheriffs.ts';
import {
  UT_USA_SHERIFFS,
  readUtUsaSheriffs,
  utUsaSheriffTitle,
} from '../sources/state-local-rosters/ut-usa-sheriffs.ts';
import {
  VA_VCCA_CLERKS,
  readVaVccaClerks,
  vaVccaClerkTitle,
} from '../sources/state-local-rosters/va-vcca-clerks.ts';
import {
  WI_WCCA_CLERKS,
  readWiWccaClerks,
  wiWccaClerkTitle,
} from '../sources/state-local-rosters/wi-wcca-clerks.ts';
import {
  AZ_AZLEAGUE_MUNICIPAL,
  readAzAzleagueMunicipal,
} from '../sources/state-local-rosters/az-azleague-municipal.ts';
import {
  TN_CTAS_COUNTY_OFFICERS,
  readTnCtasCountyOfficers,
  tnCtasCountyOfficerTitle,
} from '../sources/state-local-rosters/tn-ctas-county-officers.ts';
import {
  NM_COUNTIES_OFFICERS,
  nmCountiesOfficerTitle,
  readNmCountiesOfficers,
} from '../sources/state-local-rosters/nm-counties-officers.ts';
import {
  IL_ILSAAP_STATES_ATTORNEYS,
  ilIlsaapStatesAttorneyTitle,
  readIlIlsaapStatesAttorneys,
} from '../sources/state-local-rosters/il-ilsaap-states-attorneys.ts';
import {
  IA_ISSDA_SHERIFFS,
  iaIssdaSheriffTitle,
  readIaIssdaSheriffs,
} from '../sources/state-local-rosters/ia-issda-sheriffs.ts';
import {
  SC_SCATT_OFFICERS,
  readScScattOfficers,
  scScattOfficerTitle,
} from '../sources/state-local-rosters/sc-scatt-officers.ts';
import {
  OH_CTAO_TREASURERS,
  ohCtaoTreasurerTitle,
  readOhCtaoTreasurers,
} from '../sources/state-local-rosters/oh-ctao-treasurers.ts';
import {
  SD_SDSAA_STATES_ATTORNEYS,
  readSdSdsaaStatesAttorneys,
  sdSdsaaStatesAttorneyTitle,
} from '../sources/state-local-rosters/sd-sdsaa-states-attorneys.ts';
import {
  PA_PRODA_RECORDERS,
  paProdaRecorderTitle,
  readPaProdaRecorders,
} from '../sources/state-local-rosters/pa-proda-recorders.ts';
import {
  IL_CHICAGO_ALDERPERSONS,
  ilChicagoAlderpersonTitle,
  readIlChicagoAlderpersons,
} from '../sources/state-local-rosters/il-chicago-alderpersons.ts';
import {
  GA_PACGA_PROSECUTORS,
  gaPacgaProsecutorTitle,
  readGaPacgaProsecutors,
} from '../sources/state-local-rosters/ga-pacga-prosecutors.ts';
import {
  IL_IARSS_SUPERINTENDENTS,
  ilIarssSuperintendentTitle,
  readIlIarssSuperintendents,
} from '../sources/state-local-rosters/il-iarss-superintendents.ts';
import {
  FL_FPDA_PUBLIC_DEFENDERS,
  flFpdaPublicDefenderTitle,
  readFlFpdaPublicDefenders,
} from '../sources/state-local-rosters/fl-fpda-public-defenders.ts';
import {
  TN_CTAS_COUNTY_MAYORS,
  readTnCtasCountyMayors,
  tnCtasCountyMayorTitle,
} from '../sources/state-local-rosters/tn-ctas-county-mayors.ts';
import {
  TN_CTAS_COUNTY_COMMISSIONERS,
  readTnCtasCountyCommissioners,
} from '../sources/state-local-rosters/tn-ctas-county-commissioners.ts';
import {
  TN_CTAS_COUNTY_WEBSITES,
  readTnCtasCountyWebsites,
} from '../sources/state-local-rosters/tn-ctas-county-websites.ts';
import { TN_MTAS_MAYORS, readTnMtasMayors } from '../sources/state-local-rosters/tn-mtas-mayors.ts';
import {
  TN_MTAS_GOVERNING_BODIES,
  readTnMtasGoverningBodies,
} from '../sources/state-local-rosters/tn-mtas-governing-bodies.ts';
import {
  CO_CCI_COMMISSIONERS,
  readCoCciCommissioners,
} from '../sources/state-local-rosters/co-cci-commissioners.ts';
import {
  NM_COUNTIES_COMMISSIONERS,
  readNmCountiesCommissioners,
} from '../sources/state-local-rosters/nm-counties-commissioners.ts';
import {
  NV_LEAGUE_MUNICIPAL,
  nvLeagueMayorTitle,
  readNvLeagueMunicipal,
} from '../sources/state-local-rosters/nv-league-municipal.ts';
import {
  MT_MACO_COUNTY_WEBSITES,
  readMtMacoCountyWebsites,
} from '../sources/state-local-rosters/mt-maco-county-websites.ts';
import {
  IN_IASWCD_SWCD_WEBSITES,
  readInIaswcdSwcdWebsites,
} from '../sources/state-local-rosters/in-iaswcd-swcd-websites.ts';
import {
  FL_FAC_COMMISSIONERS,
  flFacSeatCurrent,
  readFlFacCommissioners,
} from '../sources/state-local-rosters/fl-fac-commissioners.ts';
import {
  VA_DCR_SWCD_DIRECTORS,
  readVaDcrSwcdDirectors,
} from '../sources/state-local-rosters/va-dcr-swcd-directors.ts';
import {
  OR_ODA_SWCD_DIRECTORS,
  readOrOdaSwcdDirectors,
} from '../sources/state-local-rosters/or-oda-swcd-directors.ts';
import {
  ND_NDACO_COMMISSIONERS,
  readNdNdacoCommissioners,
} from '../sources/state-local-rosters/nd-ndaco-commissioners.ts';
import {
  ND_NDACO_COUNTY_WEBSITES,
  readNdNdacoCountyWebsites,
} from '../sources/state-local-rosters/nd-ndaco-county-websites.ts';
import {
  WV_WVML_MUNICIPAL_WEBSITES,
  readWvWvmlMunicipalWebsites,
} from '../sources/state-local-rosters/wv-wvml-municipal-websites.ts';
import {
  MI_MAC_COUNTY_WEBSITES,
  readMiMacCountyWebsites,
} from '../sources/state-local-rosters/mi-mac-county-websites.ts';
import {
  AK_AML_MUNICIPAL_WEBSITES,
  readAkAmlMunicipalWebsites,
} from '../sources/state-local-rosters/ak-aml-municipal-websites.ts';
import {
  WA_SCC_CONSERVATION_DISTRICTS,
  readWaSccConservationDistricts,
} from '../sources/state-local-rosters/wa-scc-conservation-districts.ts';
import {
  IN_COURTS_JUDGES,
  readInCourtsJudges,
} from '../sources/state-local-rosters/in-courts-judges.ts';
import {
  MO_CIRCUIT_JUDGES,
  readMoCircuitJudges,
} from '../sources/state-local-rosters/mo-circuit-judges.ts';
import {
  OH_BOE_LOOKUP,
  OH_BOE_LOOKUP_COUNTIES,
  ohioBoeCountyUrl,
  readOhioBoeLookup,
} from '../sources/state-local-rosters/oh-boe-lookup.ts';
import { MO_SOS_ROSTER, readMoSosRoster } from '../sources/state-local-rosters/mo-sos-roster.ts';
import {
  MO_RECORDERS,
  moRecorderTitle,
  readMoRecorders,
} from '../sources/state-local-rosters/mo-recorders.ts';
import {
  MO_MCMEA_CORONERS,
  moMcmeaCoronerTitle,
  readMoMcmeaCoroners,
} from '../sources/state-local-rosters/mo-mcmea-coroners.ts';
import {
  WI_CIRCUIT_CLERKS_PDF,
  wiCircuitClerkPdfTitle,
  readWiCircuitClerksPdf,
} from '../sources/state-local-rosters/wi-circuit-pdf.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../sources/state-local-rosters/county-office-pages.ts';
import {
  OPEN_DATA_WORKS_OFFICIALS,
  readOpenDataWorksOfficials,
} from '../sources/state-local-rosters/open-data-works.ts';
import {
  TX_TEA_SCHOOL_BOARDS,
  readTxTeaSchoolBoards,
} from '../sources/state-local-rosters/tx-tea-school-boards.ts';
import { isTxStateManagedSchoolDistrict } from '../sources/tx-state-managed-school-districts.ts';
import {
  MN_SOS_SCHOOL_BOARDS,
  mnDistrictNamesFromUnits,
  readMnSosSchoolBoards,
} from '../sources/state-local-rosters/mn-sos-school-boards.ts';
import {
  IA_CLARITY_SCHOOL_BOARDS,
  readIaClaritySchoolBoards,
} from '../sources/state-local-rosters/ia-clarity-school-boards.ts';
import {
  FL_SPECIAL_DISTRICT_NOTICES,
  readFlSpecialDistrictNotices,
} from '../sources/state-local-rosters/fl-special-district-notices.ts';
import {
  FL_ETHICS_DISTRICTS,
  readFlEthicsSpecialDistricts,
} from '../sources/state-local-rosters/fl-ethics-districts.ts';
import {
  SC_SIC_SCHOOL_COUNCILS,
  readScSchoolCouncils,
} from '../sources/state-local-rosters/sc-school-councils.ts';
import {
  DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS,
  TX_TCEQ_WATER_REPORTS,
  mergeTxTceqWaterRows,
  readTxTceqWaterReports,
  tceqDistrictNumberOfRow,
  txTceqDistrictLastChecked,
} from '../sources/state-local-rosters/tx-tceq-water-reports.ts';
import type { TxTceqWaterDistrictTarget } from '../sources/state-local-rosters/tx-tceq-water-reports.ts';
export { schoolBoardLinesToDirectoryRows } from '../sources/state-local-rosters/school-board-lines.ts';
import {
  IL_SBE_OFFICIALS,
  readIlSbeOfficials,
} from '../sources/state-local-rosters/il-sbe-officials.ts';
import {
  MA_DLS_OFFICIALS,
  readMaDlsOfficials,
} from '../sources/state-local-rosters/ma-dls-officials.ts';
import {
  IL_COOK_CIRCUIT_JUDGES,
  readIlCookCircuitJudges,
} from '../sources/state-local-rosters/il-cook-circuit-judges.ts';
import {
  IL_APPELLATE_JUDGES,
  readIlAppellateJudges,
} from '../sources/state-local-rosters/il-appellate-judges.ts';
import {
  WI_APPEALS_JUDGES,
  readWiAppealsJudges,
} from '../sources/state-local-rosters/wi-appeals-judges.ts';
import {
  WA_WAPA_PROSECUTORS,
  readWaWapaProsecutors,
  waWapaProsecutorTitle,
} from '../sources/state-local-rosters/wa-wapa-prosecutors.ts';
import { FL_3CIR_JUDGES, readFl3CirJudges } from '../sources/state-local-rosters/fl-3cir-judges.ts';
import { FL_4CIR_JUDGES, readFl4CirJudges } from '../sources/state-local-rosters/fl-4cir-judges.ts';
import { FL_6CIR_JUDGES, readFl6CirJudges } from '../sources/state-local-rosters/fl-6cir-judges.ts';
import { FL_7CIR_JUDGES, readFl7CirJudges } from '../sources/state-local-rosters/fl-7cir-judges.ts';
import {
  FL_10CIR_JUDGES,
  readFl10CirJudges,
} from '../sources/state-local-rosters/fl-10cir-judges.ts';
import {
  FL_13CIR_JUDGES,
  readFl13CirJudges,
} from '../sources/state-local-rosters/fl-13cir-judges.ts';
import {
  FL_14CIR_JUDGES,
  readFl14CirJudges,
} from '../sources/state-local-rosters/fl-14cir-judges.ts';
import {
  FL_15CIR_JUDGES,
  readFl15CirJudges,
} from '../sources/state-local-rosters/fl-15cir-judges.ts';
import {
  FL_16CIR_JUDGES,
  readFl16CirJudges,
} from '../sources/state-local-rosters/fl-16cir-judges.ts';
import { CA_KERN_JUDGES, readCaKernJudges } from '../sources/state-local-rosters/ca-kern-judges.ts';
import {
  CA_VENTURA_JUDGES,
  readCaVenturaJudges,
} from '../sources/state-local-rosters/ca-ventura-judges.ts';
import {
  CA_SANDIEGO_COUNCIL,
  caSanDiegoCouncilTitle,
  readCaSanDiegoCouncil,
} from '../sources/state-local-rosters/ca-sandiego-council.ts';
import {
  VA_FAIRFAX_SCHOOL_BOARD,
  readVaFairfaxSchoolBoard,
} from '../sources/state-local-rosters/va-fairfax-school-board.ts';
import {
  MD_MONTGOMERY_SCHOOL_BOARD,
  readMdMontgomerySchoolBoard,
} from '../sources/state-local-rosters/md-montgomery-school-board.ts';
import {
  ID_IAC_COUNTY_WEBSITES,
  readIdIacCountyWebsites,
} from '../sources/state-local-rosters/id-iac-county-websites.ts';
import {
  SD_DANR_CONSERVATION,
  readSdConservation,
} from '../sources/state-local-rosters/sd-conservation.ts';
import {
  TX_ASKTED_SCHOOL_WEBSITES,
  readTxSchoolWebsites,
} from '../sources/state-local-rosters/tx-school-websites.ts';
import {
  WA_OSPI_SCHOOL_WEBSITES,
  readWaOspiSchoolWebsites,
} from '../sources/state-local-rosters/wa-school-websites.ts';
import {
  VA_VASWCD_WEBSITES,
  readVaVaswcdWebsites,
} from '../sources/state-local-rosters/va-conservation-websites.ts';
import {
  WA_WACO_OFFICERS,
  waWacoOfficerTitle,
  readWaWacoOfficers,
} from '../sources/state-local-rosters/wa-waco-officers.ts';
import {
  TX_CTAT_TREASURERS,
  txCtatTreasurerTitle,
  readTxCtatTreasurers,
} from '../sources/state-local-rosters/tx-ctat-treasurers.ts';
import {
  PA_PACOURTS_CLERKS,
  paPacourtsClerkTitle,
  readPaPacourtsClerks,
} from '../sources/state-local-rosters/pa-pacourts-clerks.ts';
import {
  MO_MCTA_TREASURERS,
  moMctaTreasurerTitle,
  readMoMctaTreasurers,
} from '../sources/state-local-rosters/mo-mcta-treasurers.ts';
import {
  TN_CTAS_CIRCUIT_CLERKS,
  tnCtasCircuitClerkTitle,
  readTnCtasCircuitClerks,
} from '../sources/state-local-rosters/tn-ctas-circuit-clerks.ts';
import {
  IN_ACCCIND_CLERKS,
  inAcccindClerkTitle,
  readInAcccindClerks,
} from '../sources/state-local-rosters/in-acccind-clerks.ts';
import {
  NE_JUDICIAL_DISTRICT_CLERKS,
  neJudicialDistrictClerkTitle,
  readNeJudicialDistrictClerks,
} from '../sources/state-local-rosters/ne-judicial-district-clerks.ts';
import {
  OK_CAAOK_ASSESSORS,
  okCaaokAssessorTitle,
  readOkCaaokAssessors,
} from '../sources/state-local-rosters/ok-caaok-assessors.ts';
import {
  OK_CTAO_TREASURERS,
  okCtaoTreasurerTitle,
  readOkCtaoTreasurers,
} from '../sources/state-local-rosters/ok-ctao-treasurers.ts';
import {
  LA_LAA_ASSESSORS,
  laLaaAssessorTitle,
  readLaLaaAssessors,
} from '../sources/state-local-rosters/la-laa-assessors.ts';
import {
  SC_CPC_SOLICITORS,
  scCpcSolicitorTitle,
  readScCpcSolicitors,
} from '../sources/state-local-rosters/sc-cpc-solicitors.ts';
import {
  MI_OAKLAND_COMMISSION,
  readMiOaklandCommission,
} from '../sources/state-local-rosters/mi-oakland-commission.ts';
import {
  NY_ERIE_LEGISLATURE,
  readNyErieLegislature,
} from '../sources/state-local-rosters/ny-erie-legislature.ts';
import {
  MD_PRINCEGEORGES_COUNCIL,
  readMdPrinceGeorgesCouncil,
} from '../sources/state-local-rosters/md-princegeorges-council.ts';
import {
  MI_DETROIT_COUNCIL,
  readMiDetroitCouncil,
} from '../sources/state-local-rosters/mi-detroit-council.ts';
import {
  WA_KING_COUNCIL,
  readWaKingCouncil,
} from '../sources/state-local-rosters/wa-king-council.ts';
import {
  VA_LOUDOUN_SUPERVISORS,
  readVaLoudounSupervisors,
} from '../sources/state-local-rosters/va-loudoun-supervisors.ts';
import {
  AZ_MESA_COUNCIL,
  readAzMesaCouncil,
} from '../sources/state-local-rosters/az-mesa-council.ts';
import {
  OR_OPENDATA_LIBRARY_DISTRICTS,
  readOrLibraryDistricts,
} from '../sources/state-local-rosters/or-library-websites.ts';
import {
  NJ_UNION_DEMOCRATIC_COMMITTEE,
  NJ_UNION_REPUBLICAN_COMMITTEE,
  readNjUnionDemocraticCommittee,
  readNjUnionRepublicanCommittee,
} from '../sources/state-local-rosters/nj-party-batch3.ts';
import {
  MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES,
  MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES,
  readMdManualDemocraticCentralCommittees,
  readMdManualRepublicanCentralCommittees,
} from '../sources/state-local-rosters/md-party-batch4.ts';
import {
  MI_WASHTENAW_DEMOCRATIC_DELEGATES,
  MI_WASHTENAW_REPUBLICAN_DELEGATES,
  MI_CLINTON_DEMOCRATIC_DELEGATES,
  MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES,
  readMiWashtenawDemocraticDelegates,
  readMiWashtenawRepublicanDelegates,
  readMiClintonDemocraticDelegates,
  readMiGrandTraverseDemocraticDelegates,
} from '../sources/state-local-rosters/mi-party-batch1.ts';
import {
  TX_DENTON_DEMOCRATIC_CHAIRS,
  TX_WILLIAMSON_DEMOCRATIC_CHAIRS,
  readTxDentonDemocraticChairs,
  readTxWilliamsonDemocraticChairs,
} from '../sources/state-local-rosters/tx-party-batch7.ts';
import {
  OH_OCCA_CLERKS,
  ohOccaClerkTitle,
  readOhOccaClerks,
} from '../sources/state-local-rosters/oh-occa-clerks.ts';
import {
  PA_CTAP_TREASURERS,
  paCtapTreasurerTitle,
  readPaCtapTreasurers,
} from '../sources/state-local-rosters/pa-ctap-treasurers.ts';
import {
  PA_PACD_CONSERVATION_WEBSITES,
  readPaPacdConservationWebsites,
} from '../sources/state-local-rosters/pa-pacd-conservation-websites.ts';
import {
  NY_DAASNY_DISTRICT_ATTORNEYS,
  nyDaasnyDistrictAttorneyTitle,
  readNyDaasnyDistrictAttorneys,
} from '../sources/state-local-rosters/ny-daasny-district-attorneys.ts';
import {
  IA_ISACA_AUDITORS,
  iaIsacaAuditorTitle,
  readIaIsacaAuditors,
} from '../sources/state-local-rosters/ia-isaca-auditors.ts';
import {
  CO_CCTPTA_TREASURERS,
  coCctptaTreasurerTitle,
  readCoCctptaTreasurers,
} from '../sources/state-local-rosters/co-cctpta-treasurers.ts';
import {
  DC_COUNCIL_MEMBERS,
  readDcCouncilMembers,
} from '../sources/state-local-rosters/dc-council-members.ts';
import {
  DC_SBOE_MEMBERS,
  readDcSboeMembers,
} from '../sources/state-local-rosters/dc-sboe-members.ts';
import {
  HI_MAUI_COUNCIL,
  readHiMauiCouncil,
} from '../sources/state-local-rosters/hi-maui-council.ts';
import {
  IN_IRA_RECORDERS,
  readInIraRecorders,
} from '../sources/state-local-rosters/in-ira-recorders.ts';
import {
  KS_KRODA_REGISTERS_OF_DEEDS,
  readKsKrodaRegistersOfDeeds,
} from '../sources/state-local-rosters/ks-kroda-registers-of-deeds.ts';
import {
  MA_MACD_CONSERVATION_WEBSITES,
  readMaMacdConservationWebsites,
} from '../sources/state-local-rosters/ma-macd-conservation-websites.ts';
import {
  ME_MCCA_COUNTY_OFFICIALS,
  readMeMccaCountyOfficials,
} from '../sources/state-local-rosters/me-mcca-county-officials.ts';
import {
  MN_MASWCD_SWCD_WEBSITES,
  readMnMaswcdSwcdWebsites,
} from '../sources/state-local-rosters/mn-maswcd-swcd-websites.ts';
import {
  MS_MSCHCA_CHANCERY_CLERKS,
  readMsMschcaChanceryClerks,
} from '../sources/state-local-rosters/ms-mschca-chancery-clerks.ts';
import {
  NE_NECAA_COUNTY_ATTORNEYS,
  readNeNecaaCountyAttorneys,
} from '../sources/state-local-rosters/ne-necaa-county-attorneys.ts';
import {
  NE_NSA_SHERIFFS,
  readNeNsaSheriffs,
} from '../sources/state-local-rosters/ne-nsa-sheriffs.ts';
import {
  NH_NHACD_CONSERVATION_WEBSITES,
  readNhNhacdConservationWebsites,
} from '../sources/state-local-rosters/nh-nhacd-conservation-websites.ts';
import {
  NJ_COANJ_OFFICERS,
  readNjCoanjOfficers,
} from '../sources/state-local-rosters/nj-coanj-officers.ts';
import {
  RI_SOS_MUNICIPAL_OFFICIALS,
  readRiSosMunicipalOfficials,
} from '../sources/state-local-rosters/ri-sos-municipal-officials.ts';
import {
  OH_DEMOCRATIC_COUNTY_CHAIRS,
  readOhioDemocraticChairs,
} from '../sources/state-local-rosters/oh-party-batch9.ts';
import {
  NJ_DEMOCRATIC_COUNTY_CHAIRS,
  NJ_DEMOCRATIC_STATE_COMMITTEE,
  NJ_REPUBLICAN_COUNTY_CHAIRS,
  readNjDemocraticCountyChairs,
  readNjDemocraticStateCommittee,
  readNjRepublicanCountyChairs,
} from '../sources/state-local-rosters/nj-party-batch4.ts';
import {
  NC_BUNCOMBE_DEMOCRATIC_COMMITTEE,
  NC_DEMOCRATIC_COUNTY_CHAIRS,
  readBuncombeDemocraticCommittee,
  readNcDemocraticCountyChairs,
} from '../sources/state-local-rosters/nc-party-batch1.ts';
import {
  IL_COOK_DEMOCRATIC_COMMITTEEPERSONS,
  readCookDemocraticCommitteepersons,
} from '../sources/state-local-rosters/il-party-batch4.ts';
import {
  PA_ALLEGHENY_REPUBLICAN_LOCAL_CHAIRS,
  readAlleghenyRepublicanLocalChairs,
} from '../sources/state-local-rosters/pa-party-batch4.ts';
import {
  WA_REPUBLICAN_COUNTY_OFFICERS,
  readWaRepublicanCountyOfficers,
} from '../sources/state-local-rosters/wa-party-batch6.ts';
import {
  ID_DEMOCRATIC_COUNTY_OFFICERS,
  ID_DEMOCRATIC_LEGISLATIVE_DISTRICT_CHAIRS,
  readIdDemocraticCountyOfficers,
  readIdDemocraticDistrictChairs,
} from '../sources/state-local-rosters/id-party-batch3.ts';
import {
  FL_LEE_DEMOCRATIC_COMMITTEE,
  readLeeDemocraticCommittee,
} from '../sources/state-local-rosters/fl-party-batch2.ts';
import {
  MI_OAKLAND_DEMOCRATIC_OFFICERS,
  readOaklandDemocraticOfficers,
} from '../sources/state-local-rosters/mi-party-batch2.ts';
import {
  MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS,
  MA_DEMOCRATIC_STATE_COMMITTEE,
  MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS,
  MA_REPUBLICAN_STATE_COMMITTEE,
  readMassDemsLocalChairs,
  readMassDemsStateCommittee,
  readMassGopLocalChairs,
  readMassGopStateCommittee,
} from '../sources/state-local-rosters/ma-party-batch1.ts';
import {
  CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS,
  readCtGopTownChairs,
} from '../sources/state-local-rosters/ct-party-batch1.ts';
import {
  ME_DEMOCRATIC_STATE_COMMITTEE,
  readMeDemocraticStateCommittee,
} from '../sources/state-local-rosters/me-party-batch1.ts';
import {
  IL_LASALLE_PRECINCT_COMMITTEEPERSONS,
  readLaSalleCommitteepersons,
} from '../sources/state-local-rosters/il-party-batch5.ts';
import {
  KS_WYANDOTTE_PRECINCT_COMMITTEE,
  readWyandotteCommittee,
} from '../sources/state-local-rosters/ks-party-batch1.ts';
import {
  MI_EV_PRECINCT_DELEGATES,
  readMiEvPrecinctDelegates,
} from '../sources/state-local-rosters/mi-party-batch3.ts';
import {
  TN_DEMOCRATIC_COUNTY_CHAIRS,
  TN_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  TN_REPUBLICAN_COUNTY_CHAIRS,
  TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  readTnDemocraticCountyChairs,
  readTnDemocraticExecutiveCommittee,
  readTnGopCountyChairs,
  readTnGopStateExecutiveCommittee,
} from '../sources/state-local-rosters/tn-party-batch1.ts';
import {
  AL_DEMOCRATIC_COUNTY_CHAIRS,
  readAlDemocraticCountyChairs,
} from '../sources/state-local-rosters/al-party-batch1.ts';
import {
  UT_DEMOCRATIC_COUNTY_OFFICERS,
  readUtDemocraticCountyOfficers,
} from '../sources/state-local-rosters/ut-party-batch1.ts';
import {
  MT_DEMOCRATIC_COUNTY_OFFICERS,
  readMtDemocraticCountyOfficers,
} from '../sources/state-local-rosters/mt-party-batch1.ts';
import {
  SD_DEMOCRATIC_COUNTY_OFFICERS,
  readSdDemocraticCountyOfficers,
} from '../sources/state-local-rosters/sd-party-batch1.ts';
import { wiTownSeats } from './local/wi-towns.ts';
import {
  inIraRecorderTitle,
  ksKrodaRegisterTitle,
  meMccaOfficerTitle,
  msMschcaClerkTitle,
  neNecaaAttorneyTitle,
  neNsaSheriffTitle,
} from './local/officer-titles.ts';
import { WI_WEC_CLERKS, readWisconsinClerks } from '../sources/state-local-rosters/wi.ts';
import { WikidataQueryError, wikidataLocalHolders } from '../sources/wikidata-local.ts';
import type { LocalPositionHolder } from '../sources/wikidata-local.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { TemplateOutput } from '../templates/output.ts';
import {
  PLACEHOLDER_BODY_MAX_SEATS,
  PLACEHOLDER_BODY_OFFICE_TYPES,
  PLACEHOLDER_PAGE_OFFICE_TYPES,
  PLACEHOLDER_SEAT_LABEL,
  bodyFacts,
  loadStateBodies,
  metropolitanDistrict,
  namedSeatLabel,
  officeSeatLabel,
  placeMember,
  readBodyPages,
} from './local/bodies.ts';
import {
  DirectoryTelemetryCollector,
  actionableDirectoryTelemetry,
  classifyDirectoryRole,
  directoryPlaceKey,
  effectiveDirectorySeat,
  matchCanonicalRowOfficer,
  matchCountySeatOffice,
  matchDirectoryUnit,
  matchMayorWithoutSeparateOffice,
  matchPartyOffice,
  matchesCombinedPartyOfficeTitle,
  normalizeExactTitle,
} from './local/directory-match.ts';
import type {
  DirectoryMatchTelemetry,
  DirectoryUnitRef,
  PartyOfficePlacement,
} from './local/directory-match.ts';
import { coloradoNotices } from './local/co-notices.ts';
import { CO_NOTICE_INDEX, CO_NOTICE_SOURCE } from '../sources/state-local-rosters/co-notices.ts';
import { ID_SOIL_WATER, readIdSoilWater } from '../sources/state-local-rosters/id-soil-water.ts';
import {
  NY_ERIE_SCHOOLS,
  readNyErieSchools,
} from '../sources/state-local-rosters/ny-erie-schools.ts';
import { marylandSchoolHoldings } from './local/md-schools.ts';
import { schoolBoardOffice, unoccupiedSchoolBoards } from './local/school-boards.ts';
import type { BodyMemberRow, BodyOffice, BodyWinnerKey, StoredBodyPage } from './local/bodies.ts';
import {
  LOCAL_HOLDER_COUNTS,
  isCurrentRecord,
  isRecentlyEnded,
  localHolders,
} from './local/holders.ts';
import type {
  LocalConflictReview,
  LocalHoldersOutput,
  LocalPersonNames,
  LocalWikidataHolder,
  VacancyRow,
} from './local/holders.ts';
import {
  ROLE_TYPE,
  SEAT_TYPE,
  isNonMemberRecord,
  isVacancyRecord,
  mainBody,
  matchRecord,
  officeLabel,
} from './local/match.ts';
import type { LocalOffice } from './local/match.ts';
import { meetingClasses, meetingTimes } from './local/meetings.ts';
import { partyInventory, waSchedule } from './local/party-inventory.ts';
import { localAssetRows, localPhotos, localPhotosDetail } from './local/photos.ts';
import type { LocalPhotoRequest } from './local/photos.ts';
import {
  DirectoryHolderSchema,
  SiteCandidatesSchema,
  StoredDirectoriesSchema,
  StoredJudgesSchema,
  mergeById,
  readClientState,
  readRosterSnapshot,
  readRosterState,
  readingOrder,
  rosterDue,
  storedEvent,
  storedRecord,
  writeClientState,
  writeRosterState,
} from './local/state.ts';
import type {
  DirectoryHolder,
  LegistarClientState,
  RosterRead,
  RosterSource,
  StoredDirectories,
  SiteCandidates,
  StoredJudges,
} from './local/state.ts';
import { rosterInput } from './shared/roster-input.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { loadRelevanceDefaults } from './shared/reference.ts';
import { StageFileInvalid, listStageStates, loadStageRows } from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

export const S09_LOCAL_FILES = {
  people: 'people',
  personAliases: 'person_aliases',
  officeholders: 'officeholders',
  facts: 'facts',
  vacancies: 'vacancies',
  assets: 'assets',
  /** Stage-internal: the names a roster gives that no office takes unambiguously (never placed by guess). */
  listedHolders: 'listed_holders',
  /** Stage-internal: the co-op and pension board calendars and member counts (R-037). */
  coopElections: 'coop_elections',
} as const;

/** The process's requests to webapi.legistar.com on its UTC day (D-770). */
export const LOCAL_REQUEST_BUDGET = 700;

/** The counts the stage reports (PIPE-local-bodies "Outputs"), totalled over the process. */
export const LOCAL_COUNTS = [
  'clients',
  'clients_read',
  'holders_legistar',
  'holders_wikidata',
  'holders_both',
  'holder_conflict',
  'seat_unknown',
  'no_office',
  'vacancy_statements',
  'meeting_times',
  'photos',
  'requests_legistar',
] as const;

const WIKIDATA_SOURCE_URL = 'https://query.wikidata.org/';
const LEGISTAR_SOURCE_URL = `https://${LEGISTAR_HOST}/`;
const MS_PER_DAY = 86_400_000;
const WINDOW_DAYS = 365;
const LOCAL_KINDS: ReadonlySet<OfficeRefRow['jurisdiction_kind']> = new Set([
  'city',
  'county',
  'township',
]);

// --- the request budget ---

/** The process has spent its request budget on the host. */
export class LocalBudgetSpent extends Error {
  override readonly name = 'LocalBudgetSpent';
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * The fetcher with a count of the requests to `host`: one past `budget` throws LocalBudgetSpent and
 * is never sent. Requests to other hosts pass through uncounted.
 */
export function withRequestBudget(
  inner: Fetcher,
  host: string,
  budget: number,
): { readonly fetcher: Fetcher; readonly used: () => number } {
  let used = 0;
  const spend = (req: FetchRequest): void => {
    if (hostOf(req.url) !== host) {
      return;
    }
    if (used >= budget) {
      throw new LocalBudgetSpent('the process has spent its request budget on the host');
    }
    used += 1;
  };
  return {
    used: () => used,
    fetcher: {
      fetch(req) {
        spend(req);
        return inner.fetch(req);
      },
      download(req, key) {
        spend(req);
        return inner.download(req, key);
      },
      stream(req, consume) {
        spend(req);
        return inner.stream(req, consume);
      },
    },
  };
}

/** Why the process stops reading clients: its budget, the day's count, or a host the fetcher refuses. */
type Stop =
  | 'budget'
  | 'daily_cap'
  | 'blocked_host'
  | 'election_night'
  | 'election_night_pace'
  | 'not_https'
  | 'retry_later';

function stopFor(error: unknown): Stop | null {
  if (error instanceof LocalBudgetSpent) {
    return 'budget';
  }
  if (error instanceof LegistarError) {
    switch (error.reason) {
      case 'daily_cap':
      case 'blocked_host':
      case 'election_night':
      case 'election_night_pace':
      case 'not_https':
      case 'retry_later':
        return error.reason;
      // The browser path's per-host cap is a cap like the daily one.
      case 'host_cap':
        return 'daily_cap';
      // A browser URL this run cannot read stops the host like a block (D-1005).
      case 'needs_browser':
      case 'local_only':
      case 'terms_unread':
        return 'blocked_host';
      case 'answer':
      case 'challenge':
      case 'invalid_json':
      case 'invalid_shape':
      case 'not_cached':
      case 'not_modified':
      case 'paging_ignored':
        return null;
    }
  }
  return null;
}

// --- the process ---

type ProcessRun = {
  readonly budget: ReturnType<typeof withRequestBudget>;
  stop: Stop | null;
  readonly totals: Record<string, number>;
  readonly listings: Map<string, Promise<ReadonlyMap<string, UnitFips>>>;
};

type UnitFips = { readonly place: string | null; readonly county: string | null };

// One budget and one set of totals for every state the process runs (D-770: one process a day).
const runs = new WeakMap<RunContext, ProcessRun>();

function processRun(ctx: RunContext, budget: number): ProcessRun {
  let run = runs.get(ctx);
  if (run === undefined) {
    run = {
      budget: withRequestBudget(ctx.fetcher, LEGISTAR_HOST, budget),
      stop: null,
      totals: Object.fromEntries(LOCAL_COUNTS.map((name) => [name, 0])),
      listings: new Map(),
    };
    runs.set(ctx, run);
  }
  return run;
}

/**
 * Sets the process's Legistar budget for its runs with `ctx` before the first state runs: a share of
 * the day's 700 when the day's run is split across several processes (D-770).
 */
export function presetLocalBudget(ctx: RunContext, budget: number): void {
  processRun(ctx, budget);
}

/** The counts of PIPE-local-bodies over every state this process has run with `ctx`; zeros when none has run. */
export function localRunCounts(
  ctx: RunContext,
): Readonly<Record<(typeof LOCAL_COUNTS)[number], number>> {
  const totals = runs.get(ctx)?.totals ?? {};
  return Object.fromEntries(LOCAL_COUNTS.map((name) => [name, totals[name] ?? 0])) as Record<
    (typeof LOCAL_COUNTS)[number],
    number
  >;
}

// --- inputs ---

function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - days * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);
}

function isMonday(today: string): boolean {
  return new Date(`${today}T00:00:00.000Z`).getUTCDay() === 1;
}

async function rowsOf<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  try {
    return (await loadStageRows(ctx, stage, state, name, schema)) ?? [];
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('local.input_unreadable', { stage, state, file: name });
      return [];
    }
    throw error;
  }
}

/** The state's local offices (cities, counties, townships) by jurisdiction key, each once. */
export function localOffices(
  refs: readonly OfficeRefRow[],
  offices: readonly Pick<BOffice, 'source_key' | 'title'>[],
): ReadonlyMap<string, readonly LocalOffice[]> {
  const titles = new Map(offices.map((office) => [office.source_key, office.title]));
  const out = new Map<string, LocalOffice[]>();
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!LOCAL_KINDS.has(ref.jurisdiction_kind) || seen.has(ref.slug)) {
      continue;
    }
    seen.add(ref.slug);
    const list = out.get(ref.jurisdiction_key) ?? [];
    list.push({
      slug: ref.slug,
      officeTypeId: ref.office_type_id,
      jurisdictionKind: ref.jurisdiction_kind,
      label: officeLabel(titles.get(ref.slug) ?? null, ref.district_key),
    });
    out.set(ref.jurisdiction_key, list);
  }
  return out;
}

/**
 * The Census listing edition the state's local units were built from: stage 1 downloads the listing
 * and records its edition in `s01-base/_meta.json`; `s04-expand/_meta.json` is read when stage 1's
 * meta names none. Undefined when neither does.
 */
export async function listingEdition(ctx: RunContext, state: string): Promise<string | undefined> {
  for (const stage of ['s01-base', 's04-expand'] as const) {
    const edition = (await readStageMeta(ctx.bucket, stage, state))?.datasets[LISTING_DATASET]
      ?.edition;
    if (edition !== undefined) {
      return edition;
    }
  }
  return undefined;
}

/** The place and county FIPS codes of the listing's units, by PID6, read once per edition. */
function listingFips(
  ctx: RunContext,
  run: ProcessRun,
  edition: string,
): Promise<ReadonlyMap<string, UnitFips>> {
  let pending = run.listings.get(edition);
  if (pending === undefined) {
    pending = (async () => {
      const out = new Map<string, UnitFips>();
      for await (const row of readParsedListing(ctx, edition)) {
        out.set(row.pid6, {
          place: row.fips_place === null ? null : `${row.fips_state}${row.fips_place}`,
          county: row.fips_county === null ? null : `${row.fips_state}${row.fips_county}`,
        });
      }
      return out;
    })();
    run.listings.set(edition, pending);
  }
  return pending;
}

/**
 * Each Wikidata holder placed on its unit's office: a place's holder on the city's `mayor` office,
 * a county's on its `county-executive` office (PIPE-local-bodies step 6). A unit with no such office, or several,
 * places none.
 */
export function placeWikidataHolders(
  holders: readonly LocalPositionHolder[],
  officesByJurisdiction: ReadonlyMap<string, readonly LocalOffice[]>,
  fips: ReadonlyMap<string, UnitFips>,
): {
  readonly placed: ReadonlyMap<string, readonly LocalWikidataHolder[]>;
  readonly counts: { readonly wikidata_no_office: number; readonly wikidata_ambiguous: number };
} {
  const byUnit = new Map<string, { jurisdiction: string; slugs: string[] }[]>();
  for (const [jurisdiction, offices] of officesByJurisdiction) {
    const pid6 = /^census:(\d{6})$/.exec(jurisdiction)?.[1];
    const codes = pid6 === undefined ? undefined : fips.get(pid6);
    const kind = offices[0]?.jurisdictionKind;
    if (codes === undefined || kind === undefined) {
      continue;
    }
    const unit =
      kind === 'city' && codes.place !== null
        ? { key: `place:${codes.place}`, type: ROLE_TYPE.mayor }
        : kind === 'county' && codes.county !== null
          ? { key: `county:${codes.county}`, type: ROLE_TYPE.county_executive }
          : null;
    if (unit === null) {
      continue;
    }
    const slugs = offices.filter((office) => office.officeTypeId === unit.type).map((o) => o.slug);
    if (slugs.length === 0) {
      continue;
    }
    const list = byUnit.get(unit.key) ?? [];
    list.push({ jurisdiction, slugs });
    byUnit.set(unit.key, list);
  }
  const placed = new Map<string, LocalWikidataHolder[]>();
  let noOffice = 0;
  let ambiguous = 0;
  for (const holder of holders) {
    const found = byUnit.get(`${holder.unitKind}:${holder.unitFips}`) ?? [];
    const [only] = found;
    if (only === undefined) {
      noOffice += 1;
      continue;
    }
    const [slug] = only.slugs;
    if (found.length > 1 || only.slugs.length > 1 || slug === undefined) {
      ambiguous += 1;
      continue;
    }
    const list = placed.get(only.jurisdiction) ?? [];
    list.push({ officeKey: slug, holder });
    placed.set(only.jurisdiction, list);
  }
  return { placed, counts: { wikidata_no_office: noOffice, wikidata_ambiguous: ambiguous } };
}

// --- one client ---

type ClientRead = {
  readonly state: LegistarClientState;
  readonly persons: ReadonlyMap<string, LegistarPerson>;
};

/**
 * Whether a failed events read is an answer from the API (events not public, a token required, a
 * 400, 403 or other error status): the client's office records still stand, and its meeting times
 * stay unknown.
 */
function eventsUnanswered(error: unknown): error is LegistarError {
  return error instanceof LegistarError && error.reason === 'answer';
}

/** The ids of the persons whose records can give a holder (current or ended within 400 days). */
function holderPersonIds(
  state: LegistarClientState,
  today: string,
  offices: readonly LocalOffice[],
): string[] {
  const ids = new Set<string>();
  for (const record of state.records) {
    if (
      (isCurrentRecord(record, today) || isRecentlyEnded(record, today)) &&
      !isVacancyRecord(record) &&
      !isNonMemberRecord(record) &&
      !('unmatched' in matchRecord(record, offices))
    ) {
      ids.add(record.personId);
    }
  }
  return [...ids];
}

/**
 * PIPE-local-bodies steps 1, 2 and 7: the reads for one client: `Bodies` weekly (Mondays) and on the first run, the
 * main body's office records and events whole on the first run and on Mondays, otherwise those
 * changed since the last run merged into the stored lists, and the names of persons not yet known.
 * Throws LocalBudgetSpent or a LegistarError; the stored state is then left as it was.
 */
async function readClient(
  ctx: RunContext,
  client: string,
  stored: LegistarClientState,
  knownNames: ReadonlySet<string>,
  offices: readonly LocalOffice[],
): Promise<ClientRead> {
  const today = ctx.today;
  const nowIso = ctx.now.toISOString();
  const monday = isMonday(today);
  const from = dayBefore(today, WINDOW_DAYS);
  let next: LegistarClientState = { ...stored };
  let allEvents: readonly LegistarEvent[] | null = null;
  let unanswered: LegistarError | null = null;
  if (
    next.main_body_id === null ||
    next.bodies_checked_on === null ||
    (monday && next.bodies_checked_on !== today)
  ) {
    const bodies = await legistarBodies(ctx, client);
    const kept =
      next.main_body_id !== null &&
      bodies.some((body) => body.id === next.main_body_id && body.active);
    if (!kept) {
      // With no events answered, the main body is chosen by its name alone.
      try {
        allEvents = await legistarEvents(ctx, client, { bodyId: null, from, before: null });
      } catch (error) {
        if (!eventsUnanswered(error)) {
          throw error;
        }
        unanswered = error;
      }
      const counts = new Map<string, number>();
      for (const event of allEvents ?? []) {
        counts.set(event.bodyId, (counts.get(event.bodyId) ?? 0) + 1);
      }
      const chosen = mainBody(bodies, counts);
      if (chosen !== next.main_body_id) {
        next = {
          ...next,
          main_body_id: chosen,
          records: [],
          records_modified_since: null,
          records_full_on: null,
          events: [],
          events_modified_since: null,
          events_full_on: null,
        };
      }
    }
    next = { ...next, bodies_checked_on: today };
  }
  const main = next.main_body_id;
  if (main === null) {
    return { state: { ...next, processed_on: today, processed_at: nowIso }, persons: new Map() };
  }

  if (next.records_full_on === null || (monday && next.records_full_on !== today)) {
    const rows = await legistarOfficeRecords(ctx, client, main);
    next = {
      ...next,
      records: mergeById([], rows.map(storedRecord), (row) => row.recordId),
      records_full_on: today,
    };
  } else {
    const rows = await legistarOfficeRecords(ctx, client, main, {
      modifiedSince: next.records_modified_since,
    });
    next = {
      ...next,
      records: mergeById(next.records, rows.map(storedRecord), (row) => row.recordId),
    };
  }
  next = { ...next, records_modified_since: nowIso };

  if (unanswered === null) {
    try {
      if (next.events_full_on === null || (monday && next.events_full_on !== today)) {
        const rows =
          allEvents?.filter((event) => event.bodyId === main) ??
          (await legistarEvents(ctx, client, { bodyId: main, from, before: null }));
        next = {
          ...next,
          events: mergeById([], rows.map(storedEvent), (row) => row.id),
          events_full_on: today,
        };
      } else {
        const rows = await legistarEvents(ctx, client, {
          bodyId: main,
          from,
          before: null,
          modifiedSince: next.events_modified_since,
        });
        next = { ...next, events: mergeById(next.events, rows.map(storedEvent), (row) => row.id) };
      }
      next = {
        ...next,
        events: next.events.filter((event) => event.date >= from),
        events_modified_since: nowIso,
      };
    } catch (error) {
      if (!eventsUnanswered(error)) {
        throw error;
      }
      unanswered = error;
    }
  }
  if (unanswered !== null) {
    // Events the API does not answer for leave meeting times unknown, never the office records.
    ctx.log.warn('local.events_unanswered', {
      client,
      answer: unanswered.answer.kind,
      status: unanswered.answer.kind === 'error' ? unanswered.answer.status : null,
    });
  }

  const wanted = holderPersonIds(next, today, offices).filter((id) => !knownNames.has(id));
  const persons = new Map<string, LegistarPerson>();
  for (let at = 0; at < wanted.length; at += LEGISTAR_PERSONS_PER_CALL) {
    const batch = wanted.slice(at, at + LEGISTAR_PERSONS_PER_CALL);
    for (const person of await legistarPersons(ctx, client, { ids: batch })) {
      persons.set(person.id, person);
    }
  }
  return { state: { ...next, processed_on: today, processed_at: nowIso }, persons };
}

// --- meeting times ---

const MEETING_ORDER: readonly MeetingTime[] = ['daytime', 'evenings', 'weekends'];

/**
 * PIPE-local-bodies step 7's facts: the body's meeting times on every seat office of the jurisdiction and on the
 * mayor's or county executive's office when a current record of the main body holds it.
 */
function meetingFacts(opts: {
  readonly client: string;
  readonly state: LegistarClientState;
  readonly offices: readonly LocalOffice[];
  readonly officeholders: readonly BOfficeholder[];
  readonly today: string;
}): Fact[] {
  const main = opts.state.main_body_id;
  const checkedAt = opts.state.processed_at;
  const kind = opts.offices[0]?.jurisdictionKind;
  if (main === null || checkedAt === null || kind === undefined) {
    return [];
  }
  const times = meetingTimes(opts.state.events, opts.today);
  if (times === null) {
    return [];
  }
  const classes = meetingClasses(opts.state.events, opts.today);
  const seatType = SEAT_TYPE[kind];
  const roleTypes = new Set(Object.values(ROLE_TYPE));
  const heldByRecord = new Set(
    opts.officeholders
      .filter((row) => row.until === null && row.person_key.startsWith('legistar:'))
      .map((row) => row.office_key),
  );
  const targets = opts.offices.filter(
    (office) =>
      office.officeTypeId === seatType ||
      (roleTypes.has(office.officeTypeId) && heldByRecord.has(office.slug)),
  );
  const bodyName = opts.state.events.find((event) => event.bodyName !== null)?.bodyName ?? null;
  const tally = MEETING_ORDER.map(
    (name) => `${name} ${String(classes.filter((value) => value === name).length)}`,
  ).join(', ');
  const quote =
    `${String(classes.length)} regular meetings${bodyName === null ? '' : ` of ${bodyName}`} ` +
    `from ${dayBefore(opts.today, WINDOW_DAYS - 1)} to ${opts.today}: ${tally}`;
  const sourceUrl = legistarUrl(opts.client, 'Events', { $filter: `EventBodyId eq ${main}` });
  return targets.map((office) =>
    FactSchema.parse({
      table: 'offices',
      key: office.slug,
      field: 'meeting_times',
      value: [...times],
      evidence: {
        kind: 'dataset',
        value: [...times],
        source_url: sourceUrl,
        quote,
        rule_citation: null,
        checked_at: checkedAt,
      },
      origin: 's09-local',
    }),
  );
}

// --- the roster sources (PIPE-known-bodies step 3; D-1016, D-1017 B4) ---

/** Days between two reads of a daily roster source. */
export const ROSTER_REFRESH_DAYS = 1;

/** Days to retain saved directory rows when a subsequent read fails, preserving the original read date. */
export const ROSTER_KEEP_DAYS = 21;

/** Days to hold a listed local holder past a printed or statutory term end until superseded. */
export { LOCAL_TERM_END_HOLD_DAYS, evaluateLocalTermHold, type LocalTermHoldResult };

/** The office types a judge record can hold. */
const JUDGE_TYPES: ReadonlySet<string> = new Set(['state-appellate-judge', 'trial-judge']);

/** Where a local holder came from, in the order the merge reads them. */
export const ROSTER_KINDS = ['directory', 'body_page', 'special_district', 'roster_page'] as const;
export type RosterKind = (typeof ROSTER_KINDS)[number];
const ATTEMPT_METHOD: Record<RosterKind, Attempt['method']> = {
  directory: 'state-directory',
  special_district: 'district-roster',
  roster_page: 'roster-page',
  body_page: 'body-page',
};

/** A unit's candidate sites the rosters give, for governing-body discovery. */
export type RosterSiteCandidates = SiteCandidates;

/** The governing bodies of a state and their stored pages. */
export type StateBodies = {
  readonly bodies: readonly GoverningBodyRow[];
  readonly pages: ReadonlyMap<string, StoredBodyPage>;
};

/** The special districts of a state and their board members, as a roster names them. */
export type StateDistricts = {
  readonly districts: readonly SdDistrict[];
  readonly holders: readonly SdHolderRow[];
};

/** The inputs a co-op and pension calendar read is planned from. */
export type ElectionInputs = {
  readonly coops: readonly CoopSite[];
  readonly pensions: readonly PensionEntry[];
};

/**
 * The roster readers stage 9b calls, each scoped to one state. A stage built without them reads
 * Legistar and Wikidata only.
 */
export type LocalRosterDeps = {
  readonly texasWater?: typeof loadTexasWater;
  readonly txWaterReports?: typeof readTxTceqWaterReports;
  readonly txWaterMaxDistricts?: number;
  readonly colorado?: typeof coloradoNotices;
  readonly illinois?: typeof checkIllinois;
  readonly iasb?: typeof checkIasb;
  readonly judges: (ctx: RunContext, state: string) => Promise<StoredJudges>;
  readonly directories: (
    ctx: RunContext,
    state: string,
    skip?: ReadonlySet<string>,
    units?: readonly BJurisdiction[],
    taxTargets?: readonly TaxTarget[],
    michigan?: readonly MtaTarget[],
    league?: readonly LeagueTarget[],
    txWaterTargets?: readonly TxTceqWaterDistrictTarget[],
  ) => Promise<readonly DirectoryRead[]>;
  readonly specialDistricts: (ctx: RunContext, state: string) => Promise<StateDistricts | null>;
  readonly bodies: (ctx: RunContext, state: string) => Promise<StateBodies>;
  readonly charters: (
    ctx: RunContext,
    state: string,
    previous: readonly CharterRecord[],
  ) => Promise<CharterPassResult>;
  readonly elections: (
    ctx: RunContext,
    state: string,
    inputs: ElectionInputs,
    previous: readonly CoopElectionRow[],
  ) => Promise<readonly CoopElectionRow[]>;
  readonly refreshDays: number;
};

/** One listed holder: a name a roster gives that no office takes unambiguously (never placed by guess). */
export const ListedHolderRowSchema = z.strictObject({
  source: z.enum([...ROSTER_KINDS, 'judge']),
  unit_key: z.string().max(600).nullable(),
  office_key: z.string().max(120).nullable(),
  name: z.string().min(1).max(300),
  seat_label: z.string().min(1).max(100).nullable(),
  reason: z.string().min(1).max(60),
  source_url: SafeUrlSchema,
});
export type ListedHolderRow = z.infer<typeof ListedHolderRowSchema>;

/** A holder a roster names for one office, before the merge (B4). */
export type RosterHolding = {
  /** Explicit statement about this member's seat in the cited roster. */
  readonly seatUpNext?: boolean;
  readonly carried?: true;
  /** Source directory key when `kind === 'directory'`. */
  readonly directory?: string;
  readonly rosterParty?: string;
  readonly kind: RosterKind;
  readonly officeKey: string;
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
  readonly seatLabel: string | null;
  /** `YYYY-MM-DD` only: a year or month leaves the column null. */
  readonly since: string | null;
  readonly termEnd: string | null;
  /** Set when holding a local holder past a printed or statutory term end within the hold window. */
  readonly termEndedOn?: string | null;
  readonly proof: FieldMetaRow;
  readonly sinceProof: FieldMetaRow | null;
  readonly termEndProof: FieldMetaRow | null;
  readonly termEndedProof?: FieldMetaRow | null;
  /** The person's own page on the body's host (B4 `people.website`). */
  readonly website: string | null;
  /** Leadership or role label reported by the source (e.g., `Vice Mayor`, `Council President`). */
  readonly role?: string | null;
  /** Source office title (e.g., `Mayor`, `City Council`), used to identify an extra presiding officer. */
  readonly officeTitle?: string | null;
  /** True when placed onto an undivided council via mayor fallback because no separate mayor office exists. */
  readonly placedAsMayorFallback?: true;
};

const IsoDateSchema = z.iso.date();

function fullDate(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && IsoDateSchema.safeParse(value).success
    ? value
    : null;
}

function medium(sourceUrl: string, quote: string, checkedAt: string): FieldMetaRow {
  return { source_url: sourceUrl, quote, confidence: 'medium', checked_at: checkedAt };
}

function hostName(url: string | null): string | null {
  return url === null ? null : hostOf(url);
}

function holderNameKey(first: string | null, last: string | null, name: string): string | null {
  if (first !== null || last !== null) {
    return nameKey(first, last);
  }
  const parts = parseName(name, 'auto');
  return nameKey(parts.first, parts.last);
}

/** The person key of a roster holder: the stage 6 roster key, so one person is one row (PIPE-people-photos). */
export function rosterPersonKey(officeKey: string, key: string): string {
  return `roster:${officeKey}:${key}`;
}

// The unit a directory row names.

/** The one unit of the state with the row's name and a kind it can be; null when none or several. */
export function directoryUnit(
  row: Pick<DirectoryHolder, 'unit_name' | 'unit_kind'> &
    Partial<Pick<DirectoryHolder, 'unit_county' | 'office_title' | 'body_name'>>,
  units: readonly DirectoryUnitRef[],
): string | null {
  return matchDirectoryUnit(row, units);
}

/** Single-county directory fallback county names for previously cached rows lacking `unit_county`. */
const SINGLE_COUNTY_DIRECTORY_COUNTY: Readonly<Record<string, string>> = {
  'oh-stark-elected-officials': 'Stark',
  'oh-trumbull-townships': 'Trumbull',
  'oh-medina-officials': 'Medina',
  'ca-ocde-school-boards': 'Orange',
  'ca-sdusd-board': 'San Diego',
  'ca-sanjose-council': 'Santa Clara',
};

const SCHOOL_SUFFIX =
  /\s+(?:public\s+schools|school\s+(?:division|district|system|board)|schools)$/iu;

/**
 * Resolves a Virginia Department of Elections school-board schedule row (whose schedule prints the
 * parent county, city or town name) to its dependent `school_district` unit — first via the
 * authoritative `parent_key` link, else by unique normalized division name matching locality kind.
 * Never falls back to the general-purpose county/city/town unit.
 */
function vaSchoolUnit(
  row: Pick<DirectoryHolder, 'unit_name' | 'unit_kind'>,
  units: readonly Pick<BJurisdiction, 'source_key' | 'kind' | 'name' | 'parent_key'>[],
): string | null {
  const parentKey = directoryUnit(row, units);
  if (parentKey !== null) {
    const children = units.filter(
      (unit) => unit.kind === 'school_district' && unit.parent_key === parentKey,
    );
    if (children.length === 1) return children[0]?.source_key ?? null;
    if (children.length > 1) return null;
  }
  const targetKey = directoryPlaceKey(row.unit_name);
  if (targetKey === '') return null;
  const matched = units.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const base = unit.name.replace(SCHOOL_SUFFIX, '').trim();
    if (base === unit.name.trim()) return false;
    const isCounty = /\bcounty$/iu.test(base);
    const isCity = /\bcity$/iu.test(base);
    if (row.unit_kind === 'county' && !isCounty) return false;
    if (row.unit_kind === 'city' && isCounty) return false;
    if (row.unit_kind === 'town' && (isCounty || isCity)) return false;
    return directoryPlaceKey(base) === targetKey;
  });
  return matched.length === 1 ? (matched[0]?.source_key ?? null) : null;
}

/**
 * Resolves a Maryland Manual `BOARD OF EDUCATION` / `BOARD OF SCHOOL COMMISSIONERS` row (listed on
 * the county or Baltimore City executive page) to its dependent K-12 `school_district` unit,
 * excluding post-secondary community colleges. Returns null when no unique K-12 school unit exists.
 */
function mdSchoolUnit(
  row: Pick<DirectoryHolder, 'unit_name' | 'unit_kind'>,
  units: readonly Pick<BJurisdiction, 'source_key' | 'kind' | 'name' | 'parent_key' | 'state'>[],
): string | null {
  const isK12SchoolUnit = (unit: Pick<BJurisdiction, 'kind' | 'name' | 'state'>): boolean =>
    unit.kind === 'school_district' &&
    unit.state === 'MD' &&
    !/\bcollege\b/iu.test(unit.name) &&
    SCHOOL_SUFFIX.test(unit.name);

  const parentKey = directoryUnit(row, units);
  if (parentKey !== null) {
    const children = units.filter((unit) => isK12SchoolUnit(unit) && unit.parent_key === parentKey);
    if (children.length === 1) return children[0]?.source_key ?? null;
    if (children.length > 1) return null;
  }
  const targetKey = directoryPlaceKey(row.unit_name);
  if (targetKey === '') return null;
  const matched = units.filter((unit) => {
    if (!isK12SchoolUnit(unit)) return false;
    const base = unit.name.replace(SCHOOL_SUFFIX, '').trim();
    const isCounty = /\bcounty$/iu.test(base);
    const isCity = /\bcity$/iu.test(base);
    if (row.unit_kind === 'county' && !isCounty) return false;
    if (row.unit_kind === 'city' && isCounty) return false;
    if (row.unit_kind === 'city' && !isCity && targetKey === 'baltimore') return false;
    return directoryPlaceKey(base) === targetKey;
  });
  return matched.length === 1 ? (matched[0]?.source_key ?? null) : null;
}

/** What a directory row's holder holds: the mayor, the county executive, a body seat, or another office. */
export function directoryRole(
  row: Pick<DirectoryHolder, 'office_title' | 'body_name' | 'role'>,
  unitKind?: BJurisdiction['kind'],
): 'mayor' | 'executive' | 'member' | null {
  return classifyDirectoryRole(row, unitKind);
}

/** The governing body's office types of a unit kind, with safe consolidated city-county fallback. */
function bodyTypes(kind: BJurisdiction['kind'], offices: readonly BodyOffice[]): readonly string[] {
  switch (kind) {
    case 'county':
      return offices.some((o) => o.officeTypeId === 'county-commission')
        ? ['county-commission']
        : offices.some((o) => o.officeTypeId === 'city-council')
          ? ['city-council']
          : ['county-commission'];
    case 'city':
      return offices.some((o) => o.officeTypeId === 'city-council')
        ? ['city-council']
        : offices.some((o) => o.officeTypeId === 'county-commission')
          ? ['county-commission']
          : ['city-council'];
    case 'township':
      return ['township-board'];
    case 'school_district':
      return ['school-board', 'community-college-board'];
    case 'special_district':
      return [...new Set(offices.map((office) => office.officeTypeId))];
    case 'state':
    case 'coop':
    case 'party':
    case 'nation':
      return [];
  }
}

// Only observe links that became grounded office facts. The full edition decides which proof won.
function observeLink(attempts: Attempt[], fact: Fact, method: 'body-page' | 'state-directory') {
  const field =
    fact.field === 'body_page_url' ? 'bodyPage' : fact.field === 'contact_url' ? 'contact' : null;
  if (!field || fact.table !== 'offices' || fact.origin !== 's09-local') return;
  const { value, key: office, evidence } = fact;
  const { source_url: url, checked_at: checked } = evidence;
  if (
    evidence.kind !== 'page' ||
    !evidence.quote?.trim() ||
    typeof value !== 'string' ||
    value !== evidence.value ||
    !url ||
    !checked ||
    !SafeUrlSchema.safeParse(url).success ||
    !SafeUrlSchema.safeParse(value).success
  )
    return;
  attempts.push({
    office,
    field,
    method,
    checked,
    digest: fieldDigest(office, field, value, url, checked),
    rejected: false,
  });
}

export type RosterZeroYield = {
  readonly office: string;
  readonly method: 'body-page' | 'state-directory' | 'roster-page';
  readonly field?: 'bodyPage' | 'contact';
  readonly checked: string;
  readonly cost: number;
};

export type RetainedDropSummary = {
  readonly directory: string;
  readonly reason: string;
  readonly count: number;
  readonly maxAgeDays: number | null;
  readonly oldestReadOn: string | null;
};

export type DirectoryPlacement = {
  readonly attempts: readonly Attempt[];
  readonly zeroYields: readonly RosterZeroYield[];

  readonly holdings: readonly RosterHolding[];
  readonly facts: readonly Fact[];
  readonly listed: readonly ListedHolderRow[];
  readonly candidates: SiteCandidates;
  readonly counts: Readonly<Record<string, number>>;
  /** Per-directory zero-PII placement telemetry with match rates and top unmatched structural samples. */
  readonly telemetry: readonly DirectoryMatchTelemetry[];
  /** Zero-PII structured breakdown of saved directory rows dropped during retention checks. */
  readonly retainedDrops?: readonly RetainedDropSummary[];
};

// A county directory includes elected officers who do not sit on its governing board.
// Require the complete office title on one existing, single-seat office in that jurisdiction.
const exactTitles = new Map<
  string,
  (unitName: string, role: string, seat: string | null) => string | null
>([
  [
    NYC_COUNCIL.key,
    (unit, title, seat) => (seat === null ? null : unit + ' ' + title + ', ' + seat),
  ],
  [NYC_POLICYMAKERS.key, (unit, title) => nycPolicymakersOfficeTitle(unit, title)],
  [CA_LA_OFFICIALS.key, laCityOfficeTitle],
  [GA_FULTON_COMMISSION.key, fultonCommissionOfficeTitle],
  ...ohioCommitteeSources.map((s) => [s.key, ohioCommitteeTitle] as const),
  ...ohioBatch5Sources.map((s) => [s.key, ohioBatch5Title] as const),
  ...ohioBatch4Sources.map((s) => [s.key, ohioBatch4Title] as const),
  ...ohioBatch7Sources.map((s) => [s.key, ohioBatch7Title] as const),
  ...ohioBatch8Sources.map((s) => [s.key, ohioBatch8Title] as const),
  [DC_ANC.key, (_unitName, title) => title],
  [MO_MANUAL.key, manualOfficeTitle],
  [TN_COMPTROLLER.key, tennesseeOfficeTitle],
  [TN_SHERIFFS.key, tennesseeOfficeTitle],
  [SD_MANUAL.key, southDakotaOfficeTitle],
  [WI_CIRCUIT_CLERKS.key, wisconsinCircuitClerkTitle],
  [WI_CIRCUIT_CLERKS_PDF.key, wiCircuitClerkPdfTitle],
  [WI_COUNTY_OFFICERS.key, wiCountyTitle],
  [IL_CIRCUIT_CLERKS.key, illinoisClerkOfficeTitle],
  [SANGAMON_COMMITTEE.key, sangamonTitle],
  [MCHENRY_DEMOCRATIC_PCS.key, mchenryTitle],
  [MACON_DEMOCRATIC_PCS.key, maconTitle],
  [WINNEBAGO_REPUBLICAN_PCS.key, winnebagoTitle],
  [NEZ_PERCE_COMMITTEE.key, nezPerceTitle],
  [BINGHAM_COMMITTEE.key, binghamTitle],
  [CASSIA_COMMITTEE.key, cassiaTitle],
  [MADISON_ID_COMMITTEE.key, madisonIdTitle],
  [HENRY_OH_COMMITTEE.key, henryTitle],
  [TWIN_FALLS.key, twinFallsTitle],
  [CLALLAM_PCOS.key, clallamTitle],
  [WA_KITSAP_DEMOCRATIC_PCOS.key, waBatch4Title],
  [CLARK_PCOS.key, clarkTitle],
  [CLARK_DEMOCRATIC_PCOS.key, clarkTitle],
  [KANE_COMMITTEE.key, kaneTitle],
  [WILL_COMMITTEE.key, willTitle],
  [ST_CLAIR_DEMOCRATIC_PCS.key, stClairTitle],
  ...IL_PARTY_BATCH3_SOURCES.map((s) => [s.key, ilBatch3Title] as const),
  ...OH_PARTY_BATCH6_SOURCES.map((s) => [s.key, ohLakeTitle] as const),
  ...TX_PARTY_BATCH4_CONFIGS.map((s) => [s.key, txBatch4Title] as const),
  [WA_LD38_DEMOCRATIC_PCOS.key, waBatch3Title],
  [WA_ISLAND_REPUBLICAN_PCOS.key, waBatch5Title],
  ...txChairs.map((s) => [s.key, txChairTitle] as const),
  ...TX_COUNTY_PARTY_CONFIGS.map((s) => [s.key, txCountyPartyTitle] as const),
  ...TX_PARTY_BATCH3_CONFIGS.map((s) => [s.key, txCountyPartyTitle] as const),
  ...TX_PARTY_BATCH5_CONFIGS.map((s) => [s.key, txBatch5Title] as const),
  ...TX_PARTY_BATCH6_CONFIGS.map((s) => [s.key, txBatch6Title] as const),
  [TX_DEMOCRATIC_CHAIRS.key, texasChairOfficeTitle],
  [SC_DEMOCRATIC_CHAIRS.key, southCarolinaChairOfficeTitle],
  [AL_COUNTY_OFFICERS.key, alabamaOfficerTitle],
  [MT_DISTRICT_CLERKS.key, montanaDistrictClerkTitle],
  [NM_COUNTY_CLERKS.key, newMexicoClerkTitle],
  [WY_COUNTY_CLERKS.key, wyomingClerkTitle],
  [KS_COUNTY_CLERKS.key, kansasCountyClerkTitle],
  [OR_BLUEBOOK_COUNTIES.key, oregonBlueBookTitle],
  [ND_COURTS_OFFICERS.key, northDakotaCourtOfficerTitle],
  [ND_COUNTY_AUDITORS.key, ndCountyAuditorTitle],
  [VT_CLERKS_TREASURERS.key, vtClerkTreasurerTitle],
  [CA_COUNTY_ELECTIONS.key, caCountyClerkTitle],
  [MO_DPS_SHERIFFS.key, moDpsSheriffTitle],
  [MO_JACKSON_OFFICIALS.key, jacksonOfficialTitle],
  [MO_STLOUIS_OFFICIALS.key, stLouisOfficialTitle],
  [ID_SOS_CLERKS.key, idSosClerkTitle],
  [WV_SOS_CLERKS.key, wvSosClerkTitle],
  [TX_SOS_COUNTY_OFFICERS.key, txSosCountyOfficerTitle],
  [CT_OPM_CEOS.key, ctOpmCeoOfficeTitle],
  [CT_OPM_TAX_COLLECTORS.key, ctOpmTaxCollectorTitle],
  [NJ_DOS_COUNTY_CLERKS.key, njCountyClerkTitle],
  [OH_AG_SHERIFFS.key, ohAgSheriffTitle],
  [WI_DOJ_SHERIFFS.key, wiDojSheriffTitle],
  [TX_OCA_ATTORNEYS.key, txOcaAttorneyTitle],
  [TX_HOUSTON_COUNCIL.key, txHoustonCouncilTitle],
  [AL_DOR_OFFICERS.key, alDorOfficerTitle],
  [NE_DOR_ASSESSORS.key, neDorAssessorTitle],
  [TX_SAN_ANTONIO_COUNCIL.key, txSanAntonioCouncilTitle],
  [CA_FRESNO_COUNCIL.key, caFresnoCouncilTitle],
  [MO_STC_OFFICERS.key, moStcOfficerTitle],
  [KY_DOR_PVA.key, kyDorPvaTitle],
  [TX_TARRANT_OFFICIALS.key, txTarrantOfficeTitle],
  [OH_OPAA_PROSECUTORS.key, ohOpaaProsecutorTitle],
  [OH_CAAO_AUDITORS.key, ohCaaoAuditorTitle],
  [MI_PAAM_PROSECUTORS.key, miPaamProsecutorTitle],
  [PA_PDAA_ATTORNEYS.key, paPdaaAttorneyTitle],
  [FL_FSA_SHERIFFS.key, flFsaSheriffTitle],
  [FL_FSE_SUPERVISORS.key, flFseSupervisorTitle],
  [NC_NCSA_SHERIFFS.key, ncNcsaSheriffTitle],
  [NY_NYSSA_SHERIFFS.key, nyNyssaSheriffTitle],
  [CA_CDAA_ATTORNEYS.key, caCdaaAttorneyTitle],
  [CA_CAA_OFFICERS.key, caCaaOfficerTitle],
  [IA_ICAA_ATTORNEYS.key, iaIcaaAttorneyTitle],
  [SC_SCSA_SHERIFFS.key, scScsaSheriffTitle],
  [AZ_ASA_SHERIFFS.key, azAsaSheriffTitle],
  [MO_MAPA_PROSECUTORS.key, moMapaProsecutorTitle],
  [CA_BOE_OFFICERS.key, caBoeOfficerTitle],
  [TX_HARRIS_OFFICIALS.key, txHarrisOfficialTitle],
  [OH_OCCA_CLERKS.key, ohOccaClerkTitle],
  [PA_CTAP_TREASURERS.key, paCtapTreasurerTitle],
  [NY_DAASNY_DISTRICT_ATTORNEYS.key, nyDaasnyDistrictAttorneyTitle],
  [IA_ISACA_AUDITORS.key, iaIsacaAuditorTitle],
  [CO_CCTPTA_TREASURERS.key, coCctptaTreasurerTitle],
  [VA_CASC_ATTORNEYS.key, vaCascAttorneyTitle],
  [MS_MSA_SHERIFFS.key, msMsaSheriffTitle],
  [CO_CCCA_CLERKS.key, coCccaClerkTitle],
  [AL_OPS_ATTORNEYS.key, alOpsAttorneyTitle],
  [NC_NCCDA_ATTORNEYS.key, ncNccdaAttorneyTitle],
  [GA_CPCJ_PROBATE_JUDGES.key, gaCpcjProbateJudgeTitle],
  [IA_ILR_RECORDERS.key, iaIlrRecorderTitle],
  [IL_ISA_SHERIFFS.key, ilIsaSheriffTitle],
  [LA_LCCA_CLERKS.key, laLccaClerkTitle],
  [LA_LSA_SHERIFFS.key, laLsaSheriffTitle],
  [MI_MSA_SHERIFFS.key, miMsaSheriffTitle],
  [MO_MACCEA_CLERKS.key, moMacceaClerkTitle],
  [MO_RECORDERS.key, moRecorderTitle],
  [MO_MCMEA_CORONERS.key, moMcmeaCoronerTitle],
  [OR_OSSA_SHERIFFS.key, orOssaSheriffTitle],
  [SD_SDSA_SHERIFFS.key, sdSdsaSheriffTitle],
  [TN_TNDAGC_ATTORNEYS.key, tnTndagcAttorneyTitle],
  [TX_SAT_SHERIFFS.key, txSatSheriffTitle],
  [UT_USA_SHERIFFS.key, utUsaSheriffTitle],
  [VA_VCCA_CLERKS.key, vaVccaClerkTitle],
  [WI_WCCA_CLERKS.key, wiWccaClerkTitle],
  [TN_CTAS_COUNTY_OFFICERS.key, tnCtasCountyOfficerTitle],
  [NM_COUNTIES_OFFICERS.key, nmCountiesOfficerTitle],
  [IL_ILSAAP_STATES_ATTORNEYS.key, ilIlsaapStatesAttorneyTitle],
  [IA_ISSDA_SHERIFFS.key, iaIssdaSheriffTitle],
  [SC_SCATT_OFFICERS.key, scScattOfficerTitle],
  [OH_CTAO_TREASURERS.key, ohCtaoTreasurerTitle],
  [SD_SDSAA_STATES_ATTORNEYS.key, sdSdsaaStatesAttorneyTitle],
  [PA_PRODA_RECORDERS.key, paProdaRecorderTitle],
  [IL_CHICAGO_ALDERPERSONS.key, ilChicagoAlderpersonTitle],
  [GA_PACGA_PROSECUTORS.key, gaPacgaProsecutorTitle],
  [AR_AAC_COUNTY_OFFICERS.key, arAacOfficerTitle],
  [MI_MACDC_DRAIN_COMMISSIONERS.key, miMacdcDrainTitle],
  [IL_IARSS_SUPERINTENDENTS.key, ilIarssSuperintendentTitle],
  [FL_FPDA_PUBLIC_DEFENDERS.key, flFpdaPublicDefenderTitle],
  [LA_LDAA_ATTORNEYS.key, laLdaaAttorneyTitle],
  [MD_MSA_SHERIFFS.key, mdMsaSheriffTitle],
  [TN_CTAS_COUNTY_MAYORS.key, tnCtasCountyMayorTitle],
  [NV_LEAGUE_MUNICIPAL.key, nvLeagueMayorTitle],
  [IL_COOK_OFFICIALS.key, ilCookOfficialTitle],
  [KS_KRODA_REGISTERS_OF_DEEDS.key, ksKrodaRegisterTitle],
  [IN_IRA_RECORDERS.key, inIraRecorderTitle],
  [MS_MSCHCA_CHANCERY_CLERKS.key, msMschcaClerkTitle],
  [NE_NECAA_COUNTY_ATTORNEYS.key, neNecaaAttorneyTitle],
  [NE_NSA_SHERIFFS.key, neNsaSheriffTitle],
  [WA_WACO_OFFICERS.key, waWacoOfficerTitle],
  [TX_CTAT_TREASURERS.key, txCtatTreasurerTitle],
  [PA_PACOURTS_CLERKS.key, paPacourtsClerkTitle],
  [TN_CTAS_CIRCUIT_CLERKS.key, tnCtasCircuitClerkTitle],
  [IN_ACCCIND_CLERKS.key, inAcccindClerkTitle],
  [NE_JUDICIAL_DISTRICT_CLERKS.key, neJudicialDistrictClerkTitle],
  [OK_CAAOK_ASSESSORS.key, okCaaokAssessorTitle],
  [OK_CTAO_TREASURERS.key, okCtaoTreasurerTitle],
  [LA_LAA_ASSESSORS.key, laLaaAssessorTitle],
  [SC_CPC_SOLICITORS.key, scCpcSolicitorTitle],
  [NH_NHSA_SHERIFFS.key, nhNhsaSheriffTitle],
  [NH_NHDEEDS_REGISTERS.key, nhNhdeedsRegisterTitle],
  [MA_MSA_SHERIFFS.key, maMsaSheriffTitle],
  [VT_SAS_STATES_ATTORNEYS.key, vtSasOfficerTitle],
  [IN_ICAA_ASSESSORS.key, inIcaaAssessorTitle],
  [SC_SCCA_CORONERS.key, scSccaCoronerTitle],
  [KS_KSA_SHERIFFS.key, ksKsaSheriffTitle],
  [WA_WAPA_PROSECUTORS.key, waWapaProsecutorTitle],
  [CA_SANDIEGO_COUNCIL.key, caSanDiegoCouncilTitle],
  [ID_ISA_SHERIFFS.key, idIsaSheriffTitle],
  [
    DC_SBOE_MEMBERS.key,
    (_unitName, _role, seat) => {
      if (seat === 'At-Large') return 'State Board of Education, At-large Member';
      if (seat !== null && /^Ward [1-8]$/u.test(seat)) return `State Board of Education, ${seat}`;
      return null;
    },
  ],
  [
    DC_COUNCIL_MEMBERS.key,
    (_unitName, role, seat) => {
      if (role === 'Chairman') return 'Chairman of the Council of the District of Columbia';
      if (seat !== null && /^Ward [1-8]$/u.test(seat)) return `Council member, ${seat}`;
      return null;
    },
  ],
  [
    OK_DAC_ATTORNEYS.key,
    (_unit, role, seat) =>
      role === 'District Attorney' && seat !== null ? okDacDistrictTitle(seat) : null,
  ],
  [ME_MPA_DISTRICT_ATTORNEYS.key, meMpaDistrictAttorneyTitle],
  [OK_SEB_COUNTY_OFFICERS.key, okSebCountyOfficerTitle],
  [MD_MSA_COURT_OFFICERS.key, mdMsaCourtOfficerTitle],
  [OH_CCAO_COUNTY_OFFICIALS.key, ohCcaoCountyOfficialTitle],
]);

// Numbered rosters have an independent VTD key as well as a printed name.
// Uniqueness is per party since the precincts are shared across parties.
type NumberedPrecinctEntry = {
  readonly fips: string;
  readonly district: (row: DirectoryHolder) => string | null;
  readonly unit: (
    row: DirectoryHolder,
    units: readonly BJurisdiction[],
    today: string,
    carried?: boolean,
  ) => string | null;
};

const numberedPrecincts = new Map<string, NumberedPrecinctEntry>([
  ...ohioBatch4Sources.map(
    (s) => [s.key, { fips: s.fips, district: ohioBatch4District, unit: ohioBatch4Unit }] as const,
  ),
  ...ohioBatch8Sources.map(
    (s) => [s.key, { fips: s.fips, district: ohioBatch8District, unit: ohioBatch8Unit }] as const,
  ),
  ...TX_PARTY_BATCH6_CONFIGS.filter((s) => s.usesTx26Map).map(
    (s) => [s.key, { fips: s.fips, district: txBatch6District, unit: txBatch6Unit }] as const,
  ),
  ...txChairs.map(
    (s) => [s.key, { fips: s.fips, district: txChairDistrict, unit: txChairUnit }] as const,
  ),
  ...TX_COUNTY_PARTY_CONFIGS.map(
    (s) =>
      [s.key, { fips: s.fips, district: txCountyPartyDistrict, unit: txCountyPartyUnit }] as const,
  ),
  ...TX_PARTY_BATCH3_CONFIGS.map(
    (s) =>
      [s.key, { fips: s.fips, district: txPartyBatch3District, unit: txPartyBatch3Unit }] as const,
  ),
  [TWIN_FALLS.key, { fips: '16083', district: twinFallsDistrict, unit: twinFallsUnit }],
  [NEZ_PERCE_COMMITTEE.key, { fips: '16069', district: nezPerceDistrict, unit: nezPerceUnit }],
  [BINGHAM_COMMITTEE.key, { fips: '16011', district: binghamDistrict, unit: binghamUnit }],
  [CASSIA_COMMITTEE.key, { fips: '16031', district: cassiaDistrict, unit: cassiaUnit }],
  [MADISON_ID_COMMITTEE.key, { fips: '16065', district: madisonIdDistrict, unit: madisonIdUnit }],
  [HENRY_OH_COMMITTEE.key, { fips: '39069', district: henryDistrict, unit: henryUnit }],
  ...ohioBatch5Sources.map(
    (s) => [s.key, { fips: s.fips, district: ohioBatch5District, unit: ohioBatch5Unit }] as const,
  ),
  ...ohioBatch7Sources.map(
    (s) => [s.key, { fips: s.fips, district: ohioBatch7District, unit: ohioBatch7Unit }] as const,
  ),
  [MACON_DEMOCRATIC_PCS.key, { fips: '17115', district: maconDistrict, unit: maconUnit }],
  [
    WINNEBAGO_REPUBLICAN_PCS.key,
    { fips: '17201', district: winnebagoDistrict, unit: winnebagoUnit },
  ],
  [CLALLAM_PCOS.key, { fips: '53009', district: clallamDistrict, unit: clallamUnit }],
  [
    WA_KITSAP_DEMOCRATIC_PCOS.key,
    { fips: '53035', district: waBatch4District, unit: waBatch4Unit },
  ],
  [CLARK_PCOS.key, { fips: '53011', district: clarkDistrict, unit: clarkUnit }],
  [CLARK_DEMOCRATIC_PCOS.key, { fips: '53011', district: clarkDistrict, unit: clarkUnit }],
  [KANE_COMMITTEE.key, { fips: '17089', district: kaneDistrict, unit: kaneUnit }],
  [WILL_COMMITTEE.key, { fips: '17197', district: willDistrict, unit: willUnit }],
  [ST_CLAIR_DEMOCRATIC_PCS.key, { fips: '17163', district: stClairDistrict, unit: stClairUnit }],
  ...IL_PARTY_BATCH3_META.map(
    (s) => [s.key, { fips: s.fips, district: ilBatch3District, unit: ilBatch3Unit }] as const,
  ),
  ...OH_PARTY_BATCH6_SOURCES.map(
    (s) => [s.key, { fips: '39085', district: ohLakeDistrict, unit: ohLakeUnit }] as const,
  ),
  ...TX_PARTY_BATCH4_CONFIGS.map(
    (s) => [s.key, { fips: s.fips, district: txBatch4District, unit: txBatch4Unit }] as const,
  ),
]);
// Multi-office directories whose governing-body rows use `directoryRole`, while non-body row
// officers resolve via an exact single-seat county office title (and canonical row matching).
const fallbackExactTitles = new Map<
  string,
  (unitName: string, role: string, seat: string | null) => string | null
>([
  [WA_PDC_OFFICIALS.key, (unitName, role) => waPdcRowOfficeTitle(unitName, role)],
  [NC_NCARD_REGISTERS.key, (unitName, role) => ncNcardRegisterTitle(unitName, role)],
  [CA_LONGBEACH_OFFICIALS.key, (unitName, role) => caLongBeachOfficeTitle(unitName, role)],
  [CA_SACRAMENTO_COUNCIL.key, (unitName, role) => caSacramentoOfficeTitle(unitName, role)],
  [NV_NACO_OFFICIALS.key, (unitName, role) => nvNacoOfficialTitle(unitName, role)],
  [ME_MCCA_COUNTY_OFFICIALS.key, meMccaOfficerTitle],
  [KY_KACO_OFFICIALS.key, (unitName, role) => kyKacoOfficialTitle(unitName, role)],
  [MO_MCTA_TREASURERS.key, (unitName, role) => moMctaTreasurerTitle(unitName, role)],
  [MN_MINNEAPOLIS_COUNCIL.key, mnMinneapolisTitle],
  [OK_OKC_COUNCIL.key, okOkcTitle],
  [OH_BOE_LOOKUP.key, (unitName, role) => ohioBoeOfficerTitle(unitName, role)],
]);

/** Statewide judicial-circuit / prosecutorial-district directories whose offices live on `state:XX`. */
const STATEWIDE_PROSECUTOR_DIRECTORIES: ReadonlySet<string> = new Set([
  GA_PACGA_PROSECUTORS.key,
  SC_CPC_SOLICITORS.key,
  TN_TNDAGC_ATTORNEYS.key,
  OK_DAC_ATTORNEYS.key,
  AL_OPS_ATTORNEYS.key,
  FL_FPDA_PUBLIC_DEFENDERS.key,
  LA_LDAA_ATTORNEYS.key,
  NC_NCCDA_ATTORNEYS.key,
]);

function exactDirectorySeat(
  target: string | null,
  offices: readonly BodyOffice[],
  records: ReadonlyMap<string, Pick<BOffice, 'title' | 'placeholder'>> | undefined,
): ReturnType<typeof placeMember> {
  if (target === null || !records) return { listed: 'no_office' };
  let found = offices.filter((o) => records.get(o.slug)?.title === target);
  if (found.length === 0) {
    const normTarget = normalizeExactTitle(target);
    if (normTarget !== '') {
      found = offices.filter((o) => {
        const officeTitle = records.get(o.slug)?.title;
        return officeTitle !== undefined && normalizeExactTitle(officeTitle) === normTarget;
      });
    }
  }
  if (found.length === 0) {
    found = offices.filter((o) => {
      if (o.officeTypeId !== 'party-precinct-committee' && o.officeTypeId !== 'party-committee') {
        return false;
      }
      const officeTitle = records.get(o.slug)?.title;
      return officeTitle !== undefined && matchesCombinedPartyOfficeTitle(target, officeTitle);
    });
  }
  const only = found[0];
  if (!only || records.get(only.slug)?.placeholder !== false) return { listed: 'no_office' };
  if (found.length !== 1 || only.seats !== 1) return { listed: 'seat_unknown' };
  return { slug: only.slug, seat: only.label };
}

/** Party committee office types whose unsized placeholders (`seats: 1` stub) hold multi-member rosters. */
const PLACEHOLDER_PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

const GRADUATED_SUBDIVISION_SEAT =
  /^(?:(?:council(?:manic)?|commission(?:er)?|supervisor(?:ial|y)?|election|aldermanic|magisterial|director|trustee|single[-\s]member|residency|school(?:\s+board)?|police\s+jury|parish|county|city|board|metro(?:politan)?|super)\s+)*(?:District|Dist\.?|Ward|Wd\.?|Zone|Area|Division|Div\.?|Sub-?dist(?:rict)?\.?|Precinct|Pct\.?|Section|Sect\.?|Sec\.?|Beat|Region)\s+(?:No\.?\s*|Number\s*|#\s*)?([1-9]\d{0,2}|[A-Z])(?:\s*,\s*(?:Position|Pos\.?|Seat|Place|Pl\.?|Post)\s+([1-9]\d{0,1}))?$/iu;

const GRADUATED_NAMED_SEAT =
  /^[A-Za-z][A-Za-z.'-]*(?:[\s-]+[A-Za-z][A-Za-z.'-]*){0,4}\s+(?:(?:magisterial|election|supervisory|supervisor(?:ial)?|council(?:manic)?|school|board)\s+)?(?:district|residency\s+(?:seat|area)|sub-?district)$/iu;

// Any non-ok directory outcome preserves previously stored good rows with their last-good
// check date so a failed read, refusal, or layout change never erases sitting officeholders.
const interrupted = CARRIED_DIRECTORY_OUTCOMES;

/**
 * The directory rows of a state on its offices (B4): a holder on the office its title and seat name
 * unambiguously (placed as a body member page's member would be), and the unit facts a row states
 * on the body's offices (`body_size`, `term_years`, `meeting_times`; `body_page_url` when the page
 * is on the unit's own validated host). A unit's site and body page become discovery candidates.
 */
export function placeDirectoryRows(input: {
  readonly iowaBlocked?: ReadonlySet<string>;
  readonly kyCertifiedNov2026Winners?: KyCertifiedNov2026Winners;
  readonly refs?: readonly OfficeRefRow[];
  readonly outcomes?: Readonly<Record<string, string>>;
  readonly retainedChecks?: Readonly<Record<string, string>>;
  readonly attemptedAt?: Readonly<Record<string, string>>;
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> &
      Partial<Pick<BOffice, 'district_key' | 'partisan' | 'seat_count_known'>>
  >;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly offices: readonly BodyOffice[];
  readonly checkedAt: string;
  readonly today: string;
}): DirectoryPlacement {
  const counts: Record<string, number> = {};
  const bump = (name: string): void => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const telemetry = new DirectoryTelemetryCollector();
  const retainedDropStats = new Map<
    string,
    {
      directory: string;
      reason: string;
      count: number;
      maxAgeDays: number | null;
      oldestReadOn: string | null;
    }
  >();
  const noteRetainedDrop = (row: DirectoryHolder, detailReason: string): void => {
    const key = `${row.directory}|${detailReason}`;
    const rawAge = (Date.parse(input.today) - Date.parse(row.read_on)) / 86_400_000;
    const ageDays = Number.isFinite(rawAge) ? Math.floor(rawAge) : null;
    const existing = retainedDropStats.get(key);
    if (existing === undefined) {
      retainedDropStats.set(key, {
        directory: row.directory,
        reason: detailReason,
        count: 1,
        maxAgeDays: ageDays,
        oldestReadOn: row.read_on,
      });
    } else {
      existing.count += 1;
      if (ageDays !== null && (existing.maxAgeDays === null || ageDays > existing.maxAgeDays)) {
        existing.maxAgeDays = ageDays;
      }
      if (existing.oldestReadOn === null || row.read_on < existing.oldestReadOn) {
        existing.oldestReadOn = row.read_on;
      }
    }
    noteDrop(row, 'retained_expired');
  };
  const noteDrop = (
    row: DirectoryHolder,
    reason:
      | 'unit_unmatched'
      | 'office_not_body'
      | 'no_office'
      | 'seat_unknown'
      | 'precinct_vtd_unverified'
      | 'not_current'
      | 'directory_out_of_scope'
      | 'manual_out_of_scope'
      | 'retained_expired',
  ): void => {
    bump(reason);
    telemetry.noteDrop(row.directory, reason, row);
  };
  const unitByKey = new Map(input.units.map((unit) => [unit.source_key, unit]));
  const countyNameByGeoid = new Map<string, string>();
  const unitCountyGeoids = new Map<string, Set<string>>();
  for (const ref of input.refs ?? []) {
    if (ref.county_geoid === null) continue;
    const unit = unitByKey.get(ref.jurisdiction_key);
    if (unit === undefined) continue;
    if (unit.kind === 'county') {
      countyNameByGeoid.set(ref.county_geoid, unit.name);
    } else {
      let geoids = unitCountyGeoids.get(ref.jurisdiction_key);
      if (geoids === undefined) {
        geoids = new Set();
        unitCountyGeoids.set(ref.jurisdiction_key, geoids);
      }
      geoids.add(ref.county_geoid);
    }
  }
  const directoryUnits: readonly DirectoryUnitRef[] = input.units.map((unit) => {
    if (unit.kind === 'county') {
      return { ...unit, county: unit.name };
    }
    const geoids = unitCountyGeoids.get(unit.source_key);
    if (geoids !== undefined && geoids.size === 1) {
      const [onlyGeoid] = geoids;
      const countyName = onlyGeoid === undefined ? undefined : countyNameByGeoid.get(onlyGeoid);
      if (countyName !== undefined) {
        return { ...unit, county: countyName };
      }
    }
    return unit;
  });
  const officesByUnit = new Map<string, BodyOffice[]>();
  for (const office of input.offices) {
    const list = officesByUnit.get(office.jurisdictionKey) ?? [];
    list.push(office);
    officesByUnit.set(office.jurisdictionKey, list);
  }
  const holdings: RosterHolding[] = [];
  const facts: Fact[] = [];
  const listed: ListedHolderRow[] = [];
  const candidates: Record<string, SiteCandidates[string]> = {};
  const attempts: Attempt[] = [];
  const placedOffices = new Set<string>();
  const zeroYieldCandidates = new Map<string, { checked: string; urls: Set<string> }>();
  const noteDirectoryZeroYield = (
    targetOffices: readonly BodyOffice[],
    row: DirectoryHolder,
    checked: string,
    status: string | undefined,
  ): void => {
    if (
      (status !== 'ok' && status !== 'ok_partly_refused') ||
      row.read_on !== checked.slice(0, 10) ||
      (row.saved_at !== undefined && row.saved_at !== checked)
    ) {
      return;
    }
    for (const office of targetOffices) {
      if (input.records?.get(office.slug)?.placeholder === true) continue;
      const existing = zeroYieldCandidates.get(office.slug);
      if (!existing) {
        zeroYieldCandidates.set(office.slug, { checked, urls: new Set([row.source_url]) });
      } else {
        if (checked > existing.checked) existing.checked = checked;
        existing.urls.add(row.source_url);
      }
    }
  };
  const factSeen = new Set<string>();
  const addFact = (
    office: string,
    field: string,
    value: Fact['value'],
    row: DirectoryHolder,
    factCheckedAt: string,
  ) => {
    const key = `${office}|${field}|${JSON.stringify(value)}`;
    if (factSeen.has(key)) return;
    factSeen.add(key);
    const fact = FactSchema.parse({
      table: 'offices',
      key: office,
      field,
      value,
      evidence: {
        kind: 'page',
        value,
        source_url: row.source_url,
        quote: row.quote,
        rule_citation: null,
        checked_at: factCheckedAt,
      },
      origin: 's09-local',
    });
    facts.push(fact);
    // A failed reader carries forward an old row with its original timestamp; never record a fresh attempt.
    const status = input.outcomes?.[row.directory];
    if (
      (status === 'ok' || status === 'ok_partly_refused') &&
      row.read_on === factCheckedAt.slice(0, 10) &&
      (!row.saved_at || row.saved_at === factCheckedAt)
    )
      observeLink(attempts, fact, 'state-directory');
    bump(`fact_${field}`);
  };
  const texasDistricts = input.rows.some(
    (row) => row.directory === TX_DISTRICT || row.directory === TX_STATUTORY,
  )
    ? texasDistrictSeats(input)
    : null;
  const texasTax = input.rows.some((row) => isTxTax(row.directory)) ? txTaxSeats(input) : null;
  const laLegacyKeys = new Set<string>(laSources.map((s) => s.key));
  const ksTownshipKeys = new Set<string>(ksTownships.map((s) => s.key));
  const ndTownshipKeys = new Set<string>(ndTownships.map((s) => s.key));
  const kyLegacyKeys = new Set<string>(kySources.map((s) => s.key));
  const arLegacyKeys = new Set<string>(arCounties.map((s) => s.key));
  const okLegacyKeys = new Set<string>(okCounties.map((s) => s.key));
  const iaLegacyKeys = new Set<string>([
    ...iowaDirectories.map((s) => s.key),
    ...extensionDays,
    ...leagueDays,
  ]);
  const louisiana = input.rows.some((row) => laLegacyKeys.has(row.directory))
    ? louisianaSeats(input)
    : null;
  const carrollParty = input.rows.some((row) => row.directory === MD_CARROLL_PARTY.key)
    ? carrollPartySeats(input)
    : null;
  const kansas = input.rows.some((row) => ksTownshipKeys.has(row.directory))
    ? ksSeats(input)
    : null;
  const northDakota = input.rows.some((row) => ndTownshipKeys.has(row.directory))
    ? ndSeats(input)
    : null;
  const waWinners = input.rows.some((row) => waElectedSource(row.directory))
    ? waElectedSeats(input)
    : null;
  const texasCourts = input.rows.some((row) => row.directory === TX_COURTS)
    ? texasCourtSeats(input)
    : null;
  const ms = input.rows.some((row) => row.directory === MS_DIRECTORY.key)
    ? mississippiSeats(input)
    : null;
  const orPcp = input.rows.some((row) => oregonCommittee(row.directory))
    ? oregonCommitteeSeats(input)
    : null;
  const allegheny = input.rows.some((row) => row.directory === ALLEGHENY_COMMITTEE.key)
    ? alleghenySeats(input)
    : null;
  const divisions = input.rows.some((row) => row.directory === PHILADELPHIA_COMMITTEE.key)
    ? philadelphiaSeats(input)
    : null;
  const pa = input.rows.some((row) => row.directory === PA_DCED_OFFICIALS.key)
    ? pennsylvaniaSeats(input)
    : null;
  const ilRegister = input.outcomes?.[rockIsland.key] === 'ok' ? registerSeats(input) : null;
  const ilTowns = input.rows.some((r) => isIllinoisTownship(r.directory))
    ? illinoisTownSeats(input)
    : null;
  const wiTowns = input.rows.some((r) => wiTownBook(r.directory)) ? wiTownSeats(input) : null;
  const townships = input.rows.some((row) => /^mn-\d{5}-townships$/.test(row.directory))
    ? townshipSeats(input)
    : null;
  const kentucky = input.rows.some((row) => kyLegacyKeys.has(row.directory))
    ? kentuckySeats(input)
    : null;
  const singleCounty = input.rows.some((row) => singleCountySource(row.directory))
    ? singleCountySeats(input)
    : null;
  const arkansas = input.rows.some((row) => arLegacyKeys.has(row.directory))
    ? arkansasSeats(input)
    : null;
  const oklahoma = input.rows.some((row) => okLegacyKeys.has(row.directory))
    ? oklahomaSeats(input)
    : null;
  const sussex = input.rows.some((row) => row.directory === SUSSEX_COMMITTEE.key)
    ? sussexSeats(input)
    : null;
  const njMayors = input.rows.some((r) => r.directory === NJ_DCA) ? njMayorSeats(input) : null;
  const directSites = input.rows.some((r) => isSiteKey(r.directory))
    ? directOfficerSeats(input)
    : null;
  const league = input.rows.some((r) => isMunicipalMayor(r.directory))
    ? municipalMayorSeats(input)
    : null;
  const mta = input.rows.some((r) => isMta(r.directory)) ? mtaSeats(input, directSites) : null;
  const iowa = input.rows.some((row) => iaLegacyKeys.has(row.directory)) ? iowaSeats(input) : null;
  const texasOffices = input.rows.some((r) => txChairSource(r.directory))
    ? txChairOffices(input.refs)
    : null;
  const texasCountyParty = input.rows.some((r) => txCountyPartyConfig(r.directory))
    ? txCountyPartyOffices(input.refs)
    : null;
  const texasPartyBatch3 = input.rows.some((r) => txPartyBatch3Config(r.directory))
    ? txPartyBatch3Offices(input.refs)
    : null;
  const waPartyBatch2 = input.rows.some((r) => isWaPartyBatch2(r.directory))
    ? waPartyBatch2Seats({
        rows: input.rows,
        units: input.units,
        offices: input.offices,
        refs: input.refs,
        records: input.records,
        today: input.today,
      })
    : null;
  const texasBatch4 = input.rows.some((r) => txBatch4Config(r.directory)?.usesTx26Map)
    ? txBatch4Offices(input.refs)
    : null;
  const texasBatch6 = input.rows.some((r) => txBatch6Config(r.directory)?.usesTx26Map)
    ? txBatch6Offices(input.refs)
    : null;
  const stateUnits = input.units.filter((u) => u.kind === 'state');
  const uniqueStateUnitKey = stateUnits.length === 1 ? (stateUnits[0]?.source_key ?? null) : null;
  const stateUnitKeyFor = (directory: string): string | null => {
    if (uniqueStateUnitKey !== null) return uniqueStateUnitKey;
    const prefix = /^([a-z]{2})-/u.exec(directory)?.[1]?.toUpperCase();
    if (prefix === undefined) return null;
    const matches = stateUnits.filter((u) => u.state === prefix);
    return matches.length === 1 ? (matches[0]?.source_key ?? null) : null;
  };
  const affiliationRows = new Map<string, number>();
  const districtCounts = new Map<string, number>();
  for (const row of input.rows) {
    if (row.directory === NYC_COUNCIL.key && row.seat)
      districtCounts.set(row.seat, 1 + (districtCounts.get(row.seat) ?? 0));
    const district = numberedPrecincts.get(row.directory)?.district(row);
    if (district) {
      const key = row.unit_name + '|' + district;
      districtCounts.set(key, 1 + (districtCounts.get(key) ?? 0));
    }
  }
  for (const row of input.rows) {
    // These registers are supplemental only after all current sources.
    if (
      isCtBook(row.directory) ||
      vtBook(row.directory) ||
      row.directory === VT_JP ||
      row.directory === PA_PLEAS.key ||
      row.directory === AK_COUNCILS.key ||
      row.directory === IN_AIM.key ||
      row.directory === KY_COURTS.key ||
      row.directory === AR_CIRCUITS.key ||
      row.directory === OH_COURTS.key ||
      row.directory === CO_COURTS.key ||
      row.directory === CO_DENVER_COURTS.key ||
      row.directory === WV_COURTS.key ||
      STATE_JUDGE_DIRECTORIES.has(row.directory) ||
      isStateJudgeBatch2Directory(row.directory) ||
      idRegister(row.directory) ||
      row.directory === SC_DNR.key ||
      conservationGroups.includes(row.directory)
    )
      continue;
    const status = input.outcomes?.[row.directory];
    const carried =
      status !== undefined &&
      (interrupted.has(status) || (isMta(row.directory) && status === 'format'));
    const original = input.retainedChecks?.[row.directory];
    const attemptedAt = input.attemptedAt?.[row.directory] ?? input.checkedAt;
    const checkedAt = carried ? (row.saved_at ?? original) : attemptedAt;
    // Legacy failed batches have no trustworthy original check time. Withhold those as well as
    // rows older than ROSTER_KEEP_DAYS, recording the specific drop reason.
    let retainedDropDetail: string | null = null;
    if (checkedAt === undefined) {
      retainedDropDetail = 'missing_checked_at';
    } else if (
      (iowa?.has(row) === true &&
        (row.unit_kind === 'county' || row.unit_kind === 'special_district') &&
        (status !== 'ok' || original !== undefined || checkedAt.slice(0, 10) !== row.read_on)) ||
      (isWvOffice(row.directory) && (status !== 'ok' || original !== undefined)) ||
      (row.directory === GA_TAX.key &&
        (status !== 'ok' ||
          original !== undefined ||
          Date.parse(row.quote.split(' … ')[0] ?? '') > Date.parse(checkedAt))) ||
      ((isSiteKey(row.directory) ||
        isMunicipalMayor(row.directory) ||
        isMta(row.directory) ||
        isTxTax(row.directory) ||
        row.directory === rockIsland.key ||
        isIllinoisTownship(row.directory) ||
        row.directory === NJ_DCA ||
        singleCountySource(row.directory) ||
        laLegacyKeys.has(row.directory) ||
        ksTownshipKeys.has(row.directory) ||
        ndTownshipKeys.has(row.directory) ||
        kyLegacyKeys.has(row.directory)) &&
        checkedAt.slice(0, 10) !== row.read_on)
    ) {
      retainedDropDetail = 'source_status_rejected';
    } else if (Date.parse(attemptedAt) > Date.parse(input.checkedAt)) {
      retainedDropDetail = 'attempted_after_checked';
    } else if (carried) {
      if (!original) {
        retainedDropDetail = 'missing_retained_check';
      } else if (
        row.directory === TX_TCEQ_WATER_REPORTS.key
          ? row.read_on > checkedAt.slice(0, 10)
          : checkedAt.slice(0, 10) !== row.read_on
      ) {
        retainedDropDetail = 'read_date_mismatch';
      } else if (!(
        Date.parse(checkedAt) <= Date.parse(original) &&
        Date.parse(original) <= Date.parse(attemptedAt)
      )) {
        retainedDropDetail = 'timestamp_order_invalid';
      } else if (row.read_on > input.today) {
        retainedDropDetail = 'future_read_date';
      } else if (row.as_of !== undefined && row.as_of > row.read_on) {
        retainedDropDetail = 'future_as_of';
      } else if (
        row.as_of === undefined &&
        (ohioCommitteeSource(row.directory) !== undefined ||
          ohioBatch5Source(row.directory) !== undefined ||
          ohioBatch4Source(row.directory) !== undefined ||
          ohioBatch7Source(row.directory) !== undefined ||
          ohioBatch8Source(row.directory) !== undefined)
      ) {
        retainedDropDetail = 'missing_as_of';
      } else if (
        row.term_start !== null &&
        row.term_start > row.read_on.slice(0, row.term_start.length)
      ) {
        retainedDropDetail = 'future_term_start';
      } else if (row.council_term !== undefined && row.council_term.termEnd < input.today) {
        retainedDropDetail = 'council_term_ended';
      }
    }
    if (retainedDropDetail !== null) {
      noteRetainedDrop(row, retainedDropDetail);
      continue;
    }
    if (checkedAt === undefined) continue;
    bump('rows');
    telemetry.noteRow(row.directory);
    const texas = row.directory === TX_DEMOCRATIC_CHAIRS.key;
    const carolina = row.directory === SC_DEMOCRATIC_CHAIRS.key;
    const partyChair = texas || carolina;
    const committee = ohioCommitteeSource(row.directory);
    const txBatch6 = txBatch6Config(row.directory);
    const sangamon = row.directory === SANGAMON_COMMITTEE.key;
    const mchenry = row.directory === MCHENRY_DEMOCRATIC_PCS.key;
    const waLd38 = row.directory === WA_LD38_DEMOCRATIC_PCOS.key;
    const waIsland = row.directory === WA_ISLAND_REPUBLICAN_PCOS.key;
    const txBatch5 = txBatch5Config(row.directory);
    const countySeat =
      orPcp?.get(row) ??
      sussex?.get(row) ??
      allegheny?.get(row) ??
      divisions?.get(row) ??
      kentucky?.get(row) ??
      singleCounty?.get(row) ??
      arkansas?.get(row) ??
      oklahoma?.get(row) ??
      iowa?.get(row) ??
      njMayors?.get(row) ??
      directSites?.get(row) ??
      league?.get(row) ??
      mta?.get(row) ??
      townships?.get(row) ??
      ilRegister?.get(row) ??
      ilTowns?.get(row) ??
      wiTowns?.get(row) ??
      pa?.get(row) ??
      ms?.get(row) ??
      texasDistricts?.get(row) ??
      texasTax?.get(row) ??
      louisiana?.get(row) ??
      carrollParty?.get(row) ??
      kansas?.get(row) ??
      northDakota?.get(row) ??
      waWinners?.get(row) ??
      waPartyBatch2?.get(row) ??
      texasCourts?.get(row);
    if (
      (row.directory === TX_STATUTORY ||
        row.directory === TX_DISTRICT ||
        waElectedSource(row.directory) ||
        isWaPartyBatch2(row.directory) ||
        row.directory === TX_COURTS ||
        row.directory.startsWith('mi-mta-') ||
        singleCountySource(row.directory) ||
        laLegacyKeys.has(row.directory) ||
        row.directory === MD_CARROLL_PARTY.key ||
        ksTownshipKeys.has(row.directory) ||
        ndTownshipKeys.has(row.directory) ||
        isTxTax(row.directory) ||
        row.directory === MS_DIRECTORY.key ||
        oregonCommittee(row.directory) ||
        row.directory === SUSSEX_COMMITTEE.key ||
        row.directory === ALLEGHENY_COMMITTEE.key ||
        row.directory === PHILADELPHIA_COMMITTEE.key ||
        row.directory === PA_DCED_OFFICIALS.key ||
        kyLegacyKeys.has(row.directory) ||
        arLegacyKeys.has(row.directory) ||
        okLegacyKeys.has(row.directory) ||
        row.directory === rockIsland.key ||
        isIllinoisTownship(row.directory) ||
        wiTownBook(row.directory) ||
        iaLegacyKeys.has(row.directory) ||
        row.directory.startsWith('sc-masc-') ||
        row.directory === NJ_DCA ||
        isSiteKey(row.directory) ||
        /^mn-\d{5}-townships$/.test(row.directory)) &&
      !countySeat
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const numbered = numberedPrecincts.get(row.directory);
    const txBatch4 = txBatch4Config(row.directory);
    const texasPrecinct =
      txChairSource(row.directory) ??
      txCountyPartyConfig(row.directory) ??
      txPartyBatch3Config(row.directory) ??
      (txBatch4?.usesTx26Map ? txBatch4 : undefined) ??
      (txBatch6?.usesTx26Map ? txBatch6 : undefined);
    const precinctCounty =
      numbered?.fips ??
      (sangamon
        ? '17167'
        : mchenry
          ? '17111'
          : waLd38
            ? '53061'
            : waIsland
              ? '53029'
              : committee?.fips);
    const districtKey = numbered?.district(row);
    const twinFallsHeld =
      row.directory === TWIN_FALLS.key &&
      evaluateLocalTermHold(TWIN_FALLS_TERM_END, input.today).status === 'held' &&
      status === 'not_found';
    if (
      (texasPrecinct || (row.directory === TWIN_FALLS.key && !twinFallsHeld)) &&
      ((status !== 'ok' && !carried) || checkedAt.slice(0, 10) !== row.read_on)
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    if (numbered && (!districtKey || districtCounts.get(row.unit_name + '|' + districtKey) !== 1)) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const vaSchool =
      row.directory === VA_ELECT_SCHEDULES.key &&
      (row.office_title === 'School Board' || row.body_name === 'School Board');
    const mdSchool =
      row.directory === MD_MANUAL.key &&
      /\b(?:board of education|board of school commissioners)\b/iu.test(
        [row.office_title, row.body_name].join(' '),
      );
    const dcSboeUnit =
      row.directory === DC_SBOE_MEMBERS.key
        ? row.seat === 'At-Large'
          ? (input.units.find((u) => u.state === 'DC' && u.kind === 'state')?.source_key ?? null)
          : (input.units.find((u) => u.state === 'DC' && u.kind === 'city')?.source_key ?? null)
        : undefined;
    const dcCouncilUnit =
      row.directory === DC_COUNCIL_MEMBERS.key
        ? (input.units.find((u) => u.state === 'DC' && u.kind === 'state')?.source_key ?? null)
        : undefined;
    const kyCommonwealthTarget =
      row.directory === KY_KACO_OFFICIALS.key && row.office_title === "Commonwealth's Attorney"
        ? kyCommonwealthAttorneyTitle(row.unit_name)
        : null;
    const meMpaAnchor =
      row.directory === ME_MPA_DISTRICT_ATTORNEYS.key
        ? meMpaAnchorCounty(row.seat ?? row.office_title)
        : null;
    const laJudicialDistrict =
      row.directory === LA_LDAA_ATTORNEYS.key && row.unit_name !== 'Orleans Parish';
    const vaSwcd = row.directory === VA_ELECT_SCHEDULES.key && row.unit_kind === 'special_district';
    const fallbackCounty =
      row.unit_county === undefined
        ? (SINGLE_COUNTY_DIRECTORY_COUNTY[row.directory] ?? null)
        : row.unit_county;
    const unitMatchRow =
      fallbackCounty !== null && row.unit_county === undefined
        ? { ...row, unit_county: fallbackCounty }
        : row;
    const unitKey = countySeat
      ? countySeat.unit
      : dcSboeUnit !== undefined
        ? dcSboeUnit
        : dcCouncilUnit !== undefined
          ? dcCouncilUnit
          : STATEWIDE_PROSECUTOR_DIRECTORIES.has(row.directory) ||
              kyCommonwealthTarget !== null ||
              laJudicialDistrict
            ? stateUnitKeyFor(row.directory)
            : row.directory === MA_MSA_SHERIFFS.key
              ? (directoryUnit(unitMatchRow, directoryUnits) ?? stateUnitKeyFor(row.directory))
              : meMpaAnchor !== null
                ? directoryUnit({ unit_name: meMpaAnchor, unit_kind: 'county' }, directoryUnits)
                : numbered
                  ? numbered.unit(row, input.units, input.today, carried)
                  : txBatch5
                    ? txBatch5Unit(row, input.units, input.today, carried)
                    : txBatch6
                      ? txBatch6Unit(row, input.units, input.today, carried)
                      : sangamon
                        ? sangamonUnit(row, input.units, input.today)
                        : mchenry
                          ? mchenryUnit(row, input.units, input.today)
                          : waLd38
                            ? waBatch3Unit(row, input.units, input.today)
                            : waIsland
                              ? waBatch5Unit(row, input.units, input.today)
                              : committee
                                ? ohioCommitteeUnit(committee, row, input.units, input.today)
                                : partyChair
                                  ? texas
                                    ? texasChairUnit(row, input.units, input.today, carried)
                                    : southCarolinaChairUnit(row, input.units, input.today)
                                  : vaSchool
                                    ? vaSchoolUnit(row, input.units)
                                    : vaSwcd
                                      ? (directoryUnit(unitMatchRow, directoryUnits) ??
                                        directoryUnit(
                                          {
                                            unit_name: `${row.unit_name} Soil and Water Conservation District`,
                                            unit_kind: 'special_district',
                                          },
                                          directoryUnits,
                                        ))
                                      : mdSchool
                                        ? (mdSchoolUnit(row, input.units) ??
                                          directoryUnit(unitMatchRow, directoryUnits))
                                        : row.directory === OH_BOE_LOOKUP.key
                                          ? ohioBoeUnit(unitMatchRow, directoryUnits)
                                          : directoryUnit(unitMatchRow, directoryUnits);
    if (unitKey === null) {
      if (texasPrecinct) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      noteDrop(row, 'unit_unmatched');
      if (row.name !== null) {
        listed.push({
          source: 'directory',
          unit_key: null,
          office_key: null,
          name: row.name,
          seat_label: row.seat,
          reason: 'no_unit',
          source_url: row.source_url,
        });
      }
      continue;
    }
    const unit = unitByKey.get(unitKey);
    if (
      unit?.kind === 'school_district' &&
      isTxStateManagedSchoolDistrict({ state: unit.state, unitName: unit.name })
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const unitOffices = officesByUnit.get(unitKey) ?? [];
    const kind = unit?.kind ?? 'city';
    const types = new Set(bodyTypes(kind, unitOffices));
    const bodyOffices = unitOffices.filter((office) => types.has(office.officeTypeId));
    const manual = row.directory === MO_MANUAL.key;
    let periodHeldEndedOn: string | null = null;
    if (manual) {
      const manualStop = manualRoleStop(row.office_title ?? '', row.unit_name);
      const manualHold =
        manualStop === null
          ? { status: 'expired' as const }
          : evaluateLocalTermHold(manualStop, input.today);
      const manualActiveOrHeld =
        inManualPeriod(input.today, row.office_title ?? '', row.unit_name) ||
        manualHold.status === 'held';
      if (
        unit?.state !== 'MO' ||
        unit.kind !== 'county' ||
        !manualActiveOrHeld ||
        !inManualHoldPeriod(row.read_on, row.office_title ?? '', row.unit_name) ||
        row.read_on > input.today ||
        (row.saved_at !== undefined &&
          (row.saved_at.slice(0, 10) !== row.read_on ||
            Date.parse(row.saved_at) > Date.parse(attemptedAt))) ||
        !row.source_url.startsWith(MO_MANUAL.url + '#page=')
      ) {
        noteDrop(row, 'manual_out_of_scope');
        continue;
      }
      if (manualHold.status === 'held') {
        periodHeldEndedOn = manualHold.termEndedOn;
      }
    }
    if (
      row.directory === FL_FAC_COMMISSIONERS.key &&
      row.name !== null &&
      !flFacSeatCurrent(row.unit_name, row.office_title, row.seat, input.today)
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const tennessee = row.directory === TN_COMPTROLLER.key || row.directory === TN_SHERIFFS.key;
    if (
      tennessee &&
      (unit?.state !== 'TN' || unit.kind !== 'county' || !inTennesseeScope(row, input.today))
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const dakota = row.directory === SD_MANUAL.key;
    if (dakota) {
      const sdRole = row.office_title ?? undefined;
      const sdStop = southDakotaRoleStop(sdRole);
      const sdHold = evaluateLocalTermHold(sdStop, input.today);
      const sdActiveOrHeld =
        inSouthDakotaManualPeriod(input.today, sdRole) || sdHold.status === 'held';
      if (
        unit?.state !== 'SD' ||
        unit.kind !== 'county' ||
        row.unit_kind !== 'county' ||
        row.seat !== null ||
        !sdActiveOrHeld ||
        !inSouthDakotaManualHoldPeriod(row.read_on, sdRole) ||
        row.read_on > input.today ||
        !row.source_url.startsWith(SD_MANUAL.url + '#page=') ||
        !/^(?:32[5-9]|33[0-3])$/u.test(row.source_url.slice(SD_MANUAL.url.length + 6))
      ) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (sdHold.status === 'held') {
        periodHeldEndedOn = sdHold.termEndedOn;
      }
    }
    const illinois = row.directory === IL_CIRCUIT_CLERKS.key;
    if (
      illinois &&
      (unit?.state !== 'IL' || unit.kind !== 'county' || !inIllinoisClerkScope(row, input.today))
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    if (row.directory === WI_CIRCUIT_CLERKS.key) {
      const wiHold = evaluateLocalTermHold(WI_CIRCUIT_TERM_END, input.today);
      const wiInScope =
        inWisconsinCircuitScope(row, input.today) ||
        (wiHold.status === 'held' && inWisconsinCircuitScope(row, input.today, { held: true }));
      if (unit?.state !== 'WI' || unit.kind !== 'county' || !wiInScope) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (wiHold.status === 'held') {
        periodHeldEndedOn = wiHold.termEndedOn;
      }
    }
    if (
      row.directory === WI_COUNTY_OFFICERS.key &&
      (unit?.state !== 'WI' ||
        unit.kind !== 'county' ||
        checkedAt.slice(0, 10) !== row.read_on ||
        (status !== 'ok' && !carried) ||
        !wiCountyScope(row, input.today) ||
        unitOffices.find(
          (o) =>
            input.records?.get(o.slug)?.title ===
            wiCountyTitle(row.unit_name, row.office_title ?? ''),
        )?.officeTypeId !== wiCountyOfficeType(row.office_title))
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const nyc = row.directory === NYC_COUNCIL.key;
    const district = nyc
      ? /^District ([1-9]|[1-4]\d|5[01])$/u.exec(row.seat ?? '')?.[1]
      : undefined;
    if (
      nyc &&
      (unitKey !== 'census:194805' ||
        unit?.state !== 'NY' ||
        unit.kind !== 'city' ||
        row.unit_kind !== 'city' ||
        row.unit_name !== 'New York city' ||
        row.office_title !== 'Council Member' ||
        !district ||
        !row.seat ||
        districtCounts.get(row.seat) !== 1 ||
        !row.name ||
        row.source_url !== NYC_COUNCIL.url ||
        !isRosterReadKept(row.read_on, input.today) ||
        row.term_start !== null ||
        row.term_end !== null)
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const anc = row.directory === DC_ANC.key;
    if (anc) {
      const ancHold = evaluateLocalTermHold('2027-01-01', input.today);
      const ancInScope =
        inAncScope(row, input.today) ||
        (ancHold.status === 'held' && inAncScope(row, input.today, { held: true }));
      if (
        unitKey !== 'census:124214' ||
        unit?.state !== 'DC' ||
        unit.kind !== 'city' ||
        !ancInScope
      ) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (ancHold.status === 'held') {
        periodHeldEndedOn = ancHold.termEndedOn;
      }
    }
    if (texasCourts?.has(row) === true) {
      const txHold = evaluateLocalTermHold(TX_COURT_TERM_END, input.today);
      if (txHold.status === 'held') {
        periodHeldEndedOn = txHold.termEndedOn;
      }
    }
    if (arkansas?.has(row) === true) {
      const arHold = evaluateLocalTermHold(AR_COUNTY_TERM_END, input.today);
      if (arHold.status === 'held') {
        periodHeldEndedOn = arHold.termEndedOn;
      }
    }
    if (kentucky?.has(row) === true) {
      const kyHold = evaluateLocalTermHold(KY_COUNTY_TERM_END, input.today);
      if (kyHold.status === 'held') {
        periodHeldEndedOn = kyHold.termEndedOn;
      }
    }
    const singleCountyTermEnd = singleCounty?.get(row)?.termEnd;
    if (singleCountyTermEnd !== undefined) {
      const scOrCaHold = evaluateLocalTermHold(singleCountyTermEnd, input.today);
      if (scOrCaHold.status === 'held') {
        periodHeldEndedOn = scOrCaHold.termEndedOn;
      }
    }
    const kansasTermEnd = kansas?.get(row)?.termEnd;
    if (kansasTermEnd !== undefined) {
      const ksHold = evaluateLocalTermHold(kansasTermEnd, input.today);
      if (ksHold.status === 'held') {
        periodHeldEndedOn = ksHold.termEndedOn;
      }
    }
    if (row.directory === TWIN_FALLS.key) {
      const tfHold = evaluateLocalTermHold(TWIN_FALLS_TERM_END, input.today);
      if (tfHold.status === 'held') {
        periodHeldEndedOn = tfHold.termEndedOn;
      }
    }
    const titleFor = exactTitles.get(row.directory);
    const exact =
      (iowa?.has(row) === true &&
        (row.unit_kind === 'county' || row.unit_kind === 'special_district')) ||
      titleFor !== undefined ||
      kentucky?.has(row) === true ||
      singleCounty?.has(row) === true ||
      arkansas?.has(row) === true ||
      njMayors?.has(row) === true ||
      directSites?.has(row) === true ||
      league?.has(row) === true ||
      mta?.has(row) === true ||
      oklahoma?.has(row) === true ||
      townships?.has(row) === true ||
      ilRegister?.has(row) === true ||
      ilTowns?.has(row) === true ||
      wiTowns?.has(row) === true ||
      pa?.has(row) === true ||
      orPcp?.has(row) === true ||
      sussex?.has(row) === true ||
      allegheny?.has(row) === true ||
      divisions?.has(row) === true ||
      ms?.has(row) === true ||
      texasDistricts?.has(row) === true ||
      texasTax?.has(row) === true ||
      louisiana?.has(row) === true ||
      carrollParty?.has(row) === true ||
      kansas?.has(row) === true ||
      northDakota?.has(row) === true ||
      waWinners?.has(row) === true ||
      waPartyBatch2?.has(row) === true ||
      texasCourts?.has(row) === true;
    // The Maryland Manual, among others, lists school boards on the county's
    // own page. A district number there must never become a county commission
    // or city council seat, nor may the board's facts transfer to that body.
    if (
      !exact &&
      kind !== 'school_district' &&
      /\b(?:board of education|board of school commissioners|school (?:board|committee|district|trustees?))\b/i.test(
        [row.office_title, row.body_name].join(' '),
      )
    ) {
      noteDrop(row, 'office_not_body');
      continue;
    }
    // A president of council is elected to that office: the word council in it names no seat.
    const ohioOfficer =
      row.directory === OH_BOE_LOOKUP.key &&
      ohioBoeOfficerTitle(unit?.name ?? row.unit_name, row.office_title ?? '') !== null;
    const role = exact || ohioOfficer ? null : directoryRole(row, kind);

    // Candidate sites for discovery: the unit's site, with the body's page as its members page.
    const site = row.unit_site ?? null;
    if (!carried && site !== null && /^census:\d{6}$/.test(unitKey)) {
      const list = candidates[unitKey] ?? [];
      if (!list.some((candidate) => candidate.url === site) && list.length < 8) {
        const body = row.body_page;
        list.push({
          url: site,
          found_via: 'state_directory',
          ...(body !== null && hostName(body) === hostName(site)
            ? { pages: [{ url: body, role: 'members' as const }] }
            : {}),
        });
      }
      candidates[unitKey] = list;
    }

    // The unit's facts, on the body's offices (carried rows keep their last-good checkedAt).
    if (role === 'member' || (row.office_title === null && row.name === null)) {
      for (const office of bodyOffices) {
        if (row.body_size !== null)
          addFact(office.slug, 'body_size', row.body_size, row, checkedAt);
        if (row.term_years !== null)
          addFact(office.slug, 'term_years', row.term_years, row, checkedAt);
        if (row.meeting_schedule !== null) {
          const classes = meetingClassesOf(row.meeting_schedule);
          if ('classes' in classes) {
            addFact(office.slug, 'meeting_times', classes.classes.split(','), row, checkedAt);
          } else {
            bump(classes.skip);
          }
        }
        const page = row.body_page;
        const own = unit?.website ?? null;
        if (page !== null && own !== null && hostName(page) === hostName(own)) {
          addFact(office.slug, 'body_page_url', page, row, checkedAt);
        }
      }
    }

    if (row.name === null) continue;
    bump('holders');
    telemetry.noteHolder(row.directory, row.roster_party !== undefined);
    const fallbackTitleFor =
      !exact && role === null ? fallbackExactTitles.get(row.directory) : undefined;
    const fallbackExactTarget =
      kyCommonwealthTarget ??
      (fallbackTitleFor !== undefined && row.office_title !== null
        ? fallbackTitleFor(unit?.name ?? row.unit_name, row.office_title, row.seat)
        : null);
    const fallbackExactPlacement =
      fallbackExactTarget !== null
        ? exactDirectorySeat(fallbackExactTarget, unitOffices, input.records)
        : null;
    const fallbackExactMatched =
      fallbackExactPlacement !== null && !('listed' in fallbackExactPlacement);
    const canonicalRowPlacement =
      !exact &&
      role === null &&
      !fallbackExactMatched &&
      kind !== 'party' &&
      row.directory !== SC_SPD_DIRECTORY.key
        ? matchCanonicalRowOfficer({
            officeTitle: row.office_title,
            seat: row.seat,
            unitName: unit?.name ?? row.unit_name,
            unitOffices,
            records: input.records,
          })
        : null;
    const partyPlacement =
      !exact &&
      role === null &&
      !fallbackExactMatched &&
      canonicalRowPlacement === null &&
      kind === 'party'
        ? matchPartyOffice({
            officeTitle: row.office_title,
            seat: row.seat,
            unitName: unit?.name ?? row.unit_name,
            unitOffices,
            records: input.records,
          })
        : null;
    if (
      role === null &&
      !exact &&
      fallbackExactTarget === null &&
      canonicalRowPlacement === null &&
      partyPlacement === null
    ) {
      noteDrop(row, 'office_not_body');
      noteDirectoryZeroYield(bodyOffices, row, checkedAt, status);
      continue;
    }
    if (row.term_start !== null && row.term_start > input.today.slice(0, row.term_start.length)) {
      noteDrop(row, 'not_current');
      continue;
    }
    const rowTermHold = evaluateLocalTermHold(row.term_end, input.today);
    if (rowTermHold.status === 'expired') {
      noteDrop(row, 'not_current');
      continue;
    }
    const heldTermEndedOn =
      rowTermHold.status === 'held' ? rowTermHold.termEndedOn : periodHeldEndedOn;
    if (heldTermEndedOn !== null) {
      bump('held_past_term_end');
    }
    // The biennial SPD directory lists entire boards, including appointees.
    // Its district number has no verified office crosswalk. Matching a name
    // alone must never fill a placeholder or an individual elected seat.
    if (row.directory === SC_SPD_DIRECTORY.key) {
      const reason = bodyOffices.some((o) => input.records?.get(o.slug)?.placeholder === false)
        ? 'seat_unknown'
        : 'no_office';
      noteDrop(row, reason);
      noteDirectoryZeroYield(bodyOffices, row, checkedAt, status);
      listed.push({
        source: 'directory',
        unit_key: unitKey,
        office_key: null,
        name: row.name,
        seat_label: row.seat,
        reason,
        source_url: row.source_url,
      });
      continue;
    }
    const exactCandidates = nyc
      ? unitOffices.filter(
          (o) =>
            o.officeTypeId === 'city-council' &&
            input.records?.get(o.slug)?.district_key ===
              'ward:3651000:district-' + (district ?? ''),
        )
      : precinctCounty
        ? unitOffices.filter(
            (o) =>
              o.officeTypeId === 'party-precinct-committee' &&
              (row.directory !== TWIN_FALLS.key || input.records?.get(o.slug)?.partisan === true) &&
              ((texasPrecinct &&
                districtKey &&
                input.records?.get(o.slug)?.partisan === true &&
                input.records.get(o.slug)?.district_key === districtKey &&
                (texasOffices?.get(unitKey + '|' + districtKey) === o.slug ||
                  texasCountyParty?.get(unitKey + '|' + districtKey) === o.slug ||
                  texasPartyBatch3?.get(unitKey + '|' + districtKey) === o.slug ||
                  texasBatch4?.get(unitKey + '|' + districtKey) === o.slug ||
                  texasBatch6?.get(unitKey + '|' + districtKey) === o.slug)) ||
                ((!numbered || input.records?.get(o.slug)?.district_key === districtKey) &&
                  input.records
                    ?.get(o.slug)
                    ?.district_key?.startsWith('tiger:vtd:' + precinctCounty)) ||
                (waIsland &&
                  row.seat !== null &&
                  /^\d{3}$/u.test(row.seat) &&
                  input.records?.get(o.slug)?.partisan === true &&
                  (() => {
                    const dk = input.records.get(o.slug)?.district_key;
                    const mapped = dk ? washingtonPrecinct(dk) : null;
                    return (
                      mapped?.county === '53029' &&
                      mapped.code.slice(2) === row.seat.padStart(8, '0')
                    );
                  })()) ||
                (numbered &&
                  waRosterDistrict(precinctCounty, districtKey, input.records?.get(o.slug)))),
          )
        : partyChair
          ? unitOffices.filter((o) => o.officeTypeId === 'party-committee')
          : anc
            ? unitOffices.filter((o) => o.officeTypeId === 'city-council')
            : unitOffices;
    const resolveExactTitle = (): ReturnType<typeof placeMember> => {
      if (
        row.directory === DC_COUNCIL_MEMBERS.key &&
        row.office_title === 'Councilmember' &&
        row.seat === 'At-Large' &&
        input.records !== undefined
      ) {
        const atLarge = unitOffices.filter((o) => {
          const rec = input.records?.get(o.slug);
          return (
            rec !== undefined &&
            !rec.placeholder &&
            o.seats > 1 &&
            normalizeExactTitle(rec.title) ===
              normalizeExactTitle('At-large Member of the Council of the District of Columbia')
          );
        });
        if (atLarge.length === 1 && atLarge[0] !== undefined) {
          return { slug: atLarge[0].slug, seat: 'At-Large' };
        }
      }
      if (fallbackExactTarget !== null) {
        return exactDirectorySeat(fallbackExactTarget, unitOffices, input.records);
      }
      if (row.office_title === null || !titleFor) return { listed: 'no_office' };
      const primary = exactDirectorySeat(
        titleFor(row.unit_name, row.office_title, row.seat),
        exactCandidates,
        input.records,
      );
      if (!('listed' in primary)) {
        return primary;
      }
      // Kitsap County WA 2026 precinct titles prefix the 3-digit code before the precinct name
      // (`Precinct 422 APPLE TREE`); `exactCandidates` is already locked to that verified code.
      if (
        row.directory === WA_KITSAP_DEMOCRATIC_PCOS.key &&
        districtKey !== null &&
        districtKey !== undefined &&
        row.seat !== null &&
        exactCandidates.length === 1
      ) {
        const code = districtKey.slice(-3);
        if (/^\d{3}$/u.test(code)) {
          const numberedTitle = `${row.unit_name} Precinct Committee Officer, Precinct ${code} ${row.seat}`;
          const byNumbered = exactDirectorySeat(numberedTitle, exactCandidates, input.records);
          if (!('listed' in byNumbered)) return byNumbered;
        }
      }
      if (unit === undefined || unit.name === row.unit_name) {
        return primary;
      }
      const byUnitName = titleFor(unit.name, row.office_title, row.seat);
      return byUnitName === null
        ? primary
        : exactDirectorySeat(byUnitName, exactCandidates, input.records);
    };
    const effectiveSeat = effectiveDirectorySeat(row);
    const placedViaCanonicalRow =
      canonicalRowPlacement !== null && !('listed' in canonicalRowPlacement);
    let placement: ReturnType<typeof placeMember> | Exclude<PartyOfficePlacement, null> = countySeat
      ? { slug: countySeat.slug, seat: null }
      : fallbackExactMatched
        ? fallbackExactPlacement
        : canonicalRowPlacement !== null
          ? canonicalRowPlacement
          : partyPlacement !== null
            ? partyPlacement
            : role === null
              ? resolveExactTitle()
              : placeMember(
                  { role, seat: effectiveSeat, title: row.office_title },
                  bodyOffices,
                  unitOffices,
                );
    // County/parish-labeled seats in multi-county or single-county conservation districts
    // (`Appling County`, `Catoosa County`, `Cobb County`).
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      effectiveSeat !== null
    ) {
      const byCountySeat = matchCountySeatOffice({
        seat: effectiveSeat,
        unitName: unit?.name ?? row.unit_name,
        bodyOffices,
        records: input.records,
      });
      if (byCountySeat !== null) {
        placement = byCountySeat;
      }
    }
    // Consolidated city-boroughs (`Mayor of Juneau`, `Mayor of Anchorage`) model their mayor under
    // `county-executive`; general-law towns without a separate `mayor` office seat the mayor on
    // their undivided non-placeholder at-large council.
    let placedAsMayorFallback = false;
    if (
      'listed' in placement &&
      placement.listed === 'no_office' &&
      role === 'mayor' &&
      input.records !== undefined
    ) {
      const fallbackMayor = matchMayorWithoutSeparateOffice({
        role,
        officeTitle: row.office_title,
        bodyOffices,
        unitOffices,
        records: input.records,
      });
      if (fallbackMayor !== null) {
        placement = fallbackMayor;
        placedAsMayorFallback = true;
      }
    }
    // Multi-seat governing bodies modeled on a single unlabeled office (including charter- or
    // body-page-graduated councils, county legislatures, school boards, and special-district boards)
    // accept official directory rows with recognizable subdivision seats (`District 1..N`,
    // `Ward 1..N`, `Zone 1..N`, `Super District 8, Position 1`, `Braddock District`) strictly
    // within the office's seat capacity; `mergeRosterHolders` enforces total capacity.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      row.seat !== null &&
      bodyOffices.length === 1 &&
      bodyOffices[0] !== undefined &&
      bodyOffices[0].seats > 1 &&
      PLACEHOLDER_BODY_OFFICE_TYPES.has(bodyOffices[0].officeTypeId) &&
      (bodyOffices[0].label === null ||
        bodyOffices[0].jurisdictionDistrictLabel === true ||
        seatKey(bodyOffices[0].label) === 'at-large') &&
      !isUnsizedBody(input.records?.get(bodyOffices[0].slug)) &&
      input.records?.get(bodyOffices[0].slug)?.placeholder === false
    ) {
      const trimmedSeat = row.seat.trim();
      const seatOrdMatch = GRADUATED_SUBDIVISION_SEAT.exec(trimmedSeat);
      if (seatOrdMatch !== null) {
        const token = seatOrdMatch[1];
        const subPos = seatOrdMatch[2];
        const seatOrd =
          token === undefined
            ? null
            : /^[A-Z]$/iu.test(token)
              ? token.toUpperCase().charCodeAt(0) - 64
              : Number(token);
        const subOrd = subPos === undefined ? null : Number(subPos);
        if (
          seatOrd !== null &&
          seatOrd >= 1 &&
          seatOrd <= bodyOffices[0].seats &&
          (subOrd === null || (subOrd >= 1 && subOrd <= bodyOffices[0].seats))
        ) {
          placement = { slug: bodyOffices[0].slug, seat: row.seat };
        }
      } else if (
        GRADUATED_NAMED_SEAT.test(trimmedSeat) &&
        !/\b(?:county|parish|borough)\b/iu.test(trimmedSeat)
      ) {
        placement = { slug: bodyOffices[0].slug, seat: row.seat };
      }
    }
    // Unmodeled placeholder governing bodies (`county-commission`, `city-council`, `school-board`,
    // `township-board`) have not yet been expanded into per-district or per-ward offices. When an
    // official directory reports a sitting member with a recognizable seat/district/ward/position
    // label on a unit whose sole governing-body office is an unlabeled placeholder, place the
    // member onto that placeholder while preserving the written `seat_label`.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      row.seat !== null &&
      bodyOffices.length === 1 &&
      bodyOffices[0] !== undefined &&
      PLACEHOLDER_BODY_OFFICE_TYPES.has(bodyOffices[0].officeTypeId) &&
      (bodyOffices[0].label === null || bodyOffices[0].jurisdictionDistrictLabel === true) &&
      isUnsizedBody(input.records?.get(bodyOffices[0].slug)) &&
      PLACEHOLDER_SEAT_LABEL.test(row.seat.trim())
    ) {
      placement = { slug: bodyOffices[0].slug, seat: row.seat };
    }
    if ('listed' in placement) {
      noteDrop(row, placement.listed);
      if (placement.listed !== 'precinct_vtd_unverified') {
        const zeroTargets =
          role === null
            ? exactCandidates.length > 0 && exactCandidates.length <= 10
              ? exactCandidates
              : bodyOffices
            : bodyOffices;
        noteDirectoryZeroYield(zeroTargets, row, checkedAt, status);
      }
      listed.push({
        source: 'directory',
        unit_key: unitKey,
        office_key: 'matchedSlug' in placement ? (placement.matchedSlug ?? null) : null,
        name: row.name,
        seat_label: row.seat,
        reason: placement.listed,
        source_url: row.source_url,
      });
      continue;
    }
    if (
      row.directory === TWIN_FALLS.key &&
      twinFallsOffice(input.refs, districtKey) !== placement.slug
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    if (row.directory === KY_KACO_OFFICIALS.key) {
      const placedOffice = unitOffices.find((o) => o.slug === placement.slug);
      const isCountyCommissionPlaceholder =
        placedOffice?.officeTypeId === 'county-commission' &&
        isUnsizedBody(input.records?.get(placement.slug));
      const fallbackOfficeSlugs = isCountyCommissionPlaceholder
        ? unitOffices
            .filter((o) => o.officeTypeId === 'county-commission' && o.slug !== placement.slug)
            .map((o) => o.slug)
        : undefined;
      if (
        !kyKacoRowAcceptedAfterTurnover({
          today: input.today,
          officeSlug: placement.slug,
          officeTitle: row.office_title,
          holder: {
            first: row.first,
            middle: row.middle,
            last: row.last,
            suffix: row.suffix,
          },
          certifiedNov2026Winners: input.kyCertifiedNov2026Winners,
          fallbackOfficeSlugs,
        })
      ) {
        noteDrop(row, 'not_current');
        continue;
      }
    }
    bump('placed');
    if (placedViaCanonicalRow) bump('canonical_row_placed');
    telemetry.notePlaced(row.directory, placedViaCanonicalRow);
    const proof = medium(
      row.source_url,
      row.quote,
      manual ? (row.saved_at ?? checkedAt) : checkedAt,
    );
    const since = fullDate(row.term_start);
    const cityTerm = nyc && row.council_term;
    const verifiedTerm =
      cityTerm &&
      cityTerm.sourceUrl === nycCouncilTermsUrl(row.read_on) &&
      cityTerm.termEnd >= input.today &&
      row.name &&
      cityTerm.quote.startsWith(row.name + ' … ' + (district ?? '') + ' … ') &&
      cityTerm.quote.endsWith(' … ' + cityTerm.termEnd) &&
      !looksPersonal(cityTerm.quote)
        ? cityTerm
        : null;
    const termEnd = verifiedTerm?.termEnd ?? fullDate(row.term_end);
    let rosterParty =
      nyc ||
      waWinners?.has(row) ||
      waPartyBatch2?.has(row) ||
      row.directory === TWIN_FALLS.key ||
      row.directory === NEZ_PERCE_COMMITTEE.key ||
      row.directory === BINGHAM_COMMITTEE.key ||
      row.directory === CASSIA_COMMITTEE.key ||
      row.directory === MADISON_ID_COMMITTEE.key ||
      row.directory === HENRY_OH_COMMITTEE.key ||
      ohioBatch5Source(row.directory) !== undefined ||
      ohioBatch7Source(row.directory) !== undefined ||
      row.directory === MCHENRY_DEMOCRATIC_PCS.key ||
      row.directory === MACON_DEMOCRATIC_PCS.key ||
      row.directory === WINNEBAGO_REPUBLICAN_PCS.key ||
      row.directory === WILL_COMMITTEE.key ||
      row.directory === ST_CLAIR_DEMOCRATIC_PCS.key ||
      row.directory === WA_LD38_DEMOCRATIC_PCOS.key ||
      row.directory === WA_KITSAP_DEMOCRATIC_PCOS.key ||
      IL_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
      IL_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
      NJ_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
      OH_PARTY_BATCH6_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH15_SOURCES.some((s) => s.key === row.directory) ||
      NJ_PARTY_BATCH15_SOURCES.some((s) => s.key === row.directory) ||
      FL_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
      EV_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
      KS_OR_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
      EV_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_BATCH22_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      EV_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      OH_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      WV_SOS_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      EV_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      NJ_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      IL_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      CA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      AZ_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      CA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      IL_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      OH_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      MD_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
      MD_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
      txCountyPartyConfig(row.directory) !== undefined ||
      txPartyBatch3Config(row.directory) !== undefined ||
      txBatch4Config(row.directory) !== undefined ||
      txBatch5Config(row.directory) !== undefined ||
      txBatch6Config(row.directory) !== undefined ||
      NJ_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
      MD_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
      ID_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
      WA_PARTY_BATCH5_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
      divisions?.has(row) ||
      sussex?.has(row) ||
      allegheny?.has(row) ||
      orPcp?.has(row) ||
      (unit?.kind === 'party' &&
        row.roster_party !== undefined &&
        unit.source_key.endsWith(`:${row.roster_party}`))
        ? row.roster_party
        : null;
    // The Louisiana register states a separate affiliation on the holder's row.
    const parishParty = louisiana?.get(row)?.party ?? carrollParty?.get(row)?.party;
    if (status === 'ok' && parishParty) rosterParty = parishParty;
    const countyParty = singleCounty?.get(row)?.party;
    if (status === 'ok' && countyParty) rosterParty = countyParty;
    const officeRecord = input.records?.get(placement.slug);
    if (
      unit?.kind !== 'party' &&
      row.directory !== MD_MANUAL.key &&
      row.directory !== PA_DCED_OFFICIALS.key &&
      isPublicPartyReader(row.directory) &&
      (status === 'ok' || status === 'ok_partly_refused') &&
      row.roster_party !== undefined &&
      officeRecord?.partisan !== false
    ) {
      rosterParty = row.roster_party;
    }
    if (row.directory === MD_MANUAL.key || row.directory === PA_DCED_OFFICIALS.key) {
      const office = input.records?.get(placement.slug);
      const key = holderNameKey(row.first, row.last, row.name);
      if (key && office?.partisan === true && !office.placeholder) {
        const identity = rosterPersonKey(placement.slug, key);
        const prior = affiliationRows.get(identity);
        if (prior !== undefined) {
          // The merge groups by normalized name within the seat. Neither copy
          // can settle an affiliation when the person is ambiguous.
          const previous = holdings[prior];
          if (previous?.rosterParty) {
            const plain = { ...previous };
            delete plain.rosterParty;
            holdings[prior] = plain;
          }
        } else {
          affiliationRows.set(identity, holdings.length);
          if (status === 'ok' || status === 'ok_partly_refused')
            rosterParty = verifiedOfficialParty(
              row,
              unit?.state,
              input.today,
              checkedAt,
              ROSTER_KEEP_DAYS,
            );
        }
      }
    }
    if (rosterParty) telemetry.notePartyKept(row.directory);
    placedOffices.add(placement.slug);
    holdings.push({
      kind: 'directory',
      directory: row.directory,
      ...(carried ? { carried: true as const } : {}),
      officeKey: placement.slug,
      name: row.name,
      first: row.first,
      middle: row.middle,
      last: row.last,
      suffix: row.suffix,
      ...(rosterParty ? { rosterParty } : {}),
      seatLabel: nyc || anc || precinctCounty ? row.seat : (placement.seat ?? row.seat),
      since,
      termEnd,
      ...(heldTermEndedOn === null ? {} : { termEndedOn: heldTermEndedOn }),
      proof: waWinners?.has(row)
        ? { ...proof, rule_citation: 'RCW 29A.80.051, 29A.52.171' }
        : proof,
      sinceProof: since === null ? null : proof,
      termEndProof: verifiedTerm
        ? medium(verifiedTerm.sourceUrl, verifiedTerm.quote, checkedAt)
        : termEnd === null
          ? null
          : proof,
      ...(heldTermEndedOn === null
        ? {}
        : {
            termEndedProof: verifiedTerm
              ? medium(verifiedTerm.sourceUrl, verifiedTerm.quote, checkedAt)
              : proof,
          }),
      website: null,
      ...(row.role ? { role: row.role } : {}),
      ...(row.office_title ? { officeTitle: row.office_title } : {}),
      ...(placedAsMayorFallback ? { placedAsMayorFallback: true as const } : {}),
    });
  }
  const zeroYields: RosterZeroYield[] = [];
  for (const [office, entry] of [...zeroYieldCandidates.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    if (placedOffices.has(office)) continue;
    zeroYields.push({
      office,
      method: 'state-directory',
      checked: entry.checked,
      cost: Math.max(1, entry.urls.size),
    });
    bump('directory_roster_zero_yield');
  }
  const retainedDrops = [...retainedDropStats.values()].sort(
    (a, b) => byteOrder(a.directory, b.directory) || byteOrder(a.reason, b.reason),
  );
  return {
    holdings,
    facts,
    attempts,
    zeroYields,
    listed,
    candidates,
    counts,
    telemetry: telemetry.snapshot(),
    ...(retainedDrops.length > 0 ? { retainedDrops } : {}),
  };
}

/** A directory row as the stored read keeps it: only the fields matching reads. */
export function directoryHolderOf(row: DirectoryRow): DirectoryHolder | null {
  const party =
    row.directory === NYC_COUNCIL.key ||
    idRegister(row.directory) ||
    waElectedSource(row.directory) ||
    isWaPartyBatch2(row.directory) ||
    row.directory === PHILADELPHIA_COMMITTEE.key ||
    row.directory === SUSSEX_COMMITTEE.key ||
    row.directory === ALLEGHENY_COMMITTEE.key ||
    row.directory === TWIN_FALLS.key ||
    row.directory === NEZ_PERCE_COMMITTEE.key ||
    row.directory === BINGHAM_COMMITTEE.key ||
    row.directory === CASSIA_COMMITTEE.key ||
    row.directory === MADISON_ID_COMMITTEE.key ||
    row.directory === HENRY_OH_COMMITTEE.key ||
    ohioBatch5Source(row.directory) !== undefined ||
    ohioBatch7Source(row.directory) !== undefined ||
    row.directory === MCHENRY_DEMOCRATIC_PCS.key ||
    row.directory === MACON_DEMOCRATIC_PCS.key ||
    row.directory === WINNEBAGO_REPUBLICAN_PCS.key ||
    row.directory === WILL_COMMITTEE.key ||
    row.directory === ST_CLAIR_DEMOCRATIC_PCS.key ||
    row.directory === WA_LD38_DEMOCRATIC_PCOS.key ||
    row.directory === WA_KITSAP_DEMOCRATIC_PCOS.key ||
    IL_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
    IL_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
    NJ_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
    OH_PARTY_BATCH6_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH15_SOURCES.some((s) => s.key === row.directory) ||
    NJ_PARTY_BATCH15_SOURCES.some((s) => s.key === row.directory) ||
    FL_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH16_SOURCES.some((s) => s.key === row.directory) ||
    EV_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
    KS_OR_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_BATCH19_SOURCES.some((s) => s.key === row.directory) ||
    EV_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_BATCH20_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_BATCH22_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    EV_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    OH_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    WV_SOS_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    EV_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    NJ_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    IL_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    CA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    AZ_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    CA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    IL_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    OH_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    MD_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
    MD_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
    txCountyPartyConfig(row.directory) !== undefined ||
    txPartyBatch3Config(row.directory) !== undefined ||
    txBatch4Config(row.directory) !== undefined ||
    txBatch5Config(row.directory) !== undefined ||
    txBatch6Config(row.directory) !== undefined ||
    NJ_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
    MD_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
    ID_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
    WA_PARTY_BATCH5_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH3_SOURCES.some((s) => s.key === row.directory) ||
    oregonCommittee(row.directory) ||
    (row.unit.kind === null &&
      ((row.party === 'democratic' &&
        /\bdemocratic\s+(?:party|(?:central|executive|county)\s+committee|committee)$/iu.test(
          row.unit.name,
        )) ||
        (row.party === 'republican' &&
          /\brepublican\s+(?:party|(?:central|executive|county)\s+committee|committee)$/iu.test(
            row.unit.name,
          ))))
      ? row.party
      : (singleCountyParty(row) ?? officialPartyLabel(row));
  const parsed = DirectoryHolderSchema.safeParse({
    ...(party !== null ? { roster_party: party } : {}),
    directory: row.directory,
    unit_name: row.unit.name,
    ...(row.unit.county ? { unit_county: row.unit.county } : {}),
    unit_kind: row.unit.kind,
    office_title: row.officeTitle,
    body_name: row.bodyName,
    seat: row.seat,
    name: row.holder?.full ?? null,
    first: row.holder?.first ?? null,
    middle: row.holder?.middle ?? null,
    last: row.holder?.last ?? null,
    suffix: row.holder?.suffix ?? null,
    role: row.role,
    term_start: row.termStart,
    term_end: row.termEnd,
    term_years: row.termYears,
    body_size: row.bodySize,
    meeting_schedule: row.meetingSchedule,
    unit_site: row.unitSite,
    body_page: row.bodyPage,
    source_url: row.sourceUrl,
    quote: row.quote,
    read_on: row.readOn,
    ...(row.savedAt === undefined ? {} : { saved_at: row.savedAt }),
    ...(row.holder && row.asOf !== null ? { as_of: row.asOf } : {}),
  });
  return parsed.success ? parsed.data : null;
}

/** The holdings of the body pages' placed members (B4): seat, full dates and the member's page on the body's host. */
export function bodyMemberHoldings(members: readonly BodyMemberRow[]): RosterHolding[] {
  return members.map((member) => {
    const proof = medium(member.source_url, member.quote, member.checked_at);
    const termProof =
      member.term_quote === null
        ? proof
        : medium(member.source_url, member.term_quote, member.checked_at);
    const since = fullDate(member.since);
    const termEnd = fullDate(member.term_end);
    const page = member.member_page;
    return {
      kind: 'body_page',
      officeKey: member.office_key,
      name: member.name,
      first: member.first_name,
      middle: member.middle_name,
      last: member.last_name,
      suffix: member.suffix,
      seatLabel: member.seat_label,
      since,
      termEnd,
      proof,
      sinceProof: since === null ? null : termProof,
      termEndProof: termEnd === null ? null : termProof,
      website: page !== null && hostName(page) === hostName(member.source_url) ? page : null,
      ...(member.role === 'mayor' ? { role: 'Mayor' } : {}),
      ...(member.title ? { officeTitle: member.title } : {}),
    };
  });
}

/** The holdings of the special-district directors linked to their offices. */
export function districtHoldings(links: readonly SdLink[], checkedAt: string): RosterHolding[] {
  return links.map((link) => {
    const holder = link.holder;
    const proof = sdHolderProof(holder, checkedAt);
    const since = fullDate(holder.term_start);
    const termEnd = fullDate(holder.term_end);
    return {
      kind: 'special_district',
      directory: holder.source,
      officeKey: link.officeSlug,
      name: holder.full_name,
      first: holder.first_name,
      middle: holder.middle_name,
      last: holder.last_name,
      suffix: holder.suffix,
      seatLabel: link.seatLabel,
      since,
      termEnd,
      proof,
      sinceProof: since === null ? null : proof,
      termEndProof: termEnd === null ? null : proof,
      website: null,
    };
  });
}

/**
 * The holdings of stage 6's roster pages for the state's local offices (B3, B4): the page's seat
 * and term end where it states them. Scanned rows, offices of a dataset and rosters longer than the
 * office's seats give none, as in stage 9.
 */
export function rosterPageHoldings(
  rows: readonly HolderRow[],
  refs: ReadonlyMap<string, OfficeRefRow>,
  placeholderBodies?: ReadonlySet<string>,
): {
  readonly holdings: readonly RosterHolding[];
  readonly capacity: readonly CapacityCheck[];
  readonly zeroYields: readonly RosterZeroYield[];
  readonly counts: Record<string, number>;
} {
  const capacity: CapacityCheck[] = [];
  const counts: Record<string, number> = { roster_page_ambiguous: 0, roster_page_skipped: 0 };
  const byOffice = new Map<string, Map<string, HolderRow>>();
  const rowsByPage = new Map<string, Map<string, Map<string, HolderRow>>>();
  const attemptedByOffice = new Map<string, { checked: string; urls: Set<string> }>();
  for (const row of [...rows].sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) || byteOrder(a.name, b.name) || byteOrder(a.url, b.url),
  )) {
    const ref = refs.get(row.office_key);
    if (ref === undefined || ref.origin !== 's04-expand' || ref.jurisdiction_kind === 'state') {
      counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
      continue;
    }
    const existing = attemptedByOffice.get(row.office_key);
    if (!existing) {
      attemptedByOffice.set(row.office_key, {
        checked: row.checked_at,
        urls: new Set([row.url]),
      });
    } else {
      if (row.checked_at > existing.checked) existing.checked = row.checked_at;
      existing.urls.add(row.url);
    }
    if (row.evidence_kind === 'scanned' || looksPersonal(row.name)) {
      counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
      continue;
    }
    const key = holderNameKey(null, null, row.name);
    if (key === null) continue;
    const names = byOffice.get(row.office_key) ?? new Map<string, HolderRow>();
    if (!names.has(key)) names.set(key, row);
    byOffice.set(row.office_key, names);
    const officePages = rowsByPage.get(row.office_key) ?? new Map<string, Map<string, HolderRow>>();
    const pageRows = officePages.get(row.url) ?? new Map<string, HolderRow>();
    if (!pageRows.has(key)) pageRows.set(key, row);
    officePages.set(row.url, pageRows);
    rowsByPage.set(row.office_key, officePages);
  }
  const holdings: RosterHolding[] = [];
  const placedOffices = new Set<string>();
  for (const [officeKey, names] of byOffice) {
    const ref = refs.get(officeKey);
    if (!ref) continue;
    let chosenRows: ReadonlyMap<string, HolderRow> = names;
    if (names.size > ref.seats) {
      capacity.push(capacityCheck(ref, names));
      const officePages = rowsByPage.get(officeKey);
      const placeholderEligible =
        placeholderBodies?.has(officeKey) === true &&
        ref.seats === 1 &&
        (ref.body_size ?? null) === null &&
        PLACEHOLDER_PAGE_OFFICE_TYPES.has(ref.office_type_id);
      let selected: ReadonlyMap<string, HolderRow> | null = null;
      if (placeholderEligible && officePages !== undefined && officePages.size > 0) {
        if (
          names.size <= PLACEHOLDER_BODY_MAX_SEATS &&
          (officePages.size === 1 ||
            [...officePages.values()].every((pageMap) => pageMap.size === names.size))
        ) {
          selected = names;
        } else if (officePages.size > 1) {
          // When one primary roster page holds a full board and a secondary notice page mentions a
          // stray name, seat the unique richest roster page rather than dropping the whole board.
          const ranked = [...officePages.values()].sort((a, b) => b.size - a.size);
          const best = ranked[0];
          const second = ranked[1];
          if (
            best !== undefined &&
            second !== undefined &&
            best.size >= 2 &&
            best.size <= PLACEHOLDER_BODY_MAX_SEATS &&
            best.size > second.size
          ) {
            selected = best;
          }
        }
      }
      if (selected === null) {
        counts['roster_page_ambiguous'] = (counts['roster_page_ambiguous'] ?? 0) + names.size;
        continue;
      }
      chosenRows = selected;
    }
    placedOffices.add(officeKey);
    for (const row of chosenRows.values()) {
      const parts = parseName(row.name.trim().replace(/\s+/g, ' '), 'auto');
      const termEnd = row.term_end === undefined ? null : termEndDate(row.term_end);
      holdings.push({
        kind: 'roster_page',
        officeKey,
        name: row.name.trim().replace(/\s+/g, ' '),
        first: parts.first,
        middle: parts.middle,
        last: parts.last,
        suffix: parts.suffix,
        seatLabel: row.seat_label ?? null,
        since: null,
        termEnd,
        proof: medium(row.url, row.quote, row.checked_at),
        sinceProof: null,
        termEndProof:
          termEnd === null
            ? null
            : medium(row.url, row.term_end_quote ?? row.quote, row.checked_at),
        website: null,
      });
    }
  }
  const zeroYields: RosterZeroYield[] = [];
  for (const [office, entry] of [...attemptedByOffice.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    if (placedOffices.has(office)) continue;
    zeroYields.push({
      office,
      method: 'roster-page',
      checked: entry.checked,
      cost: Math.max(1, entry.urls.size),
    });
    counts['roster_page_zero_yield'] = (counts['roster_page_zero_yield'] ?? 0) + 1;
  }
  return { holdings, counts, capacity, zeroYields };
}

/** A results-derived current holder's name on an office, as a second source (PIPE-confidence). */
export type DerivedHolder = {
  readonly officeKey: string;
  readonly nameKey: string;
  readonly sourceUrl: string;
};

export type RosterMergeInput = {
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly holdings: readonly RosterHolding[];
  /** Seats by office slug; an office not listed takes one. */
  readonly seats: ReadonlyMap<string, number>;
  /**
   * Unsized placeholder governing bodies (`placeholder: true`, `seats === 1`, `body_size === null`,
   * multi-member governing-body type). One single official source (a directory, special-district
   * register, official body page, or grounded roster page) may place multiple sitting members onto
   * such a placeholder (up to `PLACEHOLDER_BODY_MAX_SEATS`). When both a directory/register and a
   * page report on the same unsized placeholder, the directory wins.
   */
  readonly placeholderBodies?: ReadonlySet<string>;
  /**
   * Subset of `placeholderBodies` eligible for web-page (`body_page` / `roster_page`) multi-member
   * seating (general-purpose and school boards only; never special districts). Defaults to
   * `placeholderBodies` when omitted.
   */
  readonly placeholderPageBodies?: ReadonlySet<string>;
  readonly derived: readonly DerivedHolder[];
  readonly vacancies?: readonly VacancyRow[];
};

export type RosterMergeOutput = {
  readonly attempts: readonly Attempt[];
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly listed: readonly ListedHolderRow[];
  readonly partyConflicts?: readonly ConflictRow[];
  readonly counts: Readonly<Record<string, number>>;
};

/** The proof with no contact value in its quote or address, or null when none can be kept. */
function contactFreeProof(proof: FieldMetaRow, name: string): FieldMetaRow | null {
  if (proof.source_url !== null && looksPersonal(proof.source_url)) return null;
  if (proof.quote === null || !looksPersonal(proof.quote)) return proof;
  const quote = contactFreeQuote(proof.quote, name);
  return quote === null ? null : { ...proof, quote };
}

/**
 * A holding with no contact value in any string it gives the people and officeholders files
 * (D-084): a name that holds one refuses the holding; a seat label or member page that does is left
 * out; a quote keeps only its part before the first contact value, and when that part no longer
 * names the holder the person's proof refuses the holding and a date's proof drops the date.
 */
export function withoutContactData(holding: RosterHolding): RosterHolding | null {
  const names = [holding.name, holding.first, holding.middle, holding.last, holding.suffix];
  if (names.some((value) => value !== null && looksPersonal(value))) return null;
  const proof = contactFreeProof(holding.proof, holding.name);
  if (proof === null) return null;
  // The person citation also carries the exact ballot statement. Field metadata
  // does not admit a separate key for this flag. Never keep a trimmed citation.
  if (
    holding.seatUpNext !== undefined &&
    (proof !== holding.proof || !proof.quote || !proof.source_url)
  )
    return null;
  const sinceProof =
    holding.sinceProof === null ? null : contactFreeProof(holding.sinceProof, holding.name);
  const termEndProof =
    holding.termEndProof === null ? null : contactFreeProof(holding.termEndProof, holding.name);
  const rawTermEndedProof = holding.termEndedProof ?? null;
  const termEndedProof =
    rawTermEndedProof === null ? null : contactFreeProof(rawTermEndedProof, holding.name);
  const seatLabel =
    holding.seatLabel !== null && looksPersonal(holding.seatLabel) ? null : holding.seatLabel;
  const website =
    holding.website !== null && looksPersonal(holding.website) ? null : holding.website;
  if (
    proof === holding.proof &&
    sinceProof === holding.sinceProof &&
    termEndProof === holding.termEndProof &&
    termEndedProof === rawTermEndedProof &&
    seatLabel === holding.seatLabel &&
    website === holding.website
  ) {
    return holding;
  }
  return {
    ...holding,
    seatLabel,
    since: holding.sinceProof !== null && sinceProof === null ? null : holding.since,
    termEnd: holding.termEndProof !== null && termEndProof === null ? null : holding.termEnd,
    ...(holding.termEndedOn !== undefined
      ? {
          termEndedOn:
            rawTermEndedProof !== null && termEndedProof === null ? null : holding.termEndedOn,
          termEndedProof,
        }
      : {}),
    proof,
    sinceProof,
    termEndProof,
    website,
  };
}

/**
 * Merges roster holdings onto a state's local offices: a roster holding matching a current holder
 * of the same office with the same name key confirms it (raising to high from a second distinct
 * source when there is no capacity clash) and fills unknown seat/term/website fields; an unmatched
 * holding creates a new medium holder. When two or more independent lists clash over a sized board
 * (`|union| > seats`), the corroborated intersection (names present in >=2 independent lists) is
 * kept first, and remaining slots up to `seats` are filled from the single winning list ranked by
 * newer evidence date, then higher source authority, then fuller coverage up to `seats`, without
 * exceeding `seats` or raising confidence on the clash. Single overfull lists and conflicting
 * unsized placeholder bodies still reject their new rows (`over_seats`).
 */
/**
 * Resolves single-seat clashes between the Texas County Treasurers' Association directory
 * (`tx-ctat-treasurers`) and the Texas Secretary of State county officers directory
 * (`tx-sos-sheriffs-treasurers`) before `mergeRosterHolders`, so two differing names on the
 * same treasurer seat do not cancel each other out and leave the county blank.
 *
 * When both directories agree on the normalized person name, both holdings are kept so the
 * merge corroborates the holder. When they disagree, an agreeing third source breaks the tie;
 * otherwise a fresh read beats a carried read, and the dedicated treasurers' association list
 * wins over the slower-updating Secretary of State directory.
 */
export function resolveTexasCountyTreasurerHoldings<
  T extends Pick<
    RosterHolding,
    'kind' | 'directory' | 'officeKey' | 'first' | 'last' | 'name' | 'carried'
  >,
>(holdings: readonly T[]): { readonly holdings: readonly T[]; readonly resolved: number } {
  const ctatByOffice = new Map<string, T[]>();
  const sosByOffice = new Map<string, T[]>();
  const otherKeysByOffice = new Map<string, Set<string>>();

  for (const holding of holdings) {
    if (holding.kind === 'directory' && holding.directory === TX_CTAT_TREASURERS.key) {
      const list = ctatByOffice.get(holding.officeKey) ?? [];
      list.push(holding);
      ctatByOffice.set(holding.officeKey, list);
    } else if (holding.kind === 'directory' && holding.directory === TX_SOS_COUNTY_OFFICERS.key) {
      const list = sosByOffice.get(holding.officeKey) ?? [];
      list.push(holding);
      sosByOffice.set(holding.officeKey, list);
    } else {
      const key = holderNameKey(holding.first, holding.last, holding.name);
      if (key !== null) {
        const keys = otherKeysByOffice.get(holding.officeKey) ?? new Set<string>();
        keys.add(key);
        otherKeysByOffice.set(holding.officeKey, keys);
      }
    }
  }

  const dropped = new Set<T>();
  let resolved = 0;
  for (const [officeKey, ctatList] of ctatByOffice) {
    const sosList = sosByOffice.get(officeKey);
    if (!sosList || ctatList.length !== 1 || sosList.length !== 1) continue;
    const ctat = ctatList[0];
    const sos = sosList[0];
    if (!ctat || !sos) continue;
    const ctatKey = holderNameKey(ctat.first, ctat.last, ctat.name);
    const sosKey = holderNameKey(sos.first, sos.last, sos.name);
    if (ctatKey === null || sosKey === null || ctatKey === sosKey) continue;

    const others = otherKeysByOffice.get(officeKey);
    const ctatCorroborated = others?.has(ctatKey) === true;
    const sosCorroborated = others?.has(sosKey) === true;
    const ctatCarried = ctat.carried === true;
    const sosCarried = sos.carried === true;

    let preferSos = false;
    if (sosCorroborated && !ctatCorroborated) {
      preferSos = true;
    } else if (ctatCorroborated && !sosCorroborated) {
      preferSos = false;
    } else if (ctatCarried && !sosCarried) {
      preferSos = true;
    }

    dropped.add(preferSos ? ctat : sos);
    resolved += 1;
  }

  if (dropped.size === 0) {
    return { holdings, resolved: 0 };
  }
  return {
    holdings: holdings.filter((holding) => !dropped.has(holding)),
    resolved,
  };
}

export function mergeRosterHolders(input: RosterMergeInput): RosterMergeOutput {
  const counts: Record<string, number> = {
    roster_new: 0,
    roster_confirmed: 0,
    roster_high: 0,
    roster_over_seats: 0,
    derived_confirmed: 0,
    roster_personal: 0,
    roster_contact_trimmed: 0,
  };
  const bump = (name: string, by = 1): void => {
    counts[name] = (counts[name] ?? 0) + by;
  };
  const people = new Map(input.people.map((person) => [person.source_key, person]));
  const rows = new Map(input.officeholders.map((row) => [row.source_key, row]));
  const keyOf = (personKey: string): string | null => {
    const person = people.get(personKey);
    return person === undefined
      ? null
      : holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
  };
  // A statewide register can contain thousands of positions. Index only current
  // keys, and resolve the row on use so later confirmations see updated evidence.
  const current = new Map<string, Set<string>>();
  const index = (office: string, key: string): void => {
    const keys = current.get(office) ?? new Set<string>();
    keys.add(key);
    current.set(office, keys);
  };
  for (const row of rows.values()) if (row.until === null) index(row.office_key, row.source_key);
  const currentOn = (office: string): BOfficeholder[] => {
    const result: BOfficeholder[] = [];
    for (const key of current.get(office) ?? []) {
      const row = rows.get(key);
      if (row && row.office_key === office && row.until === null) result.push(row);
    }
    return result;
  };
  const added = new Map<
    string,
    Map<
      string,
      {
        readonly kind: RosterKind;
        readonly directory?: string;
        readonly sourceUrl?: string;
      }
    >
  >();
  const listed: ListedHolderRow[] = [];
  const partyConflicts: ConflictRow[] = [];

  type ListMember = {
    readonly sourceKey: string;
    readonly nameKey: string;
    readonly proof: FieldMetaRow | undefined;
  };
  type OfficeList = {
    readonly listKey: string;
    authority: number;
    maxDate: string;
    readonly members: Map<string, ListMember>;
  };
  const authorityOfKind = (kind: RosterKind): number => {
    switch (kind) {
      case 'directory':
        return 4;
      case 'body_page':
        return 3;
      case 'special_district':
        return 2;
      case 'roster_page':
        return 1;
    }
  };
  const authorityOfPrior = (sourceUrl: string | null): number => {
    const host = hostName(sourceUrl)?.toLowerCase() ?? '';
    if (host === '' || host.endsWith('wikidata.org') || host.endsWith('wikipedia.org')) return 0;
    return 2;
  };
  const listKeyOfHolding = (holding: RosterHolding): string => {
    if (holding.kind === 'directory') {
      return `directory:${holding.directory ?? hostName(holding.proof.source_url) ?? holding.proof.source_url ?? 'unknown'}`;
    }
    return `site:${hostName(holding.proof.source_url) ?? holding.proof.source_url ?? holding.kind}`;
  };
  const listKeyOfPrior = (row: BOfficeholder): string => {
    const url = row.field_meta['person']?.source_url ?? null;
    return `site:${hostName(url) ?? row.source_key}`;
  };
  const officeLists = new Map<string, Map<string, OfficeList>>();
  const recordListMember = (
    office: string,
    listKey: string,
    authority: number,
    member: ListMember,
  ): void => {
    let byList = officeLists.get(office);
    if (byList === undefined) {
      byList = new Map<string, OfficeList>();
      officeLists.set(office, byList);
    }
    let list = byList.get(listKey);
    const checked = member.proof?.checked_at ?? '';
    if (list === undefined) {
      list = { listKey, authority, maxDate: checked, members: new Map() };
      byList.set(listKey, list);
    } else {
      if (authority > list.authority) list.authority = authority;
      if (checked > list.maxDate) list.maxDate = checked;
    }
    if (!list.members.has(member.nameKey)) {
      list.members.set(member.nameKey, member);
    }
  };
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const nk = keyOf(row.person_key);
    if (nk === null) continue;
    recordListMember(
      row.office_key,
      listKeyOfPrior(row),
      authorityOfPrior(row.field_meta['person']?.source_url ?? null),
      { sourceKey: row.source_key, nameKey: nk, proof: row.field_meta['person'] },
    );
  }

  // Track confidence upgrades during the holdings pass so any office that clashes never keeps
  // a raised confidence level.
  const preConfirmMeta = new Map<string, FieldMetaRow>();
  const preConfirmHighBumped = new Set<string>();
  const presidingKindByRow = new Map<string, 'mayor' | 'vice_mayor' | 'council_president'>();
  const VICE_MAYOR_RE = /\b(?:vice|deputy)[-\s]+mayor\b/iu;
  const MAYOR_PRO_TEM_RE = /\bmayor\s+pro[-\s]?tem(?:pore)?\b/iu;
  const COUNCIL_PRESIDENT_RE =
    /\b(?:council\s+president|president\s+of\s+(?:the\s+)?(?:(?:city|town|village|metro(?:politan)?)\s+)?council)\b/iu;
  const MAYOR_AND_COUNCIL_RE =
    /\bmayor\s*(?:&|and)\s*(?:(?:city|town|village|borough|municipal)\s+)?(?:council|board|alder|commission)/iu;
  const presidingOfficerKind = (
    holding: RosterHolding,
  ): 'mayor' | 'vice_mayor' | 'council_president' | null => {
    if (holding.placedAsMayorFallback === true) return 'mayor';
    const fields = [holding.role ?? '', holding.officeTitle ?? ''];
    for (const field of fields) {
      const text = field.trim();
      if (text === '') continue;
      if (
        /\bmayor\b/iu.test(text) &&
        !VICE_MAYOR_RE.test(text) &&
        !MAYOR_PRO_TEM_RE.test(text) &&
        !MAYOR_AND_COUNCIL_RE.test(text)
      ) {
        return 'mayor';
      }
    }
    for (const field of fields) {
      const text = field.trim();
      if (text !== '' && VICE_MAYOR_RE.test(text)) {
        return 'vice_mayor';
      }
    }
    for (const field of fields) {
      const text = field.trim();
      if (text !== '' && COUNCIL_PRESIDENT_RE.test(text)) {
        return 'council_president';
      }
    }
    return null;
  };
  const notePresidingKind = (sourceKey: string, holding: RosterHolding): void => {
    const kind = presidingOfficerKind(holding);
    if (kind === null) return;
    if (kind === 'mayor' || !presidingKindByRow.has(sourceKey)) {
      presidingKindByRow.set(sourceKey, kind);
    }
  };

  const confirm = (
    sourceKey: string,
    url: string,
    holding: RosterHolding | null,
    allowRaiseConfidence = true,
  ): void => {
    const row = rows.get(sourceKey);
    if (row === undefined) return;
    const meta: Record<string, FieldMetaRow> = { ...row.field_meta };
    const own = meta['person'];
    if (
      allowRaiseConfidence &&
      own !== undefined &&
      own.source_url !== url &&
      own.confidence !== 'high' &&
      !sameOfficerSite(own.source_url, url)
    ) {
      if (!preConfirmMeta.has(sourceKey)) {
        preConfirmMeta.set(sourceKey, own);
        preConfirmHighBumped.add(sourceKey);
      }
      meta['person'] = { ...own, confidence: 'high', second_source_url: url };
      bump('roster_high');
    }
    let next: BOfficeholder = { ...row, field_meta: meta };
    if (holding !== null) {
      // When an official body/roster page read after a held member's term end still names that
      // member, or a newer holding carries a later explicit term end, clear the ended mark before
      // over-seat resolution so a re-elected member is not dropped. Undated directories are
      // excluded so stale directory re-reads after turnover cannot clear an ended mark.
      const heldEndedOn = next.term_ended_on ?? null;
      if (
        heldEndedOn !== null &&
        (holding.termEndedOn ?? null) === null &&
        ((!holding.carried &&
          (holding.kind === 'body_page' || holding.kind === 'roster_page') &&
          (holding.termEnd === null || holding.termEnd > heldEndedOn) &&
          holding.proof.checked_at.slice(0, 10) > heldEndedOn) ||
          (holding.termEnd !== null && holding.termEnd > heldEndedOn))
      ) {
        const restMeta = { ...next.field_meta };
        delete restMeta['term_ended_on'];
        const cleared: BOfficeholder = { ...next, field_meta: restMeta };
        delete cleared.term_ended_on;
        next = cleared;
        const newEnd = fullDate(holding.termEnd);
        if (
          newEnd !== null &&
          holding.termEndProof !== null &&
          (next.term_end === null || newEnd > next.term_end)
        ) {
          next = {
            ...next,
            term_end: newEnd,
            field_meta: { ...next.field_meta, term_end: holding.termEndProof },
          };
        }
      }
      if (next.seat_label === null && holding.seatLabel !== null) {
        next = { ...next, seat_label: holding.seatLabel };
      }
      const safeSince = fullDate(holding.since);
      if (
        safeSince !== null &&
        holding.sinceProof !== null &&
        (next.since === null || safeSince > next.since)
      ) {
        next = {
          ...next,
          since: safeSince,
          field_meta: { ...next.field_meta, since: holding.sinceProof },
        };
      }
      const safeTermEnd = fullDate(holding.termEnd);
      if (next.term_end === null && safeTermEnd !== null && holding.termEndProof !== null) {
        next = {
          ...next,
          term_end: safeTermEnd,
          field_meta: { ...next.field_meta, term_end: holding.termEndProof },
        };
      }
      const person = people.get(row.person_key);
      if (person !== undefined) {
        let updatedPerson = person;
        if (updatedPerson.website === null && holding.website !== null) {
          updatedPerson = { ...updatedPerson, website: holding.website };
        }
        if (holding.rosterParty !== undefined) {
          if (updatedPerson.party === null) {
            updatedPerson = {
              ...updatedPerson,
              party: holding.rosterParty,
              field_meta: { ...updatedPerson.field_meta, party: holding.proof },
            };
            bump('roster_party_filled');
          } else if (updatedPerson.party === holding.rosterParty) {
            const existingMeta = updatedPerson.field_meta?.party;
            if (
              existingMeta !== undefined &&
              holding.proof.source_url !== null &&
              existingMeta.source_url !== holding.proof.source_url &&
              !sameOfficerSite(existingMeta.source_url, holding.proof.source_url) &&
              existingMeta.second_source_url === undefined
            ) {
              updatedPerson = {
                ...updatedPerson,
                field_meta: {
                  ...updatedPerson.field_meta,
                  party: {
                    ...existingMeta,
                    ...(allowRaiseConfidence ? { confidence: 'high' as const } : {}),
                    second_source_url: holding.proof.source_url,
                  },
                },
              };
              bump('roster_party_confirmed');
            }
          } else {
            const existingMeta = updatedPerson.field_meta?.party;
            const otherEntry = {
              value: holding.rosterParty,
              source_url: holding.proof.source_url,
              quote: holding.proof.quote,
              checked_at: holding.proof.checked_at,
            };
            const existingConflicts = existingMeta?.conflict ?? [];
            const alreadyRecorded = existingConflicts.some(
              (c) => c.value === otherEntry.value && c.source_url === otherEntry.source_url,
            );
            if (!alreadyRecorded) {
              const nextPartyMeta: FieldMetaRow = existingMeta
                ? { ...existingMeta, conflict: [...existingConflicts, otherEntry] }
                : {
                    source_url: own?.source_url ?? null,
                    quote: own?.quote ?? null,
                    confidence: 'medium',
                    checked_at: own?.checked_at ?? holding.proof.checked_at,
                    conflict: [otherEntry],
                  };
              updatedPerson = {
                ...updatedPerson,
                field_meta: { ...updatedPerson.field_meta, party: nextPartyMeta },
              };
              const parsedConflict = ConflictRowSchema.safeParse({
                table: 'people' as const,
                row_key: updatedPerson.source_key,
                field: 'party',
                chosen: {
                  value: updatedPerson.party,
                  source_url: nextPartyMeta.source_url,
                  checked_at: nextPartyMeta.checked_at,
                },
                others: [otherEntry],
              });
              if (parsedConflict.success) partyConflicts.push(parsedConflict.data);
              bump('roster_party_conflict');
            }
          }
        }
        if (updatedPerson !== person) {
          people.set(updatedPerson.source_key, updatedPerson);
        }
      }
    }
    rows.set(sourceKey, next);
  };

  // An interrupted directory must not crowd out current evidence, fill a reported vacancy,
  // upgrade a newer source or win a new collection credit. For multi-seat boards, supersede
  // carried holders per seat/vacancy instead of wiping the entire board.
  const normSeat = (label: string | null | undefined): string | null => {
    const trimmed = label?.trim().toLowerCase() ?? '';
    return trimmed === '' ? null : trimmed;
  };
  const priorOccupied = new Set(
    input.officeholders.filter((r) => r.until === null).map((r) => r.office_key),
  );
  const occupied = new Set(priorOccupied);
  const nonCarriedSeatsByOffice = new Map<string, Set<string>>();
  const noteNonCarriedSeat = (officeKey: string, label: string | null | undefined): void => {
    const seat = normSeat(label);
    if (seat === null) return;
    const set = nonCarriedSeatsByOffice.get(officeKey) ?? new Set<string>();
    set.add(seat);
    nonCarriedSeatsByOffice.set(officeKey, set);
  };
  for (const row of input.officeholders) {
    if (row.until === null) noteNonCarriedSeat(row.office_key, row.seat_label);
  }
  for (const row of input.holdings) {
    if (!row.carried) {
      occupied.add(row.officeKey);
      noteNonCarriedSeat(row.officeKey, row.seatLabel);
    }
  }
  const labeledVacanciesByOffice = new Map<string, Set<string>>();
  const unlabeledVacanciesByOffice = new Map<string, number>();
  for (const row of input.vacancies ?? []) {
    occupied.add(row.office_key);
    const seat = normSeat(row.seat_label);
    if (seat !== null) {
      const set = labeledVacanciesByOffice.get(row.office_key) ?? new Set<string>();
      set.add(seat);
      labeledVacanciesByOffice.set(row.office_key, set);
    } else {
      unlabeledVacanciesByOffice.set(
        row.office_key,
        (unlabeledVacanciesByOffice.get(row.office_key) ?? 0) + 1,
      );
    }
  }
  // When both a directory (or special-district register) and an official/extracted page report on
  // an unsized placeholder board, the directory wins so page mismatches never empty the board.
  const directoryCoveredPlaceholders = new Set<string>();
  if (input.placeholderBodies !== undefined && input.placeholderBodies.size > 0) {
    for (const found of input.holdings) {
      if (found.kind !== 'directory' && found.kind !== 'special_district') continue;
      if (
        !input.placeholderBodies.has(found.officeKey) ||
        (input.seats.get(found.officeKey) ?? 1) !== 1 ||
        priorOccupied.has(found.officeKey)
      ) {
        continue;
      }
      if (found.carried && occupied.has(found.officeKey)) continue;
      const clean = withoutContactData(found);
      if (clean === null) continue;
      if (holderNameKey(clean.first, clean.last, clean.name) !== null) {
        directoryCoveredPlaceholders.add(found.officeKey);
      }
    }
  }
  const pageSourcesByOffice = new Map<string, Map<string, Set<string>>>();
  const deferredPageHoldings: { readonly holding: RosterHolding; readonly key: string }[] = [];
  const retained = new Set<string>();
  // Process current holdings before carried ones so multi-seat boards allocate fresh seats first
  // and fill remaining non-vacant seats from carried rows without exceeding capacity.
  const orderedHoldings = [
    ...input.holdings.filter((h) => !h.carried),
    ...input.holdings.filter((h) => h.carried),
  ];
  for (const found of orderedHoldings) {
    if (found.carried) {
      const officeSeats = input.seats.get(found.officeKey) ?? 1;
      if (officeSeats <= 1) {
        if (occupied.has(found.officeKey)) {
          bump('roster_retained_superseded');
          continue;
        }
      } else {
        const seat = normSeat(found.seatLabel);
        const labeledVacancies = labeledVacanciesByOffice.get(found.officeKey);
        const unlabeledVacancies = unlabeledVacanciesByOffice.get(found.officeKey) ?? 0;
        const nonCarriedSeats = nonCarriedSeatsByOffice.get(found.officeKey);
        if (
          seat !== null &&
          (labeledVacancies?.has(seat) === true || nonCarriedSeats?.has(seat) === true)
        ) {
          bump('roster_retained_superseded');
          continue;
        }
        const cleanedKey = holderNameKey(found.first, found.last, found.name);
        if (
          cleanedKey !== null &&
          currentOn(found.officeKey).some((row) => keyOf(row.person_key) === cleanedKey)
        ) {
          bump('roster_retained_superseded');
          continue;
        }
        const maxNamedSeats = Math.max(
          0,
          officeSeats - (labeledVacancies?.size ?? 0) - unlabeledVacancies,
        );
        if (currentOn(found.officeKey).length >= maxNamedSeats) {
          bump('roster_retained_superseded');
          continue;
        }
      }
    }
    const holding = withoutContactData(found);
    if (holding === null) {
      bump('roster_personal');
      continue;
    }
    if (holding !== found) bump('roster_contact_trimmed');
    const key = holderNameKey(holding.first, holding.last, holding.name);
    if (key === null) continue;
    const listKey = listKeyOfHolding(holding);
    const listAuthority = authorityOfKind(holding.kind);
    if (
      (holding.kind === 'body_page' || holding.kind === 'roster_page') &&
      directoryCoveredPlaceholders.has(holding.officeKey)
    ) {
      deferredPageHoldings.push({ holding, key });
      continue;
    }
    if (
      (holding.kind === 'body_page' || holding.kind === 'roster_page') &&
      holding.proof.source_url !== null
    ) {
      const sourceBucket = `${holding.kind}:${holding.proof.source_url}`;
      const bySource = pageSourcesByOffice.get(holding.officeKey) ?? new Map<string, Set<string>>();
      const set = bySource.get(sourceBucket) ?? new Set<string>();
      set.add(key);
      bySource.set(sourceBucket, set);
      pageSourcesByOffice.set(holding.officeKey, bySource);
    }
    const same = currentOn(holding.officeKey).filter((row) => keyOf(row.person_key) === key);
    if (same.length > 0) {
      for (const row of same) {
        confirm(row.source_key, holding.proof.source_url ?? '', holding);
        notePresidingKind(row.source_key, holding);
        recordListMember(holding.officeKey, listKey, listAuthority, {
          sourceKey: row.source_key,
          nameKey: key,
          proof: holding.proof,
        });
      }
      bump('roster_confirmed');
      continue;
    }
    const personKey = rosterPersonKey(holding.officeKey, key);
    if (!people.has(personKey)) {
      people.set(
        personKey,
        BPersonSchema.parse({
          source_key: personKey,
          slug: personSlug(holding.name, personKey),
          name: holding.name,
          first_name: holding.first,
          middle_name: holding.middle,
          last_name: holding.last,
          suffix: holding.suffix,
          party: holding.rosterParty ?? null,
          ...(holding.rosterParty ? { field_meta: { party: holding.proof } } : {}),
          photo: null,
          website: holding.website,
          roster_only: false,
          origin: { created_by: 'bundle', key: personKey, datasets: ['crawl'] },
        }),
      );
    }
    const safeSince = fullDate(holding.since);
    const safeTermEnd = fullDate(holding.termEnd);
    const safeTermEndedOn = fullDate(holding.termEndedOn);
    const meta: Record<string, FieldMetaRow> = { person: holding.proof };
    if (safeSince !== null && holding.sinceProof !== null) meta['since'] = holding.sinceProof;
    if (safeTermEnd !== null && holding.termEndProof !== null) {
      meta['term_end'] = holding.termEndProof;
    }
    const termEndedProof = holding.termEndedProof ?? null;
    if (safeTermEndedOn !== null && termEndedProof !== null && termEndedProof.source_url !== null) {
      meta['term_ended_on'] = termEndedProof;
    }
    const sourceKey = `${holding.officeKey}|${personKey}|${safeSince ?? ''}`;
    rows.set(
      sourceKey,
      BOfficeholderSchema.parse({
        source_key: sourceKey,
        office_key: holding.officeKey,
        person_key: personKey,
        seat_label: holding.seatLabel,
        since: safeSince,
        until: null,
        term_end: safeTermEnd,
        ...(meta['term_ended_on'] !== undefined && safeTermEndedOn !== null
          ? { term_ended_on: safeTermEndedOn }
          : {}),
        seat_up_next: holding.seatUpNext ?? null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: meta,
      }),
    );
    index(holding.officeKey, sourceKey);
    notePresidingKind(sourceKey, holding);
    recordListMember(holding.officeKey, listKey, listAuthority, {
      sourceKey,
      nameKey: key,
      proof: holding.proof,
    });
    if (holding.carried) retained.add(sourceKey);
    const kinds =
      added.get(holding.officeKey) ??
      new Map<
        string,
        {
          readonly kind: RosterKind;
          readonly directory?: string;
          readonly sourceUrl?: string;
        }
      >();
    kinds.set(sourceKey, {
      kind: holding.kind,
      ...(holding.directory === undefined ? {} : { directory: holding.directory }),
      ...(holding.proof.source_url === null ? {} : { sourceUrl: holding.proof.source_url }),
    });
    added.set(holding.officeKey, kinds);
    bump('roster_new');
  }

  // Only new candidates enter this map. Confirmations never get separate credit.
  // Record the capacity decision before removing any overfull office's rejected holders.
  const pagePlaceholderSet = input.placeholderPageBodies ?? input.placeholderBodies;
  const attempts: Attempt[] = [];
  const resolvedClashOffices = new Set<string>();
  const compareLists = (a: OfficeList, b: OfficeList): number =>
    b.maxDate.localeCompare(a.maxDate) ||
    b.authority - a.authority ||
    b.members.size - a.members.size;
  for (const [office, keys] of added) {
    const seats = input.seats.get(office) ?? 1;
    const currentRows = currentOn(office);
    const totalCurrent = currentRows.length;
    const isPlaceholderBody = input.placeholderBodies?.has(office) === true && seats === 1;
    let rejected = totalCurrent > seats;
    let keepOnlyNameKeys: Set<string> | null = null;
    if (rejected && !isPlaceholderBody) {
      // Remove held past-term-end members only when non-held names fill all seats or carry the
      // same seat label as a held member. Otherwise keep the held board members (with their
      // ended mark) up to capacity and let the seat limit reject excess unlabeled additions.
      const nonHeldRows = currentRows.filter((row) => (row.term_ended_on ?? null) === null);
      const heldRows = currentRows.filter((row) => (row.term_ended_on ?? null) !== null);
      if (heldRows.length > 0 && nonHeldRows.length > 0 && nonHeldRows.length <= seats) {
        let dropHeld: BOfficeholder[] = [];
        if (nonHeldRows.length === seats) {
          dropHeld = heldRows;
        } else {
          const nonHeldSeats = new Set(
            nonHeldRows
              .map((row) => normSeat(row.seat_label))
              .filter((seat): seat is string => seat !== null),
          );
          if (nonHeldSeats.size > 0) {
            dropHeld = heldRows.filter((row) => {
              const seat = normSeat(row.seat_label);
              return seat !== null && nonHeldSeats.has(seat);
            });
          }
        }
        const dropHeldKeys = new Set(dropHeld.map((row) => row.source_key));
        for (const heldRow of dropHeld) {
          rows.delete(heldRow.source_key);
          current.get(office)?.delete(heldRow.source_key);
          bump('roster_held_superseded');
          keys.delete(heldRow.source_key);
        }
        const remainingHeld = heldRows.filter((row) => !dropHeldKeys.has(row.source_key));
        if (nonHeldRows.length + remainingHeld.length <= seats) {
          rejected = false;
          keepOnlyNameKeys = new Set(
            [...nonHeldRows, ...remainingHeld]
              .map((row) => keyOf(row.person_key))
              .filter((nk): nk is string => nk !== null),
          );
        } else {
          // Non-held names neither fill all seats nor match held seat labels: keep held members
          // together with any prior or same-list in-term members up to capacity so a partial new
          // list never wipes the held board, while letting excess new names hit roster_over_seats.
          const listsForOffice = [...(officeLists.get(office)?.values() ?? [])];
          const heldNameKeys = new Set(
            remainingHeld
              .map((row) => keyOf(row.person_key))
              .filter((nk): nk is string => nk !== null),
          );
          const sameListAsHeld = new Set<string>();
          for (const list of listsForOffice) {
            let hasHeld = false;
            for (const nk of list.members.keys()) {
              if (heldNameKeys.has(nk)) {
                hasHeld = true;
                break;
              }
            }
            if (hasHeld) {
              for (const nk of list.members.keys()) sameListAsHeld.add(nk);
            }
          }
          const preservedRows = [
            ...remainingHeld,
            ...nonHeldRows.filter((row) => {
              const nk = keyOf(row.person_key);
              return !keys.has(row.source_key) || (nk !== null && sameListAsHeld.has(nk));
            }),
          ];
          if (preservedRows.length > 0 && preservedRows.length <= seats) {
            rejected = false;
            keepOnlyNameKeys = new Set(
              preservedRows
                .map((row) => keyOf(row.person_key))
                .filter((nk): nk is string => nk !== null),
            );
          } else {
            for (const heldRow of remainingHeld) {
              rows.delete(heldRow.source_key);
              current.get(office)?.delete(heldRow.source_key);
              keys.delete(heldRow.source_key);
              bump('roster_held_superseded');
            }
            rejected = false;
            keepOnlyNameKeys = new Set(
              nonHeldRows
                .map((row) => keyOf(row.person_key))
                .filter((nk): nk is string => nk !== null),
            );
          }
        }
      }
    }
    if (rejected && isPlaceholderBody && totalCurrent <= PLACEHOLDER_BODY_MAX_SEATS) {
      // Unsized placeholder governing bodies have `seats: 1` solely as a schema stub. Accept a
      // multi-member roster when one official directory/register provides all new sitting members
      // with no prior holder on the office, or (for general-purpose/school boards) when one
      // official page or agreeing code+model page readers provide the roster without clashing.
      const priorCurrent = totalCurrent - keys.size;
      const kindsSeen = new Set<RosterKind>();
      const sourceKeys = new Set<string>();
      let allIdentified = true;
      for (const entry of keys.values()) {
        kindsSeen.add(entry.kind);
        const sourceId =
          entry.kind === 'directory' || entry.kind === 'special_district'
            ? entry.directory
            : entry.sourceUrl;
        if (sourceId === undefined) {
          allIdentified = false;
          break;
        }
        sourceKeys.add(sourceId);
      }
      const hasPageKind = kindsSeen.has('body_page') || kindsSeen.has('roster_page');
      const pageAllowed = !hasPageKind || pagePlaceholderSet?.has(office) === true;
      if (
        priorCurrent === 0 &&
        allIdentified &&
        pageAllowed &&
        kindsSeen.size === 1 &&
        sourceKeys.size === 1
      ) {
        rejected = false;
      } else if (
        priorCurrent === 0 &&
        allIdentified &&
        pageAllowed &&
        [...kindsSeen].every((k) => k === 'body_page' || k === 'roster_page')
      ) {
        const pageSources = pageSourcesByOffice.get(office);
        if (sourceKeys.size === 1) {
          // Both the code parser and model parser read the same official URL.
          rejected = false;
        } else if (pageSources !== undefined && pageSources.size > 1) {
          const allNames = new Set<string>();
          const nameCounts = new Map<string, number>();
          for (const set of pageSources.values()) {
            for (const nk of set) {
              allNames.add(nk);
              nameCounts.set(nk, (nameCounts.get(nk) ?? 0) + 1);
            }
          }
          const hasSuperset = [...pageSources.values()].some((set) => set.size === allNames.size);
          if (hasSuperset) {
            // One fuller official page contains every name from the partial reader (no clash).
            rejected = false;
          } else {
            const corroborated = new Set(
              [...nameCounts.entries()].filter(([, n]) => n >= 2).map(([nk]) => nk),
            );
            if (corroborated.size > 0) {
              // Partial clash: retain only the corroborated intersection so we never drop to 0.
              rejected = false;
              keepOnlyNameKeys = corroborated;
            }
          }
        }
      }
    }
    if (rejected && !isPlaceholderBody && seats === 1) {
      // Single-seat office with competing rows: when one official row carries a strictly newest
      // verified term start (`since` with field_meta proof) and every competing row either began
      // earlier or lacks a verified term start (and has no verified term end extending past the
      // winner's term), keep the newer-term holder instead of blanking both. Genuine conflicts
      // where neither row proves a newer term start fall through to the fail-closed hold below.
      const remainingRows = currentOn(office);
      const verifiedSinceOf = (row: BOfficeholder): string | null =>
        row.since !== null && row.field_meta['since'] !== undefined ? row.since : null;
      const verifiedTermEndOf = (row: BOfficeholder): string | null =>
        row.term_end !== null && row.field_meta['term_end'] !== undefined ? row.term_end : null;
      const isOfficialRow = (row: BOfficeholder): boolean =>
        keys.has(row.source_key) ||
        authorityOfPrior(row.field_meta['person']?.source_url ?? null) > 0;
      const authorityOfRow = (row: BOfficeholder): number => {
        const addedEntry = keys.get(row.source_key);
        if (addedEntry !== undefined) return authorityOfKind(addedEntry.kind);
        return authorityOfPrior(row.field_meta['person']?.source_url ?? null);
      };
      const withinHandoverWindow = (sinceDate: string, checkedDate: string): boolean => {
        if (checkedDate === '' || checkedDate <= sinceDate) return true;
        const sinceMs = Date.parse(`${sinceDate}T00:00:00.000Z`);
        const checkedMs = Date.parse(`${checkedDate}T00:00:00.000Z`);
        return Number.isFinite(sinceMs) && Number.isFinite(checkedMs)
          ? checkedMs - sinceMs <= 60 * 86_400_000
          : false;
      };
      const dated = remainingRows.filter((row) => verifiedSinceOf(row) !== null);
      if (dated.length > 0) {
        let latestSince = '';
        for (const row of dated) {
          const since = verifiedSinceOf(row);
          if (since !== null && since > latestSince) latestSince = since;
        }
        const latestWinners = dated.filter((row) => verifiedSinceOf(row) === latestSince);
        const winner = latestWinners.length === 1 ? latestWinners[0] : undefined;
        if (winner !== undefined && isOfficialRow(winner)) {
          const winnerAuthority = authorityOfRow(winner);
          const winnerTermEnd = verifiedTermEndOf(winner);
          const competing = remainingRows.filter((row) => row.source_key !== winner.source_key);
          const allSuperseded =
            competing.length > 0 &&
            competing.every((other) => {
              const otherSince = verifiedSinceOf(other);
              if (otherSince !== null) return otherSince < latestSince;
              if (authorityOfRow(other) > winnerAuthority) return false;
              const otherCheckedDate = (other.field_meta['person']?.checked_at ?? '').slice(0, 10);
              if (!withinHandoverWindow(latestSince, otherCheckedDate)) return false;
              const otherTermEnd = verifiedTermEndOf(other);
              if (otherTermEnd === null) return true;
              if (otherTermEnd < latestSince) return true;
              return winnerTermEnd !== null && otherTermEnd <= winnerTermEnd;
            });
          if (allSuperseded) {
            resolvedClashOffices.add(office);
            bump('roster_conflict_resolved');
            const originalMeta = preConfirmMeta.get(winner.source_key);
            if (originalMeta !== undefined) {
              const keptRow = rows.get(winner.source_key);
              if (keptRow !== undefined) {
                rows.set(winner.source_key, {
                  ...keptRow,
                  field_meta: { ...keptRow.field_meta, person: originalMeta },
                });
              }
              if (preConfirmHighBumped.has(winner.source_key)) {
                counts['roster_high'] = Math.max(0, (counts['roster_high'] ?? 0) - 1);
                preConfirmHighBumped.delete(winner.source_key);
              }
            }
            const conflictEntries = competing
              .map((dropped) => {
                const person = people.get(dropped.person_key);
                const proof = dropped.field_meta['person'];
                if (person === undefined || proof === undefined) return null;
                return {
                  value: person.name.slice(0, 500),
                  source_url: proof.source_url,
                  quote: proof.quote,
                  checked_at: proof.checked_at,
                };
              })
              .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
              .slice(0, 5);
            if (conflictEntries.length > 0) {
              const targetRow = rows.get(winner.source_key);
              const personMeta = targetRow?.field_meta['person'];
              if (targetRow !== undefined && personMeta !== undefined) {
                const mergedConflicts = [...(personMeta.conflict ?? []), ...conflictEntries].slice(
                  0,
                  5,
                );
                const candidate: BOfficeholder = {
                  ...targetRow,
                  field_meta: {
                    ...targetRow.field_meta,
                    person: { ...personMeta, conflict: mergedConflicts },
                  },
                };
                if (BOfficeholderSchema.safeParse(candidate).success) {
                  rows.set(winner.source_key, candidate);
                }
              }
            }
            for (const [key, { kind }] of keys) {
              const row = rows.get(key);
              if (row === undefined) continue;
              const rowRejected = key !== winner.source_key;
              const proof = row.field_meta['person'];
              if (
                !retained.has(key) &&
                proof?.source_url?.startsWith('https://') &&
                proof.checked_at
              ) {
                attempts.push({
                  office,
                  method: ATTEMPT_METHOD[kind],
                  checked: proof.checked_at,
                  digest: evidenceDigest(
                    office,
                    row.person_key,
                    proof.source_url,
                    proof.checked_at,
                  ),
                  rejected: rowRejected,
                });
              }
              if (!rowRejected) continue;
              rows.delete(key);
              current.get(office)?.delete(key);
              bump('roster_over_seats');
              const person = people.get(row.person_key);
              const url = row.field_meta['person']?.source_url;
              if (person !== undefined && url !== undefined && url !== null) {
                listed.push({
                  source: kind,
                  unit_key: null,
                  office_key: office,
                  name: person.name,
                  seat_label: row.seat_label,
                  reason: 'over_seats',
                  source_url: url,
                });
              }
            }
            for (const dropped of competing) {
              if (keys.has(dropped.source_key)) continue;
              rows.delete(dropped.source_key);
              current.get(office)?.delete(dropped.source_key);
              bump('roster_over_seats');
            }
            continue;
          }
        }
      }
    }
    if (rejected && !isPlaceholderBody && seats >= 2) {
      // Presiding-officer holdback: the lists together name `seats + 1` people, and one of them is
      // the mayor (else the only vice mayor or council president). The officer is held back unless a
      // list of exactly `seats` names counts the officer as a member; then the two-list rule decides.
      const liveRows = currentOn(office);
      const lists = [...(officeLists.get(office)?.values() ?? [])];
      if (liveRows.length === seats + 1) {
        const ofKind = (mayor: boolean): BOfficeholder[] =>
          liveRows.filter((row) => {
            const kind = presidingKindByRow.get(row.source_key);
            return kind !== undefined && (kind === 'mayor') === mayor;
          });
        const mayors = ofKind(true);
        const candidates = mayors.length > 0 ? mayors : ofKind(false);
        const extra = candidates.length === 1 ? candidates[0] : undefined;
        const extraName = extra === undefined ? null : keyOf(extra.person_key);
        const namedByListOf = (size: number): boolean =>
          extraName !== null &&
          lists.some((list) => list.members.size === size && list.members.has(extraName));
        // That rule has no answer when two lists agree on more names than there are seats.
        const agreed = liveRows.filter((row) => {
          const nk = keyOf(row.person_key);
          return nk !== null && lists.filter((list) => list.members.has(nk)).length >= 2;
        }).length;
        if (
          extra !== undefined &&
          extraName !== null &&
          (!namedByListOf(seats) || agreed > seats)
        ) {
          rejected = false;
          keepOnlyNameKeys = new Set(
            liveRows
              .filter((row) => row.source_key !== extra.source_key)
              .map((row) => keyOf(row.person_key))
              .filter((nk): nk is string => nk !== null),
          );
          if (!keys.has(extra.source_key)) {
            rows.delete(extra.source_key);
            current.get(office)?.delete(extra.source_key);
            bump('roster_over_seats');
          }
        }
      }
    }
    if (rejected && !isPlaceholderBody && seats >= 2) {
      // Two-list conflict resolution on a sized multi-seat board: keep the corroborated intersection
      // (holders present in >=2 independent lists) first, then fill remaining slots up to `seats`
      // from the single winning list ranked by newer evidence date, higher source authority, then
      // fuller coverage up to `seats`. Never exceed `seats` and never raise confidence on a clash.
      const lists = [...(officeLists.get(office)?.values() ?? [])];
      if (lists.length >= 2) {
        const listCounts = new Map<string, number>();
        for (const list of lists) {
          for (const nk of list.members.keys()) {
            listCounts.set(nk, (listCounts.get(nk) ?? 0) + 1);
          }
        }
        const intersection = new Set<string>();
        for (const [nk, count] of listCounts) {
          if (count >= 2) intersection.add(nk);
        }
        if (intersection.size <= seats) {
          const remaining = seats - intersection.size;
          let winner: OfficeList | null = null;
          if (remaining > 0) {
            const candidates = lists.filter((list) => {
              if (list.members.size > seats) return false;
              let extras = 0;
              for (const nk of list.members.keys()) {
                if (!intersection.has(nk)) extras += 1;
              }
              return extras > 0 && extras <= remaining;
            });
            candidates.sort(compareLists);
            if (
              candidates.length === 1 ||
              (candidates.length >= 2 &&
                candidates[0] !== undefined &&
                candidates[1] !== undefined &&
                compareLists(candidates[0], candidates[1]) < 0)
            ) {
              winner = candidates[0] ?? null;
            }
          }
          const keptNames = new Set<string>(intersection);
          if (winner !== null) {
            for (const nk of winner.members.keys()) {
              keptNames.add(nk);
            }
          }
          if (keptNames.size > 0 && keptNames.size <= seats) {
            resolvedClashOffices.add(office);
            bump('roster_conflict_resolved');
            const keptKeys = new Set<string>();
            const disputedKeptKeys: string[] = [];
            const droppedRows: BOfficeholder[] = [];
            for (const row of currentRows) {
              const nk = keyOf(row.person_key);
              if (nk !== null && keptNames.has(nk)) {
                keptKeys.add(row.source_key);
                if (!intersection.has(nk)) disputedKeptKeys.push(row.source_key);
              } else {
                droppedRows.push(row);
              }
            }
            // Revert any confidence upgrade that happened before the clash was detected.
            for (const keptKey of keptKeys) {
              const originalMeta = preConfirmMeta.get(keptKey);
              if (originalMeta !== undefined) {
                const keptRow = rows.get(keptKey);
                if (keptRow !== undefined) {
                  rows.set(keptKey, {
                    ...keptRow,
                    field_meta: { ...keptRow.field_meta, person: originalMeta },
                  });
                }
                if (preConfirmHighBumped.has(keptKey)) {
                  counts['roster_high'] = Math.max(0, (counts['roster_high'] ?? 0) - 1);
                  preConfirmHighBumped.delete(keptKey);
                }
              }
            }
            // Record the superseded holder(s) as structured field conflicts on the disputed seat(s).
            const conflictEntries = droppedRows
              .map((dropped) => {
                const person = people.get(dropped.person_key);
                const proof = dropped.field_meta['person'];
                if (person === undefined || proof === undefined) return null;
                return {
                  value: person.name.slice(0, 500),
                  source_url: proof.source_url,
                  quote: proof.quote,
                  checked_at: proof.checked_at,
                };
              })
              .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
              .slice(0, 5);
            if (conflictEntries.length > 0) {
              const targetKeys =
                disputedKeptKeys.length > 0 ? disputedKeptKeys : [...keptKeys].slice(0, 1);
              for (const targetKey of targetKeys) {
                const targetRow = rows.get(targetKey);
                const personMeta = targetRow?.field_meta['person'];
                if (targetRow === undefined || personMeta === undefined) continue;
                const mergedConflicts = [...(personMeta.conflict ?? []), ...conflictEntries].slice(
                  0,
                  5,
                );
                const candidate: BOfficeholder = {
                  ...targetRow,
                  field_meta: {
                    ...targetRow.field_meta,
                    person: { ...personMeta, conflict: mergedConflicts },
                  },
                };
                if (BOfficeholderSchema.safeParse(candidate).success) {
                  rows.set(targetKey, candidate);
                }
              }
            }
            // Emit attempts for all newly added rows and remove dropped rows (new or prior).
            for (const [key, { kind }] of keys) {
              const row = rows.get(key);
              if (row === undefined) continue;
              const rowRejected = !keptKeys.has(key);
              const proof = row.field_meta['person'];
              if (
                !retained.has(key) &&
                proof?.source_url?.startsWith('https://') &&
                proof.checked_at
              ) {
                attempts.push({
                  office,
                  method: ATTEMPT_METHOD[kind],
                  checked: proof.checked_at,
                  digest: evidenceDigest(
                    office,
                    row.person_key,
                    proof.source_url,
                    proof.checked_at,
                  ),
                  rejected: rowRejected,
                });
              }
              if (!rowRejected) continue;
              rows.delete(key);
              current.get(office)?.delete(key);
              bump('roster_over_seats');
              const person = people.get(row.person_key);
              const url = row.field_meta['person']?.source_url;
              if (person !== undefined && url !== undefined && url !== null) {
                listed.push({
                  source: kind,
                  unit_key: null,
                  office_key: office,
                  name: person.name,
                  seat_label: row.seat_label,
                  reason: 'over_seats',
                  source_url: url,
                });
              }
            }
            for (const dropped of droppedRows) {
              if (keys.has(dropped.source_key)) continue;
              rows.delete(dropped.source_key);
              current.get(office)?.delete(dropped.source_key);
              bump('roster_over_seats');
            }
            continue;
          }
        }
      }
    }
    for (const [key, { kind }] of keys) {
      const row = rows.get(key);
      if (row === undefined) continue;
      const rowNameKey = keyOf(row.person_key);
      const rowRejected =
        rejected ||
        (keepOnlyNameKeys !== null && (rowNameKey === null || !keepOnlyNameKeys.has(rowNameKey)));
      const proof = row.field_meta['person'];
      if (!retained.has(key) && proof?.source_url?.startsWith('https://') && proof.checked_at) {
        attempts.push({
          office,
          method: ATTEMPT_METHOD[kind],
          checked: proof.checked_at,
          digest: evidenceDigest(office, row.person_key, proof.source_url, proof.checked_at),
          rejected: rowRejected,
        });
      }
      if (!rowRejected) continue;
      rows.delete(key);
      current.get(office)?.delete(key);
      bump('roster_over_seats');
      const person = people.get(row.person_key);
      const url = row.field_meta['person']?.source_url;
      if (person !== undefined && url !== undefined && url !== null) {
        listed.push({
          source: kind,
          unit_key: null,
          office_key: office,
          name: person.name,
          seat_label: row.seat_label,
          reason: 'over_seats',
          source_url: url,
        });
      }
    }
  }

  // Official/extracted pages on a directory-covered unsized placeholder confirm matching seated
  // holders but never displace or empty the directory's roster.
  for (const { holding, key } of deferredPageHoldings) {
    const same = currentOn(holding.officeKey).filter((row) => keyOf(row.person_key) === key);
    if (same.length > 0) {
      for (const row of same) confirm(row.source_key, holding.proof.source_url ?? '', holding);
      bump('roster_confirmed');
    } else {
      bump('roster_placeholder_directory_superseded');
    }
  }

  // Results-derived holders confirm a holder of the same name on the office; they never place one.
  for (const derived of input.derived) {
    const allowRaise = !resolvedClashOffices.has(derived.officeKey);
    for (const row of currentOn(derived.officeKey)) {
      if (keyOf(row.person_key) === derived.nameKey) {
        confirm(row.source_key, derived.sourceUrl, null, allowRaise);
        bump('derived_confirmed');
      }
    }
  }

  const officeholders = [...rows.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const used = new Set(officeholders.map((row) => row.person_key));
  return {
    people: [...people.values()]
      .filter((person) => used.has(person.source_key))
      .sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders,
    attempts,
    listed,
    partyConflicts,
    counts,
  };
}

/** The aliases of a person: the name as written and `first last`. */
function personAliases(person: BPerson): BPersonAlias[] {
  const out = new Map<string, BPersonAlias>();
  const first = person.first_name ?? null;
  const last = person.last_name ?? null;
  for (const value of [person.name, first !== null && last !== null ? `${first} ${last}` : null]) {
    const alias = value?.replace(/\s+/g, ' ').trim();
    if (alias === undefined || alias === '') continue;
    const sourceKey = `${person.source_key}|${alias}`;
    if (!out.has(sourceKey)) {
      out.set(
        sourceKey,
        BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
      );
    }
  }
  return [...out.values()];
}

/** The facts a hydrated charter states on its unit's offices: the columns it fills (statute evidence). */
export function charterFacts(
  records: readonly CharterRecord[],
  units: readonly CharterUnit[],
  offices: readonly BOffice[],
): { readonly facts: readonly Fact[]; readonly counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const bump = (name: string): void => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  const facts: Fact[] = [];
  for (const record of records) {
    if (record.status !== 'hydrated') continue;
    const match = matchCharterUnit(record, units);
    if (match.kind !== 'matched') {
      bump(`charter_${match.reason}`);
      continue;
    }
    bump('charter_matched');
    for (const office of offices.filter((row) => row.jurisdiction_key === match.unitKey)) {
      const patch = charterOfficePatch(office, record);
      if (patch.action === 'none') continue;
      bump(`charter_${patch.action}`);
      for (const [column, value] of Object.entries(patch.set)) {
        // The seat count and the placeholder mark stay with stage 4, which expands the seats.
        if (column === 'seats' || column === 'placeholder') {
          bump('charter_seats_left_to_expand');
          continue;
        }
        const meta = patch.field_meta[column];
        if (meta === undefined || meta.source_url === null || meta.quote === null) continue;
        facts.push(
          FactSchema.parse({
            table: 'offices',
            key: office.source_key,
            field: column,
            value,
            evidence: {
              kind: 'statute',
              value,
              source_url: meta.source_url,
              quote: meta.quote,
              rule_citation: meta.rule_citation ?? null,
              checked_at: meta.checked_at,
            },
            origin: 's09-local',
          }),
        );
        bump(`charter_fact_${column}`);
      }
    }
  }
  return { facts, counts };
}

/** A pension trustee office's `electorate` from its system's annual report (R-037), as facts. */
export function electorateFacts(
  rows: readonly CoopElectionRow[],
  pensions: readonly PensionEntry[],
  refs: readonly OfficeRefRow[],
  state: string,
): { readonly facts: readonly Fact[]; readonly counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const facts: Fact[] = [];
  for (const entry of pensions) {
    const system = PENSION_SYSTEMS.find(
      (candidate) => candidate.state === state && candidate.entries.includes(entry.key),
    );
    const targetKey =
      system === undefined ? `pension:${state}:${entry.key}` : `pension:${state}:${system.key}`;
    const row = rows.find((candidate) => candidate.target_key === targetKey);
    if (row === undefined) continue;
    const result = pensionElectorate(entry, row);
    if (result.kind === 'none') {
      counts[`electorate_${result.reason}`] = (counts[`electorate_${result.reason}`] ?? 0) + 1;
      continue;
    }
    for (const ref of refs) {
      if (ref.template_key !== entry.key || ref.jurisdiction_key !== `state:${state}`) continue;
      const meta = result.meta;
      facts.push(
        FactSchema.parse({
          table: 'offices',
          key: ref.slug,
          field: 'electorate',
          value: result.electorate,
          evidence: {
            kind: 'page',
            value: result.electorate,
            source_url: meta.source_url,
            quote: meta.quote,
            rule_citation: null,
            checked_at: meta.checked_at,
          },
          origin: 's09-local',
        }),
      );
      counts['electorate'] = (counts['electorate'] ?? 0) + 1;
    }
  }
  return { facts, counts };
}

// The state's roster run.

type RosterInputs = {
  readonly vacancies: readonly VacancyRow[];
  readonly refs: readonly OfficeRefRow[];
  readonly officeRows: readonly BOffice[];
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly previousHolderNames?: ReadonlyMap<string, string>;
};

type RosterOutputs = {
  readonly capacity: readonly CapacityCheck[];
  readonly attempts: readonly Attempt[];
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly facts: readonly Fact[];
  readonly listed: readonly ListedHolderRow[];
  readonly partyConflicts?: readonly ConflictRow[];
  readonly elections: readonly CoopElectionRow[];
  readonly counts: Readonly<Record<string, number>>;
  readonly checks: StageResult['checks'];
  /** The register ids read, each with the day its stored read was made (PIPE-freshness evidence). */
  readonly datasets: StageResult['datasets'];
};

/** The register ids of the roster sources a stage 9b output records as read. */
export const ROSTER_SOURCE_IDS = {
  courtListener: 'courtlistener',
  aoc: 'aoc-rosters',
  spdpid: 'tx-spdpid',
  dola: 'co-dola-local-governments',
  charters: 'corpus-law-charters',
  coops: 'coop-elections',
  pensions: 'pension-board-reports',
} as const;

/** A stored read of `source`, read again first when it is due (and the run may write it). */
async function refreshed<T>(
  ctx: RunContext,
  state: string,
  source: RosterSource,
  schema: z.ZodType<T>,
  due: (stored: RosterRead<T> | null) => boolean | Promise<boolean>,
  read: (stored: RosterRead<T> | null) => Promise<T | null>,
  dryRun: boolean,
): Promise<{
  readonly read: RosterRead<T> | null;
  readonly fresh: boolean;
  readonly previous: RosterRead<T> | null;
}> {
  const stored = await readRosterState(ctx, state, source, schema);
  if (!(await due(stored))) return { read: stored, fresh: false, previous: stored };
  const payload = await read(stored);
  if (payload === null) return { read: stored, fresh: false, previous: stored };
  const next: RosterRead<T> = {
    state,
    source,
    read_on: ctx.today,
    read_at: ctx.now.toISOString(),
    payload,
  };
  if (!dryRun) await writeRosterState(ctx, next, schema);
  return { read: next, fresh: true, previous: stored };
}

type CharterReader = Pick<LocalRosterDeps, 'charters' | 'refreshDays'>;

async function refreshCharterState(
  ctx: RunContext,
  state: string,
  deps: CharterReader,
  dryRun: boolean,
  report: (pass: CharterPassResult) => void,
) {
  return refreshed(
    ctx,
    state,
    'charters',
    z.array(CharterRecordSchema),
    (stored) => rosterDue(stored?.read_on ?? null, ctx.today, deps.refreshDays),
    async (stored) => {
      const pass = await deps.charters(ctx, state, stored?.payload ?? []);
      report(pass);
      // A keyless replay or refused request is not a weekly refresh. Preserve
      // the original date so the next keyed run can retry the missed read.
      if ((pass.stopped !== null || pass.counts.skipped_failed > 0) && pass.counts.read === 0)
        return null;
      return [...recordsOfState(pass.records, state)];
    },
    dryRun,
  );
}

// Only this pass owns a shared monthly ledger in the daily workflow. A state
// refresh never writes its office output here. The following keyless matrix
// reads the stored charter files through the same code as a regular local run.
export async function refreshLocalCharters(
  ctx: RunContext,
  states: readonly string[],
  dryRun: boolean,
  deps: CharterReader = LOCAL_ROSTERS,
) {
  const totals = { states: 0, refreshed: 0, calls: 0, read: 0, skipped: 0, failed: 0 };
  const gate = { stopped: false };
  for (const state of new Set(states)) {
    if (gate.stopped) break;
    totals.states++;
    try {
      const result = await refreshCharterState(ctx, state, deps, dryRun, (pass) => {
        totals.calls += pass.counts.calls;
        totals.read += pass.counts.read;
        totals.skipped += pass.counts.skipped_failed;
        // A state-specific call budget must not strand other eligible states.
        if (pass.stopped && pass.stopped !== 'budget') {
          gate.stopped = true;
          ctx.log.info('charters.stopped', { state, reason: pass.stopped });
        }
      });
      if (result.fresh) totals.refreshed++;
    } catch {
      // A possibly incomplete quota write must not be followed by another request.
      totals.failed++;
      ctx.log.warn('charters.refresh_failed', { state });
      break;
    }
  }
  ctx.log.info('charters.summary', totals);
  return totals;
}

function outcomeOf(read: DirectoryRead): string {
  return read.kind === 'ok' ? (read.refused.length > 0 ? 'ok_partly_refused' : 'ok') : read.kind;
}

/** The pension entries of a state's template (its statewide entries; PensionEntry). */
function pensionEntries(template: TemplateOutput | null, state: string): PensionEntry[] {
  return (template?.template.statewide ?? []).map((entry) => ({
    state,
    key: entry.key,
    title: entry.title,
    rosterUrl: entry.roster_url,
  }));
}

// Party jurisdictions live in S04. Select them using the actual inventory instead of
// another state allowlist that can miss newly activated county readers. Preserve
// duplicates so ambiguous references are still refused by the placement checks.
export async function directoryParties(
  ctx: RunContext,
  state: string,
  refs: readonly OfficeRefRow[],
): Promise<readonly BJurisdiction[]> {
  if (!refs.some((ref) => ref.jurisdiction_kind === 'party')) return [];
  return (await rowsOf(ctx, 's04-expand', state, 'jurisdictions', BJurisdictionSchema)).filter(
    (unit) => unit.state === state && unit.kind === 'party',
  );
}

/**
 * The roster sources of one state on its offices (PIPE-known-bodies step 3, B4): judges, special
 * districts, state directories, the governing bodies' pages and stage 6's roster pages merged with
 * the Legistar and Wikidata holders; the facts the directories, body pages, charters and pension
 * reports state; and the candidate sites for body discovery.
 */
async function runRosters(
  ctx: RunContext,
  deps: LocalRosterDeps,
  state: string,
  input: RosterInputs,
  dryRun: boolean,
): Promise<RosterOutputs> {
  const counts: Record<string, number> = {};
  const add = (prefix: string, from: Readonly<Record<string, number>>): void => {
    for (const [name, value] of Object.entries(from)) {
      const key = `${prefix}${name}`;
      counts[key] = (counts[key] ?? 0) + value;
    }
  };
  const checks: StageResult['checks'][number][] = [];
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const record = (id: string, read: { read_on: string }, sourceUrl: string, edition?: string) => {
    datasets[id] = {
      edition: edition ?? read.read_on,
      downloaded_on: read.read_on,
      source_url: sourceUrl,
    };
  };
  const days = deps.refreshDays;
  const weekly = <T>(stored: RosterRead<T> | null) =>
    rosterDue(stored?.read_on ?? null, ctx.today, days);
  const units = (await rowsOf(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)).filter(
    (unit) => unit.state === state,
  );
  const inventory = partyInventory(input.officeRows);
  if (Object.values(inventory).some((n) => n > 0)) add('party_', inventory);
  let manhattan: RosterRead<ManhattanRead> | null = null;
  if (state === 'NY' && inventory.placeholder > 0 && ctx.today >= '2026-12-20') {
    const stored = await refreshed(
      ctx,
      state,
      'nyc_ed_2026',
      NycDistrictInventorySchema,
      (previous) =>
        previous === null || (previous.payload.kind === 'unavailable' && weekly(previous)),
      () => readNycDistrictInventory(ctx),
      dryRun,
    );
    if (stored.read) {
      add('party_nyc_', nycDistrictCounts(stored.read.payload, input.officeRows));
      if (stored.read.payload.kind === 'ok') {
        record('ny-nyc-ed-november-2026', stored.read, NYC_BOE_ED, stored.read.payload.election);
        record('ny-nyc-dcp-ed-2026', stored.read, NYC_DCP_ED, stored.read.payload.map_revision);
        const map = stored.read.payload;
        if (
          ctx.today >= MANHATTAN.checkedAt.slice(0, 10) &&
          ctx.today < MANHATTAN.reviewBy &&
          input.officeRows.some(
            (o) =>
              o.jurisdiction_key === 'party:NY:36061:democratic' &&
              !o.placeholder &&
              cityEd(o.district_key),
          )
        ) {
          const current = await refreshed(
            ctx,
            state,
            'ny_manhattan_democrats',
            ManhattanReadSchema,
            (previous) =>
              previous === null ||
              (previous.payload.kind === 'ok' && rosterDue(previous.read_on, ctx.today, 7)) ||
              (previous.payload.kind === 'unavailable' &&
                rosterDue(previous.read_on, ctx.today, 1)),
            () => readManhattanMembers(ctx, map),
            dryRun,
          );
          manhattan = current.read;
        }
      }
    }
  }
  const parties = await directoryParties(ctx, state, input.refs);
  const duplicateKeys = new Set<string>();
  const titles = new Map<string, BOffice>();
  for (const row of input.officeRows) {
    if (titles.has(row.source_key)) duplicateKeys.add(row.source_key);
    titles.set(row.source_key, row);
  }
  const refBySlug = new Map<string, OfficeRefRow>();
  for (const ref of input.refs) {
    if (refBySlug.has(ref.slug)) duplicateKeys.add(ref.slug);
    else refBySlug.set(ref.slug, ref);
  }
  const txStateManagedUnits = new Set(
    units
      .filter(
        (u) =>
          u.kind === 'school_district' &&
          isTxStateManagedSchoolDistrict({ state: u.state, unitName: u.name }),
      )
      .map((u) => u.source_key),
  );
  const schoolUnits = new Map<string, BJurisdiction | undefined>();
  for (const u of units)
    if (u.kind === 'school_district')
      schoolUnits.set(u.source_key, schoolUnits.has(u.source_key) ? undefined : u);
  const bodyOffices: BodyOffice[] = [...refBySlug.values()].map((ref) => {
    const row = titles.get(ref.slug);
    const title = row?.title ?? null;
    const districtBoard = !duplicateKeys.has(ref.slug)
      ? metropolitanDistrict(state, ref, row)
      : undefined;
    const rawLabel = seatLabelOf(title) ?? officeLabel(title, ref.district_key);
    const seatLabel = officeSeatLabel(title, ref.district_key);
    return {
      ...(districtBoard ? { districtBoard } : {}),
      ...(!duplicateKeys.has(ref.slug) &&
      schoolBoardOffice(state, ref, row, schoolUnits.get(ref.jurisdiction_key))
        ? { schoolBoard: true as const }
        : {}),
      slug: ref.slug,
      jurisdictionKey: ref.jurisdiction_key,
      officeTypeId: ref.office_type_id,
      seats: ref.seats,
      label: seatLabel ?? rawLabel ?? namedSeatLabel(title, ref.office_type_id),
      ...(rawLabel !== null && seatLabel === null
        ? { jurisdictionDistrictLabel: true as const }
        : {}),
    };
  });
  const seats = new Map(bodyOffices.map((office) => [office.slug, office.seats]));
  const placeholderBodies = new Set<string>();
  const placeholderPageBodies = new Set<string>();
  for (const office of bodyOffices) {
    const row = titles.get(office.slug);
    const ref = refBySlug.get(office.slug);
    if (
      !duplicateKeys.has(office.slug) &&
      isUnsizedBody(row) &&
      row !== undefined &&
      row.seats === 1 &&
      row.body_size === null &&
      office.seats === 1 &&
      (ref?.body_size ?? null) === null &&
      (PLACEHOLDER_BODY_OFFICE_TYPES.has(office.officeTypeId) ||
        (PLACEHOLDER_PARTY_OFFICE_TYPES.has(office.officeTypeId) &&
          !row.district_key.startsWith('tiger:vtd:')))
    ) {
      placeholderBodies.add(office.slug);
      if (PLACEHOLDER_PAGE_OFFICE_TYPES.has(office.officeTypeId)) {
        placeholderPageBodies.add(office.slug);
      }
    }
  }
  const holdings: RosterHolding[] = [];
  if (manhattan) {
    if (manhattan.payload.kind === 'ok') {
      const placed = manhattanSeats({
        stored: manhattan,
        units: parties,
        refs: input.refs,
        records: titles,
        duplicates: duplicateKeys,
        today: ctx.today,
        now: ctx.now,
      });
      add('manhattan_committee_', {
        listed: manhattan.payload.members.length,
        vacancies: manhattan.payload.vacancies,
        withheld: manhattan.payload.withheld,
        placed: placed.length,
      });
      appendAll(holdings, placed);
      record('ny-manhattan-democratic-committee', manhattan, MANHATTAN.published);
    } else add('manhattan_committee_', { [manhattan.payload.kind]: 1 });
  }
  if (state === 'WA' && inventory.precinct_vtd > 0) {
    add('party_schedule_', await waSchedule(ctx.bucket, ctx.now, input.officeRows, parties));
    const report = await savedSpokane(ctx);
    if (report) {
      const saved = spokaneSeats({
        report,
        refs: input.refs,
        records: titles,
        duplicates: duplicateKeys,
        units: parties,
        today: ctx.today,
        now: ctx.now,
      });
      add('spokane_pco_', { read: report.rows.length, placed: saved.length });
      appendAll(holdings, saved);
      record(spokane.key, { read_on: report.captured_at.slice(0, 10) }, spokane.url, '2026');
    }
  }
  if (state === 'KS') {
    const report = await savedKsConservation(ctx);
    if (report) {
      const saved = ksConservationSeats({
        report,
        refs: input.refs,
        records: titles,
        duplicates: duplicateKeys,
        units,
        today: ctx.today,
        now: ctx.now,
      });
      add('ks_conservation_', { read: report.rows.length, placed: saved.length });
      appendAll(holdings, saved);
      record(
        ksConservation.key,
        { read_on: report.captured_at.slice(0, 10) },
        ksConservation.url,
        report.captured_at.slice(0, 4),
      );
    }
  }
  const facts: Fact[] = [];
  const linkAttempts: Attempt[] = [];
  const rosterZeroYields: RosterZeroYield[] = [];
  const listed: ListedHolderRow[] = [];
  let people = [...input.people];
  let officeholders = [...input.officeholders];

  // Judges: CourtListener and the court directories, placed by court and seat.
  const judges = await refreshed(
    ctx,
    state,
    'judges',
    StoredJudgesSchema,
    weekly,
    async () => deps.judges(ctx, state),
    dryRun,
  );
  if (judges.read !== null) {
    const judicial = bodyOffices
      .filter((office) => JUDGE_TYPES.has(office.officeTypeId))
      .map((office) => ({
        slug: office.slug,
        officeTypeId: office.officeTypeId,
        title: titles.get(office.slug)?.title ?? '',
        label: office.label,
        seats: office.seats,
      }));
    const placed = placeJudges(judges.read.payload.entries, new Map([[state, judicial]]));
    add('judges_', placed.counts);
    for (const skip of placed.skipped) {
      listed.push({
        source: 'judge',
        unit_key: null,
        office_key: null,
        name: skip.judge.name,
        seat_label: skip.judge.seatLabel,
        reason: skip.reason,
        source_url: skip.judge.sourceUrl,
      });
    }
    const rows = judgeHolderRows(placed.placed, judges.read.read_at);
    const known = new Set(officeholders.map((row) => row.source_key));
    officeholders = [
      ...officeholders,
      ...rows.officeholders.filter((row) => !known.has(row.source_key)),
    ];
    const knownPeople = new Set(people.map((person) => person.source_key));
    people = [...people, ...rows.people.filter((person) => !knownPeople.has(person.source_key))];
    if (judges.read.payload.edition !== null) {
      record(
        ROSTER_SOURCE_IDS.courtListener,
        judges.read,
        `${COURTLISTENER_BULK_ORIGIN}/`,
        judges.read.payload.edition,
      );
    }
    if ((judges.read.payload.counts['aoc_read'] ?? 0) > 0) {
      record(ROSTER_SOURCE_IDS.aoc, judges.read, 'https://supreme.courts.ca.gov/');
    }
    checks.push({
      name: 'judges',
      passed: true,
      detail: `edition=${judges.read.payload.edition ?? 'none'} read_on=${judges.read.read_on} placed=${String(placed.counts['placed'] ?? 0)}`,
    });
  }

  // Keep the authority on district class distinct from the people in the
  // Comptroller attachment. Expansion needs both dated inputs.
  const water = deps.texasWater;
  let txWaterTargets: TxTceqWaterDistrictTarget[] = [];
  if (state === 'TX' && water) {
    const check = await refreshed(
      ctx,
      state,
      'tx_water',
      TexasWaterSchema,
      weekly,
      () => water(ctx),
      dryRun,
    );
    if (check.read) {
      record(TX_WATER_SOURCE, check.read, TX_WATER_PAGE);
      add('tx_water_', { districts: check.read.payload.length, refreshed: Number(check.fresh) });
      txWaterTargets = check.read.payload
        .filter((row) => row.activity_status === 'Active')
        .map((row) => ({
          districtNumber: row.district_number,
          districtName: row.distict_name,
          county: row.county ?? null,
        }));
    }
    if (!check.fresh && weekly(check.read)) ctx.log.warn('local.tx_water_unverified', { state });
  }
  // Special districts (Texas and Colorado).
  const districts = await refreshed(
    ctx,
    state,
    'special_districts',
    StoredDistrictsSchema,
    weekly,
    async () => deps.specialDistricts(ctx, state),
    dryRun,
  );
  const candidates: Record<string, SiteCandidates[string]> = {};
  if (districts.read !== null) {
    const sdUnits = units
      .filter((unit) => unit.kind === 'special_district')
      .map((unit) => ({ key: unit.source_key, name: unit.name, countyGeoid: countyOf(unit) }));
    const sdKeys = new Set(sdUnits.map((unit) => unit.key));
    const sdOffices: SdOffice[] = [];
    for (const office of bodyOffices) {
      if (!sdKeys.has(office.jurisdictionKey)) continue;
      const ref = refBySlug.get(office.slug);
      const row = titles.get(office.slug);
      const consistent =
        !duplicateKeys.has(office.slug) &&
        ref?.jurisdiction_kind === 'special_district' &&
        row?.slug === office.slug &&
        row.jurisdiction_key === office.jurisdictionKey &&
        row.district_key === ref.district_key &&
        row.office_type_id === office.officeTypeId &&
        row.seats === office.seats;
      sdOffices.push({
        ...office,
        countyGeoid: ref?.county_geoid ?? null,
        inventory: !consistent ? 'conflict' : row.placeholder ? 'placeholder' : 'modeled',
      });
    }
    const linked = linkSdHolders({
      districts: districts.read.payload.districts,
      holders: districts.read.payload.holders,
      units: sdUnits,
      offices: sdOffices,
      today: ctx.today,
    });
    add('sd_', linked.counts);
    for (const source of new Set(districts.read.payload.districts.map((row) => row.source))) {
      const url =
        districts.read.payload.districts.find((row) => row.source === source)?.source_url ?? null;
      if (url !== null) {
        record(
          source === 'tx-spdpid' ? ROSTER_SOURCE_IDS.spdpid : ROSTER_SOURCE_IDS.dola,
          districts.read,
          url,
        );
      }
    }
    appendAll(holdings, districtHoldings(linked.links, districts.read.read_at));
    for (const miss of linked.unmatched) {
      if (miss.holderName === null) continue;
      listed.push({
        source: 'special_district',
        unit_key: linked.districtUnits.get(`${miss.source}:${miss.districtId}`) ?? null,
        office_key: miss.officeSlug,
        name: miss.holderName,
        seat_label: miss.seat && looksPersonal(miss.seat) ? null : miss.seat,
        reason: miss.reason,
        source_url: miss.sourceUrl,
      });
    }
    for (const candidate of sdSiteCandidates(
      districts.read.payload.districts,
      linked.districtUnits,
    )) {
      if (candidate.unitKey === null || !/^census:\d{6}$/.test(candidate.unitKey)) continue;
      const list = candidates[candidate.unitKey] ?? [];
      if (!list.some((row) => row.url === candidate.site) && list.length < 8) {
        list.push({ url: candidate.site, found_via: 'state_directory' });
      }
      candidates[candidate.unitKey] = list;
    }
  }

  // The state directories and the registers' rosters. A new reviewed owner
  // save can reopen the Missouri reader without refreshing other sources.
  const rotation = (stored: RosterRead<StoredDirectories> | null) => {
    const outcomes = stored?.payload.outcomes,
      attempted = stored?.payload.attempted_at,
      last = stored?.read_at;
    if (state === 'IA') {
      const cities = leagueRotation(ctx.today, outcomes, state, attempted, last);
      const councils = weeklyRotation(
        extensionDays,
        extensionDay(ctx.today),
        ctx.today,
        outcomes,
        attempted,
        last,
      );
      return {
        missing: cities.missing || councils.missing,
        skip: [...cities.skip, ...councils.skip],
      };
    }
    if (state === 'SC') return leagueRotation(ctx.today, outcomes, state, attempted, last);
    if (state === 'KY')
      return weeklyRotation(
        conservationGroups,
        conservationDay(ctx.today),
        ctx.today,
        outcomes,
        attempted,
        last,
      );
    if (state === 'MI') return mtaRotation(ctx.today, outcomes, attempted, last);
    if (state === 'TX') return txTaxRotation(ctx.today, outcomes, attempted, last);
    return { missing: false, skip: [] };
  };
  const profileGroups =
    state === 'KY'
      ? conservationGroups
      : state === 'MI'
        ? mtaDays
        : state === 'IA'
          ? [...leagueDays, ...extensionDays]
          : state === 'SC'
            ? mascDays
            : state === 'TX'
              ? txTaxDays
              : [];
  let manualAvailable = false;
  const idleTx = new Set<string>();
  if (state === 'TX') {
    for (const s of txChairs) {
      if (
        !txChairPeriod(ctx.today) ||
        !input.refs.some(
          (r) =>
            r.county_geoid === s.fips &&
            r.ramp === 'precinct' &&
            r.party === s.party.toLowerCase() &&
            r.district_key.startsWith('precinct:TX:'),
        )
      )
        idleTx.add(s.key);
    }
    for (const s of TX_COUNTY_PARTY_CONFIGS) {
      if (
        !txCountyPartyPeriod(ctx.today) ||
        !input.refs.some(
          (r) =>
            r.county_geoid === s.fips &&
            r.ramp === 'precinct' &&
            r.party === s.party &&
            r.district_key.startsWith('precinct:TX:'),
        )
      )
        idleTx.add(s.key);
    }
    for (const s of TX_PARTY_BATCH3_CONFIGS) {
      if (
        !txCountyPartyPeriod(ctx.today) ||
        !input.refs.some(
          (r) =>
            r.county_geoid === s.fips &&
            r.ramp === 'precinct' &&
            r.party === s.party &&
            r.district_key.startsWith('precinct:TX:'),
        )
      )
        idleTx.add(s.key);
    }
    for (const s of TX_PARTY_BATCH4_CONFIGS) {
      if (
        !txBatch4Period(ctx.today) ||
        (s.usesTx26Map &&
          !input.refs.some(
            (r) =>
              r.county_geoid === s.fips &&
              r.ramp === 'precinct' &&
              r.party === s.party &&
              r.district_key.startsWith('precinct:TX:'),
          ))
      )
        idleTx.add(s.key);
    }
  }
  const idleWa = state === 'WA' ? waInactiveReports(input.refs) : new Set<string>();
  const txWaterDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'TX' || txWaterTargets.length === 0 || deps.txWaterReports === undefined) {
      return false;
    }
    const status = stored?.payload.outcomes[TX_TCEQ_WATER_REPORTS.key];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[TX_TCEQ_WATER_REPORTS.key] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const directories = await refreshed(
    ctx,
    state,
    'directories',
    StoredDirectoriesSchema,
    async (stored) => {
      manualAvailable =
        state === 'MO' && (await missouriManualDue(ctx, stored?.payload.outcomes[MO_MANUAL.key]));
      return (
        directorySchedule(stored, ctx.now, days, ctx.isCi).due ||
        manualAvailable ||
        (state === 'DC' &&
          inAncPeriod(ctx.today) &&
          stored?.payload.outcomes[DC_ANC.key] === undefined) ||
        (state === 'CT' &&
          ctPeriod(ctx.today) &&
          ctBooks.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'VT' &&
          justicePeriod(ctx.today) &&
          stored?.payload.outcomes[VT_JP] === undefined) ||
        (state === 'VT' &&
          vtPeriod(ctx.today) &&
          vtBooks.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'WI' &&
          wiTownPeriod(ctx.today) &&
          wiTownBooks.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'WI' &&
          wiCountyPeriod(ctx.today) &&
          stored?.payload.outcomes[WI_COUNTY_OFFICERS.key] === undefined) ||
        (state === 'WI' &&
          inWisconsinCircuitPeriod(ctx.today) &&
          stored?.payload.outcomes[WI_CIRCUIT_CLERKS.key] === undefined) ||
        (state === 'MN' &&
          townshipYear(ctx.today) &&
          mnTownships.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'LA' &&
          laSources.some(
            (s) => laPeriod(s, ctx.today) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'KS' &&
          ksPeriod(ctx.today) &&
          ksTownships.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'ND' &&
          ndPeriod(ctx.today) &&
          ndTownships.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'VA' &&
          vaSheriffPeriod(ctx.today) &&
          stored?.payload.outcomes[VA_SHERIFFS.key] === undefined) ||
        (state === 'VA' &&
          vaCircuitPeriod(ctx.today) &&
          stored?.payload.outcomes[VA_CIRCUIT.key] === undefined) ||
        (state === 'CA' &&
          caCountySources.some(
            (s) => caCountyPeriod(s, ctx.today) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'GA' &&
          gaTaxPeriod(ctx.today) &&
          stored?.payload.outcomes[GA_TAX.key] === undefined) ||
        (state === 'GA' &&
          gaCurrent(ctx.today) &&
          (stored?.payload.outcomes[GA_SHERIFFS.key] === undefined ||
            stored.payload.outcomes[GA_CLERKS.key] === undefined)) ||
        (state === 'AR' &&
          circuitPeriod(ctx.today) &&
          stored?.payload.outcomes[AR_CIRCUITS.key] === undefined) ||
        (state === 'AR' &&
          arPeriod(ctx.today) &&
          arCounties.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OK' &&
          okCurrent('County Clerk', ctx.today) &&
          okCounties.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'KY' &&
          kyCourtPeriod(ctx.today) &&
          stored?.payload.outcomes[KY_COURTS.key] === undefined) ||
        (state === 'KY' &&
          kyPeriod(ctx.today) &&
          kySources.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'NJ' &&
          sussexPeriod(ctx.today) &&
          stored?.payload.outcomes[SUSSEX_COMMITTEE.key] === undefined) ||
        (state === 'NJ' && njPeriod(ctx.today) && stored?.payload.outcomes[NJ_DCA] === undefined) ||
        [...siteDay(state, ctx.today)].some((key) => stored?.payload.outcomes[key] === undefined) ||
        (state === 'IA' &&
          iowaDirectories.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'IL' &&
          (stored?.payload.outcomes[IL_CIRCUIT_CLERKS.key] === undefined ||
            (registerPeriod(rockIsland, ctx.today) &&
              stored.payload.outcomes[rockIsland.key] === undefined) ||
            (ilTownPeriod(ctx.today) &&
              illinoisTownships.some((s) => stored.payload.outcomes[s.key] === undefined)) ||
            stored.payload.outcomes[SANGAMON_COMMITTEE.key] === undefined ||
            (mchenryPeriod(ctx.today) &&
              stored.payload.outcomes[MCHENRY_DEMOCRATIC_PCS.key] === undefined) ||
            (maconPeriod(ctx.today) &&
              stored.payload.outcomes[MACON_DEMOCRATIC_PCS.key] === undefined) ||
            (winnebagoPeriod(ctx.today) &&
              stored.payload.outcomes[WINNEBAGO_REPUBLICAN_PCS.key] === undefined) ||
            (ctx.today >= '2026-04-07' &&
              ctx.today < '2028-04-10' &&
              stored.payload.outcomes[WILL_COMMITTEE.key] === undefined) ||
            (stClairPeriod(ctx.today) &&
              stored.payload.outcomes[ST_CLAIR_DEMOCRATIC_PCS.key] === undefined) ||
            (ilBatch3Period(ctx.today) &&
              IL_PARTY_BATCH3_SOURCES.some((s) => stored.payload.outcomes[s.key] === undefined)) ||
            stored.payload.outcomes[KANE_COMMITTEE.key] === undefined)) ||
        (state === 'NY' && stored?.payload.outcomes[NYC_COUNCIL.key] === undefined) ||
        (state === 'AK' &&
          akCouncilPeriod(ctx.today) &&
          stored?.payload.outcomes[AK_COUNCILS.key] === undefined) ||
        (state === 'IN' &&
          aimPeriod(ctx.today) &&
          stored?.payload.outcomes[IN_AIM.key] === undefined) ||
        (state === 'OH' &&
          ohCourtPeriod(ctx.today) &&
          stored?.payload.outcomes[OH_COURTS.key] === undefined) ||
        (state === 'OH' &&
          (ohioCommitteeSources.some((s) => stored?.payload.outcomes[s.key] === undefined) ||
            ohioBatch4Sources.some((s) => stored?.payload.outcomes[s.key] === undefined) ||
            ohioBatch8Sources.some((s) => stored?.payload.outcomes[s.key] === undefined))) ||
        (state === 'OH' &&
          ohioBatch5Sources.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OH' &&
          ohioBatch7Sources.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OH' &&
          henryPeriod(ctx.today) &&
          stored?.payload.outcomes[HENRY_OH_COMMITTEE.key] === undefined) ||
        (state === 'OH' &&
          ohLakePeriod(ctx.today) &&
          OH_PARTY_BATCH6_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MI' &&
          miPartyBatch15Period(ctx.today) &&
          MI_PARTY_BATCH15_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'NJ' &&
          njPartyBatch15Period(ctx.today) &&
          NJ_PARTY_BATCH15_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'FL' &&
          flBrowardPeriod(ctx.today) &&
          FL_PARTY_BATCH1_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'ID' &&
          idahoReview(ctx.today) &&
          idRegisters.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'ID' &&
          twinFallsPeriod(ctx.today) &&
          stored?.payload.outcomes[TWIN_FALLS.key] === undefined) ||
        (state === 'ID' &&
          nezPercePeriod(ctx.today) &&
          stored?.payload.outcomes[NEZ_PERCE_COMMITTEE.key] === undefined) ||
        (state === 'ID' &&
          binghamPeriod(ctx.today) &&
          stored?.payload.outcomes[BINGHAM_COMMITTEE.key] === undefined) ||
        (state === 'ID' &&
          ctx.today >= '2026-05-27' &&
          ctx.today < '2028-05-27' &&
          stored?.payload.outcomes[CASSIA_COMMITTEE.key] === undefined) ||
        (state === 'ID' &&
          madisonIdPeriod(ctx.today) &&
          stored?.payload.outcomes[MADISON_ID_COMMITTEE.key] === undefined) ||
        (state === 'ID' &&
          idBatch2Period(ctx.today) &&
          ID_PARTY_BATCH2_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MD' &&
          carrollPartyPeriod(ctx.today) &&
          stored?.payload.outcomes[MD_CARROLL_PARTY.key] === undefined) ||
        (state === 'MD' &&
          mdBatch1Period(ctx.today) &&
          MD_PARTY_BATCH1_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MD' &&
          mdBatch2Period(ctx.today) &&
          stored?.payload.outcomes[MD_CALVERT_REPUBLICAN_COMMITTEE.key] === undefined) ||
        (state === 'MD' &&
          mdBatch3Period(ctx.today) &&
          MD_PARTY_BATCH3_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'NJ' &&
          njBatch2Period(ctx.today) &&
          NJ_PARTY_BATCH2_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OR' &&
          multnomahPeriod(ctx.today) &&
          stored?.payload.outcomes[MULTNOMAH_PCP.key] === undefined) ||
        (state === 'OR' &&
          marionPeriod(ctx.today) &&
          stored?.payload.outcomes[MARION_PCP.key] === undefined) ||
        (state === 'OR' &&
          lanePeriod(ctx.today) &&
          stored?.payload.outcomes[LANE_PCP.key] === undefined) ||
        (state === 'CO' &&
          coPeriod(ctx.today) &&
          (stored?.payload.outcomes[CO_COURTS.key] === undefined ||
            stored.payload.outcomes[CO_DENVER_COURTS.key] === undefined)) ||
        (state === 'WV' &&
          wvOfficeDay(ctx.today) &&
          wvOffices.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'WV' &&
          wvPeriod(ctx.today) &&
          stored?.payload.outcomes[WV_COURTS.key] === undefined) ||
        (state === 'PA' &&
          paPleasPeriod(ctx.today) &&
          stored?.payload.outcomes[PA_PLEAS.key] === undefined) ||
        (state === 'PA' &&
          alleghenyReviewActive(ctx.today, ctx.now) &&
          stored?.payload.outcomes[ALLEGHENY_COMMITTEE.key] === undefined) ||
        (state === 'PA' &&
          philadelphiaReviewActive(ctx.today, ctx.now) &&
          stored?.payload.outcomes[PHILADELPHIA_COMMITTEE.key] === undefined) ||
        (state === 'PA' &&
          paBatch2Period(ctx.today) &&
          PA_PARTY_BATCH2_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'PA' &&
          paPartyBatch16Period(ctx.today) &&
          PA_PARTY_BATCH16_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MI' &&
          miPartyBatch16Period(ctx.today) &&
          MI_PARTY_BATCH16_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'NJ' &&
          njPartyBatch16Period(ctx.today) &&
          NJ_PARTY_BATCH16_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'IL' &&
          ilPartyBatch16Period(ctx.today) &&
          IL_PARTY_BATCH16_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        EV_PARTY_BATCH19_SOURCES.some(
          (s) =>
            s.state === state &&
            evPartyBatch19Period(s.key as Parameters<typeof evPartyBatch19Period>[0], ctx.today) &&
            stored?.payload.outcomes[s.key] === undefined,
        ) ||
        KS_OR_PARTY_BATCH19_SOURCES.some(
          (s) =>
            s.state === state &&
            ksOrPartyBatch19Period(
              s.key as Parameters<typeof ksOrPartyBatch19Period>[0],
              ctx.today,
            ) &&
            stored?.payload.outcomes[s.key] === undefined,
        ) ||
        STATE_PARTY_BATCH19_SOURCES.some(
          (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
        ) ||
        (evPartyBatch20Period(state, ctx.today) &&
          EV_PARTY_BATCH20_SOURCES.some(
            (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (countyPrimaryBatch20Period(state, ctx.today) &&
          COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.some(
            (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          ((state === 'PA' &&
            paPrimaryBatch22Period(ctx.today) &&
            COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.some(
              (s) => stored?.payload.outcomes[s.key] === undefined,
            )) ||
            (state === 'OH' &&
              ohPrimaryBatch22Period(ctx.today) &&
              COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.some(
                (s) => stored?.payload.outcomes[s.key] === undefined,
              )) ||
            (westPrimaryBatch22Period(state, ctx.today) &&
              COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.some(
                (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
              )) ||
            (state === 'MO' &&
              moPrimaryBatch22Period(ctx.today) &&
              COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.some(
                (s) => stored?.payload.outcomes[s.key] === undefined,
              )))) ||
        (state === 'PA' &&
          paPartyBatch17Period(ctx.today) &&
          PA_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'WA' &&
          deps.directories === LOCAL_ROSTERS.directories &&
          waEvPcosPeriod(ctx.today) &&
          stored?.payload.outcomes[WA_EV_PCOS.key] === undefined) ||
        (state === 'RI' &&
          riEvPartyPeriod(ctx.today) &&
          stored?.payload.outcomes[RI_EV_PARTY_COMMITTEES.key] === undefined) ||
        (state === 'PA' &&
          paPartyBatch21Period(ctx.today) &&
          PA_PARTY_BATCH21_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OH' &&
          ohPartyBatch21Period(ctx.today) &&
          OH_PARTY_BATCH21_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'OR' &&
          orPartyBatch21Period(ctx.today) &&
          COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some(
            (s) => s.state === 'OR' && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'WY' &&
          wyPartyBatch21Period(ctx.today) &&
          stored?.payload.outcomes[WY_PARK_PRECINCT_COMMITTEE.key] === undefined) ||
        (state === 'IL' &&
          ilPartyBatch21Period(ctx.today) &&
          COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some(
            (s) => s.state === 'IL' && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          state === 'WV' &&
          wvSosPartyBatch23Period(ctx.today) &&
          WV_SOS_PARTY_BATCH23_SOURCES.some(
            (s) => stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          countyPrimaryBatch23Period(state, ctx.today) &&
          COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.some(
            (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          state === 'NY' &&
          evPartyBatch23Period(ctx.today) &&
          EV_PARTY_BATCH23_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          statePartyBatch23Period(ctx.today) &&
          STATE_PARTY_BATCH23_SOURCES.some(
            (s) => s.state === state && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'NJ' &&
          njPartyBatch17Period(ctx.today) &&
          NJ_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MI' &&
          miPartyBatch17Period(ctx.today) &&
          MI_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'IL' &&
          ilPartyBatch17Period(ctx.today) &&
          IL_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'CA' &&
          caPartyBatch17Period(ctx.today) &&
          CA_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'PA' &&
          paBatch3Period(ctx.today) &&
          PA_PARTY_BATCH3_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'SC' &&
          scPeriod(ctx.today) &&
          stored?.payload.outcomes[SC_DIRECTORY.key] === undefined) ||
        (state === 'SC' &&
          scDnrPeriod(ctx.today) &&
          stored?.payload.outcomes[SC_DNR.key] === undefined) ||
        (state === 'SC' && stored?.payload.outcomes[SC_DEMOCRATIC_CHAIRS.key] === undefined) ||
        (state === 'TX' && stored?.payload.outcomes[TX_DEMOCRATIC_CHAIRS.key] === undefined) ||
        (state === 'TX' &&
          txChairPeriod(ctx.today) &&
          txChairs.some(
            (s) => !idleTx.has(s.key) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'TX' &&
          txCountyPartyPeriod(ctx.today) &&
          TX_COUNTY_PARTY_CONFIGS.some(
            (s) => !idleTx.has(s.key) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'TX' &&
          txCountyPartyPeriod(ctx.today) &&
          TX_PARTY_BATCH3_CONFIGS.some(
            (s) => !idleTx.has(s.key) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'TX' &&
          txBatch4Period(ctx.today) &&
          TX_PARTY_BATCH4_CONFIGS.some(
            (s) => !idleTx.has(s.key) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'TX' &&
          txBatch5Period(ctx.today) &&
          TX_PARTY_BATCH5_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'TX' &&
          txBatch6Period(ctx.today) &&
          TX_PARTY_BATCH6_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        rotation(stored).missing ||
        (state === 'TX' &&
          txCourtPeriod(ctx.today) &&
          stored?.payload.outcomes[TX_COURTS] === undefined) ||
        (state === 'TX' &&
          txDistrictCourtPeriod(ctx.today) &&
          stored?.payload.outcomes[TX_DISTRICT] === undefined) ||
        (state === 'TX' &&
          txStatutoryCourtPeriod(ctx.today) &&
          stored?.payload.outcomes[TX_STATUTORY] === undefined) ||
        (state === 'WA' &&
          waElectedPeriod(ctx.today) &&
          waElectedSources.some(
            (s) => !idleWa.has(s.key) && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (state === 'WA' &&
          inClallamTerm(ctx.today) &&
          stored?.payload.outcomes[WA_SOS_COUNTY_OFFICES.key] !== undefined &&
          (stored.payload.outcomes[CLALLAM_PCOS.key] === undefined ||
            stored.payload.outcomes[CLARK_PCOS.key] === undefined ||
            (ctx.today < '2028-01-01' &&
              stored.payload.outcomes[CLARK_DEMOCRATIC_PCOS.key] === undefined))) ||
        (state === 'WA' &&
          waPartyBatch2Period(ctx.today) &&
          WA_PARTY_BATCH2_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'WA' &&
          waBatch3Period(ctx.today) &&
          stored?.payload.outcomes[WA_LD38_DEMOCRATIC_PCOS.key] === undefined) ||
        (state === 'WA' &&
          waBatch4Period(ctx.today) &&
          stored?.payload.outcomes[WA_KITSAP_DEMOCRATIC_PCOS.key] === undefined) ||
        (state === 'WA' &&
          waBatch5Period(ctx.today) &&
          WA_PARTY_BATCH5_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MS' &&
          msCurrent(ctx.today) &&
          stored?.payload.outcomes[MS_DIRECTORY.key] === undefined) ||
        (state === 'SD' &&
          inSouthDakotaManualPeriod(ctx.today) &&
          stored?.payload.outcomes[SD_MANUAL.key] === undefined) ||
        (state === 'TN' &&
          [TN_COMPTROLLER, TN_SHERIFFS].some(
            (s) => stored?.payload.outcomes[s.key] === undefined,
          )) ||
        txWaterDailyDue(stored) ||
        (() => {
          const registered = DIRECTORY_READERS[state] ?? [];
          const tracksRegistered =
            deps.directories === LOCAL_ROSTERS.directories ||
            registered.some(([key]) => stored?.payload.outcomes[key] !== undefined);
          return (
            tracksRegistered &&
            registered.some(
              ([key]) =>
                !GATED_DIRECTORY_READERS.has(key) && stored?.payload.outcomes[key] === undefined,
            )
          );
        })()
      );
    },
    async (stored) => {
      const { skip, retry } = directorySchedule(stored, ctx.now, days, ctx.isCi);
      if (manualAvailable) skip.delete(MO_MANUAL.key);
      if (txWaterDailyDue(stored)) skip.delete(TX_TCEQ_WATER_REPORTS.key);
      for (const key of [...idleWa, ...idleTx]) {
        skip.add(key);
        retry.delete(key);
      }
      if (sitesFor(state).length) {
        const due = siteDay(state, ctx.today);
        for (const s of sitesFor(state)) {
          const status = stored?.payload.outcomes[s.key];
          if (!due.has(s.key) || status === 'refused' || status === 'terms_refused') {
            skip.add(s.key);
            retry.delete(s.key);
          }
        }
      }
      for (const key of rotation(stored).skip) {
        skip.add(key);
        retry.delete(key);
      }
      if (
        state === 'TX' &&
        txWaterTargets.length === 0 &&
        stored?.payload.outcomes[TX_TCEQ_WATER_REPORTS.key] !== undefined
      ) {
        skip.add(TX_TCEQ_WATER_REPORTS.key);
        retry.delete(TX_TCEQ_WATER_REPORTS.key);
      }
      const txWaterReader = deps.txWaterReports;
      const runTxWater =
        state === 'TX' &&
        txWaterReader !== undefined &&
        txWaterTargets.length > 0 &&
        !skip.has(TX_TCEQ_WATER_REPORTS.key);
      const reads = await deps.directories(
        ctx,
        state,
        skip,
        units,
        state === 'TX' ? txTaxTargets({ units, refs: input.refs, records: titles }) : [],
        state === 'MI' ? mtaTargets({ units, refs: input.refs, records: titles }) : [],
        state === 'IA' || state === 'SC'
          ? municipalMayorTargets({ units, refs: input.refs, records: titles }, state)
          : [],
        state === 'TX' && !runTxWater ? txWaterTargets : [],
      );
      // A host stop may leave some groups unread. Keep their old receipts,
      // including the original dates, without marking them attempted today.
      for (const key of profileGroups) {
        if (reads.some((r) => r.directory === key)) continue;
        skip.add(key);
        retry.delete(key);
      }
      const attemptedAt: Record<string, string> = {};
      const retriedOn: Record<string, string> = {};
      const readerChecks: NonNullable<StoredDirectories['reader_checks']> = {};
      const rows: DirectoryHolder[] = [];
      const outcomes: Record<string, string> = {};
      const retainedChecks: Record<string, string> = {};
      const txWaterCheckedOn: Record<string, string> = stored?.payload.tx_water_checked_on
        ? { ...stored.payload.tx_water_checked_on }
        : {};
      const prior = new Map<string, DirectoryHolder[]>();
      for (const row of stored?.payload.rows ?? []) {
        if (idleTx.has(row.directory)) continue;
        if (isTxTax(row.directory) && !retainTaxCheck(ctx.today, row)) continue;
        if (isMunicipalMayor(row.directory) && !retainLeague(ctx.today, row)) continue;
        if (isMta(row.directory) && !retainMta(ctx.today, row)) continue;
        const list = prior.get(row.directory) ?? [];
        list.push(row);
        prior.set(row.directory, list);
      }
      if (stored) {
        for (const key of skip) {
          const status = stored.payload.outcomes[key];
          if (status === undefined) continue;
          outcomes[key] = status;
          const check = stored.payload.reader_checks?.[key];
          if (check) readerChecks[key] = check;
          attemptedAt[key] = stored.payload.attempted_at?.[key] ?? stored.read_at;
          const previous = stored.payload.retained_checks?.[key];
          if (previous) retainedChecks[key] = previous;
          if (stored.payload.retried_on?.[key] === ctx.today) retriedOn[key] = ctx.today;
          appendAll(rows, prior.get(key) ?? []);
        }
      }
      let dropped = 0;
      const ingestDirectoryRead = async (
        read: DirectoryRead,
        txWaterSucceeded?: ReadonlySet<string>,
      ): Promise<void> => {
        const key = read.directory;
        if (skip.has(key)) return;
        if (retry.has(key)) retriedOn[key] = ctx.today;
        const check = directoryCheck(state, key, ctx.isCi);
        if (check) readerChecks[key] = check;
        attemptedAt[key] = ctx.now.toISOString();
        outcomes[key] = outcomeOf(read);
        const previous = prior.get(key) ?? [];
        if (read.kind !== 'ok') {
          const status = stored?.payload.outcomes[key];
          const at =
            status === 'ok' || status === 'ok_partly_refused'
              ? (stored?.payload.attempted_at?.[key] ?? stored?.read_at)
              : stored?.payload.retained_checks?.[key];
          const keep =
            (interrupted.has(read.kind) ||
              ((isMta(key) || key === IN_AIM.key) && read.kind === 'format') ||
              (key === DC_ANC.key && read.kind === 'not_found')) &&
            at !== undefined &&
            previous.length > 0;
          if (keep) {
            retainedChecks[key] = at;
            appendAll(rows, previous);
          }
          if (previous.length > 0)
            ctx.log.warn('local.directory_interrupted', {
              state,
              directory: key,
              outcome: read.kind,
              previousRows: previous.length,
              cachedRows: keep ? previous.length : 0,
            });
          return;
        }
        const terms =
          read.directory === NYC_COUNCIL.key
            ? await readNycCouncilTerms(ctx, read.rows).catch(() => {
                ctx.log.warn('local.council_terms_unavailable', { state });
                return null;
              })
            : null;
        if (read.directory === NYC_COUNCIL.key) {
          counts['nyc_council_directory'] = read.rows.length;
          counts['nyc_council_terms'] = terms?.size ?? 0;
        }
        const cleanedRows = read.rows.map((row) => {
          if (row.holder === null) return row;
          const stripped = stripTrailingOfficeRole(row.holder.full);
          if (stripped.role === null) return row;
          const nextHolder = holderName(stripped.name);
          if (nextHolder === null) return row;
          return {
            ...row,
            holder: nextHolder,
            role: row.role ?? stripped.role,
          };
        });
        const guard = validateRosterRead({ rows: cleanedRows });
        const blockedIndices = new Set<number>();
        if (!guard.ok) {
          for (const violation of guard.violations) {
            if (
              (violation.guard === 'contact_pii' || violation.guard === 'office_word_as_name') &&
              violation.rowIndex !== undefined
            ) {
              blockedIndices.add(violation.rowIndex);
            }
          }
          if (blockedIndices.size > 0) {
            counts['directory_guard_blocked'] =
              (counts['directory_guard_blocked'] ?? 0) + blockedIndices.size;
            ctx.log.warn('local.directory_guard_violation', {
              state,
              directory: key,
              blockedRows: blockedIndices.size,
            });
          }
        }
        const start = rows.length;
        let readerPartyPrinted = 0;
        let readerPartyKept = 0;
        const freshHolders: DirectoryHolder[] = [];
        for (const [rowIndex, row] of cleanedRows.entries()) {
          if (blockedIndices.has(rowIndex)) {
            dropped += 1;
            continue;
          }
          if (row.party !== null && row.party.trim() !== '') readerPartyPrinted += 1;
          const kept = directoryHolderOf(row);
          if (kept !== null && kept.roster_party !== undefined) readerPartyKept += 1;
          const term = row.seat ? terms?.get(row.seat) : undefined;
          if (kept === null) dropped += 1;
          else if (term)
            freshHolders.push({
              ...kept,
              council_term: { termEnd: term.termEnd, sourceUrl: term.sourceUrl, quote: term.quote },
            });
          else freshHolders.push(kept);
        }
        let mergedSucceeded: Set<string> | null = null;
        if (key === TX_TCEQ_WATER_REPORTS.key) {
          mergedSucceeded = new Set<string>(txWaterSucceeded ?? []);
          for (const row of read.rows) {
            const districtNumber = tceqDistrictNumberOfRow(row);
            if (districtNumber !== null) mergedSucceeded.add(districtNumber);
          }
          appendAll(rows, mergeTxTceqWaterRows(previous, freshHolders, mergedSucceeded));
        } else {
          appendAll(rows, freshHolders);
        }
        if (readerPartyPrinted > 0) {
          counts['directory_party_printed'] =
            (counts['directory_party_printed'] ?? 0) + readerPartyPrinted;
          counts['directory_party_kept'] = (counts['directory_party_kept'] ?? 0) + readerPartyKept;
          if (readerPartyKept < readerPartyPrinted) {
            ctx.log.info('local.directory_party_telemetry', {
              state,
              directory: key,
              printed: readerPartyPrinted,
              kept: readerPartyKept,
              dropped: readerPartyPrinted - readerPartyKept,
            });
          }
        }
        const accepted = rows.length - start;
        const priorStatus = stored?.payload.outcomes[key];
        const priorAt =
          priorStatus === 'ok' || priorStatus === 'ok_partly_refused'
            ? (stored?.payload.attempted_at?.[key] ?? stored?.read_at)
            : stored?.payload.retained_checks?.[key];
        if (shouldKeepPreviousDirectoryRows(previous.length, accepted) && priorAt !== undefined) {
          rows.length = start;
          outcomes[key] = 'format';
          retainedChecks[key] = priorAt;
          appendAll(rows, previous);
          ctx.log.warn('local.directory_rows_preserved', {
            state,
            directory: key,
            previousRows: previous.length,
            currentRows: accepted,
          });
        } else {
          if (mergedSucceeded !== null) {
            for (const districtNumber of mergedSucceeded) {
              txWaterCheckedOn[districtNumber] = ctx.today;
            }
          }
          if (accepted < previous.length) {
            ctx.log.warn('local.directory_rows_reduced', {
              state,
              directory: key,
              previousRows: previous.length,
              currentRows: accepted,
              refusedPages: read.refused.length,
              failedPages: read.failed.length,
            });
          }
        }
      };
      for (const read of reads) {
        await ingestDirectoryRead(read);
      }
      if (runTxWater) {
        // Persist all non-TCEQ Texas directories (and any prior water district rows) before
        // starting the per-district water report batch, so an interruption never loses them.
        if (!dryRun) {
          const checkpointRows: DirectoryHolder[] = [];
          appendAll(checkpointRows, rows);
          const checkpointOutcomes: Record<string, string> = { ...outcomes };
          const checkpointAttemptedAt: Record<string, string> = { ...attemptedAt };
          const checkpointRetriedOn: Record<string, string> = { ...retriedOn };
          const checkpointReaderChecks: NonNullable<StoredDirectories['reader_checks']> = {
            ...readerChecks,
          };
          const checkpointRetainedChecks: Record<string, string> = { ...retainedChecks };
          const priorTxWaterStatus = stored?.payload.outcomes[TX_TCEQ_WATER_REPORTS.key];
          if (stored && priorTxWaterStatus !== undefined) {
            checkpointOutcomes[TX_TCEQ_WATER_REPORTS.key] = priorTxWaterStatus;
            const priorCheck = stored.payload.reader_checks?.[TX_TCEQ_WATER_REPORTS.key];
            if (priorCheck) checkpointReaderChecks[TX_TCEQ_WATER_REPORTS.key] = priorCheck;
            checkpointAttemptedAt[TX_TCEQ_WATER_REPORTS.key] =
              stored.payload.attempted_at?.[TX_TCEQ_WATER_REPORTS.key] ?? stored.read_at;
            const priorRetained = stored.payload.retained_checks?.[TX_TCEQ_WATER_REPORTS.key];
            if (priorRetained) checkpointRetainedChecks[TX_TCEQ_WATER_REPORTS.key] = priorRetained;
            if (stored.payload.retried_on?.[TX_TCEQ_WATER_REPORTS.key] === ctx.today) {
              checkpointRetriedOn[TX_TCEQ_WATER_REPORTS.key] = ctx.today;
            }
            appendAll(checkpointRows, prior.get(TX_TCEQ_WATER_REPORTS.key) ?? []);
          }
          await writeRosterState(
            ctx,
            {
              state,
              source: 'directories',
              read_on: ctx.today,
              read_at: ctx.now.toISOString(),
              payload: {
                rows: checkpointRows,
                outcomes: checkpointOutcomes,
                ...(Object.keys(checkpointAttemptedAt).length
                  ? { attempted_at: checkpointAttemptedAt }
                  : {}),
                ...(Object.keys(checkpointRetriedOn).length
                  ? { retried_on: checkpointRetriedOn }
                  : {}),
                ...(Object.keys(checkpointReaderChecks).length
                  ? { reader_checks: checkpointReaderChecks }
                  : {}),
                ...(Object.keys(checkpointRetainedChecks).length
                  ? { retained_checks: checkpointRetainedChecks }
                  : {}),
                ...(Object.keys(txWaterCheckedOn).length
                  ? { tx_water_checked_on: txWaterCheckedOn }
                  : {}),
              },
            },
            StoredDirectoriesSchema,
          );
        }
        const priorTxWaterRows = prior.get(TX_TCEQ_WATER_REPORTS.key) ?? [];
        const checkedByDistrict = txTceqDistrictLastChecked(priorTxWaterRows, txWaterCheckedOn);
        const succeededDistricts = new Set<string>();
        let txWaterRead: DirectoryRead;
        try {
          txWaterRead = await txWaterReader(ctx, txWaterTargets, {
            maxDistricts: deps.txWaterMaxDistricts ?? DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS,
            checkedByDistrict,
            onDistrictChecked: (districtNumber) => {
              succeededDistricts.add(districtNumber);
            },
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: TX_TCEQ_WATER_REPORTS.key,
            errorClass: errorClassOf(error),
          });
          txWaterRead = { kind: 'failed', directory: TX_TCEQ_WATER_REPORTS.key };
        }
        await ingestDirectoryRead(txWaterRead, succeededDistricts);
      }
      counts['directory_rows_unkept'] = dropped;
      counts['directory_retries'] = retry.size;
      counts['directory_reused'] = skip.size;
      return {
        rows,
        outcomes,
        ...(skip.size ? { attempted_at: attemptedAt } : {}),
        ...(Object.keys(retriedOn).length ? { retried_on: retriedOn } : {}),
        ...(Object.keys(readerChecks).length ? { reader_checks: readerChecks } : {}),
        ...(Object.keys(retainedChecks).length ? { retained_checks: retainedChecks } : {}),
        ...(Object.keys(txWaterCheckedOn).length ? { tx_water_checked_on: txWaterCheckedOn } : {}),
      };
    },
    dryRun,
  );
  if (directories.read !== null) {
    // Only roster placement gets the extra party units. Civic discovery keeps the base units.
    const directoryUnits = [...units, ...parties];
    const kyCertifiedNov2026Winners =
      state === 'KY' &&
      ctx.today >= KY_PVA_NEW_TERM_START &&
      directories.read.payload.rows.some((r) => r.directory === KY_KACO_OFFICIALS.key)
        ? kyCertifiedNov2026WinnersByOffice(
            await rowsOf(ctx, 's07-results', state, 'results', BResultSchema),
          )
        : undefined;
    const placed = placeDirectoryRows({
      ...(state === 'IA'
        ? {
            iowaBlocked: iowaCountyConflicts(
              officeholders,
              input.vacancies,
              holdings,
              duplicateKeys,
            ),
          }
        : {}),
      ...(kyCertifiedNov2026Winners !== undefined ? { kyCertifiedNov2026Winners } : {}),
      refs: input.refs,
      records: titles,
      rows: directories.read.payload.rows,
      outcomes: directories.read.payload.outcomes,
      retainedChecks: directories.read.payload.retained_checks ?? {},
      attemptedAt: directories.read.payload.attempted_at ?? {},
      units: directoryUnits,
      offices: bodyOffices,
      checkedAt: directories.read.read_at,
      today: ctx.today,
    });
    // An owner-prepared report can fill an empty, refused board. Never replace a
    // live, carried or changed report, or reset the original check timestamp.
    if (state === 'OH') {
      const refused = new Set(
        ohioCommitteeSources
          .filter(
            (s) =>
              directories.read?.payload.outcomes[s.key] === 'refused' &&
              !directories.read.payload.rows.some((r) => r.directory === s.key),
          )
          .map((s) => s.key),
      );
      const saved = await savedOhioReports(ctx, refused);
      for (const report of saved) {
        const rows = report.rows.map(directoryHolderOf).filter((r) => r !== null);
        const first = rows[0];
        if (!first || rows.length !== report.rows.length) continue;
        const fromSave = placeDirectoryRows({
          records: titles,
          rows,
          units: directoryUnits,
          offices: bodyOffices,
          checkedAt: report.checkedAt,
          today: ctx.today,
        });
        add('committee_saved_', fromSave.counts);
        appendAll(holdings, fromSave.holdings);
        appendAll(listed, fromSave.listed);
        record(report.key, first, first.source_url);
      }
      // The same boards' lists of all officials, for what a live read of the county did not bring.
      const live = new Map<string, number>();
      for (const row of directories.read.payload.rows) {
        if (row.directory !== OH_BOE_LOOKUP.key) continue;
        live.set(row.source_url, (live.get(row.source_url) ?? 0) + 1);
      }
      // An office a newer read of the same page has settled takes nobody from an older one.
      const settled = new Set<string>();
      const settledBy = (h: RosterHolding) => `${h.officeKey} ${h.proof.source_url ?? ''}`;
      for (const h of placed.holdings) {
        if (h.directory === OH_BOE_LOOKUP.key) settled.add(settledBy(h));
      }
      let newest: DirectoryHolder | null = null;
      for (const report of await savedOhioOfficials(ctx, live)) {
        const rows = report.rows.map(directoryHolderOf).filter((r) => r !== null);
        const fromSave = placeDirectoryRows({
          refs: input.refs,
          records: titles,
          rows,
          outcomes: { [OH_BOE_LOOKUP.key]: 'ok' },
          units: directoryUnits,
          offices: bodyOffices,
          checkedAt: report.checkedAt,
          today: ctx.today,
        });
        add('officials_saved_', fromSave.counts);
        const added = fromSave.holdings.filter((h) => !settled.has(settledBy(h)));
        appendAll(holdings, added);
        for (const h of added) settled.add(settledBy(h));
        appendAll(facts, fromSave.facts);
        appendAll(listed, fromSave.listed);
        const first = rows[0];
        if (first && (newest === null || first.read_on > newest.read_on)) newest = first;
      }
      if (newest !== null && live.size === 0) {
        record(OH_BOE_LOOKUP.key, newest, newest.source_url);
      }
    }
    add('directory_', placed.counts);
    if (placed.retainedDrops && placed.retainedDrops.length > 0) {
      ctx.log.warn('local.directory_retained_dropped', {
        state,
        keepDays: ROSTER_KEEP_DAYS,
        drops: placed.retainedDrops,
      });
    }
    const actionableTelemetry = actionableDirectoryTelemetry(placed.telemetry);
    if (actionableTelemetry.length > 0) {
      ctx.log.info('local.directory_match_telemetry', {
        state,
        directories: actionableTelemetry,
      });
    }
    appendAll(holdings, placed.holdings);
    appendAll(facts, placed.facts);
    appendAll(linkAttempts, placed.attempts);
    appendAll(rosterZeroYields, placed.zeroYields);
    appendAll(listed, placed.listed);
    for (const [unit, list] of Object.entries(placed.candidates)) {
      const known = candidates[unit] ?? [];
      for (const candidate of list) {
        if (!known.some((row) => row.url === candidate.url) && known.length < 8)
          known.push(candidate);
      }
      candidates[unit] = known;
    }
    for (const [key, outcome] of Object.entries(directories.read.payload.outcomes)) {
      const row = directories.read.payload.rows.find((item) => item.directory === key);
      if (outcome.startsWith('ok') && row !== undefined) {
        const viewed = directories.read.payload.attempted_at?.[key] ?? directories.read.read_at;
        const read = key === MO_MANUAL.key && row.saved_at ? row : { read_on: viewed.slice(0, 10) };
        record(key, read, row.source_url);
      }
    }
    checks.push({
      name: 'directories',
      passed: true,
      detail: directoryDetail(directories.read.payload.outcomes),
    });
  }
  // A federal fire department listing suggests a site to visit. Keep any
  // independently supplied site ahead of it. Neither the name nor the listing
  // proves that a district has an elected board or identifies any member.
  let federalSites = 0;
  for (const { unitKey, site } of await registeredFireDistrictSites(
    state,
    units,
    input.refs,
    ctx.today,
  )) {
    if (candidates[unitKey]?.length) continue;
    candidates[unitKey] = [{ url: site, found_via: 'state_directory' }];
    federalSites++;
  }
  if (federalSites > 0) add('fire_', { candidate_sites: federalSites });
  if (!dryRun && Object.keys(candidates).length > 0) {
    await writeRosterState(
      ctx,
      {
        state,
        source: 'site_candidates',
        read_on: ctx.today,
        read_at: ctx.now.toISOString(),
        payload: candidates,
      },
      SiteCandidatesSchema,
    );
  }

  // The governing bodies' own pages (stored by the daily crawl; no request here).
  const schoolMembers: BodyMemberRow[] = [];
  const bodies = await deps.bodies(ctx, state);
  if (bodies.bodies.length > 0) {
    const winnerBuckets = new Map<
      string,
      { winners: Set<string>; losers: Set<string>; left: Set<string> }
    >();
    const bucketFor = (key: string) => {
      let entry = winnerBuckets.get(key);
      if (!entry) {
        entry = { winners: new Set(), losers: new Set(), left: new Set() };
        winnerBuckets.set(key, entry);
      }
      return entry;
    };
    const peopleByKey = new Map(people.map((p) => [p.source_key, p.name]));
    for (const h of officeholders) {
      const name = peopleByKey.get(h.person_key);
      if (!name) continue;
      const ref = refBySlug.get(h.office_key);
      for (const k of ref ? [ref.jurisdiction_key, h.office_key] : [h.office_key]) {
        const b = bucketFor(k);
        if (h.until === null) b.winners.add(name);
        else b.left.add(name);
      }
    }
    for (const h of holdings) {
      const name = h.name;
      if (!name) continue;
      const ref = refBySlug.get(h.officeKey);
      for (const k of ref ? [ref.jurisdiction_key, h.officeKey] : [h.officeKey]) {
        bucketFor(k).winners.add(name);
      }
    }
    const stateResults = await rowsOf(ctx, 's07-results', state, 'results', BResultSchema);
    for (const r of stateResults) {
      if (!r.certified || !r.candidates) continue;
      const ref = refBySlug.get(r.office_key);
      for (const c of r.candidates) {
        if (!c.name) continue;
        for (const k of ref ? [ref.jurisdiction_key, r.office_key] : [r.office_key]) {
          const b = bucketFor(k);
          if (c.winner) b.winners.add(c.name);
          else b.losers.add(c.name);
        }
      }
    }
    const winnerKeys = new Map<string, BodyWinnerKey>();
    for (const [k, b] of winnerBuckets) {
      if (b.winners.size === 0) continue;
      winnerKeys.set(k, {
        winners: [...b.winners],
        ...(b.losers.size > 0 ? { losers: [...b.losers] } : {}),
        ...(b.left.size > 0 ? { left: [...b.left] } : {}),
      });
    }
    const read = bodyFacts({
      bodies: bodies.bodies.filter((b) => !txStateManagedUnits.has(b.unit_key)),
      offices: bodyOffices,
      pages: bodies.pages,
      today: ctx.today,
      placeholderBodies: placeholderPageBodies,
      ...(winnerKeys.size > 0 ? { winnerKeys } : {}),
    });
    add('body_', read.counts);
    appendAll(facts, read.facts);
    for (const fact of read.facts) observeLink(linkAttempts, fact, 'body-page');
    appendAll(
      rosterZeroYields,
      read.zeroYields.map((item) => ({ ...item, method: 'body-page' as const })),
    );
    appendAll(
      schoolMembers,
      read.members.filter((m) => m.family === 'school_board'),
    );
    appendAll(
      holdings,
      bodyMemberHoldings(read.members.filter((m) => m.family !== 'school_board')),
    );
    for (const member of read.listed) {
      listed.push({
        source: 'body_page',
        unit_key: member.unit_key,
        office_key: null,
        name: member.name,
        seat_label: member.seat_label,
        reason: member.reason,
        source_url: member.source_url,
      });
    }
  }

  // Stage 6's roster pages.
  const pages = rosterPageHoldings(
    await rowsOf(ctx, 's06-extract', state, S06_EXTRACT_FILES.holders, HolderRowSchema),
    refBySlug,
    placeholderPageBodies,
  );
  add('', pages.counts);
  appendAll(
    holdings,
    pages.holdings.filter((h) => {
      const unitKey = refBySlug.get(h.officeKey)?.jurisdiction_key;
      return unitKey === undefined || !txStateManagedUnits.has(unitKey);
    }),
  );
  appendAll(rosterZeroYields, pages.zeroYields);

  // A separate daily queue keeps the paced fiscal-year reads from rerunning
  // the other Illinois registers. Stronger live evidence and vacancies win.
  const verifyIllinois = deps.illinois;
  if (state === 'IL' && verifyIllinois && inIllinoisPeriod(ctx.today)) {
    const target = illinoisTargets({ units, refs: input.refs, records: titles });
    const yearbookOnlySupervisors = new Set<string>();
    const holdingsByOffice = new Map<string, RosterHolding[]>();
    for (const h of holdings) {
      const list = holdingsByOffice.get(h.officeKey);
      if (list === undefined) holdingsByOffice.set(h.officeKey, [h]);
      else list.push(h);
    }
    for (const [officeKey, officeHoldings] of holdingsByOffice) {
      if (
        isIllinoisTownshipSupervisorRef(refBySlug.get(officeKey)) &&
        officeHoldings.every(
          (h) => h.kind === 'directory' && isIllinoisTownshipYearbookDirectory(h.directory),
        )
      ) {
        yearbookOnlySupervisors.add(officeKey);
      }
    }
    const blocked = new Set([
      ...input.vacancies.map((v) => v.office_key),
      ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
      ...holdings
        .map((h) => h.officeKey)
        .filter((officeKey) => !yearbookOnlySupervisors.has(officeKey)),
    ]);
    const register = await refreshed(
      ctx,
      state,
      'il_comptroller',
      IllinoisState,
      (stored) =>
        rosterDue(stored?.read_on ?? null, ctx.today, 1) ||
        (stored?.read_on === ctx.today && pendingIllinois(ctx.today, stored.payload)),
      (stored) =>
        verifyIllinois(ctx, target, stored?.payload ?? null, undefined, {
          save: async (payload) => {
            if (!dryRun)
              await writeRosterState(
                ctx,
                {
                  state,
                  source: 'il_comptroller',
                  read_on: ctx.today,
                  read_at: ctx.now.toISOString(),
                  payload,
                },
                IllinoisState,
              );
          },
        }).catch((error: unknown) => {
          ctx.log.warn('local.illinois_unavailable', { state, errorClass: errorClassOf(error) });
          return null;
        }),
      dryRun,
    );
    if (register.read) {
      const { payload, read_at: checkedAt } = register.read;
      const found = illinoisHoldings(payload, target, checkedAt, ctx.now.toISOString(), blocked);
      const reconciled = reconcileIllinoisSupervisors({
        holdings,
        stateHoldings: found,
        refs: refBySlug,
        ...(input.previousHolderNames === undefined
          ? {}
          : { shownToday: input.previousHolderNames }),
      });
      holdings.length = 0;
      appendAll(holdings, reconciled.holdings);
      counts['il_comptroller_leads'] = payload.leads.length;
      counts['il_comptroller_requested_today'] =
        payload.progress?.day === ctx.today ? payload.progress.requested : 0;
      counts['il_comptroller_unfinished'] = Number(pendingIllinois(ctx.today, payload));
      counts['il_comptroller_failed'] = Number(payload.progress?.status === 'failed');
      counts['il_comptroller_placed'] = reconciled.addedStateCount;
      counts['il_comptroller_unconfirmed'] = payload.leads.filter((l) => !l.evidence).length;
      if (reconciled.conflicts > 0) {
        counts['il_supervisor_yearbook_conflict'] = reconciled.conflicts;
      }
      record('il-comptroller-local-officers', register.read, IL_UNITS);
    }
  }

  if (state === 'CO' && deps.colorado) {
    const notices = await deps.colorado(
      ctx,
      {
        units,
        refs: input.refs,
        offices: input.officeRows,
        blocked: new Set([
          ...duplicateKeys,
          ...input.vacancies.map((v) => v.office_key),
          ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
          ...holdings.map((h) => h.officeKey),
        ]),
      },
      dryRun,
    );
    add('co_notices_', notices.counts);
    appendAll(holdings, notices.holdings);
    if (notices.facts.length > 0) appendAll(facts, notices.facts);
    if (notices.counts.checked > 0)
      record(CO_NOTICE_SOURCE, { read_on: ctx.today }, CO_NOTICE_INDEX);
  }

  const template = await readTemplateOutput(ctx, state);
  if (
    (state === 'WV' || state === 'CO' || state === 'OH' || state === 'KY' || state === 'AR') &&
    directories.read &&
    template?.state === state &&
    template.template.state === state
  ) {
    const courtInput = {
      read: directories.read,
      now: ctx.now,
      units,
      areas: template.template.county_sets,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    };
    let ohPriorRows: DirectoryHolder[] | undefined;
    if (state === 'OH') {
      const prior: DirectoryHolder[] = [];
      if (directories.previous !== null) {
        for (const row of directories.previous.payload.rows) {
          if (row.directory === OH_COURTS.key) prior.push(row);
        }
      }
      const year = Number(ctx.today.slice(0, 4));
      const currentMonth = ctx.today.slice(0, 7);
      const periods = Number.isInteger(year)
        ? [`${String(year - 1)}-12`, `${String(year)}-01`, `${String(year)}-02`]
        : [];
      for (const period of periods) {
        if (period > currentMonth) continue;
        const snap = await readRosterSnapshot(
          ctx,
          period,
          'OH',
          'directories',
          StoredDirectoriesSchema,
        );
        if (snap !== null) {
          for (const row of snap.payload.rows) {
            if (row.directory === OH_COURTS.key) prior.push(row);
          }
        }
      }
      if (prior.length > 0) ohPriorRows = prior;
    }
    const found =
      state === 'CO'
        ? [...coSeats(courtInput), ...coDenverSeats(courtInput)]
        : state === 'OH'
          ? ohSeats({
              ...courtInput,
              ...(ohPriorRows !== undefined ? { priorRows: ohPriorRows } : {}),
            })
          : state === 'KY'
            ? kyCourtSeats({
                ...courtInput,
                results:
                  (await loadStageRows(ctx, 's07-results', 'KY', 'results', BResultSchema).catch(
                    () => null,
                  )) ?? [],
                priorDistrictNames: await loadKyDistrictBaseline(ctx),
              })
            : { AR: arCircuitSeats, WV: wvSeats }[state](courtInput);
    counts[state.toLowerCase() + '_courts_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'AK' && directories.read) {
    const found = akCouncilSeats({
      units,
      read: directories.read,
      now: ctx.now,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
      log: ctx.log,
    });
    counts['ak_councils_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'IN' && directories.read) {
    const found = aimSeats({
      units,
      read: directories.read,
      now: ctx.now,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['in_aim_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'PA' && directories.read) {
    const found = paPleasSeats({
      read: directories.read,
      now: ctx.now,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['pa_common_pleas_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (directories.read) {
    const found = stateJudgeSeats({
      state,
      read: directories.read,
      now: ctx.now,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    if (found.length > 0) {
      counts['state_judges_supplemental'] = found.length;
      appendAll(holdings, found);
    }
  }

  if (hasStateJudgeBatch2(state) && directories.read) {
    const found = stateJudgeSeatsBatch2({
      read: directories.read,
      now: ctx.now,
      refs: input.refs,
      records: titles,
      units,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    if (found.length > 0) {
      counts['state_judges_batch2_supplemental'] = found.length;
      appendAll(holdings, found);
    }
  }

  if (
    state === 'ID' &&
    directories.read &&
    idahoReview(ctx.today) &&
    directories.read.payload.rows.some((r) => idRegister(r.directory))
  ) {
    const elections = await loadStageRows(ctx, 's04-expand', state, 'elections', BElectionSchema);
    const results = await loadStageRows(ctx, 's07-results', state, 'results', BResultSchema);
    const extracted = await loadStageRows(
      ctx,
      's06-extract',
      state,
      S06_EXTRACT_FILES.facts,
      FactSchema,
    );
    const prior = await loadStageRows(
      ctx,
      's09-people',
      state,
      'officeholders',
      BOfficeholderSchema,
    );
    if (elections && results && extracted && prior) {
      const found = idPartySeats({
        read: directories.read,
        today: ctx.today,
        elections,
        results,
        units: parties,
        refs: input.refs,
        offices: input.officeRows,
        blocked: new Set([
          ...duplicateKeys,
          ...input.vacancies.map((v) => v.office_key),
          ...extracted
            .filter(
              (f) => f.table === 'offices' && f.field === 'vacant_seats_up_next' && f.value !== 0,
            )
            .map((f) => f.key),
          ...[...officeholders, ...prior]
            .filter((h) => h.until === null || h.until >= '2026-05-27')
            .map((h) => h.office_key),
          ...holdings.map((h) => h.officeKey),
        ]),
      });
      counts['id_committee_corroborated'] = found.length;
      appendAll(holdings, found);
    } else counts['id_committee_incomplete'] = 1;
  }

  if (state === 'SC' && directories.read) {
    const found = scDnrSeats({
      read: directories.read,
      today: ctx.today,
      units,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders
          .filter((h) => h.until === null || h.until >= ctx.today)
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['sc_conservation_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'KY' && directories.read) {
    const found = conservationSeats({
      read: directories.read,
      today: ctx.today,
      units,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['ky_conservation_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'CT' && directories.read) {
    const found = ctHoldings({
      read: directories.read,
      today: ctx.today,
      units,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['ct_town_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'VT' && directories.read) {
    const vtInput = {
      read: directories.read,
      today: ctx.today,
      units,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    };
    const found = vtHoldings(vtInput);
    const justices = vtJusticeHoldings(vtInput);
    appendAll(holdings, justices);
    counts['vt_justice_supplemental'] = justices.length;
    counts['vt_town_supplemental'] = found.length;
    appendAll(holdings, found);
  }

  if (state === 'MD' && directories.read) {
    const schools = marylandSchoolHoldings({
      read: directories.read,
      today: ctx.today,
      units,
      refs: input.refs,
      records: titles,
      blocked: new Set([
        ...duplicateKeys,
        ...input.vacancies.map((v) => v.office_key),
        ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    counts['md_school_board_supplemental'] = schools.length;
    appendAll(holdings, schools);
  }

  if (schoolMembers.length) {
    const supplemental = unoccupiedSchoolBoards(
      schoolMembers,
      seats,
      officeholders,
      input.vacancies,
      holdings,
    );
    counts['body_school_board_supplemental'] = supplemental.length;
    appendAll(holdings, bodyMemberHoldings(supplemental));
  }

  // The district's own member page and any vacancy take precedence over
  // the Illinois association directory. No retiming of stored member proof.
  if (state === 'IL' && deps.iasb) {
    const found = await deps
      .iasb(
        ctx,
        {
          units: schoolUnits,
          refs: input.refs,
          records: titles,
          blocked: new Set([
            ...duplicateKeys,
            ...input.vacancies.map((v) => v.office_key),
            ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
            ...holdings.map((h) => h.officeKey),
            ...schoolMembers.map((m) => m.office_key),
          ]),
        },
        dryRun,
      )
      .catch((error: unknown) => {
        ctx.log.warn('local.iasb_unavailable', { state, errorClass: errorClassOf(error) });
        counts['il_iasb_unavailable'] = 1;
        return null;
      });
    if (found) {
      appendAll(holdings, found.holdings);
      add('il_iasb_', found.counts);
      if (found.index) record('il-iasb-school-boards', { read_on: found.index }, IASB_INDEX);
    }
  }

  // Results-derived holders, as second sources only.
  const derivedPeople = new Map(
    (await rowsOf(ctx, 's10-derive', state, 'people', BPersonSchema)).map((person) => [
      person.source_key,
      person,
    ]),
  );
  const derived: DerivedHolder[] = [];
  for (const row of await rowsOf(ctx, 's10-derive', state, 'officeholders', BOfficeholderSchema)) {
    const person = derivedPeople.get(row.person_key);
    const url = row.field_meta['person']?.source_url ?? null;
    if (person === undefined || row.until !== null || url === null) continue;
    const key = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
    if (key !== null) derived.push({ officeKey: row.office_key, nameKey: key, sourceUrl: url });
  }

  const txResolved =
    state === 'TX'
      ? resolveTexasCountyTreasurerHoldings(
          txBatch4Fallback(
            txPartyBatch3Fallback(
              txCountyPartyFallback(
                txChairFallback(holdings, officeholders, input.vacancies),
                officeholders,
                input.vacancies,
              ),
              officeholders,
              input.vacancies,
            ),
            officeholders,
            input.vacancies,
          ),
        )
      : null;
  if (txResolved !== null && txResolved.resolved > 0) {
    counts['tx_treasurer_clash_resolved'] = txResolved.resolved;
  }

  let mergeHoldings =
    state === 'IA' || state === 'SC'
      ? leagueFallback(holdings, officeholders, input.vacancies)
      : state === 'WA'
        ? waElectionFallback(holdings, officeholders, input.vacancies)
        : txResolved !== null
          ? txResolved.holdings
          : holdings;

  if (state === 'CA') {
    const unitKindByKey = new Map(units.map((unit) => [unit.source_key, unit.kind]));
    const caOffices = new Map(
      bodyOffices.map((office) => [
        office.slug,
        {
          jurisdictionKey: office.jurisdictionKey,
          jurisdictionKind: unitKindByKey.get(office.jurisdictionKey) ?? '',
          officeTypeId: office.officeTypeId,
        },
      ]),
    );
    const peopleByKey = new Map(people.map((person) => [person.source_key, person]));
    const existingHolders = officeholders
      .filter((row) => row.until === null)
      .flatMap((row) => {
        const person = peopleByKey.get(row.person_key);
        if (person === undefined) return [];
        const key = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
        return key === null ? [] : [{ officeKey: row.office_key, nameKey: key }];
      });
    const filtered = holdStaleCaliforniaCityBlocks({
      holdings: mergeHoldings,
      existingHolders,
      offices: caOffices,
    });
    if (filtered.heldRows > 0) {
      counts['ca_roster_stale_cities_held'] = filtered.heldCities.length;
      counts['ca_roster_stale_rows_held'] = filtered.heldRows;
      mergeHoldings = filtered.holdings;
    }
  }
  if (state === 'OH') {
    const oneSeat = new Set(
      [...seats].flatMap(([slug, n]) => (n === 1 && !placeholderBodies.has(slug) ? [slug] : [])),
    );
    const oneCounty = oneCountyForEachOffice(mergeHoldings, OH_BOE_LOOKUP.key, (slug) => {
      const fips = refBySlug.get(slug)?.county_geoid ?? null;
      const home = OH_BOE_LOOKUP_COUNTIES.find((county) => county.fips === fips);
      return home === undefined ? null : ohioBoeCountyUrl(home.slug);
    });
    const kept = withoutReplacedOfficers(oneCounty, OH_BOE_LOOKUP.key, oneSeat);
    if (kept.length < mergeHoldings.length) {
      counts['officials_replaced'] = mergeHoldings.length - kept.length;
      mergeHoldings = kept;
    }
  }

  const merged = mergeRosterHolders({
    people,
    officeholders,
    holdings: mergeHoldings,
    seats,
    placeholderBodies,
    placeholderPageBodies,
    derived,
    vacancies: input.vacancies,
  });
  add('', merged.counts);
  appendAll(listed, merged.listed);

  // Charters (paced: the pass reads only the charters due, within its call budget).
  const charters = await refreshCharterState(ctx, state, deps, dryRun, (pass) => {
    add('charters_', pass.counts);
    if (pass.stopped !== null) counts[`charters_stopped_${pass.stopped}`] = 1;
  });
  if (charters.read !== null) {
    const charterUnits: CharterUnit[] = units.flatMap((unit) =>
      unit.kind === 'county' ||
      unit.kind === 'city' ||
      unit.kind === 'township' ||
      unit.kind === 'school_district' ||
      unit.kind === 'special_district'
        ? [{ key: unit.source_key, name: unit.name, kind: unit.kind }]
        : [],
    );
    const read = charters.read.payload.find((row) => row.status === 'hydrated');
    if (read !== undefined)
      record(ROSTER_SOURCE_IDS.charters, charters.read, 'https://corpuslaw.us/');
    const stated = charterFacts(charters.read.payload, charterUnits, input.officeRows);
    add('', stated.counts);
    appendAll(facts, stated.facts);
  }

  // Co-op and pension board calendars, and the pension systems' member counts.
  const pensions = pensionEntries(template, state);
  const listedCoops: CoopSite[] = (
    await rowsOf(ctx, 's02-coops', state, 'jurisdictions', BJurisdictionSchema)
  )
    .filter((unit) => unit.kind === 'coop')
    .map((unit) => ({
      jurisdictionKey: unit.source_key,
      name: unit.name,
      state,
      website: unit.website,
    }));
  const coops = withCoopSites(
    listedCoops,
    await rowsOf(ctx, 's02-coops', state, COOP_SITES_FILE, CoopSiteLeadSchema),
    ctx.today,
  );
  const elections = await refreshed(
    ctx,
    state,
    'elections',
    z.array(CoopElectionRowSchema),
    weekly,
    async (stored) => {
      const previous = stored?.payload ?? [];
      const fresh = await deps.elections(ctx, state, { coops, pensions }, previous);
      const byKey = new Map(previous.map((row) => [row.target_key, row]));
      for (const row of fresh) byKey.set(row.target_key, row);
      return [...byKey.values()].sort((a, b) => byteOrder(a.target_key, b.target_key));
    },
    dryRun,
  );
  const electionRows = elections.read?.payload ?? [];
  if (elections.read !== null) {
    for (const [kind, id] of [
      ['coop', ROSTER_SOURCE_IDS.coops],
      ['pension', ROSTER_SOURCE_IDS.pensions],
    ] as const) {
      const site = electionRows.find((row) => row.kind === kind && row.outcome === 'read')?.site;
      if (site !== undefined && site !== null) record(id, elections.read, site);
    }
  }
  const electorates = electorateFacts(electionRows, pensions, input.refs, state);
  add('', electorates.counts);
  appendAll(facts, electorates.facts);
  counts['election_targets'] = electionRows.length;

  const observedAttempts = new Set<string>();
  for (const attempt of [...merged.attempts, ...linkAttempts]) {
    observedAttempts.add(`${attempt.method}|${attempt.office}|${attempt.field ?? 'sourcedRoster'}`);
  }
  const zeroYieldByScope = new Map<
    string,
    {
      office: string;
      method: RosterZeroYield['method'];
      field?: 'bodyPage' | 'contact';
      checked: string;
      cost: number;
    }
  >();
  for (const item of rosterZeroYields) {
    const key = `${item.method}|${item.office}|${item.field ?? 'sourcedRoster'}`;
    if (observedAttempts.has(key)) continue;
    const existing = zeroYieldByScope.get(key);
    if (!existing) {
      zeroYieldByScope.set(key, {
        office: item.office,
        method: item.method,
        ...(item.field ? { field: item.field } : {}),
        checked: item.checked,
        cost: item.cost,
      });
    } else {
      if (item.checked > existing.checked) existing.checked = item.checked;
      existing.cost += item.cost;
    }
  }
  const zeroYieldAttempts: Attempt[] = [...zeroYieldByScope.values()]
    .sort(
      (a, b) =>
        byteOrder(a.method, b.method) ||
        byteOrder(a.office, b.office) ||
        byteOrder(a.field ?? 'sourcedRoster', b.field ?? 'sourcedRoster'),
    )
    .map((item) => ({
      office: item.office,
      ...(item.field ? { field: item.field } : {}),
      method: item.method,
      checked: item.checked,
      digest: zeroYieldDigest(
        item.office,
        item.method,
        item.field ?? 'sourcedRoster',
        item.checked,
      ),
      rejected: false,
      outcome: 'zero_yield',
      cost: item.cost,
    }));

  const aliases = merged.people.flatMap(personAliases);
  return {
    people: merged.people,
    aliases,
    officeholders: merged.officeholders,
    attempts: [...merged.attempts, ...linkAttempts, ...zeroYieldAttempts],
    capacity: pages.capacity,
    facts,
    listed,
    partyConflicts: merged.partyConflicts ?? [],
    elections: electionRows,
    counts,
    checks,
    datasets,
  };
}

function countyOf(unit: BJurisdiction): string | null {
  const parent = unit.parent_key;
  return parent !== null && /^tiger:county:\d{5}$/.test(parent)
    ? parent.slice('tiger:county:'.length)
    : null;
}

/** The stored special districts of a state. */
export const StoredDistrictsSchema = z.strictObject({
  districts: z.array(SdDistrictSchema).max(50_000),
  holders: z.array(SdHolderRowSchema).max(200_000),
});

// The readers as the command line runs them.

/** A directory's key and its reader, through the fetcher. */
type DirectoryReader = readonly [
  directory: string,
  read: (
    ctx: RunContext,
    browser: LocalBrowser | null,
    units?: readonly BJurisdiction[],
  ) => Promise<DirectoryRead>,
];

/**
 * Directory readers gated by an explicit period, review window, browser session, or owner save in
 * the refresh predicate above. Every other entry in `DIRECTORY_READERS[state]` is always active
 * and triggers an incremental read whenever its outcome is absent from stored state.
 */
const GATED_DIRECTORY_READERS: ReadonlySet<string> = new Set([
  MO_MANUAL.key,
  DC_ANC.key,
  ...ctBooks.map((s) => s.key),
  VT_JP,
  ...vtBooks.map((s) => s.key),
  ...wiTownBooks.map((s) => s.key),
  WI_COUNTY_OFFICERS.key,
  WI_CIRCUIT_CLERKS.key,
  ...mnTownships.map((s) => s.key),
  ...laSources.map((s) => s.key),
  ...ksTownships.map((s) => s.key),
  ...ndTownships.map((s) => s.key),
  VA_SHERIFFS.key,
  VA_CIRCUIT.key,
  ...caCountySources.map((s) => s.key),
  GA_TAX.key,
  GA_SHERIFFS.key,
  GA_CLERKS.key,
  AR_CIRCUITS.key,
  ...arCounties.map((s) => s.key),
  ...okCounties.map((s) => s.key),
  KY_COURTS.key,
  ...kySources.map((s) => s.key),
  SUSSEX_COMMITTEE.key,
  NJ_DCA,
  ...iowaDirectories.map((s) => s.key),
  IL_CIRCUIT_CLERKS.key,
  rockIsland.key,
  ...illinoisTownships.map((s) => s.key),
  SANGAMON_COMMITTEE.key,
  MCHENRY_DEMOCRATIC_PCS.key,
  MACON_DEMOCRATIC_PCS.key,
  WINNEBAGO_REPUBLICAN_PCS.key,
  WILL_COMMITTEE.key,
  ST_CLAIR_DEMOCRATIC_PCS.key,
  KANE_COMMITTEE.key,
  ...IL_PARTY_BATCH3_SOURCES.map((s) => s.key),
  ...IL_PARTY_BATCH16_SOURCES.map((s) => s.key),
  ...MI_PARTY_BATCH16_SOURCES.map((s) => s.key),
  ...NJ_PARTY_BATCH16_SOURCES.map((s) => s.key),
  NYC_COUNCIL.key,
  AK_COUNCILS.key,
  IN_AIM.key,
  OH_COURTS.key,
  ...ohioCommitteeSources.map((s) => s.key),
  ...ohioBatch5Sources.map((s) => s.key),
  ...ohioBatch7Sources.map((s) => s.key),
  HENRY_OH_COMMITTEE.key,
  ...OH_PARTY_BATCH6_SOURCES.map((s) => s.key),
  ...MI_PARTY_BATCH15_SOURCES.map((s) => s.key),
  ...NJ_PARTY_BATCH15_SOURCES.map((s) => s.key),
  ...FL_PARTY_BATCH1_SOURCES.map((s) => s.key),
  ...ohioBatch4Sources.map((s) => s.key),
  ...ohioBatch8Sources.map((s) => s.key),
  ...NJ_PARTY_BATCH2_SOURCES.map((s) => s.key),
  ...ID_PARTY_BATCH2_SOURCES.map((s) => s.key),
  ...MD_PARTY_BATCH3_SOURCES.map((s) => s.key),
  ...PA_PARTY_BATCH3_SOURCES.map((s) => s.key),
  ...TX_PARTY_BATCH6_SOURCES.map((s) => s.key),
  ...WA_PARTY_BATCH5_SOURCES.map((s) => s.key),
  ...idRegisters.map((s) => s.key),
  TWIN_FALLS.key,
  NEZ_PERCE_COMMITTEE.key,
  BINGHAM_COMMITTEE.key,
  CASSIA_COMMITTEE.key,
  MADISON_ID_COMMITTEE.key,
  MD_CARROLL_PARTY.key,
  ...MD_PARTY_BATCH1_SOURCES.map((s) => s.key),
  MD_CALVERT_REPUBLICAN_COMMITTEE.key,
  MULTNOMAH_PCP.key,
  MARION_PCP.key,
  LANE_PCP.key,
  CO_COURTS.key,
  CO_DENVER_COURTS.key,
  WV_COURTS.key,
  PA_PLEAS.key,
  ALLEGHENY_COMMITTEE.key,
  PHILADELPHIA_COMMITTEE.key,
  ...PA_PARTY_BATCH2_SOURCES.map((s) => s.key),
  ...PA_PARTY_BATCH16_SOURCES.map((s) => s.key),
  ...EV_PARTY_BATCH19_SOURCES.map((s) => s.key),
  ...KS_OR_PARTY_BATCH19_SOURCES.map((s) => s.key),
  ...STATE_PARTY_BATCH19_SOURCES.map((s) => s.key),
  ...EV_PARTY_BATCH20_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH20_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES.map((s) => s.key),
  ...PA_PARTY_BATCH17_SOURCES.map((s) => s.key),
  ...EV_PARTY_BATCH21_SOURCES.map((s) => s.key),
  ...PA_PARTY_BATCH21_SOURCES.map((s) => s.key),
  ...OH_PARTY_BATCH21_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.map((s) => s.key),
  ...WV_SOS_PARTY_BATCH23_SOURCES.map((s) => s.key),
  ...COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.map((s) => s.key),
  ...EV_PARTY_BATCH23_SOURCES.map((s) => s.key),
  ...STATE_PARTY_BATCH23_SOURCES.map((s) => s.key),
  ...NJ_PARTY_BATCH17_SOURCES.map((s) => s.key),
  ...MI_PARTY_BATCH17_SOURCES.map((s) => s.key),
  ...IL_PARTY_BATCH17_SOURCES.map((s) => s.key),
  ...CA_PARTY_BATCH17_SOURCES.map((s) => s.key),
  ...AZ_PARTY_BATCH14_SOURCES.map((s) => s.key),
  ...CA_PARTY_BATCH14_SOURCES.map((s) => s.key),
  ...IL_PARTY_BATCH14_SOURCES.map((s) => s.key),
  ...MI_PARTY_BATCH14_SOURCES.map((s) => s.key),
  ...OH_PARTY_BATCH14_SOURCES.map((s) => s.key),
  ...PA_PARTY_BATCH14_SOURCES.map((s) => s.key),
  PA_DCED_OFFICIALS.key,
  SC_DIRECTORY.key,
  SC_DNR.key,
  SC_DEMOCRATIC_CHAIRS.key,
  TX_DEMOCRATIC_CHAIRS.key,
  ...txChairs.map((s) => s.key),
  ...TX_COUNTY_PARTY_CONFIGS.map((s) => s.key),
  ...TX_PARTY_BATCH3_CONFIGS.map((s) => s.key),
  ...TX_PARTY_BATCH4_CONFIGS.map((s) => s.key),
  ...TX_PARTY_BATCH5_SOURCES.map((s) => s.key),
  TX_COURTS,
  TX_DISTRICT,
  TX_STATUTORY,
  ...waElectedSources.map((s) => s.key),
  CLALLAM_PCOS.key,
  WA_KITSAP_DEMOCRATIC_PCOS.key,
  CLARK_PCOS.key,
  CLARK_DEMOCRATIC_PCOS.key,
  ...WA_PARTY_BATCH2_SOURCES.map((s) => s.key),
  WA_LD38_DEMOCRATIC_PCOS.key,
  MS_DIRECTORY.key,
  SD_MANUAL.key,
  TN_COMPTROLLER.key,
  TN_SHERIFFS.key,
]);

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

/** The directory readers of each state. */
const DIRECTORY_READERS: Readonly<Record<string, readonly DirectoryReader[]>> = {
  AK: [
    [AK_COUNCILS.key, readAkCouncils],
    [AK_AML_MUNICIPAL_WEBSITES.key, readAkAmlMunicipalWebsites],
    [AK_JUDGES.key, readAkJudges],
    [AK_JUNEAU_ASSEMBLY.key, readJuneauAssembly],
    [AK_MATSU_ASSEMBLY.key, readMatsuAssembly],
  ],
  AL: [
    [AL_COUNTY_OFFICERS.key, (ctx) => readAlabamaCountyOfficers(ctx)],
    [AL_DOR_OFFICERS.key, readAlDorOfficers],
    [AL_APPELLATE_JUDGES.key, readAlAppellateJudges],
    [AL_OPS_ATTORNEYS.key, readAlOpsAttorneys],
    [AL_DEMOCRATIC_COUNTY_CHAIRS.key, readAlDemocraticCountyChairs],
    [AL_HUNTSVILLE_COUNCIL.key, readAlHuntsvilleCouncil],
    [AL_ALACOURT_JUDGES.key, (ctx) => readAlAlacourtJudges(ctx)],
    [AL_ALM_MUNICIPAL.key, (ctx) => readAlAlmMunicipal(ctx)],
  ],
  AZ: [
    [AZ_MARICOPA_SUPERVISORS.key, readMaricopaSupervisors],
    [AZ_TUCSON_COUNCIL.key, readTucsonCouncil],
    [AZ_CHANDLER_COUNCIL.key, readChandlerCouncil],
    [AZ_SCOTTSDALE_COUNCIL.key, readScottsdaleCouncil],
    [AZ_APPELLATE_JUDGES.key, readAzAppellateJudges],
    [AZ_MARICOPA_JUDGES.key, readAzMaricopaJudges],
    [AZ_ASA_SHERIFFS.key, readAzAsaSheriffs],
    [AZ_MESA_COUNCIL.key, readAzMesaCouncil],
    [AZ_AZLEAGUE_MUNICIPAL.key, readAzAzleagueMunicipal],
    [
      AZ_COCHISE_REPUBLICAN_PRECINCT_COMMITTEEMEN.key,
      (ctx) => readEvPartyBatch19(ctx, 'az-cochise-republican-precinct-committeemen'),
    ],
    [AZ_MARICOPA_REPUBLICAN_LD_CHAIRS.key, (ctx) => readMaricopaRepublicanLdChairs(ctx)],
  ],
  CA: [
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
    [
      CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
      (ctx) => readCaSanDiegoDemocraticCentralCommittee(ctx),
    ],
    [
      CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE.key,
      (ctx) => readCaSanMateoDemocraticCentralCommittee(ctx),
    ],
    [CA_GOV_JUDICIAL_APPOINTMENTS.key, (ctx) => readCaGovJudicialAppointments(ctx)],
  ],
  CO: [
    [CO_COURTS.key, readCoCourts],
    [CO_DENVER_COURTS.key, readDenverCourtJudges],
    [CO_APPELLATE_JUDGES.key, readCoAppellateJudges],
    [CO_DOLA_WEBSITES.key, readCoDolaWebsites],
    [CO_DENVER_COUNCIL.key, readDenverCouncil],
    [CO_CCTPTA_TREASURERS.key, readCoCctptaTreasurers],
    [CO_AURORA_COUNCIL.key, readAuroraCouncil],
    [CO_CCCA_CLERKS.key, (ctx) => readCoCccaClerks(ctx)],
    [CO_CCI_COMMISSIONERS.key, (ctx) => readCoCciCommissioners(ctx)],
    [CO_CML_MUNICIPAL.key, (ctx) => readCoCmlMunicipal(ctx)],
    ...CO_SPECIAL_DISTRICT_BOARD_READERS,
    [CO_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readCoDemocraticCountyChairs(ctx)],
    [CO_DEMOCRATIC_OFFICERS.key, (ctx) => readCoDemocraticOfficers(ctx)],
  ],
  CT: [
    ...ctBooks.map((s): DirectoryReader => [s.key, (ctx) => readCtTown(ctx, s)]),
    [CT_OPM_FORMS.key, readCtOpmForms],
    [CT_OPM_CEOS.key, (ctx) => readCtOpmCeos(ctx)],
    [CT_OPM_TAX_COLLECTORS.key, (ctx) => readCtOpmTaxCollectors(ctx)],
    [CT_GOV_WEBSITES.key, readCtWebsites],
    [CT_PROBATE_JUDGES.key, readCtProbateJudges],
    [CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS.key, readCtGopTownChairs],
    [CT_SOTS_REGISTER.key, (ctx) => readCtSotsRegister(ctx)],
  ],
  DC: [
    [DC_ANC.key, readAncDirectory],
    [DC_COUNCIL_MEMBERS.key, readDcCouncilMembers],
    [DC_SBOE_MEMBERS.key, readDcSboeMembers],
    [DC_DEMOCRATIC_STATE_COMMITTEE.key, readDcDemocraticStateCommittee],
  ],
  DE: [
    [DE_LOCAL_WEBSITES.key, (ctx) => readDelawareLocalWebsites(ctx)],
    [DE_SCHOOL_BOARDS.key, readDeSchoolBoards],
    [DE_SCHOOL_WEBSITES.key, readDeSchoolWebsites],
    [DE_SUSSEX_COUNCIL.key, readSussexCouncil],
    [
      DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
      (ctx) => readDeDemocraticStateExecutiveCommittee(ctx),
    ],
  ],
  HI: [
    [HI_HONOLULU_COUNCIL.key, readHonoluluCouncil],
    [HI_KAUAI_COUNCIL.key, readKauaiCouncil],
    [HI_MAUI_COUNCIL.key, readHiMauiCouncil],
    [HI_JUDICIARY_JUDGES.key, readHiJudiciaryJudges],
  ],
  GA: [
    [GA_SHERIFFS.key, readGaSheriffs],
    [GA_CLERKS.key, readGaClerks],
    [GA_TAX.key, readGaTax],
    [GA_FULTON_COMMISSION.key, readFultonCommission],
    [GA_APPELLATE_JUDGES.key, readGaAppellateJudges],
    [GA_SWCC_SUPERVISORS.key, readGaSwccSupervisors],
    [GA_DEKALB_COMMISSION.key, readDeKalbCommission],
    [GA_ACCG_COUNTY_WEBSITES.key, readGaAccgCountyWebsites],
    [GA_CPCJ_PROBATE_JUDGES.key, readGaCpcjProbateJudges],
    [GA_PACGA_PROSECUTORS.key, readGaPacgaProsecutors],
    [GA_DEMOCRATIC_OFFICERS.key, (ctx) => readGaDemocraticOfficers(ctx)],
    [GA_ETHICS_LOCAL_FILINGS.key, (ctx) => readGaEthicsLocalFilings(ctx)],
  ],
  FL: [
    [FL_DOS.key, () => Promise.resolve(readFloridaDos())],
    [FL_JACKSONVILLE_COUNCIL.key, readJacksonvilleCouncil],
    [FL_TAMPA_COUNCIL.key, readTampaCouncil],
    [FL_STPETE_COUNCIL.key, readStPeteCouncil],
    [FL_MIAMI_OFFICIALS.key, readMiamiOfficials],
    [FL_HILLSBOROUGH_COMMISSION.key, readHillsboroughCommission],
    [FL_PALMBEACH_COMMISSION.key, readPalmBeachCommission],
    [FL_ORLANDO_COUNCIL.key, readOrlandoCouncil],
    [FL_BROWARD_DEMOCRATIC_COMMITTEE.key, readBrowardDemocraticCommittee],
    [FL_BROWARD_REPUBLICAN_COMMITTEE.key, readBrowardRepublicanCommittee],
    [FL_LEE_DEMOCRATIC_COMMITTEE.key, readLeeDemocraticCommittee],
    [FL_FSA_SHERIFFS.key, readFlFsaSheriffs],
    [FL_FSE_SUPERVISORS.key, readFlFseSupervisors],
    [FL_DOR_WEBSITES.key, readFlDorWebsites],
    [FL_FPDA_PUBLIC_DEFENDERS.key, readFlFpdaPublicDefenders],
    [FL_FAC_COMMISSIONERS.key, (ctx) => readFlFacCommissioners(ctx)],
    [FL_11CIR_JUDGES.key, (ctx) => readFl11CirJudges(ctx)],
    [FL_9CIR_JUDGES.key, (ctx) => readFl9CirJudges(ctx)],
    [FL_12CIR_JUDGES.key, (ctx) => readFl12CirJudges(ctx)],
    [FL_19CIR_JUDGES.key, (ctx) => readFl19CirJudges(ctx)],
    [FL_3CIR_JUDGES.key, readFl3CirJudges],
    [FL_4CIR_JUDGES.key, readFl4CirJudges],
    [FL_6CIR_JUDGES.key, readFl6CirJudges],
    [FL_7CIR_JUDGES.key, readFl7CirJudges],
    [FL_10CIR_JUDGES.key, readFl10CirJudges],
    [FL_13CIR_JUDGES.key, (ctx) => readFl13CirJudges(ctx)],
    [FL_14CIR_JUDGES.key, readFl14CirJudges],
    [FL_15CIR_JUDGES.key, readFl15CirJudges],
    [FL_16CIR_JUDGES.key, readFl16CirJudges],
    [FL_5CIR_JUDGES.key, readFl5CirJudges],
    [FL_8CIR_JUDGES.key, readFl8CirJudges],
    [FL_20CIR_JUDGES.key, readFl20CirJudges],
    [FL_1CIR_JUDGES.key, (ctx) => readFl1CirJudges(ctx)],
    [FL_2CIR_JUDGES.key, (ctx) => readFl2CirJudges(ctx)],
    [FL_VOTER_FOCUS_KEY, (ctx) => readFlVoterFocus(ctx)],
    [FL_FAC_COUNTIES.key, (ctx) => readFlFacCounties(ctx)],
    [FL_SPECIAL_DISTRICT_NOTICES.key, (ctx) => readFlSpecialDistrictNotices(ctx)],
    [FL_ETHICS_DISTRICTS.key, (ctx) => readFlEthicsSpecialDistricts(ctx)],
  ],
  ID: [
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
  ],
  IN: [
    [IN_AIM.key, readInAim],
    [IN_IASWCD_SWCD_WEBSITES.key, readInIaswcdSwcdWebsites],
    [IN_IRA_RECORDERS.key, readInIraRecorders],
    [IN_ACCCIND_CLERKS.key, readInAcccindClerks],
    [IN_ICAA_ASSESSORS.key, readInIcaaAssessors],
    [IN_CARMEL_COUNCIL.key, readInCarmelCouncil],
    [IN_COURTS_JUDGES.key, (ctx) => readInCourtsJudges(ctx)],
  ],
  IA: [
    ...iowaDirectories.map((s): DirectoryReader => [s.key, (ctx) => readIowaOfficials(ctx, s)]),
    [IA_LOCAL_WEBSITES.key, (ctx) => readIowaLocalWebsites(ctx)],
    [IA_APPELLATE_JUDGES.key, readIaAppellateJudges],
    [IA_IDALS_SWCD_WEBSITES.key, readIaSwcdWebsites],
    [IA_ICAA_ATTORNEYS.key, readIaIcaaAttorneys],
    [IA_ILR_RECORDERS.key, readIaIlrRecorders],
    [IA_ISSDA_SHERIFFS.key, (ctx) => readIaIssdaSheriffs(ctx)],
    [IA_ISACA_AUDITORS.key, readIaIsacaAuditors],
    [IA_IDALS_SWCD_COMMISSIONERS.key, (ctx) => readIaIdalsSwcdCommissioners(ctx)],
    [
      IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key,
      (ctx) => readIaDemocraticStateCentralCommittee(ctx),
    ],
    [IA_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readIaDemocraticCountyChairs(ctx)],
    [IA_CLARITY_SCHOOL_BOARDS.key, (ctx) => readIaClaritySchoolBoards(ctx)],
  ],
  LA: [
    ...laSources.map((s): DirectoryReader => [s.key, (ctx) => readLaOfficials(ctx, s)]),
    [LA_MUNICIPAL_MAYORS.key, (ctx) => readLouisianaMunicipalMayors(ctx)],
    [LA_LOCAL_OFFICIALS.key, (ctx) => readLaLocalOfficials(ctx)],
    [LA_JUDGES.key, (ctx) => readLaJudges(ctx)],
    [LA_EBR_SCHOOL_BOARDS.key, readLaEbrSchoolBoards],
    [LA_EBR_COUNCILS.key, readLaEbrCouncils],
    [LA_NEW_ORLEANS_COUNCIL.key, readLaNewOrleansCouncil],
    [LA_LCCA_CLERKS.key, readLaLccaClerks],
    [LA_LSA_SHERIFFS.key, readLaLsaSheriffs],
    [LA_LDAA_ATTORNEYS.key, readLaLdaaAttorneys],
    [LA_LAA_ASSESSORS.key, readLaLaaAssessors],
    [
      LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key,
      (ctx) => readLaDemocraticStateCentralCommittee(ctx),
    ],
  ],
  MA: [
    [MA_BOSTON_COUNCIL.key, readBostonCouncil],
    [MA_MACD_CONSERVATION_WEBSITES.key, readMaMacdConservationWebsites],
    [MA_MSA_SHERIFFS.key, readMaMsaSheriffs],
    [MA_SOMERVILLE_COUNCIL.key, readMaSomervilleCouncil],
    [MA_DEMOCRATIC_LOCAL_COMMITTEE_CHAIRS.key, readMassDemsLocalChairs],
    [MA_REPUBLICAN_LOCAL_COMMITTEE_CHAIRS.key, readMassGopLocalChairs],
    [MA_REPUBLICAN_STATE_COMMITTEE.key, readMassGopStateCommittee],
    [MA_DEMOCRATIC_STATE_COMMITTEE.key, readMassDemsStateCommittee],
    [MA_DLS_OFFICIALS.key, (ctx) => readMaDlsOfficials(ctx)],
  ],
  ME: [
    [ME_MCCA_COUNTY_OFFICIALS.key, readMeMccaCountyOfficials],
    [ME_MPA_DISTRICT_ATTORNEYS.key, readMeMpaDistrictAttorneys],
    [ME_MACD_CONSERVATION_WEBSITES.key, readMeMacdConservationWebsites],
    [ME_MRDA_DEEDS_WEBSITES.key, readMeMrdaDeedsWebsites],
    [ME_DEMOCRATIC_STATE_COMMITTEE.key, readMeDemocraticStateCommittee],
  ],
  MD: [
    [MD_MANUAL.key, (ctx) => readMarylandManual(ctx)],
    [MD_CARROLL_PARTY.key, readCarrollParty],
    [MD_MANUAL_DEMOCRATIC_CENTRAL_COMMITTEES.key, readMdManualDemocraticCentralCommittees],
    [MD_MANUAL_REPUBLICAN_CENTRAL_COMMITTEES.key, readMdManualRepublicanCentralCommittees],
    [MD_MONTGOMERY_COUNCIL.key, readMontgomeryCouncil],
    [MD_FREDERICK_PARTY.key, readFrederickParty],
    [MD_ANNE_ARUNDEL_PARTY.key, readAnneArundelParty],
    [MD_CALVERT_REPUBLICAN_COMMITTEE.key, readCalvertParty],
    [MD_MSA_SHERIFFS.key, readMdMsaSheriffs],
    [MD_MML_WEBSITES.key, readMdMmlWebsites],
    [MD_MONTGOMERY_DEM_PARTY.key, readMontgomeryDemocraticCommittee],
    [MD_BALTIMORE_GOP_PARTY.key, readBaltimoreRepublicanCommittee],
    [MD_WORCESTER_DEM_PARTY.key, readWorcesterDemocraticCommittee],
    [MD_PRINCEGEORGES_COUNCIL.key, readMdPrinceGeorgesCouncil],
    [MD_MONTGOMERY_SCHOOL_BOARD.key, readMdMontgomerySchoolBoard],
    [MD_MSA_CIRCUIT_JUDGES.key, (ctx) => readMdMsaCircuitJudges(ctx)],
    [MD_MSA_COURT_OFFICERS.key, (ctx) => readMdMsaCourtOfficers(ctx)],
    [MD_MSA_APPELLATE_JUDGES.key, (ctx) => readMdMsaAppellateJudges(ctx)],
  ],
  MI: [
    [MI_SOS.key, () => Promise.resolve(readMichiganSos())],
    [MI_MAC_COUNTY_WEBSITES.key, readMiMacCountyWebsites],
    [MI_MACOMB_SCHOOL_BOARDS.key, readMiMacombSchoolBoards],
    [MI_MACOMB_TOWNSHIPS.key, readMiMacombTownships],
    [MI_LIVINGSTON_TOWNSHIPS.key, readMiLivingstonTownships],
    ...MI_TOWNSHIP_REBUILD_READERS,
    [MI_WASHTENAW_DEMOCRATIC_DELEGATES.key, readMiWashtenawDemocraticDelegates],
    [MI_WASHTENAW_REPUBLICAN_DELEGATES.key, readMiWashtenawRepublicanDelegates],
    [MI_CLINTON_DEMOCRATIC_DELEGATES.key, readMiClintonDemocraticDelegates],
    [MI_GRAND_TRAVERSE_DEMOCRATIC_DELEGATES.key, readMiGrandTraverseDemocraticDelegates],
    [MI_PAAM_PROSECUTORS.key, readMiPaamProsecutors],
    [MI_MSA_SHERIFFS.key, readMiMsaSheriffs],
    [MI_WAYNE_DEMOCRATIC_DELEGATES.key, (ctx) => readMiWayneDemocraticDelegates(ctx)],
    [MI_WAYNE_REPUBLICAN_DELEGATES.key, (ctx) => readMiWayneRepublicanDelegates(ctx)],
    [MI_ST_CLAIR_DEMOCRATIC_DELEGATES.key, (ctx) => readMiStClairDemocraticDelegates(ctx)],
    [MI_ST_CLAIR_REPUBLICAN_DELEGATES.key, (ctx) => readMiStClairRepublicanDelegates(ctx)],
    [MI_MONTCALM_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMontcalmDemocraticDelegates(ctx)],
    [MI_MONTCALM_REPUBLICAN_DELEGATES.key, (ctx) => readMiMontcalmRepublicanDelegates(ctx)],
    [MI_JACKSON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiJacksonDemocraticDelegates(ctx)],
    [MI_JACKSON_REPUBLICAN_DELEGATES.key, (ctx) => readMiJacksonRepublicanDelegates(ctx)],
    [MI_MUSKEGON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMuskegonDemocraticDelegates(ctx)],
    [MI_MUSKEGON_REPUBLICAN_DELEGATES.key, (ctx) => readMiMuskegonRepublicanDelegates(ctx)],
    [MI_LENAWEE_DEMOCRATIC_DELEGATES.key, (ctx) => readMiLenaweeDemocraticDelegates(ctx)],
    [MI_LENAWEE_REPUBLICAN_DELEGATES.key, (ctx) => readMiLenaweeRepublicanDelegates(ctx)],
    [MI_MACOMB_DEMOCRATIC_DELEGATES.key, (ctx) => readMiMacombDemocraticDelegates(ctx)],
    [MI_MACOMB_REPUBLICAN_DELEGATES.key, (ctx) => readMiMacombRepublicanDelegates(ctx)],
    [MI_OTTAWA_DEMOCRATIC_DELEGATES.key, (ctx) => readMiOttawaDemocraticDelegates(ctx)],
    [MI_OTTAWA_REPUBLICAN_DELEGATES.key, (ctx) => readMiOttawaRepublicanDelegates(ctx)],
    [MI_OAKLAND_DEMOCRATIC_OFFICERS.key, readOaklandDemocraticOfficers],
    [MI_OAKLAND_DEMOCRATIC_DELEGATES.key, (ctx) => readMiOaklandDemocraticDelegates(ctx)],
    [MI_OAKLAND_REPUBLICAN_DELEGATES.key, (ctx) => readMiOaklandRepublicanDelegates(ctx)],
    [MI_LIVINGSTON_DEMOCRATIC_DELEGATES.key, (ctx) => readMiLivingstonDemocraticDelegates(ctx)],
    [MI_LIVINGSTON_REPUBLICAN_DELEGATES.key, (ctx) => readMiLivingstonRepublicanDelegates(ctx)],
    [MI_SAGINAW_DEMOCRATIC_DELEGATES.key, (ctx) => readMiSaginawDemocraticDelegates(ctx)],
    [MI_SAGINAW_REPUBLICAN_DELEGATES.key, (ctx) => readMiSaginawRepublicanDelegates(ctx)],
    [MI_MACDC_DRAIN_COMMISSIONERS.key, (ctx) => readMiMacdcDrainCommissioners(ctx)],
    [MI_BAY_DEMOCRATIC_DELEGATES.key, (ctx) => readMiBayDemocraticDelegates(ctx)],
    [MI_BAY_REPUBLICAN_DELEGATES.key, (ctx) => readMiBayRepublicanDelegates(ctx)],
    [MI_OAKLAND_COMMISSION.key, readMiOaklandCommission],
    [MI_DETROIT_COUNCIL.key, readMiDetroitCouncil],
    [MI_EV_PRECINCT_DELEGATES.key, readMiEvPrecinctDelegates],
    [
      MI_KENT_PRECINCT_DELEGATES.key,
      (ctx) => readEvPartyBatch19(ctx, 'mi-kent-precinct-delegates'),
    ],
    [
      MI_KALAMAZOO_PRECINCT_DELEGATES.key,
      (ctx) => readEvPartyBatch19(ctx, 'mi-kalamazoo-precinct-delegates'),
    ],
    [
      MI_MIDLAND_PRECINCT_DELEGATES.key,
      (ctx) => readEvPartyBatch19(ctx, 'mi-midland-precinct-delegates'),
    ],
    [
      MI_MONROE_PRECINCT_DELEGATES.key,
      (ctx) => readEvPartyBatch19(ctx, 'mi-monroe-precinct-delegates'),
    ],
    ...MI_BATCH23_READERS,
    [MI_CALHOUN_PRECINCT_DELEGATES.key, (ctx) => readMiCalhounPrecinctDelegates(ctx)],
  ],
  MN: [
    [MN_SOS.key, () => Promise.resolve(readMinnesotaSos())],
    [MN_MINNEAPOLIS_COUNCIL.key, readMinneapolisCouncil],
    [MN_AMC_CHAIRS.key, readMnAmcChairs],
    [MN_AMC_WEBSITES.key, readMnAmcWebsites],
    ...mnTownships.map((s): DirectoryReader => [s.key, (ctx) => readTownships(ctx, s)]),
    [MN_FREEBORN_TOWNSHIPS.key, readMnFreebornTownships],
    [MN_CLAY_TOWNSHIPS.key, readMnClayTownships],
    [MN_CROWWING_TOWNSHIPS.key, readMnCrowWingTownships],
    [MN_BENTON_TOWNSHIPS.key, readMnBentonTownships],
    [MN_SIBLEY_TOWNSHIPS.key, readMnSibleyTownships],
    [MN_FILLMORE_TOWNSHIPS.key, readMnFillmoreTownships],
    [MN_MURRAY_TOWNSHIPS.key, readMnMurrayTownships],
    [MN_STPAUL_COUNCIL.key, readStPaulCouncil],
    [MN_MASWCD_SWCD_WEBSITES.key, readMnMaswcdSwcdWebsites],
    ...MN_BATCH23_READERS,
    [MN_CFB_OFFICIALS.key, (ctx) => readMnCfbOfficials(ctx)],
    [
      MN_SOS_SCHOOL_BOARDS.key,
      (ctx, _browser, units) =>
        readMnSosSchoolBoards(ctx, {
          ...(units !== undefined && units.length > 0
            ? { districtNames: mnDistrictNamesFromUnits(units) }
            : {}),
        }),
    ],
  ],
  MO: [
    [MO_MANUAL.key, readMissouriManual],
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
  ],
  MS: [
    [MS_DIRECTORY.key, readMississippi],
    [MS_MSCHCA_CHANCERY_CLERKS.key, readMsMschcaChanceryClerks],
    [MS_MSA_SHERIFFS.key, readMsMsaSheriffs],
    [MS_JACKSON_COUNCIL.key, readMsJacksonCouncil],
    [MS_BILOXI_COUNCIL.key, readMsBiloxiCouncil],
  ],
  MT: [
    [MT_DISTRICT_CLERKS.key, (ctx) => readMontanaDistrictClerks(ctx)],
    [MT_SUPREME_COURT.key, readMtSupremeCourt],
    [MT_CONSERVATION_SUPERVISORS.key, readMtConservationSupervisors],
    [MT_MACO_COUNTY_WEBSITES.key, readMtMacoCountyWebsites],
    [MT_DEMOCRATIC_COUNTY_OFFICERS.key, readMtDemocraticCountyOfficers],
    [MT_OPI_TRUSTEES.key, (ctx) => readMtOpiTrustees(ctx)],
  ],
  KS: [
    ...ksTownships.map((s): DirectoryReader => [s.key, (ctx) => readKsTownships(ctx, s)]),
    [KS_COUNTY_CLERKS.key, (ctx) => readKansasCountyClerks(ctx)],
    [KS_KRODA_REGISTERS_OF_DEEDS.key, readKsKrodaRegistersOfDeeds],
    [KS_KSA_SHERIFFS.key, readKsKsaSheriffs],
    [KS_WYANDOTTE_PRECINCT_COMMITTEE.key, readWyandotteCommittee],
    [KS_JOHNSON_PRECINCT_COMMITTEE.key, readKsJohnsonPrecinctCommittee],
    [KS_SEDGWICK_PRECINCT_COMMITTEE.key, readKsSedgwickPrecinctCommittee],
    [KS_SALINE_PRECINCT_COMMITTEE.key, (ctx) => readKsSalinePrecinctCommittee(ctx)],
    [KS_JEFFERSON_PRECINCT_COMMITTEE.key, (ctx) => readKsJeffersonPrecinctCommittee(ctx)],
    [
      KS_COWLEY_DEMOCRATIC_PRECINCT_COMMITTEE.key,
      (ctx) => readKsCowleyDemocraticPrecinctCommittee(ctx),
    ],
    [
      KS_COWLEY_REPUBLICAN_PRECINCT_COMMITTEE.key,
      (ctx) => readKsCowleyRepublicanPrecinctCommittee(ctx),
    ],
    [KS_CRAWFORD_PRECINCT_COMMITTEE.key, (ctx) => readKsCrawfordPrecinctCommittee(ctx)],
    [KS_FRANKLIN_PRECINCT_COMMITTEE.key, (ctx) => readKsFranklinPrecinctCommittee(ctx)],
    [KS_KSDE_SCHOOL_BOARDS.key, (ctx) => readKansasKsdeSchoolBoards(ctx)],
    [KS_EVEN_YEAR_CITIES_SOURCE.key, (ctx) => readKsEvenYearCities(ctx)],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'KS')],
  ],
  ND: [
    ...ndTownships.map((s): DirectoryReader => [s.key, (ctx) => readNdTownships(ctx, s)]),
    [ND_BARNES_TOWNSHIPS.key, readNdBarnesTownships],
    [ND_CITY_WEBSITES.key, (ctx) => readNorthDakotaCityWebsites(ctx)],
    [ND_COURTS_OFFICERS.key, (ctx) => readNorthDakotaCourtOfficers(ctx)],
    [ND_JUDGES.key, readNdJudges],
    [ND_COUNTY_AUDITORS.key, (ctx) => readNdCountyAuditors(ctx)],
    [ND_NDACO_COMMISSIONERS.key, readNdNdacoCommissioners],
    [ND_NDACO_COUNTY_WEBSITES.key, readNdNdacoCountyWebsites],
    [
      ND_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
      (ctx) => readStatePartyBatch19(ctx, 'nd-republican-executive-committee'),
    ],
    ...ND_BATCH23_READERS,
  ],
  NC: [
    [NC_SOG_FORMS.key, (ctx) => readNorthCarolinaForms(ctx)],
    [NC_COUNTY_WEBSITES.key, (ctx) => readNorthCarolinaCountyWebsites(ctx)],
    [NC_BOE_WEBSITES.key, (ctx) => readNcBoeWebsites(ctx)],
    [NC_SWCD_SUPERVISORS.key, readNcSwcdSupervisors],
    [NC_CHARLOTTE_COUNCIL.key, readCharlotteCouncil],
    [NC_NCSA_SHERIFFS.key, readNcNcsaSheriffs],
    [NC_DEMOCRATIC_COUNTY_CHAIRS.key, readNcDemocraticCountyChairs],
    [NC_BUNCOMBE_DEMOCRATIC_COMMITTEE.key, readBuncombeDemocraticCommittee],
    [NC_NCARD_REGISTERS.key, readNcNcardRegisters],
    [NC_NCCDA_ATTORNEYS.key, readNcNccdaAttorneys],
    [NC_DEMOCRATIC_OFFICERS.key, (ctx) => readNcDemocraticOfficers(ctx)],
    [NC_REPUBLICAN_OFFICERS.key, (ctx) => readNcRepublicanOfficers(ctx)],
  ],
  NE: [
    [NE_DOR_ASSESSORS.key, readNeDorAssessors],
    [NE_NECAA_COUNTY_ATTORNEYS.key, readNeNecaaCountyAttorneys],
    [NE_NSA_SHERIFFS.key, readNeNsaSheriffs],
    [NE_LONM_WEBSITES.key, readNeLonmWebsites],
    [NE_JUDICIAL_DISTRICT_CLERKS.key, readNeJudicialDistrictClerks],
    [NE_JUDICIAL_JUDGES.key, readNeJudicialJudges],
    [
      NE_DEMOCRATIC_COUNTY_CHAIRS.key,
      (ctx) => readStatePartyBatch19(ctx, 'ne-democratic-county-chairs'),
    ],
  ],
  NH: [
    [NH_NHACD_CONSERVATION_WEBSITES.key, readNhNhacdConservationWebsites],
    [NH_NHSA_SHERIFFS.key, readNhNhsaSheriffs],
    [NH_NHDEEDS_REGISTERS.key, readNhNhdeedsRegisters],
    [NH_CONCORD_COUNCIL.key, readNhConcordCouncil],
    [NH_DEMOCRATIC_OFFICERS.key, (ctx) => readNhDemocraticOfficers(ctx)],
  ],
  NM: [
    [NM_COUNTY_CLERKS.key, (ctx) => readNewMexicoCountyClerks(ctx)],
    [NM_APPELLATE_JUDGES.key, readNmAppellateJudges],
    [NM_MUNICIPAL_WEBSITES.key, readNmMunicipalWebsites],
    [NM_COUNTIES_OFFICERS.key, readNmCountiesOfficers],
    [NM_COUNTIES_COMMISSIONERS.key, readNmCountiesCommissioners],
    [NM_ALBUQUERQUE_COUNCIL.key, readNmAlbuquerqueCouncil],
    [NM_DISTRICT_JUDGES.key, (ctx) => readNmDistrictJudges(ctx)],
    [NM_METRO_JUDGES.key, (ctx) => readNmMetroJudges(ctx)],
    [NM_DEMOCRATIC_COUNTY_OFFICERS.key, (ctx) => readNmDemocraticCountyOfficers(ctx)],
  ],
  NV: [
    [NV_CLARK_COMMISSION.key, readClarkCommission],
    [NV_LAS_VEGAS_COUNCIL.key, readLasVegasCouncil],
    [NV_SCHOOL_WEBSITES.key, (ctx) => readNvSchoolWebsites(ctx)],
    [NV_NACO_OFFICIALS.key, (ctx) => readNvNacoOfficials(ctx)],
    [NV_LEAGUE_MUNICIPAL.key, readNvLeagueMunicipal],
    [
      NV_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key,
      (ctx) => readNvDemocraticStateCentralCommittee(ctx),
    ],
    [NV_REPUBLICAN_COUNTY_CHAIRS.key, (ctx) => readNvRepublicanCountyChairs(ctx)],
  ],
  NY: [
    [NY_DOS_HANDBOOK.key, (ctx) => readNewYorkHandbook(ctx)],
    [NY_LOCALITY_WEBSITES.key, (ctx) => readNewYorkLocalityWebsites(ctx)],
    [NY_PUBLIC_AUTHORITIES_WEBSITES.key, readNyAuthoritiesWebsites],
    [NYC_COUNCIL.key, readNycCouncil],
    [NYC_POLICYMAKERS.key, readNycPolicymakers],
    [NY_DAASNY_DISTRICT_ATTORNEYS.key, readNyDaasnyDistrictAttorneys],
    [NY_MONROE_LEGISLATURE.key, readMonroeLegislature],
    [NY_MONROE_TOWNS.key, readNyMonroeTowns],
    [NY_NYSSA_SHERIFFS.key, readNyNyssaSheriffs],
    [NY_ERIE_LEGISLATURE.key, readNyErieLegislature],
    [NY_ERIE_SCHOOLS.key, (ctx) => readNyErieSchools(ctx)],
    [
      NY_DEMOCRATIC_STATE_COMMITTEE.key,
      (ctx) => readStatePartyBatch19(ctx, 'ny-democratic-state-committee'),
    ],
    [
      NY_DEMOCRATIC_COUNTY_CHAIRS.key,
      (ctx) => readStatePartyBatch19(ctx, 'ny-democratic-county-chairs'),
    ],
    [NY_ROCKLAND_COUNTY_COMMITTEE.key, (ctx) => readNyRocklandEvCountyCommittee(ctx)],
    [
      NY_WESTCHESTER_DEMOCRATIC_COUNTY_COMMITTEE.key,
      (ctx) => readNyWestchesterEvCountyCommittee(ctx),
    ],
    ...NY_BATCH23_READERS,
    [
      NY_ONEIDA_REPUBLICAN_COMMITTEE.key,
      (ctx) => readEvPartyBatch23(ctx, 'ny-oneida-republican-committee'),
    ],
    [
      NY_CATTARAUGUS_REPUBLICAN_COMMITTEE.key,
      (ctx) => readEvPartyBatch23(ctx, 'ny-cattaraugus-republican-committee'),
    ],
    [
      NY_PUTNAM_COUNTY_COMMITTEE.key,
      (ctx) => readEvPartyBatch23(ctx, 'ny-putnam-county-committee'),
    ],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'NY')],
  ],
  NJ: [
    [NJ_DCA, readNjMayors],
    [NJ_DOS_COUNTY_CLERKS.key, readNjCountyClerks],
    [SUSSEX_COMMITTEE.key, readSussex],
    [NJ_DEMOCRATIC_COUNTY_CHAIRS.key, readNjDemocraticCountyChairs],
    [NJ_DEMOCRATIC_STATE_COMMITTEE.key, readNjDemocraticStateCommittee],
    [NJ_REPUBLICAN_COUNTY_CHAIRS.key, readNjRepublicanCountyChairs],
    [NJ_UNION_DEMOCRATIC_COMMITTEE.key, readNjUnionDemocraticCommittee],
    [NJ_UNION_REPUBLICAN_COMMITTEE.key, readNjUnionRepublicanCommittee],
    [NJ_MORRIS_DEMOCRATIC_COMMITTEE.key, readMorrisDemocraticCommittee],
    [NJ_MORRIS_REPUBLICAN_COMMITTEE.key, readMorrisRepublicanCommittee],
    [NJ_ATLANTIC_DEMOCRATIC_COMMITTEE.key, readAtlanticDemocraticCommittee],
    [NJ_ATLANTIC_REPUBLICAN_COMMITTEE.key, readAtlanticRepublicanCommittee],
    [NJ_HUNTERDON_DEMOCRATIC_CHAIRS.key, readHunterdonDemocraticChairs],
    [NJ_GOV_WEBSITES.key, readNjWebsites],
    [NJ_JERSEYCITY_COUNCIL.key, readJerseyCityCouncil],
    [NJ_HUNTERDON_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjHunterdonDemocraticCommittee(ctx)],
    [NJ_HUNTERDON_REPUBLICAN_COMMITTEE.key, (ctx) => readNjHunterdonRepublicanCommittee(ctx)],
    [NJ_BURLINGTON_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjBurlingtonDemocraticCommittee(ctx)],
    [NJ_CAMDEN_REPUBLICAN_COMMITTEE.key, (ctx) => readNjCamdenRepublicanCommittee(ctx)],
    [NJ_ESSEX_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjEssexDemocraticCommittee(ctx)],
    [NJ_SOMERSET_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjSomersetDemocraticCommittee(ctx)],
    [NJ_CUMBERLAND_REPUBLICAN_COMMITTEE.key, (ctx) => readNjCumberlandRepublicanCommittee(ctx)],
    [NJ_COANJ_OFFICERS.key, readNjCoanjOfficers],
    [NJ_OCEAN_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjOceanDemocraticCommittee(ctx)],
    [NJ_OCEAN_REPUBLICAN_COMMITTEE.key, (ctx) => readNjOceanRepublicanCommittee(ctx)],
    [NJ_DOE_SCHOOL_ETHICS.key, (ctx) => readNjDoeSchoolEthics(ctx)],
    [NJ_DCA_FDS.key, (ctx) => readNjDcaFds(ctx)],
  ],
  KY: [
    ...kySources.map((s): DirectoryReader => [s.key, (ctx) => readKentucky(ctx, s)]),
    [KY_COURTS.key, readKyCourts],
    [KY_APPELLATE_JUDGES.key, readKyAppellateJudges],
    [KY_COUNTY_WEBSITES.key, (ctx) => readKentuckyCountyWebsites(ctx)],
    [KY_DOR_PVA.key, (ctx) => readKyDorPva(ctx)],
    [KY_KACO_OFFICIALS.key, readKyKacoOfficials],
  ],
  AR: [
    [AR_CIRCUITS.key, readCircuitJudges],
    [AR_APPELLATE_JUDGES.key, readArAppellateJudges],
    ...arCounties.map((s): DirectoryReader => [s.key, (ctx) => readArkansas(ctx, s)]),
    [AR_SCHOOL_WEBSITES.key, (ctx) => readArSchoolWebsites(ctx)],
    [AR_ARACD_MEETINGS.key, readArArcdMeetings],
    [AR_AAC_COUNTY_OFFICERS.key, (ctx) => readArAacCountyOfficers(ctx)],
    [AR_DISTRICT_JUDGES.key, (ctx) => readArDistrictJudges(ctx)],
    [AR_ADE_SCHOOL_BOARDS.key, (ctx) => readArAdeSchoolBoards(ctx)],
    [
      AR_DEMOCRATIC_EXECUTIVE_COMMITTEE.key,
      (ctx) => readStatePartyBatch19(ctx, 'ar-democratic-executive-committee'),
    ],
  ],
  OK: [
    [OK_OKC_COUNCIL.key, readOkcCouncil],
    [OK_DAC_ATTORNEYS.key, readOkDacAttorneys],
    ...okCounties.map((s): DirectoryReader => [s.key, (ctx) => readOklahoma(ctx, s)]),
    [OK_TULSA_COUNCIL.key, readTulsaCouncil],
    [OK_SCHOOL_WEBSITES.key, (ctx) => readOkSchoolWebsites(ctx)],
    [OK_OSDE_BOARD_PRESIDENTS.key, readOkOsdeBoardPresidents],
    [OK_CAAOK_ASSESSORS.key, readOkCaaokAssessors],
    [OK_CTAO_TREASURERS.key, readOkCtaoTreasurers],
    [OK_SEB_COUNTY_OFFICERS.key, (ctx) => readOkSebCountyOfficers(ctx)],
    [OK_SEB_JUDGES.key, (ctx) => readOkSebJudges(ctx)],
  ],
  OH: [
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
    ...ohioCommitteeSources.map((s): DirectoryReader => [
      s.key,
      (ctx) => readOhioCommittee(ctx, s),
    ]),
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
    [
      OH_STARK_DEMOCRATIC_CENTRAL_COMMITTEE.key,
      (ctx) => readOhStarkDemocraticCentralCommittee(ctx),
    ],
    [OH_SANDUSKY_CENTRAL_COMMITTEE.key, (ctx) => readOhSanduskyCentralCommittee(ctx)],
    [OH_OTTAWA_CENTRAL_COMMITTEE.key, (ctx) => readOhOttawaCentralCommittee(ctx)],
    [OH_CLERMONT_CENTRAL_COMMITTEE.key, (ctx) => readOhClermontCentralCommittee(ctx)],
    [OH_TRUMBULL_CENTRAL_COMMITTEE.key, (ctx) => readOhTrumbullCentralCommittee(ctx)],
    [OH_WOOD_DEMOCRATIC_CENTRAL_COMMITTEE.key, (ctx) => readOhWoodDemocraticCentralCommittee(ctx)],
    [OH_WOOD_REPUBLICAN_CENTRAL_COMMITTEE.key, (ctx) => readOhWoodRepublicanCentralCommittee(ctx)],
    [OH_DEMOCRATIC_OFFICERS.key, (ctx) => readOhDemocraticOfficers(ctx)],
    ...OH_BATCH23_READERS,
  ],
  OR: [
    [OR_PORTLAND_COUNCIL.key, readPortlandCouncil],
    [MULTNOMAH_PCP.key, readMultnomah],
    [LANE_PCP.key, readLane],
    [MARION_PCP.key, readMarion],
    [OR_BLUEBOOK_COUNTIES.key, (ctx) => readOregonBlueBookCounties(ctx)],
    [OR_BLUEBOOK_CITIES.key, (ctx) => readOrBlueBookCities(ctx)],
    [OR_ODA_SWCD_DIRECTORS.key, readOrOdaSwcdDirectors],
    [OR_OPENDATA_LIBRARY_DISTRICTS.key, readOrLibraryDistricts],
    [OR_MULTNOMAH_COMMISSION.key, readMultnomahCommission],
    [OR_JUDGES.key, readOrJudges],
    [OR_ODA_SWCD.key, (ctx) => readOrOdaSwcd(ctx)],
    [OR_OSSA_SHERIFFS.key, readOrOssaSheriffs],
    [OR_METRO_COUNCIL.key, readOrMetroCouncil],
    [OR_CLACKAMAS_PCP.key, readOrClackamasPcp],
    [OR_DEMOCRATIC_OFFICERS.key, (ctx) => readStatePartyBatch19(ctx, 'or-democratic-officers')],
    [
      OR_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
      (ctx) => readStatePartyBatch19(ctx, 'or-democratic-congressional-chairs'),
    ],
    [OR_JACKSON_DEMOCRATIC_PCP.key, (ctx) => readOrJacksonDemocraticPcp(ctx)],
    [OR_JACKSON_REPUBLICAN_PCP.key, (ctx) => readOrJacksonRepublicanPcp(ctx)],
    [OR_YAMHILL_PCP.key, (ctx) => readOrYamhillPcp(ctx)],
    [OR_BENTON_DEMOCRATIC_PCP.key, (ctx) => readOrBentonDemocraticPcp(ctx)],
    [OR_BENTON_REPUBLICAN_PCP.key, (ctx) => readOrBentonRepublicanPcp(ctx)],
    [OR_POLK_DEMOCRATIC_PCP.key, (ctx) => readOrPolkDemocraticPcp(ctx)],
    [OR_POLK_REPUBLICAN_PCP.key, (ctx) => readOrPolkRepublicanPcp(ctx)],
    [OR_UMATILLA_REPUBLICAN_PCP.key, (ctx) => readOrUmatillaRepublicanPcp(ctx)],
    [OR_TILLAMOOK_DEMOCRATIC_PCP.key, (ctx) => readOrTillamookDemocraticPcp(ctx)],
    [OR_TILLAMOOK_REPUBLICAN_PCP.key, (ctx) => readOrTillamookRepublicanPcp(ctx)],
    [OR_CLATSOP_PCP.key, (ctx) => readOrClatsopPcp(ctx)],
    [OR_OGEC_OFFICIALS.key, (ctx) => readOrOgecOfficials(ctx)],
  ],
  PA: [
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
    [PA_PCCD_CONSTABLES.key, (ctx) => readPaPccdConstables(ctx)],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'PA')],
  ],
  IL: [
    ...illinoisTownships.map((s): DirectoryReader => [
      s.key,
      (ctx) => readIllinoisTownships(ctx, s),
    ]),
    [IL_DEKALB_TOWNSHIPS.key, readIlDeKalbTownships],
    [IL_WHITESIDE_TOWNSHIPS.key, readIlWhitesideTownships],
    [IL_CIRCUIT_CLERKS.key, readIllinoisCircuitClerks],
    [IL_COOK_OFFICIALS.key, readIlCookOfficials],
    [IL_COOK_CIRCUIT_JUDGES.key, readIlCookCircuitJudges],
    [IL_APPELLATE_JUDGES.key, readIlAppellateJudges],
    [IL_COOK_WEBSITES.key, readCookMunicipalWebsites],
    [rockIsland.key, (ctx) => readIllinoisRegister(ctx, rockIsland)],
    [SANGAMON_COMMITTEE.key, readSangamon],
    [MCHENRY_DEMOCRATIC_PCS.key, readMcHenryDemocraticPcs],
    [MACON_DEMOCRATIC_PCS.key, readMaconDemocraticPcs],
    [WINNEBAGO_REPUBLICAN_PCS.key, readWinnebagoRepublicanPcs],
    [WILL_COMMITTEE.key, readWillCommittee],
    [ST_CLAIR_DEMOCRATIC_PCS.key, readStClairCommittee],
    [KANE_COMMITTEE.key, readKane],
    [IL_SUPREME_COURT.key, readIlSupremeCourt],
    [IL_DEKALB_COMMITTEE.key, readDeKalbCommittee],
    [IL_LIVINGSTON_COMMITTEE.key, readLivingstonCommittee],
    [IL_RANDOLPH_COMMITTEE.key, readRandolphCommittee],
    [IL_ISA_SHERIFFS.key, readIlIsaSheriffs],
    [
      IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlDuPageDemocraticCommitteepersons(ctx),
    ],
    [
      IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlDuPageRepublicanCommitteepersons(ctx),
    ],
    [
      IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlMadisonDemocraticCommitteepersons(ctx),
    ],
    [
      IL_MADISON_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlMadisonRepublicanCommitteepersons(ctx),
    ],
    [
      IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlMcHenryRepublicanCommitteepersons(ctx),
    ],
    [
      IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlKankakeeDemocraticCommitteepersons(ctx),
    ],
    [
      IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlKankakeeRepublicanCommitteepersons(ctx),
    ],
    [
      IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlBloomingtonDemocraticCommitteepersons(ctx),
    ],
    [
      IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlBloomingtonRepublicanCommitteepersons(ctx),
    ],
    [IL_ILSAAP_STATES_ATTORNEYS.key, (ctx) => readIlIlsaapStatesAttorneys(ctx)],
    [IL_CHICAGO_ALDERPERSONS.key, readIlChicagoAlderpersons],
    [IL_IARSS_SUPERINTENDENTS.key, readIlIarssSuperintendents],
    [IL_COOK_DEMOCRATIC_COMMITTEEPERSONS.key, readCookDemocraticCommitteepersons],
    [IL_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readIlDemocraticCountyChairs(ctx)],
    [
      IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlWilliamsonDemocraticCommitteepersons(ctx),
    ],
    [
      IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlWilliamsonRepublicanCommitteepersons(ctx),
    ],
    [
      IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlTazewellDemocraticCommitteepersons(ctx),
    ],
    [IL_LASALLE_PRECINCT_COMMITTEEPERSONS.key, readLaSalleCommitteepersons],
    [IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS.key, (ctx) => readIlWilliamsonEvCommitteepersons(ctx)],
    [
      IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS.key,
      (ctx) => readIlMontgomeryDemocraticCommitteepersons(ctx),
    ],
    [
      IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS.key,
      (ctx) => readIlMontgomeryRepublicanCommitteepersons(ctx),
    ],
    [IL_SBE_OFFICIALS.key, (ctx) => readIlSbeOfficials(ctx)],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'IL')],
    ...IL_BATCH23_READERS,
  ],
  RI: [
    [RI_MUNICIPAL_WEBSITES.key, (ctx) => readRhodeIslandMunicipalWebsites(ctx)],
    [RI_SOS_MUNICIPAL_OFFICIALS.key, readRiSosMunicipalOfficials],
    [RI_PAWTUCKET_COUNCIL.key, readRiPawtucketCouncil],
    [RI_EASTPROV_COUNCIL.key, readRiEastProvidenceCouncil],
    [RI_EV_PARTY_COMMITTEES.key, (ctx) => readRiEvPartyCommittees(ctx)],
  ],
  SC: [
    [SC_DEMOCRATIC_CHAIRS.key, readSouthCarolinaDemocraticChairs],
    [SC_DIRECTORY.key, readScDirectory],
    [SC_EC_WINNERS.key, readScEcWinners],
    [SC_DNR.key, readScDnr],
    [SC_SCSA_SHERIFFS.key, readScScsaSheriffs],
    [SC_SCCA_CORONERS.key, readScSccaCoroners],
    [SC_SEC_WEBSITES.key, readScSecWebsites],
    [SC_CPC_SOLICITORS.key, readScCpcSolicitors],
    [SC_SCATT_OFFICERS.key, readScScattOfficers],
    [SC_SPD_ELECTED_DIRECTORY.key, (ctx) => readScSpdElectedDirectory(ctx)],
    [SC_SIC_SCHOOL_COUNCILS.key, (ctx) => readScSchoolCouncils(ctx)],
  ],
  SD: [
    [SD_MANUAL.key, readSouthDakotaManual],
    [SD_DANR_CONSERVATION.key, (ctx) => readSdConservation(ctx)],
    [SD_JUDGES.key, readSdJudges],
    [SD_SUPREME_COURT.key, readSdSupremeCourt],
    [SD_SCHOOL_WEBSITES.key, (ctx) => readSdSchoolWebsites(ctx)],
    [SD_BROOKINGS_TOWNSHIPS.key, readSdBrookingsTownships],
    [SD_DEMOCRATIC_COUNTY_OFFICERS.key, readSdDemocraticCountyOfficers],
    [SD_SDSA_SHERIFFS.key, readSdSdsaSheriffs],
    [SD_SDSAA_STATES_ATTORNEYS.key, readSdSdsaaStatesAttorneys],
  ],
  TN: [
    [TN_COMPTROLLER.key, readTennesseeComptroller],
    [TN_SHERIFFS.key, readTennesseeSheriffs],
    [TN_MEMPHIS_COUNCIL.key, readMemphisCouncil],
    [TN_TNDAGC_ATTORNEYS.key, readTnTndagcAttorneys],
    [TN_CTAS_COUNTY_OFFICERS.key, readTnCtasCountyOfficers],
    [TN_CTAS_COUNTY_MAYORS.key, readTnCtasCountyMayors],
    [TN_CTAS_COUNTY_COMMISSIONERS.key, readTnCtasCountyCommissioners],
    [TN_CTAS_COUNTY_WEBSITES.key, readTnCtasCountyWebsites],
    [TN_MTAS_MAYORS.key, readTnMtasMayors],
    [TN_MTAS_GOVERNING_BODIES.key, readTnMtasGoverningBodies],
    [TN_CTAS_CIRCUIT_CLERKS.key, readTnCtasCircuitClerks],
    [TN_REPUBLICAN_COUNTY_CHAIRS.key, readTnGopCountyChairs],
    [TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key, readTnGopStateExecutiveCommittee],
    [TN_DEMOCRATIC_COUNTY_CHAIRS.key, readTnDemocraticCountyChairs],
    [TN_DEMOCRATIC_EXECUTIVE_COMMITTEE.key, readTnDemocraticExecutiveCommittee],
  ],
  TX: [
    [TX_DEMOCRATIC_CHAIRS.key, readTexasDemocraticChairs],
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
    [TX_COURTS, readTexasCountyCourts],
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
  ],
  UT: [
    [UT_COUNTY_WEBSITES.key, (ctx) => readUtahCountyWebsites(ctx)],
    [UT_JUDGES.key, readUtJudges],
    [UT_SLCO_COUNCIL.key, readSlcoCouncil],
    [UT_USBE_SCHOOL_WEBSITES.key, readUtUsbeSchoolWebsites],
    [UT_DEMOCRATIC_COUNTY_OFFICERS.key, readUtDemocraticCountyOfficers],
    [UT_USA_SHERIFFS.key, readUtUsaSheriffs],
  ],
  VA: [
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
  ],
  VT: [
    ...vtBooks.map((s): DirectoryReader => [s.key, (ctx) => readVtTown(ctx, s)]),
    [VT_JP, readVtJustices],
    [VT_CLERKS_TREASURERS.key, (ctx) => readVtClerksTreasurers(ctx)],
    [VT_MUNICIPAL_WEBSITES.key, readVtMunicipalWebsites],
    [VT_SAS_STATES_ATTORNEYS.key, readVtSasStatesAttorneys],
    [
      VT_DEMOCRATIC_STATE_COMMITTEE.key,
      (ctx) => readStatePartyBatch19(ctx, 'vt-democratic-state-committee'),
    ],
  ],
  WA: [
    [WA_SOS_COUNTY_OFFICES.key, (ctx) => readWashingtonCountyOffices(ctx)],
    [WA_DOR_COUNTY_WEBSITES.key, readWaDorCountyWebsites],
    [WA_SCC_CONSERVATION_DISTRICTS.key, readWaSccConservationDistricts],
    [WA_OSPI_SCHOOL_WEBSITES.key, readWaOspiSchoolWebsites],
    [WA_PDC_OFFICIALS.key, (ctx) => readWaPdcOfficials(ctx)],
    [WA_CONSERVATION_DISTRICTS.key, readWaConservationDistricts],
    [WA_SEATTLE_COUNCIL.key, readWaSeattleCouncil],
    [WA_TACOMA_COUNCIL.key, readWaTacomaCouncil],
    [WA_MRSC_PROFILES.key, () => Promise.resolve(readWashingtonMrsc())],
    [CLALLAM_PCOS.key, readClallam],
    [CLARK_PCOS.key, readClark],
    [CLARK_DEMOCRATIC_PCOS.key, readClarkDemocratic],
    [WA_COURTS.key, readWaCourts],
    [WA_KING_LD37_DEM_PCOS.key, readKingLd37Pcos],
    [WA_WHATCOM_DEM_PCOS.key, readWhatcomPcos],
    [WA_WALLAWALLA_DEM_PCOS.key, readWallaWallaPcos],
    [WA_LD38_DEMOCRATIC_PCOS.key, readWaLd38DemocraticPcos],
    [WA_KITSAP_DEMOCRATIC_PCOS.key, readKitsapDemocraticPcos],
    [WA_REPUBLICAN_COUNTY_OFFICERS.key, readWaRepublicanCountyOfficers],
    [WA_ISLAND_REPUBLICAN_PCOS.key, readIslandRepublicanPcos],
    [WA_WACO_OFFICERS.key, readWaWacoOfficers],
    [WA_KING_COUNCIL.key, readWaKingCouncil],
    [WA_WAPA_PROSECUTORS.key, readWaWapaProsecutors],
    [WA_EV_PCOS.key, (ctx) => readWaEvPcos(ctx)],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'WA')],
    ...waElectedSources.map((s): DirectoryReader => [s.key, (ctx) => readWaElected(ctx, s)]),
  ],
  WV: [
    [WV_COURTS.key, readWvCourts],
    [WV_APPELLATE_JUDGES.key, readWvAppellateJudges],
    [WV_SOS_CLERKS.key, readWvCountyClerks],
    [WV_WVML_MUNICIPAL_WEBSITES.key, readWvWvmlMunicipalWebsites],
    [WV_BERKELEY_COMMISSION.key, readBerkeleyCommission],
    [WV_CONSERVATION_SUPERVISORS.key, readWvConservationSupervisors],
    [
      WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES.key,
      (ctx) => readWvDemocraticCountyExecutiveCommittees(ctx),
    ],
    [
      WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES.key,
      (ctx) => readWvRepublicanCountyExecutiveCommittees(ctx),
    ],
    [
      WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
      (ctx) => readWvDemocraticStateExecutiveCommittee(ctx),
    ],
    [
      WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key,
      (ctx) => readWvRepublicanStateExecutiveCommittee(ctx),
    ],
    [
      WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES.key,
      (ctx) => readWvDemocraticDistrictExecutiveCommittees(ctx),
    ],
    [
      WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES.key,
      (ctx) => readWvRepublicanDistrictExecutiveCommittees(ctx),
    ],
  ],
  WI: [
    [WI_WEC_CLERKS.key, (ctx) => readWisconsinClerks(ctx)],
    [WI_CIRCUIT_CLERKS.key, readWisconsinCircuitClerks],
    [WI_CIRCUIT_CLERKS_PDF.key, (ctx) => readWiCircuitClerksPdf(ctx).then((r) => r.read)],
    [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'WI')],
    [WI_COUNTY_OFFICERS.key, readWisconsinCountyOfficers],
    [WI_DOJ_SHERIFFS.key, readWiDojSheriffs],
    [WI_JUDGES.key, readWiJudges],
    [WI_MADISON_COUNCIL.key, readMadisonCouncil],
    [WI_MILWAUKEE_COUNCIL.key, readMilwaukeeCouncil],
    [WI_DANE_SUPERVISORS.key, readWiDaneSupervisors],
    ...wiTownBooks.map((s): DirectoryReader => [s.key, (ctx) => readWiTownBoards(ctx, s)]),
    [WI_VILAS_TOWNS.key, readWiVilasTowns],
    [WI_WCCA_CLERKS.key, readWiWccaClerks],
    [WI_APPEALS_JUDGES.key, readWiAppealsJudges],
    [
      WI_REPUBLICAN_EXECUTIVE_COMMITTEE.key,
      (ctx) => readStatePartyBatch19(ctx, 'wi-republican-executive-committee'),
    ],
    [WI_DEMOCRATIC_OFFICERS.key, (ctx) => readStatePartyBatch19(ctx, 'wi-democratic-officers')],
    [
      WI_DEMOCRATIC_CONGRESSIONAL_CHAIRS.key,
      (ctx) => readStatePartyBatch19(ctx, 'wi-democratic-congressional-chairs'),
    ],
    ...WI_BATCH23_READERS,
  ],
  WY: [
    [WY_COUNTY_CLERKS.key, (ctx) => readWyomingCountyClerks(ctx)],
    [WY_JUDGES.key, readWyJudges],
    [WY_CONSERVATION_WEBSITES.key, readWyConservationWebsites],
    [WY_WAM_MUNICIPAL.key, (ctx) => readWyWamMunicipal(ctx)],
    [
      WY_LARAMIE_REPUBLICAN_PRECINCT_COMMITTEE.key,
      (ctx) => readWyLaramieRepublicanPrecinctCommittee(ctx),
    ],
    [
      WY_LARAMIE_DEMOCRATIC_PRECINCT_COMMITTEE.key,
      (ctx) => readWyLaramieDemocraticPrecinctCommittee(ctx),
    ],
    [WY_PARK_PRECINCT_COMMITTEE.key, (ctx) => readWyParkPrecinctCommittee(ctx)],
    [WY_CAMPBELL_PRECINCT_COMMITTEE.key, (ctx) => readWyCampbellPrecinctCommittee(ctx)],
    [WY_CARBON_PRECINCT_COMMITTEE.key, (ctx) => readWyCarbonPrecinctCommittee(ctx)],
    [
      WY_TETON_DEMOCRATIC_PRECINCT_COMMITTEE.key,
      (ctx) => readWyTetonDemocraticPrecinctCommittee(ctx),
    ],
    [
      WY_TETON_REPUBLICAN_PRECINCT_COMMITTEE.key,
      (ctx) => readWyTetonRepublicanPrecinctCommittee(ctx),
    ],
    [WY_SWEETWATER_PRECINCT_COMMITTEE.key, (ctx) => readWySweetwaterPrecinctCommittee(ctx)],
  ],
};

/** The class of an error, for a log line: its name only, never its message. */
function errorClassOf(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

/**
 * The candidate sites the state directories and special-district rosters gave the state's units at
 * stage 9b's last run, for governing-body discovery (B1); none before its first.
 */
export async function discoveryCandidates(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, readonly SiteCandidate[]>> {
  const stored = await readRosterState(ctx, state, 'site_candidates', SiteCandidatesSchema);
  return new Map(
    Object.entries(stored?.payload ?? {}).map(([unit, list]) => [
      unit,
      list.map((candidate) => ({
        url: candidate.url,
        found_via: candidate.found_via,
        ...(candidate.pages === undefined ? {} : { pages: candidate.pages }),
      })),
    ]),
  );
}

/** A browser form session the process opens on first use (PIPE-browser), for the PA export. */
export type LocalBrowser = () => Promise<PaExportSession>;

const browsers = new WeakMap<RunContext, LocalBrowser>();

/** Gives the process's runs with `ctx` a browser form session (the command opens and closes it). */
export function presetLocalBrowser(ctx: RunContext, browser: LocalBrowser): void {
  browsers.set(ctx, browser);
}

/** True when an office has no known seat count (placeholder or explicitly unsized). */
function isUnsizedBody(
  row:
    { readonly placeholder: boolean; readonly seat_count_known?: boolean | undefined } | undefined,
): boolean {
  return row !== undefined && (row.placeholder || row.seat_count_known === false);
}

/** Memoized nationwide Open Data Works read per RunContext so multi-state runs download packs once. */
const odwByCtx = new WeakMap<RunContext, Promise<DirectoryRead>>();

async function readOpenDataWorksForState(ctx: RunContext, state: string): Promise<DirectoryRead> {
  let shared = odwByCtx.get(ctx);
  if (shared === undefined) {
    shared = readOpenDataWorksOfficials(ctx).then((result) => result.read);
    odwByCtx.set(ctx, shared);
  }
  const read = await shared;
  if (read.kind !== 'ok') return read;
  const rows = read.rows.filter((row) => row.unit.state === state);
  return {
    ...read,
    rows,
    counts: {
      ...read.counts,
      rows: rows.length,
      holders: rows.filter((row) => row.holder !== null).length,
    },
  };
}

/** Max distinct hosts polled concurrently when refreshing a state's local directories. */
export const LOCAL_DIRECTORY_HOSTS_IN_FLIGHT = 8;

/**
 * Runs `items` across up to `maxInFlight` distinct hosts concurrently while keeping items sharing
 * the same host strictly serial. Returns results in the original `items` order.
 */
export async function runHostPool<T, R>(
  items: readonly T[],
  options: {
    readonly maxInFlight?: number;
    readonly hostOf: (item: T) => string;
    readonly run: (item: T) => Promise<R>;
  },
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.floor(options.maxInFlight ?? LOCAL_DIRECTORY_HOSTS_IN_FLIGHT));
  const pending: number[] = items.map((_, index) => index);
  const busyHosts = new Set<string>();
  const results = new Array<R>(items.length);
  let inFlight = 0;
  let settled = false;
  let firstError: unknown = null;
  let hasError = false;

  await new Promise<void>((resolve, reject) => {
    const finishIfDone = () => {
      if (settled || inFlight > 0) return;
      if (hasError) {
        settled = true;
        reject(firstError instanceof Error ? firstError : new Error(String(firstError)));
        return;
      }
      if (pending.length === 0) {
        settled = true;
        resolve();
      }
    };

    const launch = () => {
      if (settled || hasError) {
        finishIfDone();
        return;
      }
      while (inFlight < limit && pending.length > 0) {
        const slot = pending.findIndex((idx) => !busyHosts.has(options.hostOf(items[idx] as T)));
        if (slot === -1) break;
        const idx = pending.splice(slot, 1)[0] as number;
        const item = items[idx] as T;
        const host = options.hostOf(item);
        busyHosts.add(host);
        inFlight += 1;
        void Promise.resolve()
          .then(() => options.run(item))
          .then(
            (value) => {
              results[idx] = value;
            },
            (error: unknown) => {
              if (!hasError) {
                hasError = true;
                firstError = error;
              }
            },
          )
          .finally(() => {
            busyHosts.delete(host);
            inFlight -= 1;
            launch();
          });
      }
      finishIfDone();
    };

    launch();
  });

  return results;
}

let cachedDirectoryHosts: Promise<ReadonlyMap<string, string>> | null = null;

function directoryHostsMap(): Promise<ReadonlyMap<string, string>> {
  cachedDirectoryHosts ??= loadSources()
    .then((entries) => {
      const map = new Map<string, string>();
      for (const entry of entries) {
        try {
          map.set(entry.id, new URL(entry.url).hostname.toLowerCase());
        } catch {
          // Ignore entries without a parseable URL.
        }
      }
      return map;
    })
    .catch(() => new Map<string, string>());
  return cachedDirectoryHosts;
}

function directoryHostKey(directory: string, hosts: ReadonlyMap<string, string>): string {
  return hosts.get(directory) ?? directory;
}

function siteHostKey(url: string, fallback: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return fallback;
  }
}

/** The roster readers of the command line, each scoped to one state. */
export const LOCAL_ROSTERS: LocalRosterDeps = {
  texasWater: loadTexasWater,
  txWaterReports: readTxTceqWaterReports,
  colorado: coloradoNotices,
  illinois: checkIllinois,
  iasb: checkIasb,
  async judges(ctx, state) {
    const states = new Set([state]);
    let courtListener: readonly JudgeRecord[] = [];
    let edition: string | null = null;
    const counts: Record<string, number> = {};
    try {
      const read = await courtListenerJudges(ctx, states);
      courtListener = read.judges;
      edition = read.edition;
      Object.assign(counts, read.counts);
    } catch (error) {
      // Any failure of the CourtListener read (a missing file, a format it cannot read, a failed
      // decompression) leaves the court directories' judges to stand alone, not the state failed.
      ctx.log.warn('local.courtlistener_unavailable', { state, errorClass: errorClassOf(error) });
    }
    const aoc = await readAocDirectories(ctx, states);
    const combined = combineJudges(courtListener, aoc.judges, aoc.pages);
    for (const page of aoc.pages)
      counts[`aoc_${page.status}`] = (counts[`aoc_${page.status}`] ?? 0) + 1;
    Object.assign(counts, combined.counts);
    return StoredJudgesSchema.parse({ entries: combined.entries, counts, edition });
  },
  async directories(
    ctx,
    state,
    skip = new Set<string>(),
    units = [],
    taxTargets = [],
    michigan = [],
    league = [],
    txWaterTargets = [],
  ) {
    const browser = browsers.get(ctx) ?? null;
    const sourceHosts = await directoryHostsMap();
    const dueReaders = (DIRECTORY_READERS[state] ?? []).filter(
      ([directory]) => !skip.has(directory),
    );
    const reads: DirectoryRead[] = await runHostPool(dueReaders, {
      maxInFlight: LOCAL_DIRECTORY_HOSTS_IN_FLIGHT,
      hostOf: ([directory]) => directoryHostKey(directory, sourceHosts),
      run: async ([directory, read]) => {
        try {
          return await read(ctx, browser, units);
        } catch (error) {
          // One directory's failure is that directory's: the state's other readers still run.
          ctx.log.warn('local.directory_failed', {
            state,
            directory,
            errorClass: errorClassOf(error),
          });
          return { kind: 'failed' as const, directory };
        }
      },
    });
    if (
      state === 'KY' &&
      !reads.some((r) => r.directory === kySources[2].key && r.kind === 'refused')
    )
      appendAll(reads, await readConservation(ctx, skip));
    if (state === 'WV') appendAll(reads, await readWvOfficers(ctx, skip));
    if (state === 'IA' && league.length) appendAll(reads, await readIaGroups(ctx, league, skip));
    if (state === 'IA') appendAll(reads, await readExtensionGroups(ctx, skip));
    if (state === 'SC' && league.length) appendAll(reads, await readMascGroups(ctx, league, skip));
    if (state === 'MI' && michigan.length)
      appendAll(reads, await readMtaGroups(ctx, michigan, skip));
    if (state === 'TX' && taxTargets.length)
      appendAll(reads, await readTexasTaxGroups(ctx, taxTargets, skip));
    if (!skip.has(OPEN_DATA_WORKS_OFFICIALS.key)) {
      try {
        const odwRead = await readOpenDataWorksForState(ctx, state);
        if (odwRead.kind !== 'ok' || odwRead.rows.length > 0) {
          reads.push(odwRead);
        }
      } catch (error) {
        ctx.log.warn('local.directory_failed', {
          state,
          directory: OPEN_DATA_WORKS_OFFICIALS.key,
          errorClass: errorClassOf(error),
        });
        reads.push({ kind: 'failed', directory: OPEN_DATA_WORKS_OFFICIALS.key });
      }
    }
    if (sitesFor(state).length && units.length) {
      const rules = await loadBodiesRegisters();
      const due = siteDay(state, ctx.today);
      const hosts = unitHosts(units);
      const sites = sitesFor(state).filter((site) => due.has(site.key) && !skip.has(site.key));
      const siteReads = await runHostPool(sites, {
        maxInFlight: LOCAL_DIRECTORY_HOSTS_IN_FLIGHT,
        hostOf: (site) => siteHostKey(site.url, site.key),
        run: async (site) => {
          try {
            return await readOfficerSite(ctx, site, hosts, rules);
          } catch {
            return { kind: 'failed' as const, directory: site.key };
          }
        },
      });
      appendAll(reads, siteReads);
    }
    const registered = await readRegistryRosters(ctx, { states: [state], skip });
    appendAll(reads, registered.reads);
    const shared = await readSharedSystemDirectories(ctx, state, units, skip);
    appendAll(reads, shared);
    if (state === 'TX' && txWaterTargets.length > 0 && !skip.has(TX_TCEQ_WATER_REPORTS.key)) {
      try {
        reads.push(await readTxTceqWaterReports(ctx, txWaterTargets));
      } catch (error) {
        ctx.log.warn('local.directory_failed', {
          state,
          directory: TX_TCEQ_WATER_REPORTS.key,
          errorClass: errorClassOf(error),
        });
        reads.push({ kind: 'failed', directory: TX_TCEQ_WATER_REPORTS.key });
      }
    }
    return reads;
  },
  async specialDistricts(ctx, state) {
    try {
      // A row the roster's schema refuses is left out and counted; the state's other rows stand.
      const skipped = (counts: Readonly<Record<string, number>>): void => {
        const districts = counts['districts_invalid'] ?? 0;
        const holders = counts['holders_invalid'] ?? 0;
        if (districts + holders > 0)
          ctx.log.warn('local.special_district_rows_invalid', { state, districts, holders });
      };
      if (state === 'TX') {
        const roster = await loadSpdpidRoster(ctx);
        skipped(roster.counts);
        return { districts: roster.districts, holders: roster.holders };
      }
      if (state === 'CO') {
        // Colorado's officials sit behind an interactive-use page: read from an owner save only.
        const listed = await loadDolaDistricts(ctx);
        skipped(listed.counts);
        return { districts: listed.districts, holders: [] };
      }
    } catch (error) {
      if (!(error instanceof DatasetUnavailableError) && !(error instanceof SdHeaderError))
        throw error;
      ctx.log.warn('local.special_districts_unavailable', { state });
    }
    return null;
  },
  async bodies(ctx, state) {
    const bodies = await loadStateBodies(ctx, state);
    return { bodies, pages: await readBodyPages(ctx, state, bodies) };
  },
  async charters(ctx, state, previous) {
    const defaults = await loadRelevanceDefaults(repoRoot());
    const relevance = Object.fromEntries(
      [...defaults].map(([type, powers]) => [type, Object.fromEntries(powers)]),
    );
    return hydrateCharters({
      client: createCorpusLawClient({
        fetcher: ctx.fetcher,
        bucket: ctx.bucket,
        env: ctx.env,
        log: ctx.log,
      }),
      states: new Set([state]),
      previous,
      now: ctx.now,
      relevance,
      log: ctx.log,
    });
  },
  async elections(ctx, state, inputs, previous) {
    const states = new Set([state]);
    const pensions = pensionTargets(inputs.pensions, states);
    const targets = [...coopTargets(inputs.coops, states), ...pensions.targets];
    const due = dueTargets(targets, previous, ctx.today);
    const registers = await loadBodiesRegisters();
    const read = await readElectionTargets(ctx, due, registers, states);
    return read.rows;
  },
  refreshDays: ROSTER_REFRESH_DAYS,
};

// --- one state ---

export type S09LocalDeps = {
  /** data/legistar-discovery.yaml. */
  readonly loadDiscovery: () => Promise<LegistarDiscovery>;
  /** The process's requests to webapi.legistar.com. */
  readonly budget: number;
  /** The roster readers; without them the stage reads Legistar and Wikidata only. */
  readonly rosters?: LocalRosterDeps;
};

const ReviewSchema = z.array(
  z.strictObject({
    office_key: z.string(),
    officeholder_key: z.string(),
    legistar_person_key: z.string(),
    legistar_name: z.string(),
    wikidata_qid: z.string(),
    wikidata_label: z.string(),
    wikidata_url: z.string(),
    source_url: z.string(),
  }),
);

/** `reports/people/<run date>/local-conflicts-<ST>.json`: the holders the two sources disagree on. */
export function localConflictsReportKey(today: string, state: string): string {
  return `reports/people/${today}/local-conflicts-${state}.json`;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

// Only this client has an owner-provided, read-only token. Discovery continues
// to report token_required. It is never treated as proof of a usable response.
export function eligibleLocalClients(discovery: LegistarDiscovery, state: string, nycKey: boolean) {
  return discovery.clients.filter(
    (entry) =>
      entry.state === state &&
      (entry.answer === 'ok' ||
        (nycKey &&
          entry.answer === 'token_required' &&
          state === 'NY' &&
          entry.client === 'nyc' &&
          entry.jurisdiction === 'census:194805' &&
          entry.pid6 === '194805')),
  );
}

async function runState(
  ctx: RunContext,
  deps: S09LocalDeps,
  state: string,
  opts: Parameters<StageModule['run']>[2],
): Promise<StageResult> {
  const run = processRun(ctx, deps.budget);
  const usedBefore = run.budget.used();
  const counts: Record<string, number> = {
    ...Object.fromEntries(LOCAL_COUNTS.map((name) => [name, 0])),
    ...Object.fromEntries(LOCAL_HOLDER_COUNTS.map((name) => [name, 0])),
    clients_failed: 0,
    main_body_unknown: 0,
    wikidata_no_office: 0,
    wikidata_ambiguous: 0,
    holder_conflict_refused: 0,
  };
  const add = (from: Readonly<Record<string, number>>): void => {
    for (const [name, value] of Object.entries(from)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
  };

  const discovery = await deps.loadDiscovery();
  const clients = eligibleLocalClients(discovery, state, !!nycLegistarToken(ctx.env));
  counts['clients'] = clients.length;
  const expandedRefs = await rowsOf(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema);
  const knownRefs = await rowsOf(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema);
  const expandedRows = await rowsOf(ctx, 's04-expand', state, 'offices', BOfficeSchema);
  const knownRows = await rowsOf(ctx, 's02-known', state, 'offices', BOfficeSchema);
  const refs = [...expandedRefs, ...knownRefs];
  const officeRows = [...expandedRows, ...knownRows];
  const expandedIndex = rosterInput('s04-expand', expandedRefs, expandedRows);
  const knownIndex = rosterInput('s02-known', knownRefs, knownRows);
  const officesByJurisdiction = localOffices(refs, officeRows);
  const previousPeople = await rowsOf(
    ctx,
    's09-local',
    state,
    S09_LOCAL_FILES.people,
    BPersonSchema,
  );
  const previousOfficeholders = await rowsOf(
    ctx,
    's09-local',
    state,
    S09_LOCAL_FILES.officeholders,
    BOfficeholderSchema,
  );
  const previousPeopleByKey = new Map(previousPeople.map((p) => [p.source_key, p]));
  const previousHolderNames = new Map<string, string>();
  for (const row of previousOfficeholders) {
    if (row.until !== null) continue;
    const person = previousPeopleByKey.get(row.person_key);
    if (person === undefined) continue;
    const key = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
    if (key !== null && !previousHolderNames.has(row.office_key)) {
      previousHolderNames.set(row.office_key, key);
    }
  }

  // Legistar, oldest client first, inside the process's budget.
  const stored = new Map<string, LegistarClientState>();
  for (const entry of clients) {
    stored.set(entry.client, await readClientState(ctx, entry.client));
  }
  const legistarCtx: RunContext = { ...ctx, fetcher: run.budget.fetcher };
  const read = new Map<string, ClientRead>();
  // A state with no local office yet (no stage 4 output) has nothing to match: its clients wait.
  const reading = officesByJurisdiction.size === 0 ? [] : readingOrder(clients, stored);
  for (const entry of reading) {
    const before = stored.get(entry.client);
    if (run.stop !== null || before === undefined) {
      continue;
    }
    if (entry.client === 'nyc') counts['nyc_legistar_attempted'] = 1;
    const known = new Set<string>();
    for (const person of previousPeople) {
      const prefix = `legistar:${entry.client}:`;
      if (person.source_key.startsWith(prefix)) {
        known.add(person.source_key.slice(prefix.length));
      }
    }
    try {
      const got = await readClient(
        legistarCtx,
        entry.client,
        before,
        known,
        officesByJurisdiction.get(entry.jurisdiction) ?? [],
      );
      if (entry.client === 'nyc') counts['nyc_legistar_read'] = 1;
      read.set(entry.client, got);
      stored.set(entry.client, got.state);
      counts['clients_read'] = (counts['clients_read'] ?? 0) + 1;
      if (got.state.main_body_id === null) {
        counts['main_body_unknown'] = (counts['main_body_unknown'] ?? 0) + 1;
      }
      if (!opts.dryRun) {
        await writeClientState(ctx, got.state);
      }
    } catch (error) {
      const stop = stopFor(error);
      if (stop !== null) {
        run.stop = stop;
        ctx.log.warn('local.stopped', { state, client: entry.client, reason: stop });
        continue;
      }
      if (error instanceof LegistarError) {
        counts['clients_failed'] = (counts['clients_failed'] ?? 0) + 1;
        ctx.log.warn('local.client_failed', {
          state,
          client: entry.client,
          reason: error.reason,
          answer: error.answer.kind,
        });
        continue;
      }
      throw error;
    }
  }

  // Wikidata, once for the state, when it has a mayor or county executive office.
  const checks: StageResult['checks'][number][] = [];
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const roleTypes = new Set(Object.values(ROLE_TYPE));
  const wikidataByJurisdiction = new Map<string, readonly LocalWikidataHolder[]>();
  const wanted = [...officesByJurisdiction.values()].some((offices) =>
    offices.some((office) => roleTypes.has(office.officeTypeId)),
  );
  const wikidataAt = ctx.now.toISOString();
  let checkedEdition: string | undefined;
  let interruptedCurrent = false;
  if (wanted) {
    const edition = await listingEdition(ctx, state);
    let fips: ReadonlyMap<string, UnitFips> | null = null;
    if (edition !== undefined) {
      try {
        fips = await listingFips(ctx, run, edition);
      } catch (error) {
        if (!(error instanceof DatasetFileMissingError)) {
          throw error;
        }
        run.listings.delete(edition);
      }
    }
    if (fips === null) {
      checks.push({ name: 'wikidata', passed: false, detail: 'listing_missing' });
    } else {
      try {
        const holders = await wikidataLocalHolders(ctx, stateByCode(state).fips, (error) => {
          checks.push({ name: 'wikidata_history', passed: false, detail: error.reason });
          ctx.log.warn('local.wikidata_history_failed', { state, reason: error.reason });
        });
        checkedEdition = edition;
        const placed = placeWikidataHolders(holders, officesByJurisdiction, fips);
        for (const [jurisdiction, list] of placed.placed) {
          wikidataByJurisdiction.set(jurisdiction, list);
        }
        add(placed.counts);
        datasets['wikidata'] = {
          edition: ctx.today,
          downloaded_on: ctx.today,
          source_url: WIKIDATA_SOURCE_URL,
        };
        checks.push({
          name: 'wikidata',
          passed: true,
          detail: `holders=${String(holders.length)} no_office=${String(placed.counts.wikidata_no_office)} ambiguous=${String(placed.counts.wikidata_ambiguous)}`,
        });
      } catch (error) {
        if (!(error instanceof WikidataQueryError)) {
          throw error;
        }
        ctx.log.warn('local.wikidata_failed', { state, reason: error.reason });
        if (error.reason === 'timeout' || error.reason === 'network') {
          checkedEdition = edition;
          interruptedCurrent = true;
        }
        checks.push({ name: 'wikidata', passed: false, detail: error.reason });
      }
    }
  }

  // Holders per jurisdiction: each client's (with its Wikidata holders), then Wikidata's alone.
  const outputs: LocalHoldersOutput[] = [];
  const facts: Fact[] = [];
  const memberTypes = new Set<string>();
  const usedWikidata = new Set<string>();
  for (const entry of clients) {
    const st = stored.get(entry.client);
    const offices = officesByJurisdiction.get(entry.jurisdiction) ?? [];
    const wikidata = usedWikidata.has(entry.jurisdiction)
      ? []
      : (wikidataByJurisdiction.get(entry.jurisdiction) ?? []);
    usedWikidata.add(entry.jurisdiction);
    const main = st?.main_body_id ?? null;
    const checkedAt = st?.processed_at ?? null;
    const readNames = read.get(entry.client)?.persons ?? new Map<string, LegistarPerson>();
    const persons = new Map<string, LocalPersonNames>();
    for (const person of previousPeople) {
      const prefix = `legistar:${entry.client}:`;
      if (person.source_key.startsWith(prefix)) {
        persons.set(person.source_key.slice(prefix.length), {
          firstName: person.first_name ?? null,
          lastName: person.last_name ?? null,
          fullName: person.name,
        });
      }
    }
    for (const person of readNames.values()) {
      persons.set(person.id, {
        firstName: person.firstName,
        lastName: person.lastName,
        fullName: person.fullName,
      });
    }
    const built = localHolders({
      client: st === undefined || main === null || checkedAt === null ? null : entry.client,
      records: st?.records ?? [],
      persons,
      offices,
      wikidata,
      today: ctx.today,
      checkedAt: checkedAt ?? wikidataAt,
      wikidataCheckedAt: wikidataAt,
      requestUrls: {
        officeRecords:
          main === null ? null : legistarUrl(entry.client, `Bodies/${main}/OfficeRecords`, {}),
      },
    });
    outputs.push(built);
    for (const type of built.memberTypes) {
      memberTypes.add(type);
    }
    if (st !== undefined) {
      appendAll(
        facts,
        meetingFacts({
          client: entry.client,
          state: st,
          offices,
          officeholders: built.officeholders,
          today: ctx.today,
        }),
      );
    }
  }
  for (const [jurisdiction, wikidata] of wikidataByJurisdiction) {
    if (usedWikidata.has(jurisdiction)) {
      continue;
    }
    outputs.push(
      localHolders({
        client: null,
        records: [],
        persons: new Map(),
        offices: officesByJurisdiction.get(jurisdiction) ?? [],
        wikidata,
        today: ctx.today,
        checkedAt: wikidataAt,
        requestUrls: { officeRecords: null },
      }),
    );
  }

  const people = new Map<string, BPerson>();
  const aliases = new Map<string, BPersonAlias>();
  const officeholders = new Map<string, BOfficeholder>();
  const vacancies: VacancyRow[] = [];
  const conflicts: ConflictRow[] = [];
  const review: LocalConflictReview[] = [];
  const photoRequests = new Map<string, LocalPhotoRequest>();
  for (const built of outputs) {
    add(built.counts);
    for (const person of built.people) {
      if (!people.has(person.source_key)) people.set(person.source_key, person);
    }
    for (const alias of built.aliases) aliases.set(alias.source_key, alias);
    for (const row of built.officeholders) {
      if (!officeholders.has(row.source_key)) officeholders.set(row.source_key, row);
    }
    appendAll(vacancies, built.vacancies);
    appendAll(conflicts, built.conflicts);
    appendAll(review, built.review);
    for (const request of built.photos) {
      if (!photoRequests.has(request.personKey)) photoRequests.set(request.personKey, request);
    }
  }
  counts['meeting_times'] = facts.length;

  // The roster sources, merged with the Legistar and Wikidata holders (B4).
  let rosters: RosterOutputs | null = null;
  // A state with no office yet (no stage 4 output) has nothing to place a holder on: no source is read.
  if (deps.rosters !== undefined && refs.length > 0) {
    rosters = await runRosters(
      ctx,
      deps.rosters,
      state,
      {
        refs,
        officeRows,
        vacancies,
        people: [...people.values()],
        officeholders: [...officeholders.values()],
        previousHolderNames,
      },
      opts.dryRun,
    );
    people.clear();
    for (const person of rosters.people) people.set(person.source_key, person);
    for (const alias of rosters.aliases) {
      if (!aliases.has(alias.source_key)) aliases.set(alias.source_key, alias);
    }
    officeholders.clear();
    for (const row of rosters.officeholders) officeholders.set(row.source_key, row);
    appendAll(facts, rosters.facts);
    if (rosters.partyConflicts && rosters.partyConflicts.length > 0) {
      appendAll(conflicts, rosters.partyConflicts);
    }
    Object.assign(datasets, rosters.datasets);
  }

  // A transient failure can reuse only a previously placed, still unopposed pair.
  // Never offer it as a second source to the roster merge or advance its check time.
  const receipts: { digest: string }[] = [];
  if (checkedEdition !== undefined) {
    const excluded = new Set(vacancies.map((row) => row.office_key));
    for (const row of rosters?.listed ?? []) if (row.office_key) excluded.add(row.office_key);
    const context = {
      state,
      now: ctx.now,
      edition: checkedEdition,
      refs,
      offices: officeRows,
      excluded,
    };
    if (interruptedCurrent) {
      const previous = await rowsOf(
        ctx,
        's09-local',
        state,
        'wikidata_receipts',
        z.strictObject({ digest: z.string().regex(/^[a-f0-9]{64}$/) }),
      );
      if (previous.length > 0) {
        const old = await rowsOf(
          ctx,
          's09-local',
          state,
          S09_LOCAL_FILES.officeholders,
          BOfficeholderSchema,
        );
        for (const row of officeholders.values()) excluded.add(row.office_key);
        const valid = wikidataReceipts({ ...context, holders: old, people: previousPeople });
        const retained = new Set<string>();
        for (const { digest } of previous) {
          const pair = valid.get(digest);
          if (!pair || excluded.has(pair.holder.office_key)) continue;
          const { holder, person } = pair;
          excluded.add(holder.office_key);
          officeholders.set(holder.source_key, holder);
          if (!people.has(person.source_key)) people.set(person.source_key, person);
          retained.add(person.source_key);
          receipts.push({ digest });
        }
        if (retained.size > 0) {
          for (const alias of await rowsOf(
            ctx,
            's09-local',
            state,
            S09_LOCAL_FILES.personAliases,
            BPersonAliasSchema,
          )) {
            if (retained.has(alias.person_key) && !aliases.has(alias.source_key))
              aliases.set(alias.source_key, alias);
          }
        }
      }
      counts['wikidata_retained'] = receipts.length;
    } else if (counts['holders_wikidata']) {
      const current = wikidataReceipts({
        ...context,
        holders: [...officeholders.values()],
        people: [...people.values()],
      });
      for (const digest of current.keys()) receipts.push({ digest });
    }
  }

  // Photos (D-942): only for people found through Wikidata or matched to their item.
  const previousPhotos = new Map<string, PhotoRecord>();
  for (const person of previousPeople) {
    if (person.photo !== null) {
      previousPhotos.set(person.source_key, person.photo);
    }
  }
  const outcomes = await localPhotos(ctx, [...photoRequests.values()], previousPhotos);
  const photoOf = new Map(outcomes.map((outcome) => [outcome.personKey, outcome.photo]));
  counts['photos'] = outcomes.filter((outcome) => outcome.photo !== null).length;
  const peopleRows = [...people.values()]
    .sort((a, b) => byteOrder(a.source_key, b.source_key))
    .map((person) =>
      BPersonSchema.parse({ ...person, photo: photoOf.get(person.source_key) ?? null }),
    );
  const assets = await localAssetRows(ctx, peopleRows);
  facts.sort((a, b) => byteOrder(a.key, b.key));

  // The disagreements: a row ConflictRowSchema refuses is counted and dropped; the conflict stays
  // in the officeholder's field_meta.person.conflict.
  const accepted = conflicts.filter((row) => ConflictRowSchema.safeParse(row).success);
  counts['holder_conflict_refused'] = conflicts.length - accepted.length;
  if (!opts.dryRun) {
    await writeConflicts(ctx, 's09-local', state, accepted);
    if (review.length > 0) {
      await ctx.bucket.putJson(localConflictsReportKey(ctx.today, state), review, ReviewSchema);
    }
  }
  counts['requests_legistar'] = run.budget.used() - usedBefore;
  if (counts['clients_read'] !== 0) {
    datasets['legistar'] = {
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: LEGISTAR_SOURCE_URL,
    };
  }
  for (const name of LOCAL_COUNTS) {
    run.totals[name] = (run.totals[name] ?? 0) + (counts[name] ?? 0);
  }
  ctx.log.info('local.state', { state, ...counts, stopped: run.stop ?? 'no' });

  const files = [
    await opts.out.writeRows(S09_LOCAL_FILES.people, peopleRows),
    await opts.out.writeRows(
      S09_LOCAL_FILES.personAliases,
      [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    ),
    await opts.out.writeRows(
      S09_LOCAL_FILES.officeholders,
      [...officeholders.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    ),
    await opts.out.writeRows(S09_LOCAL_FILES.facts, facts),
    await opts.out.writeRows(S09_LOCAL_FILES.vacancies, vacancies),
    await opts.out.writeRows(S09_LOCAL_FILES.assets, assets),
  ];
  if (receipts.length) files.push(await opts.out.writeRows('wikidata_receipts', receipts));
  if (rosters !== null) {
    const used = new Set([...officeholders.values()].map((row) => row.person_key));
    files.push(
      await opts.out.writeRows(S09_LOCAL_FILES.listedHolders, [...rosters.listed]),
      await opts.out.writeRows(S09_LOCAL_FILES.coopElections, [...rosters.elections]),
      await opts.out.writeRows(ATTEMPTS_FILE, [...rosters.attempts]),
      await opts.out.writeRows(CAPACITY_FILE, [...rosters.capacity]),
    );
    ctx.log.info('local.rosters', { state, ...rosters.counts, people: used.size });
  }
  const detail = (names: readonly string[]) =>
    names.map((name) => `${name}=${String(counts[name] ?? 0)}`).join(' ');
  return {
    files,
    checks: [
      {
        name: 'local',
        passed: true,
        detail: `${detail(LOCAL_COUNTS)} ${detail([
          'past_holders',
          'non_member',
          'clients_failed',
          'main_body_unknown',
          'wikidata_no_office',
          'wikidata_ambiguous',
          'holder_conflict_refused',
        ])} stopped=${run.stop ?? 'no'}`,
      },
      ...checks,
      ...(rosters === null
        ? []
        : [
            ...rosters.checks,
            {
              name: 'rosters',
              passed: true,
              detail: Object.entries(rosters.counts)
                .filter(([, value]) => value !== 0)
                .sort(([a], [b]) => byteOrder(a, b))
                .map(([name, value]) => `${name}=${String(value)}`)
                .join(' ')
                .slice(0, 2000),
            },
          ]),
      expandedIndex,
      knownIndex,
      { name: 'photos', passed: true, detail: localPhotosDetail(outcomes) },
      {
        name: 'member_types',
        passed: true,
        detail: [...memberTypes].sort(byteOrder).join('; ').slice(0, 2000),
      },
    ],
    datasets,
  };
}

/** The oldest day a client of the state was read; '' when one never was, null with no client. */
function oldestRead(
  clients: readonly LegistarDiscoveryClient[],
  states: ReadonlyMap<string, LegistarClientState>,
): string | null {
  let oldest: string | null = null;
  for (const entry of clients) {
    const day = states.get(entry.client)?.processed_on ?? '';
    if (oldest === null || day < oldest) {
      oldest = day;
    }
  }
  return oldest;
}

/** Stage 9b with its client list and budget given. */
export function makeS09Local(deps: S09LocalDeps): StageModule {
  return {
    id: 's09-local',
    milestone: 3,
    blockingChecks: [],
    /**
     * The states stage 4 wrote; those with Legistar clients first, the state whose client was read
     * longest ago first, so a state the budget left unread one day is read first the next.
     */
    async states(ctx) {
      const found = (await listStageStates(ctx, 's04-expand')).filter((code) => code !== 'US');
      const discovery = await deps.loadDiscovery();
      const oldest = new Map<string, string | null>();
      for (const state of found) {
        const clients = eligibleLocalClients(discovery, state, !!nycLegistarToken(ctx.env));
        const states = new Map<string, LegistarClientState>();
        for (const entry of clients) {
          states.set(entry.client, await readClientState(ctx, entry.client));
        }
        oldest.set(state, oldestRead(clients, states));
      }
      return [...found].sort((a, b) => {
        const left = oldest.get(a) ?? null;
        const right = oldest.get(b) ?? null;
        if (left !== right) {
          if (left === null) return 1;
          if (right === null) return -1;
          return left < right ? -1 : 1;
        }
        return a < b ? -1 : a > b ? 1 : 0;
      });
    },
    run(ctx, state, opts) {
      return runState(ctx, deps, state, opts);
    },
  };
}

/** Stage 9b over data/legistar-discovery.yaml with the 700-request budget and the roster readers. */
export const s09Local: StageModule = makeS09Local({
  loadDiscovery: () => loadLegistarDiscovery(),
  budget: LOCAL_REQUEST_BUDGET,
  rosters: LOCAL_ROSTERS,
});
