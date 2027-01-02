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
import {
  analyzeRosterAlarms,
  formatRosterAlarmsDetail,
  type RosterAlarmOffice,
} from './local/roster-alarms.ts';
import { wikidataReceipts } from './local/wikidata-retention.ts';
import {
  adjudicateOneSeatHoldings,
  isNewHolderSinceBaseline,
  joinOneSeatSpellings,
  samePersonSpelling,
} from './local/one-seat-adjudication.ts';
import { directoryCheck, directoryDetail, directorySchedule } from './local/directory-access.ts';
import {
  CARRIED_DIRECTORY_OUTCOMES,
  LOCAL_TERM_END_HOLD_DAYS,
  evaluateCaliforniaTermGuard,
  evaluateDirectoryTermHold,
  evaluateLocalTermHold,
  evaluateRosterTurnover,
  evaluateWvCharlestonTermStop,
  indexCertifiedWinnersByOffice,
  isDirectoryListRefreshedAfter,
  hasCertifiedSuccessorForTermEnd,
  isRosterReadKept,
  isSourceDeferredByEditionDate,
  isWvCharlestonUnit,
  matchCertifiedWinnerForTermEnd,
  shouldKeepPreviousDirectoryRows,
  type CaliforniaTermCategory,
  type CertifiedWinnersByOffice,
  type LocalTermHoldResult,
  type RosterTurnoverDecision,
} from './local/roster-retention.ts';
import { ESCALATION_MODEL } from '@citizenrun/ai';
import { termEndHoldDays } from './derive/local-term-hold.ts';
import {
  BElectionSchema,
  BResultSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  looksPersonal,
  nameKey,
  nameKeyReadings,
  pageAddressLooksPersonal,
  parseName,
  personSlug,
} from '@citizenrun/shared';
import type {
  BElection,
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  FieldMetaRow,
  MeetingTime,
  NameParts,
  PhotoRecord,
} from '@citizenrun/shared';
import { z } from 'zod';
import { loadBodiesRegisters } from '../crawl/bodies-discover.ts';
import type { SiteCandidate } from '../crawl/bodies-discover.ts';
import type { GoverningBodyRow } from '../crawl/registry-schema.ts';
import { seatKey, seatLabelOf } from '../crawlers/parsers/bodies/index.ts';
import {
  meetingClassesOf,
  parseMeetingRule,
  type ParsedMeetingRule,
} from '../crawlers/parsers/bodies/sentences.ts';
import { contactFreeDateProof, contactFreeQuote, termEndDate } from '../extract/holder-details.ts';
import { HolderRowSchema, S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import type { HolderRow } from '../extract/stage6-files.ts';
import { ConflictRowSchema, writeConflicts } from '../lib/conflicts.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import { loadSources, loadWinnerHolds } from '../lib/data-files.ts';
import type { WinnerHoldEntry } from '../lib/data-files.ts';
import {
  loadDiscoveredLegistarClients,
  loadLegistarDiscovery,
  resolveDiscoveredLegistarClientsForState,
} from '../lib/data-files-local.ts';
import type {
  DiscoveredLegistarClient,
  LegistarDiscovery,
  LegistarDiscoveryClient,
} from '../lib/data-files-local.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { createCorpusLawClient } from '../lib/fetch/recipes/corpus-law.ts';
import type { FetchRequest, Fetcher } from '../lib/fetch/types.ts';
import { repoRoot } from '../lib/paths.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta, stageFileObjectName } from '../lib/runner.ts';
import type { RunContext, StageId, StageModule, StageResult } from '../lib/runner.ts';
import { loadSlugRegistry } from '../lib/slug.ts';
import type { SlugRegistry } from '../lib/slug.ts';
import { stateByCode } from '../lib/states.ts';
import {
  buildSlugIdentityIndex,
  buildWinnerSeatIndex,
  remapLostOfficeRow,
  wardFromWinner,
} from './local/lost-office-remap.ts';
import type { SlugIdentityIndex, WinnerSeatIndex } from './local/lost-office-remap.ts';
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
  resolveTxDistrictTermEnd,
  sdHolderProof,
  sdSiteCandidates,
} from '../sources/sd-rosters.ts';
import type { SdDistrict, SdHolderRow, SdLink, SdOffice } from '../sources/sd-rosters.ts';
import { PA_PLEAS, paPleasPeriod } from '../sources/state-local-rosters/pa-common-pleas.ts';
import { OH_COURTS, ohCourtPeriod } from '../sources/state-local-rosters/oh-courts.ts';
import { AK_COUNCILS, akCouncilPeriod } from '../sources/state-local-rosters/ak-councils.ts';
import { akCouncilSeats } from './local/ak-councils.ts';
import { IN_AIM, aimPeriod } from '../sources/state-local-rosters/in-aim.ts';
import { aimSeats } from './local/in-aim.ts';
import {
  KY_COURTS,
  kyCourtPeriod,
  loadKyDistrictBaseline,
} from '../sources/state-local-rosters/ky-courts.ts';
import { kyCourtSeats } from './local/ky-courts.ts';
import { ohSeats } from './local/oh-courts.ts';
import { CO_COURTS, coPeriod } from '../sources/state-local-rosters/co-courts.ts';
import { coSeats } from './local/co-courts.ts';
import {
  wvOffices,
  wvOfficeDay,
  isWvOffice,
  readWvOfficers,
} from '../sources/state-local-rosters/wv-officers.ts';
import { WV_COURTS, wvPeriod } from '../sources/state-local-rosters/wv-courts.ts';
import { wvSeats } from './local/wv-courts.ts';
import { paPleasSeats } from './local/pa-common-pleas.ts';
import {
  hasStateJudgeBatch2,
  isStateJudgeBatch2Directory,
  stateJudgeSeatsBatch2,
} from './local/state-judges-batch2.ts';
import {
  hasStatePensionBoards,
  isStatePensionDirectory,
  statePensionBoardSeats,
} from './local/state-pensions.ts';
import { holdStaleCaliforniaCityBlocks } from '../sources/state-local-rosters/ca.ts';
import {
  CA_CEDA_2024_WINNERS,
  enrichCaliforniaRosterCitySeats,
} from '../sources/state-local-rosters/ca-ceda-winners.ts';
import { CA_CFMR009_UNOPPOSED } from '../sources/state-local-rosters/ca-cfmr009-unopposed.ts';
import {
  CA_OCDE_SCHOOL_BOARDS,
  corroborateCaOcdeSchoolBoardRows,
  type CaOcdeCertified2024Winner,
} from '../sources/state-local-rosters/ca-ocde-school-boards.ts';
import { FL_VOTERFOCUS_WINNERS_KEY } from '../sources/state-local-rosters/fl-voterfocus-winners.ts';
import { AR_CIRCUITS, circuitPeriod } from '../sources/state-local-rosters/ar-courts.ts';
import { AR_ADE_SCHOOL_BOARDS } from '../sources/state-local-rosters/ar-ade-school-boards.ts';
import { arCircuitSeats } from './local/ar-courts.ts';
import { arCounties, arPeriod, AR_COUNTY_TERM_END } from '../sources/state-local-rosters/ar.ts';
import { KY_COUNTY_TERM_END, kyPeriod, kySources } from '../sources/state-local-rosters/ky.ts';
import {
  KY_COUNTY_NEW_TERM_START,
  KY_PVA_NEW_TERM_START,
  kentuckySeats,
  kyCertifiedNov2026WinnersByOffice,
  kyKacoNamesReplacedOfficer,
  kyKacoRowAcceptedAfterTurnover,
  type KyCertifiedNov2026Winners,
} from './local/kentucky.ts';
import {
  ME_COUNTY_NEW_TERM_START,
  meCertifiedNov2026WinnersByOffice,
  meCountyDirectoryRowAcceptedAfterTurnover,
  type MeCertifiedNov2026Winners,
} from './local/maine.ts';
import {
  conservationDay,
  conservationGroups,
  readConservation,
} from '../sources/state-local-rosters/ky-conservation.ts';
import { weeklyRotation } from '../sources/state-local-rosters/weekly.ts';
import { SC_DNR, scDnrPeriod } from '../sources/state-local-rosters/sc-conservation.ts';
import { scDnrSeats } from './local/sc-conservation.ts';
import { conservationSeats } from './local/ky-conservation.ts';
import {
  AR_NEW_TERM_START,
  arCertified2026CountyBallot,
  arCountyRowTurnoverDecision,
  arMunicipalNov2026BallotOutcomes,
  arkansasSeats,
  evaluateArCountyPageRollover,
  evaluateArkansasMunicipalHolding,
  type ArCertified2026CountyBallot,
} from './local/arkansas.ts';
import { okCounties, okCurrent } from '../sources/state-local-rosters/ok.ts';
import { selectRotatingRevizeDirectoryLeads } from '../sources/county-doc-center-walker.ts';
import {
  COUNTY_LOCAL_DIRECTORY_KEYS,
  countyLocalDirectories,
} from '../sources/state-local-rosters/county-local-directories.ts';
import { isSeatNotVotedSinceEdition } from '../sources/state-local-rosters/county-directory-block-readers.ts';
import type {
  DirectoryReadAudit,
  DirectoryUnitKind,
} from '../sources/state-local-rosters/types.ts';
import { txTmlFallback } from '../sources/state-local-rosters/tx-tml.ts';
import {
  preferWyBudgetFormDirectoryHolders,
  preferWyBudgetFormHoldings,
} from '../sources/state-local-rosters/wy-budget-forms.ts';
import {
  GA_ATLANTA_COUNCIL,
  atlantaCouncilOfficeTitle,
} from '../sources/state-local-rosters/ga-atlanta-council.ts';
import { GA_GMA_CITIES } from '../sources/state-local-rosters/ga-gma-cities.ts';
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
import { iowaDirectories } from '../sources/state-local-rosters/ia.ts';
import { mnTownships, townshipYear } from '../sources/state-local-rosters/mn-townships.ts';
import { IASB_INDEX } from '../sources/state-local-rosters/il-iasb.ts';
import { checkIasb } from './local/il-iasb.ts';
import { listStoredExports } from '../sources/state-results/store.ts';
import {
  SOURCE as TX_SOS_UNOPPOSED_SOURCE,
  parseTxQualifiedCandidates,
  type TxQualifiedCandidate,
} from '../sources/state-results/tx-sos-unopposed.ts';
import {
  TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
  buildTxSheriffBallotIndex,
  resolveStatutoryTermDates,
  resolveTexasCountySheriffHoldings,
  resolveTexasCountyTreasurerHoldings,
  txCountyOfficerTermBounds,
  type LastElectionBallot,
} from './local/tx-county-officers.ts';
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
import { paPrecinctBoardSeats } from './local/pa-precinct-officers.ts';
import {
  PA_LANCASTER_BOARD_AGENDA,
  PA_PRECINCT_OFFICERS,
  PA_PRECINCT_OFFICER_SOURCES,
  isPaPrecinctBoardSource,
  mergePaPrecinctOfficerRows,
  paPrecinctBoardPeriod,
} from '../sources/state-local-rosters/pa-precinct-officers.ts';
import { townshipSeats } from './local/minnesota.ts';
import { TX_STATUTORY } from '../sources/state-local-rosters/tx-statutory.ts';
import { texasDistrictSeats } from './local/texas-district.ts';
import { TX_DISTRICT } from '../sources/state-local-rosters/tx-district.ts';
import { retainTaxCheck, txTaxRotation, txTaxSeats, txTaxTargets } from './local/texas-tax.ts';
import {
  isTxTax,
  readTexasTaxGroups,
  txTaxDays,
  type TaxTarget,
} from '../sources/state-local-rosters/tx-tax.ts';
import { louisianaSeats } from './local/louisiana.ts';
import {
  VT_CLERKS_TREASURERS,
  vtClerkTreasurerTitle,
} from '../sources/state-local-rosters/vt-clerks.ts';
import {
  CA_COUNTY_ELECTIONS,
  caCountyClerkTitle,
} from '../sources/state-local-rosters/ca-county-elections.ts';
import { CO_DENVER_COURTS } from '../sources/state-local-rosters/co-denver-courts.ts';
import { coDenverSeats } from './local/co-denver-courts.ts';
import { laSources, laPeriod } from '../sources/state-local-rosters/la-parishes.ts';
import { ksSeats } from './local/kansas.ts';
import { ksTownships, ksPeriod } from '../sources/state-local-rosters/ks-townships.ts';
import { KS_BALLOT_NOTICES } from '../sources/state-local-rosters/ks-ballot-notices.ts';
import { KS_CLEARWATER_CEMETERY } from '../sources/state-local-rosters/ks-clearwater-cemetery.ts';
import { ndSeats } from './local/north-dakota.ts';
import { ndTownships, ndPeriod } from '../sources/state-local-rosters/nd-townships.ts';
import { texasCourtSeats } from './local/texas-courts.ts';
import {
  TX_COURTS,
  TX_COURT_TERM_END,
  txCourtPeriod,
  txDistrictCourtPeriod,
  txStatutoryCourtPeriod,
} from '../sources/state-local-rosters/tx-courts.ts';
import { mississippiSeats } from './local/mississippi.ts';
import { MS_DIRECTORY, msCurrent } from '../sources/state-local-rosters/ms.ts';
import { iowaSeats, iowaCountyConflicts } from './local/iowa.ts';
import { resolveIowaTownshipPrecedence } from './local/iowa-townships.ts';
import { njMayorSeats } from './local/nj-mayors.ts';
import {
  SUSSEX_COMMITTEE,
  SUSSEX_REPUBLICAN_COMMITTEE,
  sussexPeriod,
} from '../sources/state-local-rosters/nj-sussex.ts';
import { NJ_SALEM_PARTY_SOURCES } from '../sources/state-local-rosters/nj-salem-party.ts';
import { sussexSeats } from './local/nj-sussex.ts';
import {
  NJ_DCA,
  isNjDcaTermCorroborated,
  njPeriod,
} from '../sources/state-local-rosters/nj-mayors.ts';
import {
  MUNIBIT_DIRECTORY_KEY,
  isNyDec31RolloverBlocked,
  isWiApr20RolloverBlocked,
  munibitOfficeTitle,
} from '../sources/munibit-directory.ts';
import { LEGAL_SIZES_ROSTER_CITATION, hasLegalSizeGapOfTwo } from './expand/charter-offices.ts';
import { CA_ROSTER } from '../sources/state-local-rosters/ca.ts';
import {
  NJ_DOS_COUNTY_CLERKS,
  njCountyClerkTitle,
} from '../sources/state-local-rosters/nj-county-clerks.ts';
import { isSiteKey, siteDay, sitesFor } from '../sources/state-local-rosters/officer-sites.ts';
import { unitHosts } from '../sources/state-local-rosters/official-site.ts';
import { readOfficerSite } from '../sources/state-local-rosters/site-officers.ts';
import { directOfficerSeats, sameOfficerSite } from './local/officer-sites.ts';
import { GA_SHERIFFS, gaCurrent } from '../sources/state-local-rosters/ga-sheriffs.ts';
import { GA_APPELLATE_JUDGES } from '../sources/state-local-rosters/ga-appellate-judges.ts';
import { GA_TAX, gaTaxPeriod } from '../sources/state-local-rosters/ga-tax.ts';
import { GA_CLERKS } from '../sources/state-local-rosters/ga-clerks.ts';
import { singleCountySeats, singleCountySource, singleCountyParty } from './local/single-county.ts';
import { caCountySources, caCountyPeriod } from '../sources/state-local-rosters/ca-county.ts';
import { MD_MANUAL } from '../sources/state-local-rosters/md.ts';
import { mtaTargets, mtaSeats, mtaRotation, retainMta } from './local/mi-mta.ts';
import {
  isMta,
  mtaDays,
  readMtaGroups,
  type MtaTarget,
} from '../sources/state-local-rosters/mi-mta.ts';
import {
  illinoisTownships,
  ilTownPeriod,
  isIllinoisTownship,
} from '../sources/state-local-rosters/il-townships.ts';
import { rockIsland, registerPeriod } from '../sources/state-local-rosters/il-register.ts';
import { registerSeats } from './local/il-register.ts';
import { illinoisTownSeats } from './local/il-townships.ts';
import { ilCookClerkSeats } from './local/il-cook-clerk.ts';
import {
  IL_CIRCUIT_CLERKS,
  inIllinoisClerkScope,
  illinoisClerkOfficeTitle,
} from '../sources/state-local-rosters/il-clerks.ts';
import { SC_DIRECTORY, scPeriod } from '../sources/state-local-rosters/sc-county.ts';
import {
  SC_DEMOCRATIC_CHAIRS,
  southCarolinaChairUnit,
  southCarolinaChairOfficeTitle,
} from '../sources/state-local-rosters/sc-party.ts';
import {
  MO_MANUAL,
  inManualHoldPeriod,
  inManualPeriod,
  manualOfficeTitle,
  manualRoleStop,
  missouriManualDue,
} from '../sources/state-local-rosters/mo.ts';
import {
  AL_COUNTY_OFFICERS,
  alabamaOfficerTitle,
} from '../sources/state-local-rosters/al-officers.ts';
import {
  KS_COUNTY_CLERKS,
  kansasCountyClerkTitle,
} from '../sources/state-local-rosters/ks-clerks.ts';
import {
  MT_DISTRICT_CLERKS,
  montanaDistrictClerkTitle,
} from '../sources/state-local-rosters/mt-clerks.ts';
import {
  ND_COURTS_OFFICERS,
  northDakotaCourtOfficerTitle,
} from '../sources/state-local-rosters/nd-courts.ts';
import { NM_COUNTY_CLERKS, newMexicoClerkTitle } from '../sources/state-local-rosters/nm-clerks.ts';
import {
  OR_BLUEBOOK_COUNTIES,
  oregonBlueBookTitle,
} from '../sources/state-local-rosters/or-bluebook.ts';
import { WY_COUNTY_CLERKS, wyomingClerkTitle } from '../sources/state-local-rosters/wy-clerks.ts';
import {
  WA_PDC_OFFICIALS,
  joinWaPdcPersonKeys,
  waPdcRowOfficeTitle,
} from '../sources/state-local-rosters/wa-pdc-officials.ts';
import type { WaPdcPersonKeyChange } from '../sources/state-local-rosters/wa-pdc-officials.ts';
import {
  WA_RACE_LIST,
  reconcileWaBoardSeats,
} from '../sources/state-local-rosters/wa-race-list.ts';
import type { WaSeatDisclosureCandidate } from '../sources/state-local-rosters/wa-race-list.ts';
import {
  ohioCommitteeSources,
  ohioCommitteeSource,
  ohioCommitteeTitle,
  ohioCommitteeUnit,
} from '../sources/state-local-rosters/oh-committee.ts';
import {
  ohioBatch5District,
  ohioBatch5Source,
  ohioBatch5Sources,
  ohioBatch5Title,
  ohioBatch5Unit,
} from '../sources/state-local-rosters/oh-committee-batch5.ts';
import {
  ohioBatch4Sources,
  ohioBatch4Source,
  ohioBatch4Title,
  ohioBatch4District,
  ohioBatch4Unit,
} from '../sources/state-local-rosters/oh-committee-batch4.ts';
import {
  ohioBatch7District,
  ohioBatch7Source,
  ohioBatch7Sources,
  ohioBatch7Title,
  ohioBatch7Unit,
} from '../sources/state-local-rosters/oh-party-batch7.ts';
import {
  ohioBatch8Sources,
  ohioBatch8Source,
  ohioBatch8Title,
  ohioBatch8District,
  ohioBatch8Unit,
} from '../sources/state-local-rosters/oh-party-batch8.ts';
import {
  SANGAMON_COMMITTEE,
  sangamonTitle,
  sangamonUnit,
} from '../sources/state-local-rosters/il-committee.ts';
import {
  MCHENRY_DEMOCRATIC_PCS,
  mchenryPeriod,
  mchenryTitle,
  mchenryUnit,
} from '../sources/state-local-rosters/il-mchenry.ts';
import {
  MACON_DEMOCRATIC_PCS,
  maconDistrict,
  maconPeriod,
  maconTitle,
  maconUnit,
} from '../sources/state-local-rosters/il-macon.ts';
import {
  WINNEBAGO_REPUBLICAN_PCS,
  winnebagoDistrict,
  winnebagoPeriod,
  winnebagoTitle,
  winnebagoUnit,
} from '../sources/state-local-rosters/il-winnebago.ts';
import {
  NEZ_PERCE_COMMITTEE,
  nezPerceDistrict,
  nezPercePeriod,
  nezPerceTitle,
  nezPerceUnit,
} from '../sources/state-local-rosters/id-nez-perce.ts';
import {
  BINGHAM_COMMITTEE,
  binghamDistrict,
  binghamPeriod,
  binghamTitle,
  binghamUnit,
} from '../sources/state-local-rosters/id-bingham.ts';
import {
  HENRY_OH_COMMITTEE,
  henryDistrict,
  henryPeriod,
  henryTitle,
  henryUnit,
} from '../sources/state-local-rosters/oh-henry.ts';
import {
  MD_CARROLL_PARTY,
  carrollPartyPeriod,
} from '../sources/state-local-rosters/md-carroll-party.ts';
import {
  MD_CALVERT_REPUBLICAN_COMMITTEE,
  MD_PARTY_BATCH2_SOURCES,
  mdBatch2Period,
} from '../sources/state-local-rosters/md-party-batch2.ts';
import { carrollPartySeats } from './local/md-carroll-party.ts';
import {
  KANE_COMMITTEE,
  kaneTitle,
  kaneUnit,
  kaneDistrict,
} from '../sources/state-local-rosters/il-kane.ts';
import {
  changedTxWaterDistricts,
  loadTexasWater,
  stripTxWaterContactFields,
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
import { ksWatershed, savedKsWatershed } from '../sources/state-local-rosters/ks-watershed.ts';
import { ksWatershedSeats } from './local/ks-watershed.ts';
import {
  filterMnNovemberTownUnits,
  savedPlainsTownships,
} from '../sources/state-local-rosters/plains-townships-save.ts';
import {
  ND_COUNTY_AUDITORS,
  ndCountyAuditorTitle,
} from '../sources/state-local-rosters/nd-auditors.ts';
import {
  waElectedSources,
  waElectedSource,
  waElectedPeriod,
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
import { loadHeldEmptySeatsFromBucket } from '../sources/state-local-rosters/midwest-held-seats-save.ts';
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
import { NYC_COUNCIL } from '../sources/state-local-rosters/nyc-council.ts';
import {
  NYC_POLICYMAKERS,
  nycPolicymakersOfficeTitle,
} from '../sources/state-local-rosters/ny-nyc-policymakers.ts';
import {
  CA_LA_OFFICIALS,
  laCityOfficeTitle,
} from '../sources/state-local-rosters/ca-la-officials.ts';
import {
  TX_TARRANT_OFFICIALS,
  txTarrantOfficeTitle,
} from '../sources/state-local-rosters/tx-tarrant-officials.ts';
import {
  GA_FULTON_COMMISSION,
  fultonCommissionOfficeTitle,
} from '../sources/state-local-rosters/ga-fulton-commission.ts';
import { CT_TOWN_COMMITTEE_CERTIFICATES } from '../sources/state-local-rosters/ct-town-committee-certificates.ts';
import {
  MA_WARD_COMMITTEE_SOURCES,
  maWardCommitteePeriod,
} from '../sources/state-local-rosters/ma-ward-committees.ts';
import {
  NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE,
  NJ_SOMERSET_BOARD_SOURCES,
} from '../sources/state-local-rosters/nj-somerset-board.ts';
import {
  PA_STATE_COMMITTEE,
  PA_STATE_COMMITTEE_SOURCES,
  paStateCommitteePeriod,
} from '../sources/state-local-rosters/pa-state-committee.ts';
import {
  isPublicPartyReader,
  officialPartyLabel,
  verifiedOfficialParty,
} from '../sources/state-local-rosters/official-affiliation.ts';
import { PHILADELPHIA_COMMITTEE } from '../sources/state-local-rosters/pa-committee.ts';
import { ALLEGHENY_COMMITTEE } from '../sources/state-local-rosters/pa-allegheny.ts';
import { MULTNOMAH_PCP, multnomahPeriod } from '../sources/state-local-rosters/or-multnomah.ts';
import { idahoReview } from '../sources/id-precincts.ts';
import { idRegisters, idRegister } from '../sources/state-local-rosters/id-party.ts';
import { idPartySeats } from './local/id-party.ts';
import {
  TWIN_FALLS,
  TWIN_FALLS_TERM_END,
  twinFallsTitle,
  twinFallsDistrict,
  twinFallsUnit,
  twinFallsPeriod,
  twinFallsOffice,
} from '../sources/state-local-rosters/id-twin-falls.ts';
import { MARION_PCP, marionPeriod } from '../sources/state-local-rosters/or-marion.ts';
import { LANE_PCP, lanePeriod } from '../sources/state-local-rosters/or-lane.ts';
import { oregonCommittee, oregonCommitteeSeats } from './local/or-multnomah.ts';
import { alleghenySeats } from './local/pa-allegheny.ts';
import { alleghenyReviewActive } from './expand/pa-allegheny.ts';
import { philadelphiaSeats } from './local/pa-committee.ts';
import { philadelphiaReviewActive } from './expand/pa-divisions.ts';
import { PA_DCED_OFFICIALS } from '../sources/state-local-rosters/pa.ts';
import {
  ANC_PRIOR_TERM_END,
  ANC_TERM_START,
  DC_ANC,
  ancDailyDue,
  ancProfileOfSeat,
  ancTitle,
  inAncPeriod,
  inAncScope,
  loadDcAncTurnoverContext,
  openAncCommissionsFromRows,
  type AncTurnoverContext,
} from '../sources/state-local-rosters/dc-anc.ts';
import {
  readRegistryRosters,
  SC_SPD_DIRECTORY,
} from '../sources/state-local-rosters/registries.ts';
import {
  attachMeasuredDirectoryBytes,
  holderName,
  isNonPersonDirectoryPhrase,
} from '../sources/state-local-rosters/types.ts';
import type {
  DirectoryCoverage,
  DirectoryRead,
  DirectoryRow,
} from '../sources/state-local-rosters/types.ts';
import {
  TN_COMPTROLLER,
  TN_SHERIFFS,
  inTennesseeScope,
  tennesseeOfficeTitle,
} from '../sources/state-local-rosters/tn.ts';
import {
  SD_MANUAL,
  inSouthDakotaManualHoldPeriod,
  inSouthDakotaManualPeriod,
  southDakotaOfficeTitle,
  southDakotaRoleStop,
} from '../sources/state-local-rosters/sd.ts';
import {
  TX_DEMOCRATIC_CHAIRS,
  texasChairUnit,
  texasChairOfficeTitle,
} from '../sources/state-local-rosters/tx-party.ts';
import {
  txChairs,
  txChairPeriod,
  txChairFallback,
} from '../sources/state-local-rosters/tx-precinct-scope.ts';
import {
  txChairDistrict,
  txChairTitle,
  txChairUnit,
  txChairOffices,
  txChairSource,
} from '../sources/state-local-rosters/tx-precinct.ts';
import {
  TX_SOS_PRECINCT_CHAIRS,
  TX_SOS_REPUBLICAN_COUNTY_CHAIRS,
  resolveTexasPrecinctChairHoldings,
  selectTxPrecinctChairRows,
  txSosPrecinctChairCounty,
  txSosPrecinctChairDistrict,
  txSosPrecinctChairOffices,
  txSosPrecinctChairTitle,
  txSosPrecinctChairUnit,
  txSosPrecinctChairsFallback,
  txSosPrecinctPeriod,
  txSosRepublicanCountyChairTitle,
  txSosRepublicanCountyChairUnit,
} from '../sources/state-local-rosters/tx-sos-precinct-chairs.ts';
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
  FL_PARTY_BATCH1_SOURCES,
  flBrowardPeriod,
} from '../sources/state-local-rosters/fl-party-batch1.ts';
import {
  FL_CDD_SITES,
  flCddSitesDailyWindow,
} from '../sources/state-local-rosters/fl-cdd-sites.ts';
import {
  IL_PARTY_BATCH3_META,
  IL_PARTY_BATCH3_SOURCES,
  ilBatch3District,
  ilBatch3Period,
  ilBatch3Title,
  ilBatch3Unit,
} from '../sources/state-local-rosters/il-party-batch3.ts';
import {
  MD_PARTY_BATCH1_SOURCES,
  mdBatch1Period,
} from '../sources/state-local-rosters/md-party-batch1.ts';
import {
  OH_PARTY_BATCH6_SOURCES,
  ohLakeDistrict,
  ohLakePeriod,
  ohLakeTitle,
  ohLakeUnit,
} from '../sources/state-local-rosters/oh-party-batch6.ts';
import {
  PA_PARTY_BATCH2_SOURCES,
  paBatch2Period,
} from '../sources/state-local-rosters/pa-party-batch2.ts';
import {
  PA_PARTY_BATCH17_SOURCES,
  paPartyBatch17Period,
} from '../sources/state-local-rosters/pa-party-batch17.ts';
import {
  EV_PARTY_BATCH21_SOURCES,
  RI_EV_PARTY_COMMITTEES,
  WA_EV_PCOS,
  riEvPartyPeriod,
  waEvPcosPeriod,
} from '../sources/state-local-rosters/ev-party-batch21.ts';
import {
  PA_PARTY_BATCH21_SOURCES,
  paPartyBatch21Period,
} from '../sources/state-local-rosters/pa-party-batch21.ts';
import {
  PA_COUNTY_COMMITTEES_SOURCES,
  paCountyCommitteesPeriod,
} from '../sources/state-local-rosters/pa-county-committees.ts';
import {
  OH_PARTY_BATCH21_SOURCES,
  ohPartyBatch21Period,
} from '../sources/state-local-rosters/oh-party-batch21.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH21_SOURCES,
  WY_PARK_PRECINCT_COMMITTEE,
  ilPartyBatch21Period,
  orPartyBatch21Period,
  wyPartyBatch21Period,
} from '../sources/state-local-rosters/county-primary-party-batch21.ts';
import {
  WV_SOS_PARTY_BATCH23_SOURCES,
  wvSosPartyBatch23Period,
} from '../sources/state-local-rosters/wv-sos-party-batch23.ts';
import {
  STATE_PARTY_COMMITTEE_SOURCES,
  alStatePartyPeriod,
  ctStatePartyPeriod,
} from '../sources/state-local-rosters/state-party-committees.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH23_SOURCES,
  countyPrimaryBatch23Period,
} from '../sources/state-local-rosters/county-primary-party-batch23.ts';
import {
  EV_PARTY_BATCH23_SOURCES,
  evPartyBatch23Period,
} from '../sources/state-local-rosters/ev-party-batch23.ts';
import {
  STATE_PARTY_BATCH23_SOURCES,
  statePartyBatch23Period,
} from '../sources/state-local-rosters/state-party-batch23.ts';
import {
  NJ_PARTY_BATCH17_SOURCES,
  njPartyBatch17Period,
} from '../sources/state-local-rosters/nj-party-batch17.ts';
import {
  NJ_BERGEN_BALLOT_SOURCES,
  njBergenBallotsPeriod,
} from '../sources/state-local-rosters/nj-bergen-ballots.ts';
import {
  MI_PARTY_BATCH17_SOURCES,
  miPartyBatch17Period,
} from '../sources/state-local-rosters/mi-party-batch17.ts';
import {
  IL_PARTY_BATCH17_SOURCES,
  ilPartyBatch17Period,
} from '../sources/state-local-rosters/il-party-batch17.ts';
import {
  CA_PARTY_BATCH17_SOURCES,
  caPartyBatch17Period,
} from '../sources/state-local-rosters/ca-party-batch17.ts';
import {
  CA_COUNTY_CENTRAL_COMMITTEE_SOURCES,
  caCountyCentralCommitteePeriod,
} from '../sources/state-local-rosters/ca-party-county-committees.ts';
import {
  CA_CIVERA_PARTY_SOURCES,
  caCiveraPartyPeriod,
} from '../sources/state-local-rosters/ca-civera-party.ts';
import {
  KS_IKELAB_PARTY_SOURCES,
  ksIkeLabPeriod,
} from '../sources/state-local-rosters/ks-ikelab-party.ts';
import {
  KS_LVT_PARTY_SOURCES,
  ksLvtPartyPeriod,
} from '../sources/state-local-rosters/ks-party-lvt.ts';
import {
  KS_RESULTS_BATCH24_SOURCES,
  ksResultsBatch24Period,
} from '../sources/state-local-rosters/ks-party-results-batch24.ts';
import {
  KS_PARTY_ROSTER_SOURCES,
  ksPartyRosterPeriod,
} from '../sources/state-local-rosters/ks-party-rosters.ts';
import {
  MO_ST_CHARLES_PARTY_SOURCES,
  moStCharlesPeriod,
} from '../sources/state-local-rosters/mo-st-charles-party.ts';
import {
  MT_SILVER_BOW_PARTY_SOURCES,
  mtSilverBowPeriod,
} from '../sources/state-local-rosters/mt-silver-bow-party.ts';
import {
  MI_PARTY_BATCH16_SOURCES,
  miPartyBatch16Period,
} from '../sources/state-local-rosters/mi-party-batch16.ts';
import {
  NJ_PARTY_BATCH16_SOURCES,
  njPartyBatch16Period,
} from '../sources/state-local-rosters/nj-party-batch16.ts';
import {
  IL_PARTY_BATCH16_SOURCES,
  ilPartyBatch16Period,
} from '../sources/state-local-rosters/il-party-batch16.ts';
import {
  PA_PARTY_BATCH16_SOURCES,
  paPartyBatch16Period,
} from '../sources/state-local-rosters/pa-party-batch16.ts';
import {
  EV_PARTY_BATCH20_SOURCES,
  evPartyBatch20Period,
} from '../sources/state-local-rosters/ev-party-batch20.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH20_SOURCES,
  countyPrimaryBatch20Period,
} from '../sources/state-local-rosters/county-primary-party-batch20.ts';
import { STATE_PARTY_BATCH20_SOURCES } from '../sources/state-local-rosters/state-party-batch20.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_PA_SOURCES,
  paPrimaryBatch22Period,
} from '../sources/state-local-rosters/county-primary-party-batch22-pa.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_OH_SOURCES,
  ohPrimaryBatch22Period,
} from '../sources/state-local-rosters/county-primary-party-batch22-oh.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_WEST_SOURCES,
  westPrimaryBatch22Period,
} from '../sources/state-local-rosters/county-primary-party-batch22-west.ts';
import {
  COUNTY_PRIMARY_PARTY_BATCH22_MO_SOURCES,
  moPrimaryBatch22Period,
} from '../sources/state-local-rosters/county-primary-party-batch22-mo.ts';
import { STATE_PARTY_BATCH22_SOURCES } from '../sources/state-local-rosters/state-party-batch22.ts';
import {
  TX_PARTY_BATCH4_CONFIGS,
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
  waBatch3Period,
  waBatch3Title,
  waBatch3Unit,
} from '../sources/state-local-rosters/wa-party-batch3.ts';
import {
  TX_PARTY_BATCH5_CONFIGS,
  TX_PARTY_BATCH5_SOURCES,
  txBatch5Config,
  txBatch5Period,
  txBatch5Title,
  txBatch5Unit,
} from '../sources/state-local-rosters/tx-party-batch5.ts';
import {
  TX_PARTY_BATCH3_CONFIGS,
  txPartyBatch3Config,
  txPartyBatch3District,
  txPartyBatch3Fallback,
  txPartyBatch3Offices,
  txPartyBatch3Unit,
} from '../sources/state-local-rosters/tx-party-batch3.ts';
import {
  WILL_COMMITTEE,
  willDistrict,
  willTitle,
  willUnit,
} from '../sources/state-local-rosters/il-will.ts';
import {
  ST_CLAIR_DEMOCRATIC_PCS,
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
} from '../sources/state-local-rosters/id-cassia.ts';
import {
  MADISON_ID_COMMITTEE,
  madisonIdDistrict,
  madisonIdPeriod,
  madisonIdTitle,
  madisonIdUnit,
} from '../sources/state-local-rosters/id-madison.ts';
import {
  WA_PARTY_BATCH2_SOURCES,
  isWaPartyBatch2,
  waPartyBatch2Period,
  waPartyBatch2Seats,
} from '../sources/state-local-rosters/wa-party-batch2.ts';
import {
  TX_PARTY_BATCH6_CONFIGS,
  TX_PARTY_BATCH6_SOURCES,
  txBatch6Config,
  txBatch6District,
  txBatch6Offices,
  txBatch6Period,
  txBatch6Title,
  txBatch6Unit,
} from '../sources/state-local-rosters/tx-party-batch6.ts';
import {
  NJ_PARTY_BATCH2_SOURCES,
  njBatch2Period,
} from '../sources/state-local-rosters/nj-party-batch2.ts';
import {
  MD_PARTY_BATCH3_SOURCES,
  mdBatch3Period,
} from '../sources/state-local-rosters/md-party-batch3.ts';
import {
  ID_PARTY_BATCH2_SOURCES,
  idBatch2Period,
} from '../sources/state-local-rosters/id-party-batch2.ts';
import {
  WA_ISLAND_REPUBLICAN_PCOS,
  WA_PARTY_BATCH5_SOURCES,
  waBatch5Period,
  waBatch5Title,
  waBatch5Unit,
} from '../sources/state-local-rosters/wa-party-batch5.ts';
import {
  PA_PARTY_BATCH3_SOURCES,
  paBatch3Period,
} from '../sources/state-local-rosters/pa-party-batch3.ts';
import { VA_CIRCUIT, vaCircuitPeriod } from '../sources/state-local-rosters/va-circuit.ts';
import { VA_SHERIFFS, vaSheriffPeriod } from '../sources/state-local-rosters/va-sheriffs.ts';
import { VA_ELECT_SCHEDULES } from '../sources/state-local-rosters/va.ts';
import {
  CLARK_PCOS,
  CLARK_DEMOCRATIC_PCOS,
  clarkUnit,
  clarkDistrict,
  clarkTitle,
} from '../sources/state-local-rosters/wa-clark.ts';
import {
  CLALLAM_PCOS,
  clallamUnit,
  clallamDistrict,
  clallamTitle,
  inClallamTerm,
} from '../sources/state-local-rosters/wa-pco.ts';
import {
  WA_KITSAP_DEMOCRATIC_PCOS,
  waBatch4District,
  waBatch4Period,
  waBatch4Title,
  waBatch4Unit,
} from '../sources/state-local-rosters/wa-party-batch4.ts';
import {
  AZ_PARTY_BATCH14_SOURCES,
  azPartyBatch14Period,
} from '../sources/state-local-rosters/az-party-batch14.ts';
import {
  AZ_PRECINCT_COMMITTEEMEN_SOURCES,
  azPrecinctCommitteemenPeriod,
} from '../sources/state-local-rosters/az-precinct-committeemen.ts';
import {
  CA_DEM_DELEGATES,
  caDemDelegatesPeriod,
} from '../sources/state-local-rosters/ca-dem-delegates.ts';
import {
  CA_PARTY_BATCH14_SOURCES,
  caPartyBatch14Period,
} from '../sources/state-local-rosters/ca-party-batch14.ts';
import {
  FL_ENR_PARTY_ROSTERS,
  flEnrPartyPeriod,
} from '../sources/state-local-rosters/fl-enr-party-rosters.ts';
import {
  IL_PARTY_BATCH14_SOURCES,
  ilPartyBatch14Period,
} from '../sources/state-local-rosters/il-party-batch14.ts';
import { IN_PRECINCT_COMMITTEEMEN } from '../sources/state-local-rosters/in-precinct-committeemen.ts';
import {
  LA_PARTY_COMMITTEE_CONFIGS,
  laPartyCommitteePeriod,
} from '../sources/state-local-rosters/la-party-committees.ts';
import {
  MI_PARTY_BATCH14_SOURCES,
  miPartyBatch14Period,
} from '../sources/state-local-rosters/mi-party-batch14.ts';
import {
  MT_PRECINCT_COMMITTEE_SOURCES,
  mtPrecinctCommitteePeriod,
} from '../sources/state-local-rosters/mt-precinct-committee.ts';
import {
  NH_SOS_REPUBLICAN_DELEGATES,
  nhSosRepDelegatesPeriod,
} from '../sources/state-local-rosters/nh-sos-republican-delegates.ts';
import { OH_PARTY_BATCH14_SOURCES } from '../sources/state-local-rosters/oh-party-batch14.ts';
import {
  PA_PARTY_BATCH14_SOURCES,
  paPartyBatch14Period,
} from '../sources/state-local-rosters/pa-party-batch14.ts';
import {
  WY_SCANNED_PRIMARY_PARTY_SOURCES,
  wyScannedPrimaryPeriod,
} from '../sources/state-local-rosters/wy-scanned-primary-party.ts';
import { WA_SOS_COUNTY_OFFICES } from '../sources/state-local-rosters/wa.ts';
import {
  WI_CIRCUIT_CLERKS,
  WI_CIRCUIT_TERM_END,
  wisconsinCircuitClerkTitle,
  inWisconsinCircuitPeriod,
  inWisconsinCircuitScope,
} from '../sources/state-local-rosters/wi-circuit.ts';
import {
  WI_COUNTY_OFFICERS,
  wiCountyOfficeType,
  wiCountyPeriod,
  wiCountyTitle,
  wiCountyScope,
} from '../sources/state-local-rosters/wi-county.ts';
import { wiTownBooks, wiTownBook, wiTownPeriod } from '../sources/state-local-rosters/wi-towns.ts';
import { CT_OPM_CEOS, ctOpmCeoOfficeTitle } from '../sources/state-local-rosters/ct-opm-ceos.ts';
import {
  CT_OPM_TAX_COLLECTORS,
  ctOpmTaxCollectorTitle,
} from '../sources/state-local-rosters/ct-opm-tax-collectors.ts';
import { ctBooks, ctPeriod, isCtBook } from '../sources/state-local-rosters/ct-towns.ts';
import { ctHoldings } from './local/ct-towns.ts';
import { vtBook, vtBooks, vtPeriod } from '../sources/state-local-rosters/vt-towns.ts';
import { vtHoldings } from './local/vt-towns.ts';
import { VT_JP, justicePeriod } from '../sources/state-local-rosters/vt-justices.ts';
import { vtJusticeHoldings } from './local/vt-justices.ts';
import {
  MO_DPS_SHERIFFS,
  moDpsSheriffTitle,
} from '../sources/state-local-rosters/mo-dps-sheriffs.ts';
import {
  MO_JACKSON_OFFICIALS,
  jacksonOfficialTitle,
} from '../sources/state-local-rosters/mo-jackson-officials.ts';
import {
  MO_STLOUIS_OFFICIALS,
  stLouisOfficialTitle,
} from '../sources/state-local-rosters/mo-stlouis-officials.ts';
import { ID_SOS_CLERKS, idSosClerkTitle } from '../sources/state-local-rosters/id-sos-clerks.ts';
import { WV_SOS_CLERKS, wvSosClerkTitle } from '../sources/state-local-rosters/wv-sos-clerks.ts';
import {
  AR_AAC_COUNTY_OFFICERS,
  arAacOfficerTitle,
} from '../sources/state-local-rosters/ar-aac-county-officers.ts';
import {
  AR_COUNTY_UNOPPOSED_NOTICES,
  arCountyUnopposedTitle,
} from '../sources/state-local-rosters/ar-open-filings.ts';
import {
  MD_MSA_COURT_OFFICERS,
  mdMsaCourtOfficerTitle,
} from '../sources/state-local-rosters/md-msa-court-officers.ts';
import {
  OH_CCAO_COUNTY_OFFICIALS,
  ohCcaoCountyOfficialTitle,
} from '../sources/state-local-rosters/oh-ccao-county-officials.ts';
import {
  OK_SEB_COUNTY_OFFICERS,
  okSebCountyOfficerTitle,
} from '../sources/state-local-rosters/ok-seb-county-officers.ts';
import {
  MI_MACDC_DRAIN_COMMISSIONERS,
  miMacdcDrainTitle,
} from '../sources/state-local-rosters/mi-macdc-drain-commissioners.ts';
import {
  TX_SOS_COUNTY_OFFICERS,
  txSosCountyOfficerTitle,
  txSosRoleTermEnd,
} from '../sources/state-local-rosters/tx-sos-county-officers.ts';
import { OH_AG_SHERIFFS, ohAgSheriffTitle } from '../sources/state-local-rosters/oh-ag-sheriffs.ts';
import {
  WI_DOJ_SHERIFFS,
  WI_SHAWANO_MENOMINEE_UNIT,
  evaluateWiDojRowTurnover,
  wiDojSheriffTitle,
} from '../sources/state-local-rosters/wi-doj-sheriffs.ts';
import {
  TX_OCA_ATTORNEYS,
  txOcaAttorneyTitle,
} from '../sources/state-local-rosters/tx-oca-attorneys.ts';
import {
  stripLeadingEmailPrefix,
  stripTrailingOfficeRole,
  validateRosterRead,
} from '../sources/state-local-rosters/straighten.ts';
import {
  DEFAULT_ONBOARDGOV_MAX_TENANTS,
  matchOnBoardGovTenantsToUnits,
  mergeOnBoardGovRows,
  readSharedSystemDirectories,
} from './local/shared-systems.ts';
import { DEFAULT_HOST_POOL_MAX_IN_FLIGHT, runHostPool } from '../lib/host-pool.ts';
import { loadCivicClerkTenants, loadDiscoveredCivicClerkPortals } from '../sources/civicclerk.ts';
import {
  CIVICCLERK_ROSTERS_KEY,
  DEFAULT_CIVICCLERK_MAX_TENANTS,
  mergeCivicClerkRows,
} from '../sources/state-local-rosters/civicclerk-rosters.ts';
import {
  AL_ALM_MUNICIPAL,
  mergeAlAlmRows,
} from '../sources/state-local-rosters/al-alm-municipal.ts';
import {
  MS_MML_TOWN_PAGES,
  mergeMsMmlRows,
} from '../sources/state-local-rosters/ms-mml-town-pages.ts';
import {
  FL_AUDITOR_MUNICIPAL,
  mergeFlAuditorMunicipalRows,
} from '../sources/audit-rosters/fl-auditor-municipal.ts';
import {
  CO_OSA_FILINGS,
  mergeCoOsaFilingsRows,
} from '../sources/state-local-rosters/co-osa-filings.ts';
import {
  NJ_MUNIHUB_BONDS,
  mergeNjMuniHubBondRows,
} from '../sources/state-local-rosters/small-public-rosters.ts';
import {
  BOARDBOOK_KEY,
  DEFAULT_BOARDBOOK_MAX_BOARDS,
  KEYSTONE_AGENDA_KEY,
  boardBookBoardsForState,
  mergeBoardBookRows,
  readBoardBookStateRosters,
  readKeystonePaSchoolBoards,
} from '../sources/boardbook.ts';
import {
  DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS,
  OK_SCHOOL_AUDITS,
  mergeOkSchoolAuditRows,
  readOkSchoolAudits,
} from '../sources/audit-rosters/ok-school-audits.ts';
import {
  DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE,
  DISCOVERED_PARTY_PRECINCTS_KEY,
  mergeDiscoveredPartyPrecinctRows,
  readDiscoveredPartyPrecincts,
} from '../sources/state-local-rosters/discovered-party-precincts.ts';
import {
  DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS,
  OK_SAI_TOWN_BUDGETS,
  mergeOkSaiTownBudgetRows,
  readOkSaiTownBudgets,
} from '../sources/state-local-rosters/ok-town-budgets.ts';
import {
  NE_BUDGET_MINUTES,
  mergeNeBudgetMinutesRows,
} from '../sources/audit-rosters/ne-budget-minutes.ts';
import {
  DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS,
  PA_LIQUID_FUELS_AUDITS,
  mergePaLiquidFuelsRows,
  readPaLiquidFuelsAudits,
} from '../sources/audit-rosters/pa-liquid-fuels-audits.ts';
import {
  TX_HOUSTON_COUNCIL,
  txHoustonCouncilTitle,
} from '../sources/state-local-rosters/tx-houston-council.ts';
import {
  AL_DOR_OFFICERS,
  alDorOfficerTitle,
} from '../sources/state-local-rosters/al-dor-officers.ts';
import {
  NE_DOR_ASSESSORS,
  neDorAssessorTitle,
} from '../sources/state-local-rosters/ne-dor-assessors.ts';
import {
  OK_DAC_ATTORNEYS,
  okDacDistrictTitle,
} from '../sources/state-local-rosters/ok-dac-attorneys.ts';
import {
  TX_SAN_ANTONIO_COUNCIL,
  txSanAntonioCouncilTitle,
} from '../sources/state-local-rosters/tx-san-antonio-council.ts';
import {
  CA_FRESNO_COUNCIL,
  caFresnoCouncilTitle,
} from '../sources/state-local-rosters/ca-fresno-council.ts';
import { STATE_JUDGE_DIRECTORIES, stateJudgeSeats } from './local/state-judges.ts';
import {
  MO_STC_OFFICERS,
  moStcOfficerTitle,
} from '../sources/state-local-rosters/mo-stc-county-officers.ts';
import { KY_DOR_PVA, kyDorPvaTitle } from '../sources/state-local-rosters/ky-dor-pva.ts';
import {
  CA_LONGBEACH_OFFICIALS,
  caLongBeachOfficeTitle,
} from '../sources/state-local-rosters/ca-longbeach-council.ts';
import {
  CA_SACRAMENTO_COUNCIL,
  caSacramentoOfficeTitle,
} from '../sources/state-local-rosters/ca-sacramento-council.ts';
import {
  MO_MAPA_PROSECUTORS,
  moMapaProsecutorTitle,
} from '../sources/state-local-rosters/mo-mapa-prosecutors.ts';
import {
  MN_MINNEAPOLIS_COUNCIL,
  mnMinneapolisTitle,
} from '../sources/state-local-rosters/mn-minneapolis-council.ts';
import {
  OH_OPAA_PROSECUTORS,
  ohOpaaProsecutorTitle,
} from '../sources/state-local-rosters/oh-opaa-prosecutors.ts';
import {
  OH_CAAO_AUDITORS,
  ohCaaoAuditorTitle,
} from '../sources/state-local-rosters/oh-caao-auditors.ts';
import {
  MI_PAAM_PROSECUTORS,
  miPaamProsecutorTitle,
} from '../sources/state-local-rosters/mi-paam-prosecutors.ts';
import {
  PA_PDAA_ATTORNEYS,
  paPdaaAttorneyTitle,
} from '../sources/state-local-rosters/pa-pdaa-attorneys.ts';
import {
  FL_FSA_SHERIFFS,
  flFsaSheriffTitle,
} from '../sources/state-local-rosters/fl-fsa-sheriffs.ts';
import {
  FL_FSE_SUPERVISORS,
  flFseSupervisorTitle,
} from '../sources/state-local-rosters/fl-fse-supervisors.ts';
import {
  NC_NCSA_SHERIFFS,
  ncNcsaSheriffTitle,
} from '../sources/state-local-rosters/nc-ncsa-sheriffs.ts';
import {
  NY_NYSSA_SHERIFFS,
  nyNyssaSheriffTitle,
} from '../sources/state-local-rosters/ny-nyssa-sheriffs.ts';
import {
  CA_CDAA_ATTORNEYS,
  caCdaaAttorneyTitle,
} from '../sources/state-local-rosters/ca-cdaa-attorneys.ts';
import {
  CA_CAA_OFFICERS,
  caCaaOfficerTitle,
} from '../sources/state-local-rosters/ca-caa-officers.ts';
import {
  IA_ICAA_ATTORNEYS,
  iaIcaaAttorneyTitle,
} from '../sources/state-local-rosters/ia-icaa-attorneys.ts';
import {
  SC_SCSA_SHERIFFS,
  scScsaSheriffTitle,
} from '../sources/state-local-rosters/sc-scsa-sheriffs.ts';
import {
  AZ_ASA_SHERIFFS,
  azAsaSheriffTitle,
} from '../sources/state-local-rosters/az-asa-sheriffs.ts';
import { OK_OKC_COUNCIL, okOkcTitle } from '../sources/state-local-rosters/ok-okc-council.ts';
import {
  CA_BOE_OFFICERS,
  caBoeOfficerTitle,
} from '../sources/state-local-rosters/ca-boe-officers.ts';
import {
  TX_HARRIS_OFFICIALS,
  txHarrisOfficialTitle,
} from '../sources/state-local-rosters/tx-harris-officials.ts';
import {
  KY_KACO_OFFICIALS,
  kyCommonwealthAttorneyTitle,
  kyKacoOfficialTitle,
} from '../sources/state-local-rosters/ky-kaco-officials.ts';
import {
  NC_NCARD_REGISTERS,
  ncNcardRegisterTitle,
} from '../sources/state-local-rosters/nc-ncard-registers.ts';
import {
  NV_NACO_OFFICIALS,
  nvNacoOfficialTitle,
} from '../sources/state-local-rosters/nv-naco-officials.ts';
import {
  VA_CASC_ATTORNEYS,
  vaCascAttorneyTitle,
} from '../sources/state-local-rosters/va-casc-attorneys.ts';
import {
  MS_MSA_SHERIFFS,
  msMsaSheriffTitle,
} from '../sources/state-local-rosters/ms-msa-sheriffs.ts';
import { CO_CCCA_CLERKS, coCccaClerkTitle } from '../sources/state-local-rosters/co-ccca-clerks.ts';
import {
  AL_OPS_ATTORNEYS,
  alOpsAttorneyTitle,
} from '../sources/state-local-rosters/al-ops-attorneys.ts';
import {
  NC_NCCDA_ATTORNEYS,
  ncNccdaAttorneyTitle,
} from '../sources/state-local-rosters/nc-nccda-attorneys.ts';
import {
  LA_LDAA_ATTORNEYS,
  laLdaaAttorneyTitle,
} from '../sources/state-local-rosters/la-ldaa-attorneys.ts';
import {
  MD_MSA_SHERIFFS,
  mdMsaSheriffTitle,
} from '../sources/state-local-rosters/md-msa-sheriffs.ts';
import {
  IL_COOK_OFFICIALS,
  ilCookOfficialTitle,
} from '../sources/state-local-rosters/il-cook-officials.ts';
import { IL_COOK_CLERK_OFFICIALS } from '../sources/state-local-rosters/il-cook-clerk.ts';
import {
  ME_MPA_DISTRICT_ATTORNEYS,
  meMpaAnchorCounty,
  meMpaDistrictAttorneyTitle,
} from '../sources/state-local-rosters/me-mpa-district-attorneys.ts';
import {
  NH_NHSA_SHERIFFS,
  nhNhsaSheriffTitle,
} from '../sources/state-local-rosters/nh-nhsa-sheriffs.ts';
import {
  NH_NHDEEDS_REGISTERS,
  nhNhdeedsRegisterTitle,
} from '../sources/state-local-rosters/nh-nhdeeds-registers.ts';
import {
  MA_MSA_SHERIFFS,
  maMsaSheriffTitle,
} from '../sources/state-local-rosters/ma-msa-sheriffs.ts';
import {
  VT_SAS_STATES_ATTORNEYS,
  vtSasOfficerTitle,
} from '../sources/state-local-rosters/vt-sas-states-attorneys.ts';
import {
  IN_ICAA_ASSESSORS,
  inIcaaAssessorTitle,
} from '../sources/state-local-rosters/in-icaa-assessors.ts';
import {
  SC_SCCA_CORONERS,
  scSccaCoronerTitle,
} from '../sources/state-local-rosters/sc-scca-coroners.ts';
import {
  KS_KSA_SHERIFFS,
  ksKsaSheriffTitle,
} from '../sources/state-local-rosters/ks-ksa-sheriffs.ts';
import {
  KS_IKE_LAB_COUNTY_OFFICERS,
  ksIkeLabCountyTitle,
} from '../sources/state-local-rosters/ks-ike-lab-county-officers.ts';
import {
  ID_ISA_SHERIFFS,
  idIsaSheriffTitle,
} from '../sources/state-local-rosters/id-isa-sheriffs.ts';
import {
  MI_PARTY_BATCH15_SOURCES,
  miPartyBatch15Period,
} from '../sources/state-local-rosters/mi-party-batch15.ts';
import {
  NJ_PARTY_BATCH15_SOURCES,
  njPartyBatch15Period,
} from '../sources/state-local-rosters/nj-party-batch15.ts';
import {
  EV_PARTY_BATCH19_SOURCES,
  evPartyBatch19Period,
} from '../sources/state-local-rosters/ev-party-batch19.ts';
import {
  KS_OR_PARTY_BATCH19_SOURCES,
  ksOrPartyBatch19Period,
} from '../sources/state-local-rosters/ks-or-primary-party-batch19.ts';
import { STATE_PARTY_BATCH19_SOURCES } from '../sources/state-local-rosters/state-party-batch19.ts';
import {
  GA_CPCJ_PROBATE_JUDGES,
  gaCpcjProbateJudgeTitle,
} from '../sources/state-local-rosters/ga-cpcj-probate-judges.ts';
import {
  IA_ILR_RECORDERS,
  iaIlrRecorderTitle,
} from '../sources/state-local-rosters/ia-ilr-recorders.ts';
import {
  IL_ISA_SHERIFFS,
  ilIsaSheriffTitle,
} from '../sources/state-local-rosters/il-isa-sheriffs.ts';
import { IL_CORONERS_ROSTER, ilCoronerTitle } from '../sources/state-local-rosters/il-coroners.ts';
import { LA_LCCA_CLERKS, laLccaClerkTitle } from '../sources/state-local-rosters/la-lcca-clerks.ts';
import {
  LA_LSA_SHERIFFS,
  laLsaSheriffTitle,
} from '../sources/state-local-rosters/la-lsa-sheriffs.ts';
import {
  MI_MSA_SHERIFFS,
  miMsaSheriffTitle,
} from '../sources/state-local-rosters/mi-msa-sheriffs.ts';
import {
  MO_MACCEA_CLERKS,
  moMacceaClerkTitle,
} from '../sources/state-local-rosters/mo-maccea-clerks.ts';
import {
  OR_OSSA_SHERIFFS,
  orOssaSheriffTitle,
} from '../sources/state-local-rosters/or-ossa-sheriffs.ts';
import {
  SD_SDSA_SHERIFFS,
  sdSdsaSheriffTitle,
} from '../sources/state-local-rosters/sd-sdsa-sheriffs.ts';
import {
  TN_TNDAGC_ATTORNEYS,
  tnTndagcAttorneyTitle,
} from '../sources/state-local-rosters/tn-tndagc-attorneys.ts';
import {
  TX_SAT_SHERIFFS,
  txSatSheriffTitle,
} from '../sources/state-local-rosters/tx-sat-sheriffs.ts';
import {
  UT_USA_SHERIFFS,
  utUsaSheriffTitle,
} from '../sources/state-local-rosters/ut-usa-sheriffs.ts';
import {
  UT_UAC_COUNTY_DIRECTORY,
  isUtUacDailyRefreshDue,
  utUacCountyTitle,
} from '../sources/state-local-rosters/ut-uac-county-directory.ts';
import { VA_VCCA_CLERKS, vaVccaClerkTitle } from '../sources/state-local-rosters/va-vcca-clerks.ts';
import { WI_WCCA_CLERKS, wiWccaClerkTitle } from '../sources/state-local-rosters/wi-wcca-clerks.ts';
import {
  AZ_MARICOPA_JUSTICES,
  isAzMaricopaJusticesTermRefreshDue,
} from '../sources/state-local-rosters/az-maricopa-justices.ts';
import {
  WI_MUNICIPAL_JUDGES,
  isWiMunicipalJudgesDailyRefreshDue,
} from '../sources/state-local-rosters/wi-municipal-judges.ts';
import { WI_TYPE_A_SPRING_NOTICES } from '../sources/state-local-rosters/wi-spring-notices.ts';
import {
  TN_CTAS_COUNTY_OFFICERS,
  tnCtasCountyOfficerTitle,
} from '../sources/state-local-rosters/tn-ctas-county-officers.ts';
import {
  NM_COUNTIES_OFFICERS,
  nmCountiesOfficerTitle,
} from '../sources/state-local-rosters/nm-counties-officers.ts';
import { NM_OSA_ROSTERS_KEY } from '../sources/audit-rosters/nm-osa-rosters.ts';
import {
  IL_ILSAAP_STATES_ATTORNEYS,
  ilIlsaapStatesAttorneyTitle,
} from '../sources/state-local-rosters/il-ilsaap-states-attorneys.ts';
import {
  IA_ISSDA_SHERIFFS,
  iaIssdaSheriffTitle,
} from '../sources/state-local-rosters/ia-issda-sheriffs.ts';
import {
  SC_SCATT_OFFICERS,
  scScattOfficerTitle,
} from '../sources/state-local-rosters/sc-scatt-officers.ts';
import {
  OH_CTAO_TREASURERS,
  ohCtaoTreasurerTitle,
} from '../sources/state-local-rosters/oh-ctao-treasurers.ts';
import {
  SD_SDSAA_STATES_ATTORNEYS,
  sdSdsaaStatesAttorneyTitle,
} from '../sources/state-local-rosters/sd-sdsaa-states-attorneys.ts';
import {
  SD_SOS_AUDITORS,
  SD_SOS_REGISTERS_OF_DEEDS,
  sdSosAuditorTitle,
  sdSosRegisterOfDeedsTitle,
} from '../sources/state-local-rosters/sd-sos-county-officers.ts';
import {
  PA_PRODA_RECORDERS,
  paProdaRecorderTitle,
} from '../sources/state-local-rosters/pa-proda-recorders.ts';
import {
  IL_CHICAGO_ALDERPERSONS,
  ilChicagoAlderpersonTitle,
} from '../sources/state-local-rosters/il-chicago-alderpersons.ts';
import {
  GA_PACGA_PROSECUTORS,
  gaPacgaProsecutorTitle,
} from '../sources/state-local-rosters/ga-pacga-prosecutors.ts';
import {
  IL_IARSS_SUPERINTENDENTS,
  ilIarssSuperintendentTitle,
} from '../sources/state-local-rosters/il-iarss-superintendents.ts';
import {
  FL_FPDA_PUBLIC_DEFENDERS,
  flFpdaPublicDefenderTitle,
} from '../sources/state-local-rosters/fl-fpda-public-defenders.ts';
import {
  TN_CTAS_COUNTY_MAYORS,
  tnCtasCountyMayorTitle,
} from '../sources/state-local-rosters/tn-ctas-county-mayors.ts';
import {
  NV_LEAGUE_MUNICIPAL,
  nvLeagueMayorTitle,
} from '../sources/state-local-rosters/nv-league-municipal.ts';
import {
  FL_FAC_COMMISSIONERS,
  flFacSeatCurrent,
} from '../sources/state-local-rosters/fl-fac-commissioners.ts';
import {
  OH_BOE_LOOKUP,
  OH_BOE_LOOKUP_COUNTIES,
  ohioBoeCountyUrl,
} from '../sources/state-local-rosters/oh-boe-lookup.ts';
import { MO_RECORDERS, moRecorderTitle } from '../sources/state-local-rosters/mo-recorders.ts';
import {
  MO_MCMEA_CORONERS,
  moMcmeaCoronerTitle,
} from '../sources/state-local-rosters/mo-mcmea-coroners.ts';
import {
  WI_CIRCUIT_CLERKS_PDF,
  wiCircuitClerkPdfTitle,
} from '../sources/state-local-rosters/wi-circuit-pdf.ts';
import {
  WI_CORONER_TERM_END,
  WI_WCMEA_CORONERS,
  inWiWcmeaCoronerScope,
  wiWcmeaCoronerTitle,
} from '../sources/state-local-rosters/wi-wcmea-coroners.ts';
import {
  OPEN_DATA_WORKS_OFFICIALS,
  readOpenDataWorksOfficials,
} from '../sources/state-local-rosters/open-data-works.ts';
import { MINUTES_ATTENDANCE_SOURCE_ID } from '../sources/minutes-attendance.ts';
import { readMinutesAttendanceDirectory } from '../records/minutes.ts';
import { isTxStateManagedSchoolDistrict } from '../sources/tx-state-managed-school-districts.ts';
import {
  DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS,
  TX_TCEQ_WATER_REPORTS,
  mergeTxTceqWaterRows,
  readTxTceqWaterReports,
  tceqDistrictNumberOfRow,
  txTceqDistrictLastChecked,
} from '../sources/state-local-rosters/tx-tceq-water-reports.ts';
import type { TxTceqWaterDistrictTarget } from '../sources/state-local-rosters/tx-tceq-water-reports.ts';
import { TX_DISTRICT_DIRECTORIES } from '../sources/state-local-rosters/tx-district-directories.ts';
import {
  TX_CENSUS_DISTRICT_SITES,
  TX_DALLAS_TAX_DISTRICTS,
  TX_MONTGOMERY_TAX_DISTRICTS,
  TX_WILLIAMSON_DISTRICTS,
} from '../sources/state-local-rosters/tx-county-tax-districts.ts';
import { TX_CANCELLED_ELECTIONS } from '../sources/state-local-rosters/tx-cancelled-elections.ts';
import { CO_MANAGEMENT_NOTICES } from '../sources/state-local-rosters/co-management-notices.ts';
import { coDolaUnitStatus } from './expand/co-dola-inactive.ts';
export { schoolBoardLinesToDirectoryRows } from '../sources/state-local-rosters/school-board-lines.ts';
export {
  OK_SCHOOL_BOARDS,
  guardOkUnopposedWithBoardPages,
  joinOkSchoolBoardWithFilings,
  readOkSchoolBoards,
} from '../sources/state-local-rosters/ok-school-boards.ts';
import {
  WA_WAPA_PROSECUTORS,
  waWapaProsecutorTitle,
} from '../sources/state-local-rosters/wa-wapa-prosecutors.ts';
import {
  CA_SANDIEGO_COUNCIL,
  caSanDiegoCouncilTitle,
} from '../sources/state-local-rosters/ca-sandiego-council.ts';
import {
  WA_WACO_OFFICERS,
  waWacoOfficerTitle,
} from '../sources/state-local-rosters/wa-waco-officers.ts';
import {
  TX_CTAT_TREASURERS,
  txCtatTreasurerTitle,
} from '../sources/state-local-rosters/tx-ctat-treasurers.ts';
import {
  PA_PACOURTS_CLERKS,
  paPacourtsClerkTitle,
} from '../sources/state-local-rosters/pa-pacourts-clerks.ts';
import {
  MO_MCTA_TREASURERS,
  moMctaTreasurerTitle,
} from '../sources/state-local-rosters/mo-mcta-treasurers.ts';
import {
  TN_CTAS_CIRCUIT_CLERKS,
  tnCtasCircuitClerkTitle,
} from '../sources/state-local-rosters/tn-ctas-circuit-clerks.ts';
import {
  IN_ACCCIND_CLERKS,
  inAcccindClerkTitle,
} from '../sources/state-local-rosters/in-acccind-clerks.ts';
import {
  NE_JUDICIAL_DISTRICT_CLERKS,
  neJudicialDistrictClerkTitle,
} from '../sources/state-local-rosters/ne-judicial-district-clerks.ts';
import {
  OK_CAAOK_ASSESSORS,
  okCaaokAssessorTitle,
} from '../sources/state-local-rosters/ok-caaok-assessors.ts';
import {
  OK_CTAO_TREASURERS,
  okCtaoTreasurerTitle,
} from '../sources/state-local-rosters/ok-ctao-treasurers.ts';
import {
  LA_LAA_ASSESSORS,
  laLaaAssessorTitle,
} from '../sources/state-local-rosters/la-laa-assessors.ts';
import {
  SC_CPC_SOLICITORS,
  scCpcSolicitorTitle,
} from '../sources/state-local-rosters/sc-cpc-solicitors.ts';
import { OH_OCCA_CLERKS, ohOccaClerkTitle } from '../sources/state-local-rosters/oh-occa-clerks.ts';
import {
  PA_CTAP_TREASURERS,
  paCtapTreasurerTitle,
} from '../sources/state-local-rosters/pa-ctap-treasurers.ts';
import {
  NY_DAASNY_DISTRICT_ATTORNEYS,
  nyDaasnyDistrictAttorneyTitle,
} from '../sources/state-local-rosters/ny-daasny-district-attorneys.ts';
import {
  IA_ISACA_AUDITORS,
  iaIsacaAuditorTitle,
} from '../sources/state-local-rosters/ia-isaca-auditors.ts';
import {
  CO_CCTPTA_TREASURERS,
  coCctptaTreasurerTitle,
} from '../sources/state-local-rosters/co-cctpta-treasurers.ts';
import { DC_COUNCIL_MEMBERS } from '../sources/state-local-rosters/dc-council-members.ts';
import { DC_SBOE_MEMBERS } from '../sources/state-local-rosters/dc-sboe-members.ts';
import {
  HI_ERS_OFFICE_TITLE,
  HI_ERS_TRUSTEES,
} from '../sources/state-local-rosters/hi-ers-trustees.ts';
import {
  HI_HONOLULU_CLERK,
  hiHonoluluClerkTitle,
} from '../sources/state-local-rosters/hi-honolulu-clerk.ts';
import {
  HI_HONOLULU_COUNCIL,
  hiHonoluluCouncilTitle,
} from '../sources/state-local-rosters/hi-honolulu-council.ts';
import {
  HI_MAUI_COUNCIL,
  hiMauiCouncilTitle,
} from '../sources/state-local-rosters/hi-maui-council.ts';
import {
  HI_OHA_TRUSTEES,
  OHA_AT_LARGE_MIDTERM_SEAT,
  OHA_AT_LARGE_PRESIDENTIAL_SEAT,
  hiOhaTrusteeTitle,
} from '../sources/state-local-rosters/hi-oha-trustees.ts';
import { IN_IRA_RECORDERS } from '../sources/state-local-rosters/in-ira-recorders.ts';
import { KS_KRODA_REGISTERS_OF_DEEDS } from '../sources/state-local-rosters/ks-kroda-registers-of-deeds.ts';
import { ME_MCCA_COUNTY_OFFICIALS } from '../sources/state-local-rosters/me-mcca-county-officials.ts';
import { MS_MSCHCA_CHANCERY_CLERKS } from '../sources/state-local-rosters/ms-mschca-chancery-clerks.ts';
import { NE_NECAA_COUNTY_ATTORNEYS } from '../sources/state-local-rosters/ne-necaa-county-attorneys.ts';
import { NE_NSA_SHERIFFS } from '../sources/state-local-rosters/ne-nsa-sheriffs.ts';
import { wiTownSeats } from './local/wi-towns.ts';
import {
  inIraRecorderTitle,
  ksKrodaRegisterTitle,
  meMccaOfficerTitle,
  msMschcaClerkTitle,
  neNecaaAttorneyTitle,
  neNsaSheriffTitle,
} from './local/officer-titles.ts';
import { WikidataQueryError, wikidataLocalHolders } from '../sources/wikidata-local.ts';
import type { LocalPositionHolder } from '../sources/wikidata-local.ts';
import { ensurePageIndexSnapshot, readPriorPageIndex } from '../crawlers/page-index.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { TemplateOutput } from '../templates/output.ts';
import {
  findWantedResults,
  holdListsOlderThanVote,
  listDays,
  startedVotesByOffice,
  trackListNames,
} from './local/later-vote.ts';
import type { ListDay, ListReading } from './local/later-vote.ts';
import {
  ListNamesRowSchema,
  OLDER_THAN_VOTE,
  REPLACED,
  TERM_OVER,
} from './local/later-vote-rows.ts';
import type {
  LaterVoteRow,
  ListDayRow,
  ListNamesRow,
  WantedResultRow,
} from './local/later-vote-rows.ts';
import { rowsBefore, shownBefore } from './local/crawled-winners.ts';
import { nameParts, samePersonName } from './derive/moved-seats.ts';
import { inferExpiringBoardSeats } from './derive/holders.ts';
import { priorYearEndPeriod, readHolderBaseline } from './derive/baseline.ts';
import { keepWinnerFirstDays } from './local/winner-first-day.ts';
import { computeRecentTermStart } from './derive/seat-calendar.ts';
import { applyWinnerHolds } from './derive/winner-holds.ts';
import { loadStateElections } from './shared/elections-io.ts';
import { resolveTermStarts } from './shared/term-starts.ts';
import type { TermStartTemplate } from './shared/term-starts.ts';
import { isDynamicPrintedDate } from './shared/turnover.ts';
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
  pageChangedAfterTermStart,
  placeMember,
  readBodyPages,
  readUnitHomePages,
  unitHomePageContactFacts,
} from './local/bodies.ts';
import { loadCountyCombinedOfficesSync } from '../lib/county-combined-offices.ts';
import type { CountyCombinedOfficeIndex } from '../lib/county-combined-offices.ts';
import {
  DirectoryTelemetryCollector,
  actionableDirectoryTelemetry,
  buildMunicipalPlaceClasses,
  classifyDirectoryRole,
  directoryPlaceKey,
  effectiveDirectorySeat,
  isCityClerkOrTreasurerTitle,
  isFederalOfficeTitle,
  matchCanonicalRowOfficers,
  isNumberedPrecinctBatch,
  learnPrecinctPlaceAliases,
  matchCountySeatOffice,
  matchDirectoryUnit,
  matchMayorWithoutSeparateOffice,
  matchPartyOffice,
  matchesCombinedPartyOfficeTitle,
  normalizeExactTitle,
  townshipBodyOfficeTypes,
  unsizedMultiSeatOfficerLimit,
  precinctLabelKey,
} from './local/directory-match.ts';
import type {
  DirectoryMatchTelemetry,
  DirectoryUnitRef,
  PartyOfficePlacement,
} from './local/directory-match.ts';
import { coloradoDistrictSites } from './local/co-district-sites.ts';
import { coloradoNotices } from './local/co-notices.ts';
import { groupNumberedBodyFamilies } from './local/numbered-body-routing.ts';
import { classifyCoSpecialDistrictFranchise } from '../sources/state-local-rosters/co-conservation-irrigation-rosters.ts';
import { CO_DOCUMENTED_LINEAGE_RULES } from '../sources/state-local-rosters/co-dola-reconciliation.ts';
import { OR_ODA_SWCD } from '../sources/state-local-rosters/or-swcd.ts';
import { OR_ODA_SWCD_DIRECTORS } from '../sources/state-local-rosters/or-oda-swcd-directors.ts';
import { TX_TEA_SCHOOL_BOARDS } from '../sources/state-local-rosters/tx-tea-school-boards.ts';
import { CT_SOTS_REGISTER } from '../sources/state-local-rosters/ct-sots-register.ts';
import { ONBOARDGOV_KEY, loadOnBoardGovTenants } from '../sources/onboardgov.ts';
import { CO_DISTRICT_SITES_SOURCE } from '../sources/state-local-rosters/co-district-sites.ts';
import { CO_NOTICE_INDEX, CO_NOTICE_SOURCE } from '../sources/state-local-rosters/co-notices.ts';
import { marylandSchoolHoldings } from './local/md-schools.ts';
import {
  buildOverfullRosterHold,
  overfullRosterHoldLogFields,
  splitLogOfficeSlug,
} from './local/overfull-hold.ts';
import type { OverfullRosterHold } from './local/overfull-hold.ts';
import {
  buildNightlyDirectoryLines,
  buildSilentDirectoryHost,
  formatNightlyDirectoryLine,
} from '../bundle/directory-funnel.ts';
import type {
  NightlyDirectoryListInput,
  NightlyDirectoryReasonTitleLoss,
} from '../bundle/directory-funnel.ts';
import { loadExpectedDirectoryLossesSync } from '../lib/data-files.ts';
import {
  schoolBoardOffice,
  txSchoolBoardPageOverrides,
  unoccupiedSchoolBoards,
} from './local/school-boards.ts';
import type {
  BodyMemberRow,
  BodyOffice,
  BodyWinnerKey,
  RecentOfficeTermStart,
  SameNameCountyGuardContext,
  StoredBodyPage,
} from './local/bodies.ts';
import {
  buildSameNameCountyIndex,
  type SameNameCountyUnit,
} from './local/same-name-county-guard.ts';
import {
  buildHeldBoardUnitKeyIndex,
  countyPapersForState,
  loadHeldDiscoveriesSync,
  resolveHeldBoardUnitKey,
  vacancyRssFeedsForState,
} from '../lib/held-discoveries.ts';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import {
  LOCAL_HOLDER_COUNTS,
  VacancyRowSchema,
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
  MAX_SITE_CANDIDATE_PAGES,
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
import {
  StageFileInvalid,
  isUnreadable,
  listStageStates,
  loadStageRows,
} from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';
import { DIRECTORY_READERS, GATED_DIRECTORY_READERS } from './local/readers/index.ts';
import type { LocalBrowser } from './local/readers/index.ts';
import { isCivicPatchVerifiedDirectory } from '../sources/state-local-rosters/civicpatch-verified.ts';
export { DIRECTORY_READERS, GATED_DIRECTORY_READERS } from './local/readers/index.ts';
export type { LocalBrowser } from './local/readers/index.ts';
export { withoutMoSosCountyRows } from './local/readers/mo.ts';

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
  /** Stage-internal: printed governing-body meeting rules split into week, day, hour and place. */
  meetingRules: 'meeting_rules',
  /** Stage-internal: since when each list gives an office its names, read again the next night. */
  listNames: 'list_names',
  /** Stage-internal: the holders whose list is later than the last vote, for stage 10. */
  listDays: 'list_days',
  /** Stage-internal: the offices whose list is older than their last certified vote, for stage 10. */
  laterVotes: 'later_votes',
  /** Stage-internal: boards whose list predates a past election with no certified result on file. */
  wantedResults: 'wanted_results',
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
  /** The winners known not to take office (`winner-holds.yaml`): their vote replaces nobody. */
  readonly winnerHolds?: () => Promise<readonly WinnerHoldEntry[]>;
  readonly texasWater?: typeof loadTexasWater;
  readonly txWaterReports?: typeof readTxTceqWaterReports;
  readonly txWaterMaxDistricts?: number;
  readonly colorado?: typeof coloradoNotices;
  readonly coloradoDistrictSites?: typeof coloradoDistrictSites;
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
    seatCountByUnit?: ReadonlyMap<string, number>,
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
  /** True when the cited title explicitly designates a co-chair (allowed alongside <=1 chair on a chair office). */
  readonly coChair?: true;
  /** Source directory key when `kind === 'directory'`. */
  readonly directory?: string;
  /** Whether this holding comes from a full board list or a partial subset (e.g. newly elected winners). */
  readonly coverage?: DirectoryCoverage;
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
  /** Shared anchor office key when one combined-office row fans out to multiple offices for the same person. */
  readonly sharedPersonOfficeKey?: string;
  /** The day the list itself is from, when it states one of its own. */
  readonly listedOn?: string;
  /** The day the list first gave this name, when that is kept. */
  readonly firstSeenOn?: string;
  /** Extraction model that read this roster page row, when known (e.g. strong-model escalation). */
  readonly extractionModel?: string;
};

/** True when a roster holding came from paid strong-model escalation rather than a regular roster. */
export function isStrongModelHolding(
  holding: Pick<RosterHolding, 'kind' | 'extractionModel'>,
): boolean {
  return (
    holding.kind === 'roster_page' &&
    holding.extractionModel !== undefined &&
    holding.extractionModel === ESCALATION_MODEL
  );
}

const CA_ROSTER_COUNTY_PDF = /\/ca(?:l)?-roster\/(\d{4})\/(?:\d{4}-)?counties\.pdf$/iu;

/**
 * Computes the pre-handover term end date (day before the first Monday on or after January 2 of
 * `editionYear + 1`, per Cal. Gov. Code § 24200) for an even-year California Roster county edition.
 * Ensures a prior-year roster edition is held past term end once new county officers take office,
 * so a 2026 roster row never beats a 2026 certified election winner.
 */
export function caRosterCountyTermEnd(sourceUrl: string): string | null {
  const match = CA_ROSTER_COUNTY_PDF.exec(sourceUrl);
  if (match?.[1] === undefined) return null;
  const editionYear = Number(match[1]);
  if (!Number.isInteger(editionYear) || editionYear % 2 !== 0) return null;
  const nextYear = editionYear + 1;
  const jan2 = new Date(Date.UTC(nextYear, 0, 2));
  const offset = (1 - jan2.getUTCDay() + 7) % 7;
  const priorEnd = new Date(Date.UTC(nextYear, 0, 2 + offset - 1));
  return priorEnd.toISOString().slice(0, 10);
}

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

function normalizedSuffixKey(suffix: string | null | undefined): string | null {
  if (suffix === null || suffix === undefined) return null;
  const cleaned = suffix
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/gu, '');
  return cleaned === '' ? null : cleaned;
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
  'az-maricopa-school-boards': 'Maricopa',
  'az-mohave-school-boards': 'Mohave',
  'az-lapaz-district-boards': 'La Paz',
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
  row: Pick<DirectoryHolder, 'office_title' | 'body_name' | 'role'> & {
    readonly unit_kind?: DirectoryHolder['unit_kind'];
    readonly unit_name?: DirectoryHolder['unit_name'];
  },
  unitKind?: BJurisdiction['kind'],
  unitState?: string,
  unitName?: string,
): 'mayor' | 'executive' | 'member' | null {
  return classifyDirectoryRole(row, unitKind, unitState, unitName);
}

/** The governing body's office types of a unit kind, with safe consolidated city-county and NY town routing. */
function bodyTypes(
  kind: BJurisdiction['kind'],
  offices: readonly BodyOffice[],
  officeTitle?: string | null,
): readonly string[] {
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
      return townshipBodyOfficeTypes(offices, officeTitle);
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

/** A printed governing-body meeting rule split into structured week, day, hour and place. */
export const MeetingRuleRowSchema = z.strictObject({
  office_key: z.string().min(1),
  raw: z.string().min(1).max(1000),
  weeks: z.array(z.enum(['1st', '2nd', '3rd', '4th', '5th', 'last', 'every', 'biweekly'])),
  days: z.array(
    z.enum(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']),
  ),
  hours: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)),
  week: z.string().min(1).max(60).nullable(),
  day: z.string().min(1).max(80).nullable(),
  hour: z.string().min(1).max(60).nullable(),
  place: z.string().min(1).max(200).nullable(),
  classes: z.array(z.enum(['daytime', 'evenings', 'weekends'])).nullable(),
  source_url: SafeUrlSchema,
  quote: z.string().min(1).max(4000),
  checked_at: IsoInstantSchema,
});
export type MeetingRuleRow = z.infer<typeof MeetingRuleRowSchema>;

export type DirectoryPlacement = {
  readonly attempts: readonly Attempt[];
  readonly zeroYields: readonly RosterZeroYield[];

  readonly holdings: readonly RosterHolding[];
  readonly vacancies: readonly VacancyRow[];
  readonly facts: readonly Fact[];
  readonly meetingRules: readonly MeetingRuleRow[];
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
/**
 * In Connecticut, town OnBoardGOV portals (`onboardgov`) publish live appointed/elected rosters
 * with term start dates while the State Register (`ct-sots-register`) lags behind recent resignations
 * and elections. When both cover the same office, drop `ct-sots-register` holdings for that office
 * so the town portal wins cleanly without creating over-seat clashes with departed members.
 */
export function preferOnBoardOverCtRegister<
  T extends {
    readonly kind: string;
    readonly officeKey: string;
    readonly directory?: string | null;
  },
>(holdings: readonly T[]): T[] {
  const onboardOffices = new Set<string>();
  for (const h of holdings) {
    if (h.kind === 'directory' && h.directory === ONBOARDGOV_KEY) {
      onboardOffices.add(h.officeKey);
    }
  }
  if (onboardOffices.size === 0) return [...holdings];
  return holdings.filter(
    (h) =>
      !(
        h.kind === 'directory' &&
        h.directory === CT_SOTS_REGISTER.key &&
        onboardOffices.has(h.officeKey)
      ),
  );
}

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
  [GA_ATLANTA_COUNCIL.key, atlantaCouncilOfficeTitle],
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
  [WI_WCMEA_CORONERS.key, wiWcmeaCoronerTitle],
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
  [TX_SOS_PRECINCT_CHAIRS.key, txSosPrecinctChairTitle],
  ...TX_COUNTY_PARTY_CONFIGS.map((s) => [s.key, txCountyPartyTitle] as const),
  ...TX_PARTY_BATCH3_CONFIGS.map((s) => [s.key, txCountyPartyTitle] as const),
  ...TX_PARTY_BATCH5_CONFIGS.map((s) => [s.key, txBatch5Title] as const),
  ...TX_PARTY_BATCH6_CONFIGS.map((s) => [s.key, txBatch6Title] as const),
  [TX_DEMOCRATIC_CHAIRS.key, texasChairOfficeTitle],
  [TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key, txSosRepublicanCountyChairTitle],
  [SC_DEMOCRATIC_CHAIRS.key, southCarolinaChairOfficeTitle],
  [AL_COUNTY_OFFICERS.key, alabamaOfficerTitle],
  [MT_DISTRICT_CLERKS.key, montanaDistrictClerkTitle],
  [NM_COUNTY_CLERKS.key, newMexicoClerkTitle],
  [WY_COUNTY_CLERKS.key, wyomingClerkTitle],
  [KS_COUNTY_CLERKS.key, kansasCountyClerkTitle],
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
  [IL_CORONERS_ROSTER.key, ilCoronerTitle],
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
  [UT_UAC_COUNTY_DIRECTORY.key, utUacCountyTitle],
  [VA_VCCA_CLERKS.key, vaVccaClerkTitle],
  [WI_WCCA_CLERKS.key, wiWccaClerkTitle],
  [TN_CTAS_COUNTY_OFFICERS.key, tnCtasCountyOfficerTitle],
  [NM_COUNTIES_OFFICERS.key, nmCountiesOfficerTitle],
  [IL_ILSAAP_STATES_ATTORNEYS.key, ilIlsaapStatesAttorneyTitle],
  [IA_ISSDA_SHERIFFS.key, iaIssdaSheriffTitle],
  [SC_SCATT_OFFICERS.key, scScattOfficerTitle],
  [OH_CTAO_TREASURERS.key, ohCtaoTreasurerTitle],
  [SD_SDSAA_STATES_ATTORNEYS.key, sdSdsaaStatesAttorneyTitle],
  [SD_SOS_AUDITORS.key, sdSosAuditorTitle],
  [SD_SOS_REGISTERS_OF_DEEDS.key, sdSosRegisterOfDeedsTitle],
  [PA_PRODA_RECORDERS.key, paProdaRecorderTitle],
  [IL_CHICAGO_ALDERPERSONS.key, ilChicagoAlderpersonTitle],
  [GA_PACGA_PROSECUTORS.key, gaPacgaProsecutorTitle],
  [AR_AAC_COUNTY_OFFICERS.key, arAacOfficerTitle],
  [AR_COUNTY_UNOPPOSED_NOTICES.key, arCountyUnopposedTitle],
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
  [KS_IKE_LAB_COUNTY_OFFICERS.key, ksIkeLabCountyTitle],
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
  [HI_HONOLULU_COUNCIL.key, hiHonoluluCouncilTitle],
  [HI_HONOLULU_CLERK.key, hiHonoluluClerkTitle],
  [HI_MAUI_COUNCIL.key, hiMauiCouncilTitle],
  [HI_OHA_TRUSTEES.key, hiOhaTrusteeTitle],
  [HI_ERS_TRUSTEES.key, () => HI_ERS_OFFICE_TITLE],
]);

// Numbered rosters have an independent VTD key as well as a printed name.
// Uniqueness is per party since the precincts are shared across parties.
type NumberedPrecinctEntry = {
  readonly fips: string | ((row: DirectoryHolder) => string | null);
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
  [
    TX_SOS_PRECINCT_CHAIRS.key,
    {
      fips: txSosPrecinctChairCounty,
      district: txSosPrecinctChairDistrict,
      unit: txSosPrecinctChairUnit,
    },
  ],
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
  [OH_CCAO_COUNTY_OFFICIALS.key, ohCcaoCountyOfficialTitle],
  [OR_BLUEBOOK_COUNTIES.key, oregonBlueBookTitle],
  [MUNIBIT_DIRECTORY_KEY, munibitOfficeTitle],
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

/**
 * True when any period-gated party-committee directory reader for `state` is active on `today`
 * and has no recorded outcome in `stored` yet. Covers gated party-committee readers whose entries
 * are excluded from the generic ungated new-reader sweep via `GATED_DIRECTORY_READERS`.
 */
export function gatedPartyDirectoryRefreshDue(
  state: string,
  today: string,
  stored: RosterRead<StoredDirectories> | null,
): boolean {
  const missing = (key: string): boolean => stored?.payload.outcomes[key] === undefined;
  switch (state) {
    case 'AZ':
      return (
        (azPrecinctCommitteemenPeriod(today) &&
          AZ_PRECINCT_COMMITTEEMEN_SOURCES.some((s) => missing(s.key))) ||
        (azPartyBatch14Period(today) && AZ_PARTY_BATCH14_SOURCES.some((s) => missing(s.key)))
      );
    case 'CA':
      return (
        (caDemDelegatesPeriod(today) && missing(CA_DEM_DELEGATES.key)) ||
        (caPartyBatch14Period(today) && CA_PARTY_BATCH14_SOURCES.some((s) => missing(s.key)))
      );
    case 'FL':
      return flEnrPartyPeriod(today) && missing(FL_ENR_PARTY_ROSTERS.key);
    case 'IL':
      return ilPartyBatch14Period(today) && IL_PARTY_BATCH14_SOURCES.some((s) => missing(s.key));
    case 'IN':
      return today >= '2026-05-06' && today < '2030-06-01' && missing(IN_PRECINCT_COMMITTEEMEN.key);
    case 'LA':
      return LA_PARTY_COMMITTEE_CONFIGS.some(
        (cfg) => laPartyCommitteePeriod(cfg, today) && missing(cfg.key),
      );
    case 'MA':
      return maWardCommitteePeriod(today) && MA_WARD_COMMITTEE_SOURCES.some((s) => missing(s.key));
    case 'MI':
      return miPartyBatch14Period(today) && MI_PARTY_BATCH14_SOURCES.some((s) => missing(s.key));
    case 'MT':
      return (
        mtPrecinctCommitteePeriod(today) &&
        MT_PRECINCT_COMMITTEE_SOURCES.some((s) => missing(s.key))
      );
    case 'NH':
      return nhSosRepDelegatesPeriod(today) && missing(NH_SOS_REPUBLICAN_DELEGATES.key);
    case 'NJ':
      return NJ_SOMERSET_BOARD_SOURCES.some((s) => missing(s.key));
    case 'OH':
      return OH_PARTY_BATCH14_SOURCES.some((s) => missing(s.key));
    case 'PA':
      return (
        (paPartyBatch14Period(today) && PA_PARTY_BATCH14_SOURCES.some((s) => missing(s.key))) ||
        (paStateCommitteePeriod(today) && PA_STATE_COMMITTEE_SOURCES.some((s) => missing(s.key)))
      );
    case 'WY':
      return (
        wyScannedPrimaryPeriod(today) &&
        WY_SCANNED_PRIMARY_PARTY_SOURCES.some((s) => missing(s.key))
      );
    default:
      return false;
  }
}

/** Party committee office types whose unsized placeholders (`seats: 1` stub) hold multi-member rosters. */
const PLACEHOLDER_PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

/** Upper bound on sitting members accepted onto an unsized `party-committee` office (never `party-precinct-committee`). */
export const PARTY_COMMITTEE_PLACEHOLDER_MAX_SEATS = 250;

/**
 * Returns the unsized-placeholder holder limit for a party office, or `null` when the office
 * keeps `PLACEHOLDER_BODY_MAX_SEATS` (45). Applies strictly to non-chair, non-VTD `party-committee`
 * offices (e.g. county central committees); `party-precinct-committee` offices and titles naming
 * a precinct keep the strict 45-seat guard.
 */
export function partyCommitteePlaceholderLimit(input: {
  readonly officeTypeId: string;
  readonly title: string;
  readonly districtKey: string;
  readonly isPartyChair: boolean;
}): number | null {
  if (
    input.officeTypeId !== 'party-committee' ||
    input.isPartyChair ||
    input.districtKey.startsWith('tiger:vtd:') ||
    /\bprecinct\b/iu.test(input.title)
  ) {
    return null;
  }
  return PARTY_COMMITTEE_PLACEHOLDER_MAX_SEATS;
}

/** Value of a Roman seat number up to XXIX. */
function romanSeat(token: string): number {
  const value: Readonly<Record<string, number>> = { I: 1, V: 5, X: 10 };
  const upper = token.toUpperCase();
  let sum = 0;
  for (let i = 0; i < upper.length; i += 1) {
    const here = value[upper.charAt(i)] ?? 0;
    const next = value[upper.charAt(i + 1)] ?? 0;
    sum += here < next ? -here : here;
  }
  return sum;
}

const GRADUATED_SUBDIVISION_SEAT =
  /^(?:(?:council(?:manic)?|commission(?:er)?|supervisor(?:ial|y)?|election|aldermanic|magisterial|director|trustee|single[-\s]member|residency|school(?:\s+board)?|police\s+jury|parish|county|city|board|metro(?:politan)?|super)\s+)*(?:District|Dist\.?|Ward|Wd\.?|Zone|Area|Division|Div\.?|Sub-?dist(?:rict)?\.?|Precinct|Pct\.?|Section|Sect\.?|Sec\.?|Beat|Region)\s+(?:No\.?\s*|Number\s*|#\s*)?([1-9]\d{0,2}|X{0,2}(?:IX|IV|V?I{1,3}|V|X)|[A-Z])(?:[-\s]?[A-H])?(?:\s*,?\s*(?:Position|Pos\.?|Seat|Place|Pl\.?|Post|Division|Div\.?)\s+([1-9]\d{0,1}|[A-H]))?$/iu;

const SEAT_WORDS = 'one two three four five six seven eight nine ten eleven twelve'.split(' ');
const SEAT_ORDINALS =
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth'.split(' ');

/** `District One`, `First Ward`, and `2nd Ward` become `District 1`, `Ward 1`, and `Ward 2`. */
function plainSeatNumber(raw: string): string {
  const numberOf = (w: string): string => {
    const at = SEAT_WORDS.indexOf(w.toLowerCase());
    const nth = SEAT_ORDINALS.indexOf(w.toLowerCase());
    return at >= 0 ? String(at + 1) : nth >= 0 ? String(nth + 1) : (/^\d+/u.exec(w)?.[0] ?? w);
  };
  return raw
    .replace(
      /^([a-z]+|\d{1,2}(?:st|nd|rd|th))\s+(ward|precinct|district)$/iu,
      (all: string, n: string, kind: string) =>
        numberOf(n) === n ? all : `${kind} ${numberOf(n)}`,
    )
    .replace(
      /^(ward|district|division|precinct|zone|position|seat)\s+([a-z]{3,6})$/iu,
      (_all: string, kind: string, n: string) => `${kind} ${numberOf(n)}`,
    );
}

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
/**
 * Attaches each place's county GEOID from the office inventory (`refs`) onto jurisdiction rows
 * before county directory readers compare `parent_key` / county membership. Multi-county places
 * retain all county GEOIDs in `county_geoids` so every county directory in which they appear
 * recognizes them cleanly.
 */
export function enrichUnitsWithCountyKey<
  T extends Pick<BJurisdiction, 'source_key' | 'kind' | 'parent_key'>,
>(
  units: readonly T[],
  refs: readonly Pick<OfficeRefRow, 'jurisdiction_key' | 'county_geoid'>[],
): readonly (T & {
  readonly county_geoid?: string | null;
  readonly county_geoids?: readonly string[];
})[] {
  const unitCountyGeoids = new Map<string, Set<string>>();
  for (const ref of refs) {
    if (ref.county_geoid === null) continue;
    let set = unitCountyGeoids.get(ref.jurisdiction_key);
    if (set === undefined) {
      set = new Set<string>();
      unitCountyGeoids.set(ref.jurisdiction_key, set);
    }
    set.add(ref.county_geoid);
  }

  return units.map((unit) => {
    if (unit.kind === 'county' || unit.kind === 'state' || unit.kind === 'nation') {
      return unit;
    }
    const geoids = unitCountyGeoids.get(unit.source_key);
    if (geoids === undefined || geoids.size === 0) return unit;
    const sorted = [...geoids].sort();
    const primary = sorted[0] ?? null;
    const parentKey =
      unit.parent_key !== null && unit.parent_key.startsWith('county:')
        ? unit.parent_key
        : primary !== null
          ? `county:${primary}`
          : unit.parent_key;
    return {
      ...unit,
      parent_key: parentKey,
      county_geoid: primary,
      county_geoids: sorted,
    };
  });
}

/** Six-number per-list coverage summary emitted for every configured county directory. */
export type CountyDirectoryAuditRow = {
  readonly directory: string;
  readonly state: string;
  readonly county: string;
  readonly outcome: string;
  readonly seats: number;
  readonly places_printed: number;
  readonly rows_read: number;
  readonly rows_held: number;
  readonly rows_placed: number;
  readonly seats_without_name: number;
};

function matchesExpectedDirectoryKind(
  jurisdictionKind: string,
  expectedKinds: readonly string[],
): boolean {
  if (expectedKinds.includes(jurisdictionKind)) return true;
  if (jurisdictionKind === 'township' && expectedKinds.includes('town')) return true;
  if (jurisdictionKind === 'city' && expectedKinds.includes('village')) return true;
  if (jurisdictionKind === 'city' && expectedKinds.includes('borough')) return true;
  if (jurisdictionKind === 'city' && expectedKinds.includes('municipality')) return true;
  return false;
}

/**
 * Computes the structured six-number diagnostic report (`seats`, `places_printed`, `rows_read`,
 * `rows_held`, `rows_placed`, `seats_without_name`) for every configured county directory in a
 * state, including runner-only lists whose outcome is `refused` or `deferred`.
 */
export function buildCountyDirectoryAuditReport(input: {
  readonly state: string;
  readonly entries?: readonly Pick<
    ReturnType<typeof countyLocalDirectories>[number],
    'directory' | 'state' | 'county' | 'county_geoid' | 'expected_kinds'
  >[];
  readonly refs: readonly Pick<
    OfficeRefRow,
    'slug' | 'county_geoid' | 'jurisdiction_kind' | 'seats'
  >[];
  readonly outcomes: Readonly<Record<string, string>>;
  readonly rows: readonly Pick<DirectoryHolder, 'directory' | 'unit_name' | 'unit_kind'>[];
  readonly placedHoldings: readonly Pick<RosterHolding, 'directory' | 'officeKey'>[];
  readonly telemetry?: readonly {
    readonly directory: string;
    readonly dropReasons: Readonly<Record<string, number>>;
  }[];
  readonly readAudits?: ReadonlyMap<string, DirectoryReadAudit>;
}): readonly CountyDirectoryAuditRow[] {
  const entries = input.entries ?? countyLocalDirectories(input.state);
  if (entries.length === 0) return [];

  const rowsByDir = new Map<string, number>();
  const printedUnitsByDir = new Map<string, Set<string>>();
  for (const r of input.rows) {
    rowsByDir.set(r.directory, (rowsByDir.get(r.directory) ?? 0) + 1);
    let unitSet = printedUnitsByDir.get(r.directory);
    if (unitSet === undefined) {
      unitSet = new Set<string>();
      printedUnitsByDir.set(r.directory, unitSet);
    }
    unitSet.add(`${r.unit_kind ?? ''}|${r.unit_name.trim().toLowerCase()}`);
  }

  const placedByDir = new Map<string, number>();
  const placedCountByOffice = new Map<string, number>();
  for (const h of input.placedHoldings) {
    if (h.directory !== undefined) {
      placedByDir.set(h.directory, (placedByDir.get(h.directory) ?? 0) + 1);
    }
    placedCountByOffice.set(h.officeKey, (placedCountByOffice.get(h.officeKey) ?? 0) + 1);
  }

  const placementDropsByDir = new Map<string, number>();
  for (const t of input.telemetry ?? []) {
    const dropSum = Object.values(t.dropReasons).reduce((sum, n) => sum + n, 0);
    placementDropsByDir.set(t.directory, dropSum);
  }

  const refsByCounty = new Map<
    string,
    Pick<OfficeRefRow, 'slug' | 'county_geoid' | 'jurisdiction_kind' | 'seats'>[]
  >();
  for (const ref of input.refs) {
    if (ref.county_geoid === null) continue;
    let list = refsByCounty.get(ref.county_geoid);
    if (list === undefined) {
      list = [];
      refsByCounty.set(ref.county_geoid, list);
    }
    list.push(ref);
  }

  return entries.map((entry): CountyDirectoryAuditRow => {
    const countyRefs = (refsByCounty.get(entry.county_geoid) ?? []).filter((ref) =>
      matchesExpectedDirectoryKind(ref.jurisdiction_kind, entry.expected_kinds),
    );
    let seats = 0;
    let coveredSeats = 0;
    for (const ref of countyRefs) {
      const seatCount = Math.max(0, ref.seats);
      seats += seatCount;
      const placed = placedCountByOffice.get(ref.slug) ?? 0;
      coveredSeats += Math.min(seatCount, placed);
    }
    const readAudit = input.readAudits?.get(entry.directory);
    const placesPrinted =
      readAudit?.placesPrinted ?? printedUnitsByDir.get(entry.directory)?.size ?? 0;
    const rowsRead = rowsByDir.get(entry.directory) ?? 0;
    const rowsHeld = (readAudit?.rowsHeld ?? 0) + (placementDropsByDir.get(entry.directory) ?? 0);
    const rowsPlaced = placedByDir.get(entry.directory) ?? 0;

    return {
      directory: entry.directory,
      state: entry.state,
      county: entry.county,
      outcome: input.outcomes[entry.directory] ?? 'not_run',
      seats,
      places_printed: placesPrinted,
      rows_read: rowsRead,
      rows_held: rowsHeld,
      rows_placed: rowsPlaced,
      seats_without_name: Math.max(0, seats - coveredSeats),
    };
  });
}

const COUNTY_DIR_LAST_ELECTION_BY_KEY = new Map<string, string>(
  countyLocalDirectories()
    .filter(
      (e): e is typeof e & { readonly last_election_date: string } => e.last_election_date !== null,
    )
    .map((e) => [e.directory, e.last_election_date]),
);

/** True when `row` is from an older county directory edition and targets an office voted since `as_of`. */
function isOldEditionPostVoteTarget(
  row: Pick<DirectoryHolder, 'directory' | 'as_of' | 'term_end'>,
  targetSlug: string,
  today: string,
  state: string,
  unitKind: DirectoryUnitKind,
  certifiedWinners?: CertifiedWinnersByOffice,
): boolean {
  const asOf = row.as_of;
  if (!COUNTY_LOCAL_DIRECTORY_KEYS.has(row.directory) || asOf === undefined) return false;
  const lastElection = COUNTY_DIR_LAST_ELECTION_BY_KEY.get(row.directory) ?? null;
  if (lastElection === null || asOf >= lastElection) return false;

  const winners = certifiedWinners?.get(targetSlug);
  if (winners !== undefined && winners.some((w) => w.electionDate > asOf)) {
    return true;
  }
  if (
    !isSeatNotVotedSinceEdition({
      editionDate: asOf,
      lastElectionDate: lastElection,
      termEnd: row.term_end,
      readOn: today,
      state,
      unitKind,
    })
  ) {
    return true;
  }
  return false;
}

/**
 * Supplemental / fallback-only directory keys (such as surety bond filings, prior-year audit
 * schedules, Texas TCEQ/county tax lists, or partial election-winner/vacancy lists that name only
 * a subset of seats): they never overwrite higher-priority whole-board lists and never infer a
 * board's total seat count.
 */
const FALLBACK_ONLY_DIRECTORIES: ReadonlySet<string> = new Set([
  'in-gateway-bonds',
  'in-gateway-100r',
  'in-audit-officials',
  'il-lrseis-filers-north',
  'il-lrseis-filers-south',
  'fl-swcd-reviews',
  'ne-omaha-schools',
  'vt-sos-town-meetings',
  'ca-ceda-2024-winners',
  'ca-san-diego-elections',
  'ca-solano-disclosure-boards',
  'ca-humboldt-disclosure-boards',
  'ca-san-joaquin-civera-central-committee',
  'ca-marin-civera-central-committee',
  'mn-town-results',
  'tn-local-boards',
  'nc-lgc-audits',
  'in-enr-school-boards',
  'sd-vacancy-notices',
  'az-maricopa-newly-elected-boards',
  'az-unopposed-boards',
  'ny-fire-district-winners-2026',
  'ma-town-boards',
  TX_TCEQ_WATER_REPORTS.key,
  TX_WILLIAMSON_DISTRICTS.key,
  TX_DALLAS_TAX_DISTRICTS.key,
  TX_MONTGOMERY_TAX_DISTRICTS.key,
  TX_CANCELLED_ELECTIONS.key,
  CO_MANAGEMENT_NOTICES.key,
  'va-election-winners',
  'sc-ec-winners',
  'sc-ethics-local',
  AR_COUNTY_UNOPPOSED_NOTICES.key,
  WI_TYPE_A_SPRING_NOTICES.key,
  MINUTES_ATTENDANCE_SOURCE_ID,
  KS_IKE_LAB_COUNTY_OFFICERS.key,
  FL_VOTERFOCUS_WINNERS_KEY,
  NM_OSA_ROSTERS_KEY,
  'nd-dpi-school-presidents',
  UT_UAC_COUNTY_DIRECTORY.key,
]);

/** True while the printed end year of the row's term is not over. */
const termYearRuns = (row: Pick<DirectoryHolder, 'term_end'>, today: string): boolean =>
  row.term_end !== null && row.term_end.slice(0, 4) >= today.slice(0, 4);
const iowaTermYearRuns = (row: Pick<DirectoryHolder, 'term_end'>, today: string): boolean => {
  if (termYearRuns(row, today)) return true;
  const now = Number(today.slice(0, 4));
  return (
    row.term_end !== null &&
    now % 2 === 1 &&
    Number(row.term_end.slice(0, 4)) === now - 1 &&
    today.slice(5) < '03-02'
  );
};
export function placeDirectoryRows(input: {
  readonly iowaBlocked?: ReadonlySet<string>;
  readonly kyCertifiedNov2026Winners?: KyCertifiedNov2026Winners;
  readonly arCertified2026CountyBallot?: ArCertified2026CountyBallot;
  readonly certifiedWinners?: CertifiedWinnersByOffice;
  readonly editionChangedOn?: Readonly<Record<string, string>>;
  readonly combinedOffices?: CountyCombinedOfficeIndex;
  readonly dcAncTurnover?: AncTurnoverContext;
  readonly meCertifiedNov2026Winners?: MeCertifiedNov2026Winners;
  readonly existingHolderKeysByOffice?: ReadonlyMap<string, string>;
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
  readonly winnerSeats?: WinnerSeatIndex;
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
      | 'retained_expired'
      | 'non_person_name',
  ): void => {
    bump(reason);
    telemetry.noteDrop(row.directory, reason, row);
  };
  const combinedOffices = input.combinedOffices ?? loadCountyCombinedOfficesSync();
  const unitByKey = new Map(input.units.map((unit) => [unit.source_key, unit]));
  const countyNameByGeoid = new Map<string, string>();
  const unitCountyGeoids = new Map<string, Set<string>>();
  const mateKey = (r: DirectoryHolder): string =>
    [r.directory, r.unit_kind, r.unit_name, r.unit_county ?? '', r.office_title ?? ''].join('|');
  const matesOf = new Map<string, DirectoryHolder[]>();
  for (const r of input.rows) {
    const key = mateKey(r);
    const list = matesOf.get(key) ?? [];
    list.push(r);
    matesOf.set(key, list);
  }
  // Half of an Illinois ward pair: -a votes in 2025 and 2029, -b in 2027 and 2031.
  const ilHalf = new Map<string, string>();
  for (const ref of input.refs ?? []) {
    const half = /^city-alderpersons-.*(-[ab])$/u.exec(ref.template_key ?? '')?.[1];
    if (half !== undefined) ilHalf.set(ref.slug, half);
  }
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
  const placeClasses = buildMunicipalPlaceClasses(directoryUnits);
  const rowsByUnitName = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows) {
    const key = row.unit_name.trim().toLowerCase();
    const list = rowsByUnitName.get(key) ?? [];
    list.push(row);
    rowsByUnitName.set(key, list);
  }
  const partyPass2Cache = new Map<
    string,
    {
      readonly allowTrailingNumericMatch: boolean;
      readonly learnedPlaceAliases: ReadonlyMap<string, string>;
    }
  >();
  const getPartyPass2 = (
    unitKey: string,
    unitName: string | undefined,
    rowUnitName: string,
    unitOffices: readonly BodyOffice[],
  ) => {
    const cached = partyPass2Cache.get(unitKey);
    if (cached !== undefined) return cached;
    const batch = new Set<DirectoryHolder>();
    for (const r of rowsByUnitName.get(rowUnitName.trim().toLowerCase()) ?? []) batch.add(r);
    if (unitName !== undefined) {
      for (const r of rowsByUnitName.get(unitName.trim().toLowerCase()) ?? []) batch.add(r);
    }
    const officeLabels: string[] = [];
    const officeT1Counts = new Map<string, number>();
    for (const office of unitOffices) {
      if (office.officeTypeId !== 'party-precinct-committee') continue;
      const title = input.records?.get(office.slug)?.title ?? '';
      const m = /,\s*precinct\s+(.+)$/iu.exec(title.trim());
      if (m?.[1] !== undefined && m[1].trim() !== '') {
        const label = m[1].trim();
        officeLabels.push(label);
        const k = precinctLabelKey(label);
        if (k !== '') officeT1Counts.set(k, (officeT1Counts.get(k) ?? 0) + 1);
      }
    }
    const allLabels: string[] = [];
    const primaryMissed: DirectoryHolder[] = [];
    for (const r of batch) {
      if (r.name === null || r.office_title === null) continue;
      const seat = r.seat?.trim() ?? '';
      if (seat !== '') allLabels.push(seat);
      if (seat !== '' && officeT1Counts.get(precinctLabelKey(seat)) === 1) continue;
      const firstTry = matchPartyOffice({
        officeTitle: r.office_title,
        seat: r.seat,
        unitName: unitName ?? r.unit_name,
        unitOffices,
        records: input.records,
        placeClasses,
      });
      if (firstTry !== null && 'listed' in firstTry && firstTry.listed === 'seat_unknown') {
        primaryMissed.push(r);
      }
    }
    const allowTrailingNumericMatch = isNumberedPrecinctBatch(allLabels);
    const stillMissedLabels: string[] = [];
    for (const r of primaryMissed) {
      if (allowTrailingNumericMatch) {
        const retry = matchPartyOffice({
          officeTitle: r.office_title,
          seat: r.seat,
          unitName: unitName ?? r.unit_name,
          unitOffices,
          records: input.records,
          placeClasses,
          allowTrailingNumericMatch: true,
        });
        if (retry !== null && !('listed' in retry)) continue;
      }
      const label = r.seat?.trim() || r.office_title?.trim() || '';
      if (label !== '') stillMissedLabels.push(label);
    }
    // Strictly last: learn county abbreviations ONLY from labels the primary matcher missed.
    const learnedPlaceAliases =
      stillMissedLabels.length > 0 && officeLabels.length > 0
        ? learnPrecinctPlaceAliases(stillMissedLabels, officeLabels)
        : new Map<string, string>();
    const result = { allowTrailingNumericMatch, learnedPlaceAliases };
    partyPass2Cache.set(unitKey, result);
    return result;
  };
  const holdings: RosterHolding[] = [];
  const vacancies: VacancyRow[] = [];
  const seenVacancies = new Set<string>();
  const facts: Fact[] = [];
  const meetingRules: MeetingRuleRow[] = [];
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
  const meetingRuleSeen = new Set<string>();
  const addMeetingRule = (
    office: string,
    rule: ParsedMeetingRule,
    classes: readonly string[] | null,
    row: DirectoryHolder,
    factCheckedAt: string,
  ) => {
    if (rule.raw === '' || looksPersonal(rule.raw) || looksPersonal(row.quote)) return;
    const dedupeKey = `${office}|${rule.raw}`;
    if (meetingRuleSeen.has(dedupeKey)) return;
    meetingRuleSeen.add(dedupeKey);
    const parsed = MeetingRuleRowSchema.safeParse({
      office_key: office,
      raw: rule.raw,
      weeks: [...rule.weeks],
      days: [...rule.days],
      hours: [...rule.hours],
      week: rule.week,
      day: rule.day,
      hour: rule.hour,
      place: rule.place,
      classes: classes === null ? null : [...classes],
      source_url: row.source_url,
      quote: row.quote,
      checked_at: factCheckedAt,
    });
    if (!parsed.success) return;
    meetingRules.push(parsed.data);
    bump(
      rule.weeks.length > 0 || rule.days.length > 0 || rule.hours.length > 0
        ? 'meeting_rule_parsed'
        : 'meeting_rule_raw_only',
    );
  };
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
  const dcAncOpenCommissions =
    input.today >= ANC_TERM_START && input.rows.some((row) => row.directory === DC_ANC.key)
      ? openAncCommissionsFromRows(input.rows, input.dcAncTurnover)
      : null;
  const texasTax = input.rows.some((row) => isTxTax(row.directory)) ? txTaxSeats(input) : null;
  const laLegacyKeys = new Set<string>(laSources.map((s) => s.key));
  const ksTownshipKeys = new Set<string>([
    ...ksTownships.map((s) => s.key),
    KS_BALLOT_NOTICES.key,
    KS_CLEARWATER_CEMETERY.key,
  ]);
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
  const paPrecinctBoards = input.rows.some((row) => isPaPrecinctBoardSource(row.directory))
    ? paPrecinctBoardSeats(input)
    : null;
  const ilRegister = input.outcomes?.[rockIsland.key] === 'ok' ? registerSeats(input) : null;
  const ilTowns = input.rows.some((r) => isIllinoisTownship(r.directory))
    ? illinoisTownSeats(input)
    : null;
  const ilCookClerk = input.rows.some((r) => r.directory === IL_COOK_CLERK_OFFICIALS.key)
    ? ilCookClerkSeats(input)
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
  const arConfirmedNewCounties: ReadonlySet<string> =
    input.today > AR_COUNTY_TERM_END &&
    input.arCertified2026CountyBallot !== undefined &&
    input.rows.some(
      (row) => row.directory === AR_AAC_COUNTY_OFFICERS.key || arLegacyKeys.has(row.directory),
    )
      ? evaluateArCountyPageRollover({
          today: input.today,
          ballot2026: input.arCertified2026CountyBallot,
          rows: input.rows.flatMap((row) => {
            if (row.name === null) return [];
            const arSeat = arkansas?.get(row);
            if (arSeat !== undefined) {
              return [
                {
                  countyUnitKey: arSeat.unit,
                  officeSlug: arSeat.slug,
                  officeFamily: 'county_officer' as const,
                  holder: {
                    first: row.first,
                    middle: row.middle,
                    last: row.last,
                    suffix: row.suffix,
                  },
                  firstSeenOn: row.first_seen_on ?? null,
                  asOf: row.as_of ?? null,
                  readOn: row.read_on,
                },
              ];
            }
            if (row.directory !== AR_AAC_COUNTY_OFFICERS.key || row.office_title === null) {
              return [];
            }
            const matchedUnitKey = matchDirectoryUnit(row, directoryUnits);
            if (matchedUnitKey === null) return [];
            const unit = unitByKey.get(matchedUnitKey);
            if (unit?.state !== 'AR' || unit.kind !== 'county') return [];
            const title = arAacOfficerTitle(unit.name, row.office_title, row.seat);
            if (title === null) return [];
            const placement = exactDirectorySeat(
              title,
              officesByUnit.get(matchedUnitKey) ?? [],
              input.records,
            );
            if ('listed' in placement) return [];
            return [
              {
                countyUnitKey: matchedUnitKey,
                officeSlug: placement.slug,
                officeFamily:
                  row.office_title === 'Justice of the Peace'
                    ? ('quorum_court' as const)
                    : ('county_officer' as const),
                holder: {
                  first: row.first,
                  middle: row.middle,
                  last: row.last,
                  suffix: row.suffix,
                },
                firstSeenOn: row.first_seen_on ?? null,
                asOf: row.as_of ?? null,
                readOn: row.read_on,
              },
            ];
          }),
        })
      : new Set<string>();
  const oklahoma = input.rows.some((row) => okLegacyKeys.has(row.directory))
    ? oklahomaSeats(input)
    : null;
  const sussex = input.rows.some(
    (row) =>
      row.directory === SUSSEX_COMMITTEE.key || row.directory === SUSSEX_REPUBLICAN_COMMITTEE.key,
  )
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
  const activeRows = selectTxPrecinctChairRows({
    rows: input.rows,
    outcomes: input.outcomes,
    retainedChecks: input.retainedChecks,
    today: input.today,
  });
  const texasOffices = activeRows.some((r) => txChairSource(r.directory))
    ? txChairOffices(input.refs)
    : null;
  const texasSosPrecinctOffices = activeRows.some((r) => r.directory === TX_SOS_PRECINCT_CHAIRS.key)
    ? txSosPrecinctChairOffices(input.refs)
    : null;
  const texasCountyParty = activeRows.some((r) => txCountyPartyConfig(r.directory))
    ? txCountyPartyOffices(input.refs)
    : null;
  const texasPartyBatch3 = activeRows.some((r) => txPartyBatch3Config(r.directory))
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
  const texasBatch4 = activeRows.some((r) => txBatch4Config(r.directory)?.usesTx26Map)
    ? txBatch4Offices(input.refs)
    : null;
  const texasBatch6 = activeRows.some((r) => txBatch6Config(r.directory)?.usesTx26Map)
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
  const caCityEnriched = enrichCaliforniaRosterCitySeats(activeRows);
  if (caCityEnriched.enriched > 0) {
    counts['ca_roster_city_seats_enriched'] = caCityEnriched.enriched;
  }
  const ocdeCertified2024Winners: CaOcdeCertified2024Winner[] = [];
  if (
    input.certifiedWinners !== undefined &&
    caCityEnriched.rows.some((r) => r.directory === CA_OCDE_SCHOOL_BOARDS.key)
  ) {
    const unitByKey = new Map(input.units.map((u) => [u.source_key, u]));
    for (const office of input.offices) {
      if (office.officeTypeId !== 'school-board') continue;
      const unit = unitByKey.get(office.jurisdictionKey);
      if (unit?.state !== 'CA') continue;
      const isCountyBoe = unit.kind === 'county' && /^orange(?:\s+county)?$/iu.test(unit.name);
      const isSchool =
        unit.kind === 'school_district' &&
        (unit.parent_key === null || unit.parent_key === 'county:06059');
      if (!isCountyBoe && !isSchool) continue;
      const winners = input.certifiedWinners.get(office.slug);
      if (winners === undefined) continue;
      for (const w of winners) {
        if (!w.electionDate.startsWith('2024-11')) continue;
        if (w.first === null || w.last === null) continue;
        ocdeCertified2024Winners.push({
          boardName: unit.name,
          isCountyBoard: isCountyBoe,
          first: w.first,
          last: w.last,
          seat: office.label,
        });
      }
    }
  }
  const caOcdeCorroborated = corroborateCaOcdeSchoolBoardRows(
    caCityEnriched.rows,
    ocdeCertified2024Winners,
  );
  if (caOcdeCorroborated.corroborated > 0) {
    counts['ca_ocde_2024_corroborated'] = caOcdeCorroborated.corroborated;
  }
  const placementRows = caOcdeCorroborated.rows;
  const subdivisionSeatOrdsByDirUnit = new Map<string, Set<number>>();
  const turnoverScopeKey = (directory: string): string =>
    arLegacyKeys.has(directory) ? 'ar-county-officials' : directory;
  const rowsByTurnoverScope = new Map<string, DirectoryHolder[]>();
  const latestEditionChangedByScope = new Map<string, string>();
  if (input.editionChangedOn !== undefined) {
    for (const [dir, day] of Object.entries(input.editionChangedOn)) {
      const scope = turnoverScopeKey(dir);
      const prev = latestEditionChangedByScope.get(scope);
      if (prev === undefined || day > prev) {
        latestEditionChangedByScope.set(scope, day);
      }
    }
  }
  // When an authoritative statewide or county board roster is active, suppress overlapping legacy
  // party-page and primary-ballot readers for the same offices so two differing lists never clash
  // and empty the committee.
  const hasUsableDirectoryRows = (directoryKey: string): boolean => {
    const outcome = input.outcomes?.[directoryKey];
    const ok =
      outcome === undefined ||
      outcome === 'ok' ||
      outcome === 'ok_partly_refused' ||
      (interrupted.has(outcome) && input.retainedChecks?.[directoryKey] !== undefined);
    if (!ok) return false;
    return placementRows.some(
      (candidate) =>
        candidate.directory === directoryKey &&
        candidate.name !== null &&
        (!interrupted.has(outcome ?? '') ||
          (candidate.saved_at ?? input.retainedChecks?.[directoryKey]) !== undefined),
    );
  };
  const supersededDirectories = new Set<string>();
  if (hasUsableDirectoryRows(PA_STATE_COMMITTEE.key)) {
    supersededDirectories.add('pa-chester-democratic-state-committee');
    supersededDirectories.add('pa-lancaster-democratic-state-committee');
    supersededDirectories.add('pa-cumberland-state-committee');
  }
  if (hasUsableDirectoryRows(NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE.key)) {
    supersededDirectories.add('nj-somerset-democratic-committee');
  }
  for (const row of placementRows) {
    const scope = turnoverScopeKey(row.directory);
    const list = rowsByTurnoverScope.get(scope) ?? [];
    list.push(row);
    rowsByTurnoverScope.set(scope, list);
    if (row.directory === NYC_COUNCIL.key && row.seat)
      districtCounts.set(row.seat, 1 + (districtCounts.get(row.seat) ?? 0));
    const district = numberedPrecincts.get(row.directory)?.district(row);
    if (district) {
      const key = row.unit_name + '|' + district;
      districtCounts.set(key, 1 + (districtCounts.get(key) ?? 0));
    }
    if (row.seat !== null && row.name !== null) {
      const seatOrdMatch = GRADUATED_SUBDIVISION_SEAT.exec(plainSeatNumber(row.seat.trim()));
      const tok = seatOrdMatch?.[1];
      if (tok !== undefined && /^\d+$/u.test(tok) && seatOrdMatch?.[2] === undefined) {
        const key = `${row.directory}|${row.unit_kind ?? ''}|${row.unit_name.trim().toLowerCase()}`;
        const set = subdivisionSeatOrdsByDirUnit.get(key) ?? new Set<number>();
        set.add(Number(tok));
        subdivisionSeatOrdsByDirUnit.set(key, set);
      }
    }
  }
  const hasOrSwcdArcGisRows = placementRows.some(
    (r) => r.directory === OR_ODA_SWCD_DIRECTORS.key && r.name !== null,
  );
  for (const row of placementRows) {
    // Do not combine both Oregon ODA SWCD lists when the primary ArcGIS directors list has rows.
    if (hasOrSwcdArcGisRows && row.directory === OR_ODA_SWCD.key && row.name !== null) continue;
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
      isStatePensionDirectory(row.directory) ||
      idRegister(row.directory) ||
      row.directory === SC_DNR.key ||
      conservationGroups.includes(row.directory)
    )
      continue;
    if (supersededDirectories.has(row.directory)) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const status = input.outcomes?.[row.directory];
    const carried =
      status !== undefined &&
      (interrupted.has(status) || (isMta(row.directory) && status === 'format'));
    const original = input.retainedChecks?.[row.directory];
    const attemptedAt = input.attemptedAt?.[row.directory] ?? input.checkedAt;
    // A township whose page came back empty keeps its last names with the day of that read.
    const keptTown =
      isMta(row.directory) && status === 'ok' && row.read_on < attemptedAt.slice(0, 10);
    const checkedAt = carried
      ? (row.saved_at ?? original)
      : keptTown
        ? row.read_on + 'T00:00:00.000Z'
        : attemptedAt;
    // Legacy failed batches have no trustworthy original check time. Withhold those as well as
    // rows older than ROSTER_KEEP_DAYS, recording the specific drop reason.
    let retainedDropDetail: string | null = null;
    if (checkedAt === undefined) {
      retainedDropDetail = 'missing_checked_at';
    } else if (
      (iowa?.has(row) === true &&
        (row.unit_kind === 'county' || row.unit_kind === 'special_district') &&
        // One failed or refused read does not end a carried row whose printed year is not over
        // (or Iowa's Jan-Mar 1 carryover) or whose verified prior check matches its read day.
        !(
          carried &&
          original !== undefined &&
          (iowaTermYearRuns(row, input.today) || checkedAt.slice(0, 10) === row.read_on)
        ) &&
        (status !== 'ok' || original !== undefined || checkedAt.slice(0, 10) !== row.read_on)) ||
      (isWvOffice(row.directory) && !carried && (status !== 'ok' || original !== undefined)) ||
      (row.directory === GA_TAX.key &&
        ((!carried && (status !== 'ok' || original !== undefined)) ||
          Date.parse(row.quote.split(' … ')[0] ?? '') > Date.parse(checkedAt))) ||
      ((isSiteKey(row.directory) ||
        isMunicipalMayor(row.directory) ||
        isMta(row.directory) ||
        isTxTax(row.directory) ||
        row.directory === rockIsland.key ||
        isIllinoisTownship(row.directory) ||
        row.directory === IL_COOK_CLERK_OFFICIALS.key ||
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
        row.term_start > input.today.slice(0, row.term_start.length)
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
    const texasRepCounty = row.directory === TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key;
    const carolina = row.directory === SC_DEMOCRATIC_CHAIRS.key;
    const partyChair = texas || texasRepCounty || carolina;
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
      ilCookClerk?.get(row) ??
      wiTowns?.get(row) ??
      pa?.get(row) ??
      paPrecinctBoards?.get(row) ??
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
        (ksTownshipKeys.has(row.directory) &&
          (row.directory !== 'ks-20045-townships' || row.unit_kind === 'township')) ||
        ndTownshipKeys.has(row.directory) ||
        isTxTax(row.directory) ||
        row.directory === MS_DIRECTORY.key ||
        oregonCommittee(row.directory) ||
        row.directory === SUSSEX_COMMITTEE.key ||
        row.directory === ALLEGHENY_COMMITTEE.key ||
        row.directory === PHILADELPHIA_COMMITTEE.key ||
        row.directory === PA_DCED_OFFICIALS.key ||
        isPaPrecinctBoardSource(row.directory) ||
        row.directory === PA_LANCASTER_BOARD_AGENDA.key ||
        kyLegacyKeys.has(row.directory) ||
        arLegacyKeys.has(row.directory) ||
        okLegacyKeys.has(row.directory) ||
        row.directory === rockIsland.key ||
        isIllinoisTownship(row.directory) ||
        row.directory === IL_COOK_CLERK_OFFICIALS.key ||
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
      row.directory === TX_SOS_PRECINCT_CHAIRS.key
        ? TX_SOS_PRECINCT_CHAIRS
        : (txChairSource(row.directory) ??
          txCountyPartyConfig(row.directory) ??
          txPartyBatch3Config(row.directory) ??
          (txBatch4?.usesTx26Map ? txBatch4 : undefined) ??
          (txBatch6?.usesTx26Map ? txBatch6 : undefined));
    const numberedFips = typeof numbered?.fips === 'function' ? numbered.fips(row) : numbered?.fips;
    const precinctCounty =
      numberedFips ??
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
    if (
      numbered &&
      texasPrecinct &&
      (!districtKey || districtCounts.get(row.unit_name + '|' + districtKey) !== 1)
    ) {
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
    const wiCombinedProsecutor =
      row.directory === WI_DOJ_SHERIFFS.key &&
      row.office_title === 'District Attorney' &&
      row.unit_name === WI_SHAWANO_MENOMINEE_UNIT;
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
              laJudicialDistrict ||
              wiCombinedProsecutor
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
                                    : texasRepCounty
                                      ? txSosRepublicanCountyChairUnit(
                                          row,
                                          input.units,
                                          input.today,
                                          carried,
                                        )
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
      if (
        texasPrecinct ||
        (numbered && (!districtKey || districtCounts.get(row.unit_name + '|' + districtKey) !== 1))
      ) {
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
    const unitHasPrecinctKeys = unitOffices.some(
      (o) =>
        o.officeTypeId === 'party-precinct-committee' &&
        input.records?.get(o.slug)?.partisan === true &&
        input.records.get(o.slug)?.district_key?.startsWith('precinct:') === true,
    );
    const unitHasLegacy2020VtdKeys = unitOffices.some(
      (o) =>
        o.officeTypeId === 'party-precinct-committee' &&
        input.records?.get(o.slug)?.district_key?.startsWith('tiger:vtd:') === true,
    );
    const pinnedKeyUnmatched =
      !districtKey || districtCounts.get(row.unit_name + '|' + districtKey) !== 1;
    const legacyVtdKeyOnMigratedUnit =
      districtKey === null || districtKey === undefined || districtKey.startsWith('tiger:vtd:');
    const migratedPinnedPrecinct =
      numbered !== undefined &&
      !texasPrecinct &&
      (unit?.state === 'OH' || unit?.state === 'ID') &&
      legacyVtdKeyOnMigratedUnit &&
      unitHasPrecinctKeys &&
      !unitHasLegacy2020VtdKeys;
    if (numbered && !migratedPinnedPrecinct && pinnedKeyUnmatched) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const kind = unit?.kind ?? 'city';
    const isCaCountyBoe =
      unit?.state === 'CA' &&
      kind === 'county' &&
      (row.directory === CA_CEDA_2024_WINNERS.key || row.directory === CA_CFMR009_UNOPPOSED.key) &&
      row.body_name === 'County Board of Education';
    const types = new Set(
      isCaCountyBoe ? ['school-board'] : bodyTypes(kind, unitOffices, row.office_title),
    );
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
        !/^[1-9]\d{0,3}$/u.test(row.source_url.slice(SD_MANUAL.url.length + 6))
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
    const resolvedTermEndOfficeSlug = (): string | null => {
      if (countySeat !== undefined) return countySeat.slug;
      if (row.directory === WI_CIRCUIT_CLERKS.key && row.office_title !== null) {
        const wiSeat = exactDirectorySeat(
          wisconsinCircuitClerkTitle(row.unit_name, row.office_title),
          unitOffices,
          input.records,
        );
        return 'listed' in wiSeat ? null : wiSeat.slug;
      }
      if (row.directory === DC_ANC.key && row.seat !== null) {
        const dcSeat = exactDirectorySeat(
          ancTitle(row.seat),
          unitOffices.filter((o) => o.officeTypeId === 'city-council'),
          input.records,
        );
        return 'listed' in dcSeat ? null : dcSeat.slug;
      }
      return null;
    };
    const turnoverForTermEnd = (endDate: string): RosterTurnoverDecision => {
      const scope = turnoverScopeKey(row.directory);
      const listRefreshedAfterTermEnd = isDirectoryListRefreshedAfter({
        termEnd: endDate,
        today: input.today,
        rows: rowsByTurnoverScope.get(scope) ?? [],
        editionChangedOn: latestEditionChangedByScope.get(scope),
      });
      const targetSlug = resolvedTermEndOfficeSlug();
      const certMatch =
        targetSlug !== null
          ? matchCertifiedWinnerForTermEnd({
              officeKey: targetSlug,
              termEnd: endDate,
              holder: {
                first: row.first,
                middle: row.middle,
                last: row.last,
                suffix: row.suffix,
              },
              certifiedWinners: input.certifiedWinners,
            })
          : 'none';
      return evaluateRosterTurnover({
        termEnd: endDate,
        today: input.today,
        asOf: row.as_of ?? null,
        firstSeenOn: row.first_seen_on ?? null,
        readOn: row.read_on,
        confirmedByResult: certMatch === 'confirmed',
        contradictedByResult: certMatch === 'contradicted',
        listRefreshedAfterTermEnd,
      });
    };
    if (row.directory === WI_DOJ_SHERIFFS.key) {
      const wiDojTurnover = evaluateWiDojRowTurnover({
        officeTitle: row.office_title,
        asOf: row.as_of,
        today: input.today,
      });
      if (wiDojTurnover.status === 'expired') {
        noteDrop(row, 'not_current');
        continue;
      }
      if (wiDojTurnover.status === 'held') {
        periodHeldEndedOn = wiDojTurnover.termEndedOn;
      }
    }
    if (row.directory === WI_CIRCUIT_CLERKS.key) {
      const wiTurnover = turnoverForTermEnd(WI_CIRCUIT_TERM_END);
      const wiInScope =
        inWisconsinCircuitScope(row, input.today) ||
        (wiTurnover.status === 'held' &&
          inWisconsinCircuitScope(row, input.today, { held: true })) ||
        (wiTurnover.status === 'current' &&
          wiTurnover.reason !== 'in_term' &&
          inWisconsinCircuitScope(row, input.today, { held: true }));
      if (unit?.state !== 'WI' || unit.kind !== 'county' || !wiInScope) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (wiTurnover.status === 'held') {
        periodHeldEndedOn = wiTurnover.termEndedOn;
      }
    }
    if (row.directory === WI_CIRCUIT_CLERKS_PDF.key) {
      const wiTurnover = turnoverForTermEnd(WI_CIRCUIT_TERM_END);
      if (wiTurnover.status === 'expired') {
        noteDrop(row, 'not_current');
        continue;
      }
      if (wiTurnover.status === 'held') {
        periodHeldEndedOn = wiTurnover.termEndedOn;
      }
    }
    if (row.directory === WI_WCMEA_CORONERS.key) {
      const coronerTurnover = turnoverForTermEnd(WI_CORONER_TERM_END);
      const coronerInScope =
        inWiWcmeaCoronerScope(row, input.today) ||
        (coronerTurnover.status === 'held' &&
          inWiWcmeaCoronerScope(row, input.today, { held: true })) ||
        (coronerTurnover.status === 'current' &&
          coronerTurnover.reason !== 'in_term' &&
          inWiWcmeaCoronerScope(row, input.today, { held: true })) ||
        ((row.first_seen_on ?? row.as_of ?? row.read_on) > WI_CORONER_TERM_END &&
          inWiWcmeaCoronerScope(row, input.today, { held: true }));
      if (unit?.state !== 'WI' || unit.kind !== 'county' || !coronerInScope) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (coronerTurnover.status === 'held') {
        periodHeldEndedOn = coronerTurnover.termEndedOn;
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
      const ancProfile = row.seat !== null ? ancProfileOfSeat(row.seat) : undefined;
      const ancNewTermVerified =
        input.today >= ANC_TERM_START &&
        row.read_on >= ANC_TERM_START &&
        ancProfile !== undefined &&
        dcAncOpenCommissions?.has(ancProfile.id) === true;
      const ancHold = turnoverForTermEnd(ANC_PRIOR_TERM_END);
      const ancSupersededByNewTerm =
        row.read_on < ANC_TERM_START &&
        ancProfile !== undefined &&
        dcAncOpenCommissions?.has(ancProfile.id) === true;
      const ancTurnoverConfirmed =
        input.dcAncTurnover === undefined &&
        ancHold.status === 'current' &&
        (ancHold.reason === 'confirmed_by_result' || ancHold.reason === 'refreshed_list');
      const ancInScope =
        inAncScope(row, input.today, {
          newTermVerified: ancNewTermVerified || ancTurnoverConfirmed,
        }) ||
        (!ancSupersededByNewTerm &&
          (ancHold.status === 'held' ||
            (ancHold.status === 'current' &&
              (ancHold.reason === 'confirmed_by_result' ||
                ancHold.reason === 'refreshed_list' ||
                ancHold.reason === 'observed_after_term_end'))) &&
          inAncScope(row, input.today, { held: true }));
      if (
        unitKey !== 'census:124214' ||
        unit?.state !== 'DC' ||
        unit.kind !== 'city' ||
        !ancInScope
      ) {
        noteDrop(row, 'directory_out_of_scope');
        continue;
      }
      if (!ancNewTermVerified && ancHold.status === 'held') {
        periodHeldEndedOn = ancHold.termEndedOn;
      }
    }
    if (texasCourts?.has(row) === true) {
      const txHold = turnoverForTermEnd(TX_COURT_TERM_END);
      if (txHold.status === 'expired') {
        noteDrop(row, 'not_current');
        continue;
      }
      if (txHold.status === 'held') {
        periodHeldEndedOn = txHold.termEndedOn;
      }
    }
    if (row.directory === TX_SOS_COUNTY_OFFICERS.key && row.term_end === null) {
      const txSosEnd = txSosRoleTermEnd(row.office_title);
      if (txSosEnd !== null) {
        const txSosHold = turnoverForTermEnd(txSosEnd);
        if (txSosHold.status === 'expired') {
          noteDrop(row, 'not_current');
          continue;
        }
        if (txSosHold.status === 'held') {
          periodHeldEndedOn = txSosHold.termEndedOn;
        }
      }
    }
    if (arkansas?.has(row) === true || row.directory === AR_AAC_COUNTY_OFFICERS.key) {
      if (
        row.directory === AR_AAC_COUNTY_OFFICERS.key ||
        input.arCertified2026CountyBallot !== undefined
      ) {
        const arDecision = arCountyRowTurnoverDecision({
          today: input.today,
          observedOn: row.first_seen_on ?? row.as_of ?? row.read_on,
          countyConfirmedNew: arConfirmedNewCounties.has(unitKey),
          requireKnownWinner:
            row.directory === AR_AAC_COUNTY_OFFICERS.key ||
            input.arCertified2026CountyBallot !== undefined,
        });
        if (arDecision.status === 'expired') {
          noteDrop(row, 'not_current');
          continue;
        }
        if (arDecision.status === 'held') {
          periodHeldEndedOn = arDecision.termEndedOn;
        }
      } else {
        const arHold = turnoverForTermEnd(AR_COUNTY_TERM_END);
        if (arHold.status === 'expired') {
          noteDrop(row, 'not_current');
          continue;
        }
        if (arHold.status === 'held') {
          periodHeldEndedOn = arHold.termEndedOn;
        }
      }
    }
    if (kentucky?.has(row) === true) {
      const placedSlug = kentucky.get(row)?.slug;
      const confirmedByWinner =
        placedSlug !== undefined &&
        input.today >= KY_COUNTY_NEW_TERM_START &&
        (input.kyCertifiedNov2026Winners?.get(placedSlug)?.length ?? 0) > 0 &&
        kyKacoRowAcceptedAfterTurnover({
          today: input.today,
          officeSlug: placedSlug,
          officeTitle: row.office_title,
          holder: {
            first: row.first,
            middle: row.middle,
            last: row.last,
            suffix: row.suffix,
          },
          certifiedNov2026Winners: input.kyCertifiedNov2026Winners,
        });
      if (!confirmedByWinner) {
        const kyHold = turnoverForTermEnd(KY_COUNTY_TERM_END);
        if (kyHold.status === 'expired') {
          noteDrop(row, 'not_current');
          continue;
        }
        if (kyHold.status === 'held') {
          periodHeldEndedOn = kyHold.termEndedOn;
        }
      }
    }
    const singleCountyTermEnd = singleCounty?.get(row)?.termEnd;
    if (singleCountyTermEnd !== undefined) {
      const scOrCaHold = turnoverForTermEnd(singleCountyTermEnd);
      if (scOrCaHold.status === 'expired') {
        noteDrop(row, 'not_current');
        continue;
      }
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
      const tfHold = turnoverForTermEnd(TWIN_FALLS_TERM_END);
      if (tfHold.status === 'held') {
        periodHeldEndedOn = tfHold.termEndedOn;
      }
    }
    if (row.directory === CA_ROSTER.key && row.unit_kind === 'county' && row.term_end === null) {
      const caEnd = caRosterCountyTermEnd(row.source_url);
      if (caEnd !== null) {
        const caHold = evaluateLocalTermHold(caEnd, input.today);
        if (caHold.status === 'expired') {
          noteDrop(row, 'not_current');
          continue;
        }
        if (caHold.status === 'held') {
          periodHeldEndedOn = caHold.termEndedOn;
        }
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
      ilCookClerk?.has(row) === true ||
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
      !isCaCountyBoe &&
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
    const role =
      exact || ohioOfficer || kind === 'party'
        ? null
        : directoryRole(
            row,
            isCaCountyBoe ? 'school_district' : kind,
            unit?.state,
            unit?.name ?? row.unit_name,
          );

    // Candidate sites for discovery: the unit's site, with the body's page as its members page.
    const site = row.unit_site ?? null;
    if (!carried && site !== null && /^census:\d{6}$/.test(unitKey)) {
      const list = candidates[unitKey] ?? [];
      const body = row.body_page;
      const page =
        body !== null && hostName(body) === hostName(site)
          ? { url: body, role: 'members' as const }
          : null;
      const existingIdx = list.findIndex((candidate) => candidate.url === site);
      if (existingIdx >= 0) {
        const existing = list[existingIdx];
        if (existing !== undefined && page !== null) {
          const existingPages = existing.pages ?? [];
          if (
            existingPages.length < MAX_SITE_CANDIDATE_PAGES &&
            !existingPages.some((p) => p.url === page.url)
          ) {
            list[existingIdx] = { ...existing, pages: [...existingPages, page] };
          }
        }
      } else if (list.length < 8) {
        list.push({
          url: site,
          found_via: 'state_directory',
          ...(page !== null ? { pages: [page] } : {}),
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
          const rule = 'classes' in classes ? classes.rule : parseMeetingRule(row.meeting_schedule);
          if ('classes' in classes) {
            const classList = classes.classes.split(',');
            addFact(office.slug, 'meeting_times', classList, row, checkedAt);
            addMeetingRule(office.slug, rule, classList, row, checkedAt);
          } else {
            bump(classes.skip);
            addMeetingRule(office.slug, rule, null, row, checkedAt);
          }
        }
        const page = row.body_page;
        const own = unit?.website ?? null;
        if (page !== null && own !== null && hostName(page) === hostName(own)) {
          addFact(office.slug, 'body_page_url', page, row, checkedAt);
        }
      }
    }

    if (row.name === null) {
      // Emit a dated verified vacancy record ONLY when the official source explicitly marked the seat vacant.
      if (row.vacant === true) {
        const effectiveSeat = effectiveDirectorySeat(row);
        const fallbackTitleFor =
          !exact && role === null ? fallbackExactTitles.get(row.directory) : undefined;
        const fallbackExactTarget =
          fallbackTitleFor !== undefined && row.office_title !== null
            ? fallbackTitleFor(unit?.name ?? row.unit_name, row.office_title, row.seat)
            : null;
        let vacancyPlacement: ReturnType<typeof placeMember>;
        if (fallbackExactTarget !== null) {
          vacancyPlacement = exactDirectorySeat(fallbackExactTarget, unitOffices, input.records);
        } else if (role === null) {
          if (row.office_title !== null && titleFor !== undefined) {
            const primary = exactDirectorySeat(
              titleFor(row.unit_name, row.office_title, row.seat),
              unitOffices,
              input.records,
            );
            if (!('listed' in primary) || unit === undefined || unit.name === row.unit_name) {
              vacancyPlacement = primary;
            } else {
              const byUnit = titleFor(unit.name, row.office_title, row.seat);
              vacancyPlacement =
                byUnit === null ? primary : exactDirectorySeat(byUnit, unitOffices, input.records);
            }
          } else {
            vacancyPlacement = { listed: 'no_office' };
          }
        } else {
          vacancyPlacement = placeMember(
            { role, seat: effectiveSeat, title: row.office_title },
            bodyOffices,
            unitOffices,
          );
        }
        if (
          'listed' in vacancyPlacement &&
          vacancyPlacement.listed === 'seat_unknown' &&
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
          const trimmedSeat = plainSeatNumber(row.seat.trim());
          const seatOrdMatch = GRADUATED_SUBDIVISION_SEAT.exec(trimmedSeat);
          if (seatOrdMatch !== null) {
            const token = seatOrdMatch[1];
            const subPos = seatOrdMatch[2];
            const seatOrd =
              token === undefined
                ? null
                : /^[IVX]+$/iu.test(token) && romanSeat(token) <= bodyOffices[0].seats
                  ? romanSeat(token)
                  : /^[A-Z]$/iu.test(token)
                    ? token.toUpperCase().charCodeAt(0) - 64
                    : Number(token);
            const subOrd =
              subPos === undefined
                ? null
                : /^[A-H]$/iu.test(subPos)
                  ? subPos.toUpperCase().charCodeAt(0) - 64
                  : Number(subPos);
            if (
              seatOrd !== null &&
              Number.isFinite(seatOrd) &&
              seatOrd >= 1 &&
              seatOrd <= bodyOffices[0].seats &&
              (subOrd === null ||
                (Number.isFinite(subOrd) && subOrd >= 1 && subOrd <= bodyOffices[0].seats))
            ) {
              vacancyPlacement = { slug: bodyOffices[0].slug, seat: row.seat };
            }
          } else if (
            GRADUATED_NAMED_SEAT.test(trimmedSeat) &&
            !/\b(?:county|parish|borough)\b/iu.test(trimmedSeat)
          ) {
            vacancyPlacement = { slug: bodyOffices[0].slug, seat: row.seat };
          }
        }
        if (!('listed' in vacancyPlacement)) {
          const seatLabel = vacancyPlacement.seat ?? row.seat;
          const vacKey = `${vacancyPlacement.slug}|${seatLabel ?? ''}`;
          if (!seenVacancies.has(vacKey)) {
            seenVacancies.add(vacKey);
            vacancies.push(
              VacancyRowSchema.parse({
                office_key: vacancyPlacement.slug,
                seat_label: seatLabel,
                start: null,
                end: null,
                source_url: row.source_url,
                checked_at: checkedAt,
                quote: row.quote,
              }),
            );
            bump('directory_vacancies');
          }
        }
      }
      continue;
    }
    if (row.requires_second_proof === true) continue;
    if (isNonPersonDirectoryPhrase(row.name)) {
      noteDrop(row, 'non_person_name');
      continue;
    }
    if (isFederalOfficeTitle(row.office_title) || isFederalOfficeTitle(row.body_name)) {
      noteDrop(row, 'office_not_body');
      continue;
    }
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
    const canonicalRowMatches =
      !exact &&
      role === null &&
      !fallbackExactMatched &&
      kind !== 'party' &&
      row.directory !== SC_SPD_DIRECTORY.key
        ? matchCanonicalRowOfficers({
            officeTitle: row.office_title,
            role: row.role,
            seat: row.seat,
            unitName: unit?.name ?? row.unit_name,
            unitState: unit?.state,
            unitKind: kind,
            asOf: row.as_of ?? input.today,
            unitOffices,
            records: input.records,
            combinedOffices,
            holderName: row.name,
          })
        : null;
    let partyPlacement: PartyOfficePlacement =
      !exact &&
      role === null &&
      !fallbackExactMatched &&
      canonicalRowMatches === null &&
      kind === 'party'
        ? matchPartyOffice({
            officeTitle: row.office_title,
            seat: row.seat,
            unitName: unit?.name ?? row.unit_name,
            unitOffices,
            records: input.records,
            placeClasses,
          })
        : null;
    if (
      partyPlacement !== null &&
      'listed' in partyPlacement &&
      partyPlacement.listed === 'seat_unknown'
    ) {
      const pass2 = getPartyPass2(unitKey, unit?.name, row.unit_name, unitOffices);
      if (pass2.allowTrailingNumericMatch || pass2.learnedPlaceAliases.size > 0) {
        partyPlacement = matchPartyOffice({
          officeTitle: row.office_title,
          seat: row.seat,
          unitName: unit?.name ?? row.unit_name,
          unitOffices,
          records: input.records,
          placeClasses,
          allowTrailingNumericMatch: pass2.allowTrailingNumericMatch,
          learnedPlaceAliases: pass2.learnedPlaceAliases,
        });
      }
    }
    if (
      role === null &&
      !exact &&
      fallbackExactTarget === null &&
      canonicalRowMatches === null &&
      partyPlacement === null
    ) {
      noteDrop(row, 'office_not_body');
      noteDirectoryZeroYield(bodyOffices, row, checkedAt, status);
      continue;
    }
    if (row.term_start !== null && row.term_start > input.today.slice(0, row.term_start.length)) {
      telemetry.noteWaitingForFirstDay(row.directory);
      noteDrop(row, 'not_current');
      continue;
    }
    // A row whose term ended a short time ago is dropped once its office is known: stage 10 compares
    // the older winners of the office with the names dropped there.
    let termOver = false;
    const endedLately = (termEnd: string | null): boolean =>
      evaluateLocalTermHold(termEnd, input.today).status === 'held';
    // California special-district terms end on the first Friday in December (Cal. Elections Code
    // §§ 10507, 10554) and school/community-college board terms end on the second Friday in
    // December (Cal. Education Code § 5017). Reject ended terms and pre-handover undated rows
    // without post-handover proof rather than stretching December terms to Dec 31 or holding them.
    const caTermCategory: CaliforniaTermCategory | null =
      unit?.state !== 'CA'
        ? null
        : kind === 'special_district' || row.unit_kind === 'special_district'
          ? 'special_district'
          : kind === 'school_district' ||
              row.unit_kind === 'school_district' ||
              (kind === 'county' &&
                /\b(?:board of education|school board)\b/iu.test(
                  [row.office_title ?? '', row.body_name ?? ''].join(' '),
                ))
            ? 'school_board'
            : null;
    if (caTermCategory !== null) {
      const caGuard = evaluateCaliforniaTermGuard({
        category: caTermCategory,
        today: input.today,
        termStart: row.term_start,
        termEnd: row.term_end,
        listMadeOn: row.as_of ?? null,
        readOn: row.read_on,
      });
      if (!caGuard.allow) {
        termOver =
          caGuard.reason === 'pre_handover_without_proof' || endedLately(caGuard.effectiveTermEnd);
        if (!termOver) {
          noteDrop(row, 'not_current');
          continue;
        }
      }
    }
    if (
      isWvCharlestonUnit({
        state: unit?.state,
        unitKey,
        unitName: unit?.name ?? row.unit_name,
      }) &&
      evaluateWvCharlestonTermStop({
        termEnd: row.term_end,
        readOn: row.read_on,
        today: input.today,
      }).status === 'expired'
    ) {
      termOver = row.term_end === null || endedLately(row.term_end);
      if (!termOver) {
        noteDrop(row, 'not_current');
        continue;
      }
    }
    // Never end an NJ DCA mayor on the state directory's printed term_end date alone; only a
    // finance-register-corroborated term_end governs expiration or turnover holds.
    const njUncorroboratedTermEnd = row.directory === NJ_DCA && !isNjDcaTermCorroborated(row.quote);
    const effectiveTermEnd = njUncorroboratedTermEnd ? null : row.term_end;
    const rowTermHold = evaluateDirectoryTermHold({
      termEnd: effectiveTermEnd,
      today: input.today,
      readOn: row.read_on,
      holdDays: termEndHoldDays(row.directory),
      carried,
      ...(unit?.state === 'MA' ? { context: { state: 'MA', unitKind: unit.kind } } : {}),
    });
    if (rowTermHold.status === 'expired') {
      termOver ||= endedLately(effectiveTermEnd);
      if (!termOver) {
        noteDrop(row, 'not_current');
        continue;
      }
    }
    const heldTermEndedOn =
      rowTermHold.status === 'held' ? rowTermHold.termEndedOn : periodHeldEndedOn;
    if (heldTermEndedOn !== null && !termOver) {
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
                  texasSosPrecinctOffices?.get(unitKey + '|' + districtKey) === o.slug ||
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
      if (
        row.directory === SD_MANUAL.key &&
        row.office_title === 'Commissioner' &&
        input.records !== undefined
      ) {
        const target =
          southDakotaOfficeTitle(unit?.name ?? row.unit_name, row.office_title) ??
          southDakotaOfficeTitle(row.unit_name, row.office_title);
        if (target !== null) {
          const board = unitOffices.filter((o) => {
            const rec = input.records?.get(o.slug);
            return (
              rec !== undefined &&
              !rec.placeholder &&
              o.seats > 1 &&
              normalizeExactTitle(rec.title) === normalizeExactTitle(target)
            );
          });
          if (board.length === 1 && board[0] !== undefined) {
            return { slug: board[0].slug, seat: null };
          }
        }
        return { listed: 'no_office' };
      }
      if (
        row.directory === HI_OHA_TRUSTEES.key &&
        (row.seat === OHA_AT_LARGE_MIDTERM_SEAT || row.seat === OHA_AT_LARGE_PRESIDENTIAL_SEAT) &&
        input.records !== undefined
      ) {
        const wantedSeats = row.seat === OHA_AT_LARGE_MIDTERM_SEAT ? 3 : 1;
        const ohaAtLarge = unitOffices.filter((o) => {
          const rec = input.records?.get(o.slug);
          return (
            rec !== undefined &&
            !rec.placeholder &&
            o.seats === wantedSeats &&
            normalizeExactTitle(rec.title) ===
              normalizeExactTitle('Office of Hawaiian Affairs Trustee, At-Large')
          );
        });
        if (ohaAtLarge.length === 1 && ohaAtLarge[0] !== undefined) {
          return { slug: ohaAtLarge[0].slug, seat: 'At-Large' };
        }
      }
      if (row.directory === HI_ERS_TRUSTEES.key && input.records !== undefined) {
        const ersBoard = unitOffices.filter((o) => {
          const rec = input.records?.get(o.slug);
          return (
            rec !== undefined &&
            !rec.placeholder &&
            o.seats > 1 &&
            normalizeExactTitle(rec.title) === normalizeExactTitle(HI_ERS_OFFICE_TITLE)
          );
        });
        if (ersBoard.length === 1 && ersBoard[0] !== undefined) {
          return { slug: ersBoard[0].slug, seat: null };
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
      canonicalRowMatches !== null && !('listed' in canonicalRowMatches);
    const canonicalRowTargets = placedViaCanonicalRow ? canonicalRowMatches.matches : null;
    let placement: ReturnType<typeof placeMember> | Exclude<PartyOfficePlacement, null> = countySeat
      ? { slug: countySeat.slug, seat: null }
      : fallbackExactMatched
        ? fallbackExactPlacement
        : canonicalRowMatches !== null
          ? 'listed' in canonicalRowMatches
            ? canonicalRowMatches
            : (canonicalRowMatches.matches[0] ?? { listed: 'no_office' })
          : partyPlacement !== null
            ? partyPlacement
            : role === null
              ? resolveExactTitle()
              : placeMember(
                  { role, seat: effectiveSeat, title: row.office_title },
                  unit?.state === 'NY' &&
                    kind === 'township' &&
                    role === 'member' &&
                    row.office_title !== null &&
                    /\bcouncil/iu.test(row.office_title) &&
                    unitOffices.some((o) => o.officeTypeId === 'city-council')
                    ? unitOffices.filter((o) => o.officeTypeId === 'city-council')
                    : bodyOffices,
                  unitOffices,
                );
    // When a county party has migrated from 2020 VTDs to a current `precinct:<ST>:` map (with no
    // remaining 2020 VTD offices on the unit), let both unpinned and pinned exact-title precinct
    // readers fall back through the precinct matcher cleanly.
    if (
      'listed' in placement &&
      kind === 'party' &&
      exact &&
      precinctCounty &&
      !texasPrecinct &&
      (!numbered || migratedPinnedPrecinct) &&
      exactCandidates.length === 0 &&
      unitHasPrecinctKeys
    ) {
      const migratedOffices = unitOffices.filter(
        (o) =>
          o.officeTypeId !== 'party-precinct-committee' ||
          input.records?.get(o.slug)?.partisan === true,
      );
      let migrated = matchPartyOffice({
        officeTitle: row.office_title,
        seat: row.seat,
        unitName: unit?.name ?? row.unit_name,
        unitOffices: migratedOffices,
        records: input.records,
        placeClasses,
      });
      if (migrated !== null && 'listed' in migrated && migrated.listed === 'seat_unknown') {
        const pass2 = getPartyPass2(unitKey, unit?.name, row.unit_name, migratedOffices);
        if (pass2.allowTrailingNumericMatch || pass2.learnedPlaceAliases.size > 0) {
          migrated = matchPartyOffice({
            officeTitle: row.office_title,
            seat: row.seat,
            unitName: unit?.name ?? row.unit_name,
            unitOffices: migratedOffices,
            records: input.records,
            placeClasses,
            allowTrailingNumericMatch: pass2.allowTrailingNumericMatch,
            learnedPlaceAliases: pass2.learnedPlaceAliases,
          });
        }
      }
      if (migrated !== null) placement = migrated;
    }
    // Exact single-seat title fallback when a multi-office body mixes an at-large presiding
    // office (e.g. Oregon Metro Council President) with districted seats on the same unit.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      effectiveSeat === null &&
      row.office_title !== null &&
      input.records !== undefined
    ) {
      const exactTitleHit = exactDirectorySeat(
        `${unit?.name ?? row.unit_name} ${row.office_title}`,
        bodyOffices,
        input.records,
      );
      if (!('listed' in exactTitleHit)) {
        placement = exactTitleHit;
      }
    }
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
    // Unlabelled directory members of a districted/warded board recover their ward/district when
    // the person uniquely won one office of that exact governing body in certified results.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      effectiveSeat === null &&
      input.winnerSeats !== undefined &&
      input.winnerSeats.size > 0
    ) {
      const byWinner = wardFromWinner({
        name: row.name,
        offices: bodyOffices.map((o) => {
          const rec = input.records?.get(o.slug);
          return {
            slug: o.slug,
            jurisdictionKey: unitKey,
            districtKey: rec?.district_key,
            title: rec?.title ?? o.title,
          };
        }),
        winnerSeats: input.winnerSeats,
      });
      if (byWinner !== null) {
        placement = { slug: byWinner.slug, seat: byWinner.seatLabel };
        bump('winner_ward_placed');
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
      const trimmedSeat = plainSeatNumber(row.seat.trim());
      const seatOrdMatch = GRADUATED_SUBDIVISION_SEAT.exec(trimmedSeat);
      if (seatOrdMatch !== null) {
        const token = seatOrdMatch[1];
        const subPos = seatOrdMatch[2];
        const seatOrd =
          token === undefined
            ? null
            : /^[IVX]+$/iu.test(token) && romanSeat(token) <= bodyOffices[0].seats
              ? romanSeat(token)
              : /^[A-Z]$/iu.test(token)
                ? token.toUpperCase().charCodeAt(0) - 64
                : Number(token);
        const subOrd =
          subPos === undefined
            ? null
            : /^[A-H]$/iu.test(subPos)
              ? subPos.toUpperCase().charCodeAt(0) - 64
              : Number(subPos);
        const withinDirectBounds =
          seatOrd !== null &&
          Number.isFinite(seatOrd) &&
          seatOrd >= 1 &&
          seatOrd <= bodyOffices[0].seats &&
          (subOrd === null ||
            (Number.isFinite(subOrd) && subOrd >= 1 && subOrd <= bodyOffices[0].seats));
        let withinOffsetBounds = false;
        if (
          !withinDirectBounds &&
          seatOrd !== null &&
          Number.isFinite(seatOrd) &&
          subOrd === null &&
          seatOrd > bodyOffices[0].seats
        ) {
          const ordSet = subdivisionSeatOrdsByDirUnit.get(
            `${row.directory}|${row.unit_kind ?? ''}|${row.unit_name.trim().toLowerCase()}`,
          );
          if (ordSet !== undefined && ordSet.size >= 2 && ordSet.size <= bodyOffices[0].seats) {
            let minOrd = Infinity;
            let maxOrd = -Infinity;
            for (const value of ordSet) {
              if (value < minOrd) minOrd = value;
              if (value > maxOrd) maxOrd = value;
            }
            if (minOrd > bodyOffices[0].seats && maxOrd - minOrd + 1 <= bodyOffices[0].seats) {
              withinOffsetBounds = true;
            }
          }
        }
        if (withinDirectBounds || withinOffsetBounds) {
          placement = { slug: bodyOffices[0].slug, seat: row.seat };
        }
      } else if (
        GRADUATED_NAMED_SEAT.test(trimmedSeat) &&
        !/\b(?:county|parish|borough)\b/iu.test(trimmedSeat)
      ) {
        placement = { slug: bodyOffices[0].slug, seat: row.seat };
      }
    }
    // Two single offices of one type on one unit (e.g. Chief of Police and City Marshal):
    // the printed title decides when it matches exactly one single-seat office.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      row.seat === null &&
      row.office_title !== null
    ) {
      const plain = (s: string): string =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim();
      const place = plain(unit?.name ?? '');
      const want = plain(row.office_title);
      const bare = place.replace(/ (?:city|town|village|borough|county|parish)$/u, '');
      const same = unitOffices.filter((o) => {
        const t = plain(o.title ?? '');
        return o.seats === 1 && (t === want || t === `${place} ${want}` || t === `${bare} ${want}`);
      });
      const only = same[0];
      if (same.length === 1 && only !== undefined) placement = { slug: only.slug, seat: null };
    }
    // A list that names a member for every ward of a council and leaves the ward empty for the
    // remainder (or prints At-Large in the title) places the remainder at large, never when any
    // ward is missing.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      row.seat === null &&
      row.office_title !== null &&
      !/president|mayor|chair/iu.test(row.office_title)
    ) {
      const whole = bodyOffices.filter((o) => o.label !== null && seatKey(o.label) === 'at-large');
      const wards = bodyOffices.filter((o) => o.label !== null && seatKey(o.label) !== 'at-large');
      const mates = matesOf.get(mateKey(row)) ?? [];
      const named = new Set(mates.flatMap((m) => (m.seat === null ? [] : [seatKey(m.seat)])));
      const [only, more] = whole;
      if (
        only !== undefined &&
        more === undefined &&
        wards.length > 0 &&
        (/\bat[- ]large\b/iu.test(row.office_title) ||
          (wards.every((o) => named.has(seatKey(o.label ?? ''))) &&
            mates.filter((m) => m.seat === null).length <= only.seats))
      ) {
        placement = { slug: only.slug, seat: null };
      }
    }
    // Named district seat (`Brookland District`) matches a single-seat office whose comma suffix
    // names that district (`Henrico County Supervisor, Brookland`).
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      row.seat !== null &&
      bodyOffices.length > 1
    ) {
      const plain = (s: string): string =>
        s
          .toLowerCase()
          .replace(/[^a-z0-9]+/gu, ' ')
          .trim();
      const want = plain(row.seat).replace(/ (?:magisterial |election )?district$/u, '');
      const [only, more] = bodyOffices.filter(
        (o) =>
          o.title !== undefined &&
          o.title.includes(',') &&
          plain(o.title.slice(o.title.lastIndexOf(',') + 1)) === want,
      );
      if (only !== undefined && more === undefined && only.seats === 1 && want !== '') {
        placement = { slug: only.slug, seat: row.seat };
      }
    }
    // Illinois wards with two staggered single-seat offices (-a in 2025/2029, -b in 2027/2031):
    // term end picks the matching half; when no year is printed, hold the name rather than guess.
    if (
      'listed' in placement &&
      placement.listed === 'seat_unknown' &&
      role === 'member' &&
      effectiveSeat !== null &&
      unit?.state === 'IL' &&
      seatKey(effectiveSeat) !== null
    ) {
      const printed = row.term_end ?? /\bNext election (\d{4})/u.exec(row.quote)?.[1] ?? '';
      const yearMatch = /^(\d{4})/u.exec(printed.trim());
      const half =
        yearMatch?.[1] !== undefined
          ? ({ 1: '-a', 3: '-b' } as Readonly<Record<number, string>>)[Number(yearMatch[1]) % 4]
          : undefined;
      const pair = bodyOffices.filter(
        (o) => o.seats === 1 && o.label !== null && seatKey(o.label) === seatKey(effectiveSeat),
      );
      const [hit, more] = pair.filter((o) => half !== undefined && ilHalf.get(o.slug) === half);
      if (pair.length === 2 && hit !== undefined && more === undefined) {
        placement = { slug: hit.slug, seat: row.seat };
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
      if (termOver) {
        noteDrop(row, 'not_current');
        continue;
      }
      noteDrop(row, placement.listed);
      if (
        placement.listed === 'seat_unknown' &&
        kind === 'party' &&
        unitOffices.some((o) => o.officeTypeId === 'party-precinct-committee')
      ) {
        bump('precinct_label_failed');
        telemetry.noteFailedPrecinctLabel(row.directory);
      }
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
      unitOffices.some(
        (o) =>
          o.officeTypeId === 'party-precinct-committee' &&
          input.records?.get(o.slug)?.district_key?.startsWith('tiger:vtd:16083') === true,
      ) &&
      twinFallsOffice(input.refs, districtKey) !== placement.slug
    ) {
      noteDrop(row, 'directory_out_of_scope');
      continue;
    }
    const [placedSlug, listedName] = [placement.slug, row.name];
    const dropTermOver = (reason = TERM_OVER): void => {
      noteDrop(row, 'not_current');
      listed.push({
        source: 'directory',
        unit_key: unitKey,
        office_key: placedSlug,
        name: listedName,
        seat_label: row.seat,
        reason,
        source_url: row.source_url,
      });
    };
    if (termOver) {
      dropTermOver();
      continue;
    }
    if (row.directory === KY_KACO_OFFICIALS.key || row.directory === KY_DOR_PVA.key) {
      const placedOffice = unitOffices.find((o) => o.slug === placement.slug);
      const isCountyCommissionPlaceholder =
        row.directory === KY_KACO_OFFICIALS.key &&
        placedOffice?.officeTypeId === 'county-commission' &&
        isUnsizedBody(input.records?.get(placement.slug));
      const fallbackOfficeSlugs = isCountyCommissionPlaceholder
        ? unitOffices
            .filter((o) => o.officeTypeId === 'county-commission' && o.slug !== placement.slug)
            .map((o) => o.slug)
        : undefined;
      if (kyKacoNamesReplacedOfficer(row.unit_name, row.office_title, row.name, input.today)) {
        dropTermOver(REPLACED);
        continue;
      }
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
        dropTermOver();
        continue;
      }
    }
    if (
      (unit?.state === 'NY' &&
        isNyDec31RolloverBlocked({
          state: unit.state,
          officeTitle: row.office_title,
          officeTypeId: unitOffices.find((o) => o.slug === placement.slug)?.officeTypeId ?? null,
          readOn: row.read_on,
          today: input.today,
          termEnd: row.term_end,
          hasCertifiedElectionResult: row.directory === 'ny-fire-district-winners-2026',
        })) ||
      (unit?.state === 'WI' &&
        row.directory === MUNIBIT_DIRECTORY_KEY &&
        isWiApr20RolloverBlocked({
          state: unit.state,
          readOn: row.read_on,
          today: input.today,
          termEnd: row.term_end,
        }))
    ) {
      dropTermOver();
      continue;
    }
    if (
      (row.directory === ME_MCCA_COUNTY_OFFICIALS.key ||
        row.directory === ME_MPA_DISTRICT_ATTORNEYS.key) &&
      !meCountyDirectoryRowAcceptedAfterTurnover({
        today: input.today,
        asOf: row.as_of ?? null,
        officeSlug: placement.slug,
        holder: {
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
        },
        certifiedNov2026Winners: input.meCertifiedNov2026Winners,
      })
    ) {
      dropTermOver();
      continue;
    }
    if (
      rowTermHold.status === 'held' &&
      rowTermHold.extendedByLiveList === true &&
      hasCertifiedSuccessorForTermEnd(
        input.winnerSeats?.get(placement.slug),
        rowTermHold.termEndedOn,
        input.today,
      )
    ) {
      dropTermOver();
      continue;
    }
    bump('placed');
    if (placedViaCanonicalRow) bump('canonical_row_placed');
    telemetry.notePlaced(row.directory, placedViaCanonicalRow);
    const holdingCheckedAt = manual
      ? (row.saved_at ?? checkedAt)
      : row.directory === AR_ADE_SCHOOL_BOARDS.key &&
          row.as_of !== undefined &&
          row.as_of < checkedAt.slice(0, 10)
        ? `${row.as_of}T00:00:00.000Z`
        : checkedAt;
    const proof = medium(row.source_url, row.quote, holdingCheckedAt);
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
    const termEnd = verifiedTerm?.termEnd ?? fullDate(effectiveTermEnd);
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
      PA_COUNTY_COMMITTEES_SOURCES.some((s) => s.key === row.directory) ||
      OH_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
      WV_SOS_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
      COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      EV_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      STATE_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
      NJ_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      NJ_BERGEN_BALLOT_SOURCES.some((s) => s.key === row.directory) ||
      NJ_SALEM_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      IL_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      CA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
      CA_COUNTY_CENTRAL_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
      CA_CIVERA_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      KS_IKELAB_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      KS_LVT_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      KS_RESULTS_BATCH24_SOURCES.some((s) => s.key === row.directory) ||
      KS_PARTY_ROSTER_SOURCES.some((s) => s.key === row.directory) ||
      MO_ST_CHARLES_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      MT_SILVER_BOW_PARTY_SOURCES.some((s) => s.key === row.directory) ||
      AZ_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      CA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      IL_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      MI_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      OH_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      PA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
      MD_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
      MD_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
      row.directory === TX_SOS_PRECINCT_CHAIRS.key ||
      row.directory === TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key ||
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
      paPrecinctBoards?.has(row) ||
      sussex?.has(row) ||
      allegheny?.has(row) ||
      orPcp?.has(row) ||
      (unit?.kind === 'party' &&
        row.roster_party !== undefined &&
        unit.source_key.endsWith(`:${row.roster_party}`))
        ? row.roster_party
        : null;
    const freshCarriedParty =
      carried &&
      original !== undefined &&
      Date.parse(input.today) - Date.parse(row.read_on) <= ROSTER_KEEP_DAYS * 86_400_000;
    const partyStatusOk = status === 'ok' || status === 'ok_partly_refused' || freshCarriedParty;
    const officeRecord = input.records?.get(placement.slug);
    // The Louisiana register states a separate affiliation on the holder's row.
    const parishParty = louisiana?.get(row)?.party ?? carrollParty?.get(row)?.party;
    if ((status === 'ok' || freshCarriedParty) && parishParty && officeRecord?.partisan !== false)
      rosterParty = parishParty;
    const countyParty = singleCounty?.get(row)?.party;
    if ((status === 'ok' || freshCarriedParty) && countyParty && officeRecord?.partisan !== false)
      rosterParty = countyParty;
    if (
      unit?.kind !== 'party' &&
      row.directory !== MD_MANUAL.key &&
      row.directory !== PA_DCED_OFFICIALS.key &&
      isPublicPartyReader(row.directory) &&
      partyStatusOk &&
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
          if (partyStatusOk)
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
    const rawResolvedTargets: readonly { readonly slug: string; readonly seat: string | null }[] =
      !countySeat && !fallbackExactMatched && canonicalRowTargets !== null
        ? canonicalRowTargets
        : [placement];
    const cityFilteredTargets = isCityClerkOrTreasurerTitle(row.office_title, kind)
      ? rawResolvedTargets.filter((target) => {
          const officeTitle =
            input.records?.get(target.slug)?.title ??
            unitOffices.find((o) => o.slug === target.slug)?.title ??
            '';
          return /\b(?:clerk|treasurer)\b/iu.test(officeTitle);
        })
      : rawResolvedTargets;
    if (cityFilteredTargets.length === 0) {
      noteDrop(row, 'no_office');
      listed.push({
        source: 'directory',
        unit_key: unitKey,
        office_key: null,
        name: row.name,
        seat_label: row.seat,
        reason: 'no_office',
        source_url: row.source_url,
      });
      continue;
    }
    const targetState = unit?.state ?? input.units[0]?.state ?? '';
    const resolvedTargets = cityFilteredTargets.filter(
      (target) =>
        !isOldEditionPostVoteTarget(
          row,
          target.slug,
          input.today,
          targetState,
          kind as DirectoryUnitKind,
          input.certifiedWinners,
        ),
    );
    if (resolvedTargets.length === 0) {
      noteDrop(row, 'not_current');
      continue;
    }
    const sharedPersonOfficeKey = resolvedTargets.length > 1 ? resolvedTargets[0]?.slug : undefined;
    for (const target of resolvedTargets) {
      placedOffices.add(target.slug);
      holdings.push({
        kind: 'directory',
        directory: row.directory,
        ...(/\bco-?chair(?:man|woman|person)?\b/iu.test(row.office_title ?? '')
          ? { coChair: true as const }
          : {}),
        ...(carried || keptTown ? { carried: true as const } : {}),
        officeKey: target.slug,
        name: row.name,
        first: row.first,
        middle: row.middle,
        last: row.last,
        suffix: row.suffix,
        ...(rosterParty ? { rosterParty } : {}),
        seatLabel: nyc || anc || precinctCounty ? row.seat : (target.seat ?? row.seat),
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
            : row.directory === IL_COOK_CLERK_OFFICIALS.key
              ? {
                  ...proof,
                  confidence: 'low',
                  rule_citation:
                    row.unit_kind === 'township'
                      ? row.office_title === 'Assessor'
                        ? '35 ILCS 200/2-45(a); 60 ILCS 1/50-15(c)'
                        : '60 ILCS 1/50-15(b)'
                      : row.unit_kind === 'school_district'
                        ? '105 ILCS 5/10-16'
                        : row.unit_kind === 'special_district'
                          ? '75 ILCS 16/30-10; 70 ILCS 1205/2-12; 70 ILCS 705/4a'
                          : '65 ILCS 5/3.1-10-15',
                }
              : proof,
        ...(heldTermEndedOn === null
          ? {}
          : {
              termEndedProof: verifiedTerm
                ? medium(verifiedTerm.sourceUrl, verifiedTerm.quote, checkedAt)
                : proof,
            }),
        website: row.person_website ?? null,
        ...(row.role ? { role: row.role } : {}),
        ...(row.office_title ? { officeTitle: row.office_title } : {}),
        ...(placedAsMayorFallback ? { placedAsMayorFallback: true as const } : {}),
        ...(sharedPersonOfficeKey !== undefined ? { sharedPersonOfficeKey } : {}),
        // A list dated on the day of its reading or 1 day before (US date vs 03:17 UTC read)
        // states no independent publication date of its own.
        ...(row.as_of !== undefined && !isDynamicPrintedDate(row.as_of, row.read_on)
          ? { listedOn: row.as_of }
          : {}),
        ...(row.first_seen_on === undefined ? {} : { firstSeenOn: row.first_seen_on }),
      });
    }
  }
  // Hold any county local directory book in which one sized office receives more unique names
  // than twice its seats (catches run-on desk/staff tables before any row from that book lands).
  const officeBySlug = new Map(input.offices.map((office) => [office.slug, office] as const));
  const countyBookOfficeNames = new Map<string, Set<string>>();
  for (const holding of holdings) {
    if (
      holding.kind !== 'directory' ||
      holding.directory === undefined ||
      !COUNTY_LOCAL_DIRECTORY_KEYS.has(holding.directory)
    ) {
      continue;
    }
    const bucketKey = `${holding.directory}\u0000${holding.officeKey}`;
    let names = countyBookOfficeNames.get(bucketKey);
    if (names === undefined) {
      names = new Set<string>();
      countyBookOfficeNames.set(bucketKey, names);
    }
    names.add(holding.name.trim().toLowerCase());
  }
  const overSeatHeldBooks = new Set<string>();
  for (const [bucketKey, names] of countyBookOfficeNames) {
    const sep = bucketKey.indexOf('\u0000');
    const directory = bucketKey.slice(0, sep);
    const officeSlug = bucketKey.slice(sep + 1);
    const office = officeBySlug.get(officeSlug);
    if (office === undefined) continue;
    const record = input.records?.get(officeSlug);
    if (record !== undefined && (record.placeholder || record.seat_count_known === false)) {
      continue;
    }
    if (names.size > office.seats * 2) {
      overSeatHeldBooks.add(directory);
    }
  }
  const holdingsAfterBookHold =
    overSeatHeldBooks.size === 0
      ? holdings
      : holdings.filter((holding) => {
          if (
            holding.kind === 'directory' &&
            holding.directory !== undefined &&
            overSeatHeldBooks.has(holding.directory)
          ) {
            return false;
          }
          return true;
        });
  if (overSeatHeldBooks.size > 0) {
    for (let i = 0; i < overSeatHeldBooks.size; i += 1) {
      bump('directory_over_seat_book_held');
    }
  }

  // A known single-seat office with two or more conflicting names from the same directory shows
  // none (holds) until one is proved. Unsized placeholder governing bodies and party co-chairs keep
  // their multi-member behavior.
  const singleSeatBuckets = new Map<
    string,
    { readonly people: Set<string>; readonly indices: number[] }
  >();
  for (let i = 0; i < holdingsAfterBookHold.length; i += 1) {
    const h = holdingsAfterBookHold[i];
    if (h === undefined || h.directory === undefined || h.coChair === true) continue;
    const office = officeBySlug.get(h.officeKey);
    if (
      office === undefined ||
      office.seats !== 1 ||
      office.officeTypeId === 'party-committee' ||
      office.officeTypeId === 'party-precinct-committee'
    ) {
      continue;
    }
    const rec = input.records?.get(h.officeKey);
    const officeUnitName = unitByKey.get(office.jurisdictionKey)?.name;
    if (
      isUnsizedBody(rec) &&
      (PLACEHOLDER_BODY_OFFICE_TYPES.has(office.officeTypeId) ||
        unsizedMultiSeatOfficerLimit(
          office.officeTypeId,
          rec?.title ?? office.title ?? '',
          officeUnitName,
        ) !== null)
    ) {
      continue;
    }
    const baseKey = holderNameKey(h.first, h.last, h.name) ?? h.name.trim().toLowerCase();
    const personKey = h.suffix ? `${baseKey}|${h.suffix}` : baseKey;
    const bucketKey = `${h.officeKey}|${h.directory}`;
    const bucket = singleSeatBuckets.get(bucketKey) ?? {
      people: new Set<string>(),
      indices: [],
    };
    bucket.people.add(personKey);
    bucket.indices.push(i);
    singleSeatBuckets.set(bucketKey, bucket);
  }
  const heldSingleSeatIndices = new Set<number>();
  for (const bucket of singleSeatBuckets.values()) {
    if (bucket.people.size < 2) continue;
    for (const idx of bucket.indices) {
      heldSingleSeatIndices.add(idx);
      const h = holdingsAfterBookHold[idx];
      if (h !== undefined) {
        bump('directory_single_seat_conflict_held');
        listed.push({
          source: 'directory',
          unit_key: null,
          office_key: h.officeKey,
          name: h.name,
          seat_label: h.seatLabel,
          reason: 'over_seats',
          source_url: h.proof.source_url ?? '',
        });
      }
    }
  }
  const finalHoldings =
    heldSingleSeatIndices.size === 0
      ? holdingsAfterBookHold
      : holdingsAfterBookHold.filter((_, idx) => !heldSingleSeatIndices.has(idx));

  // Statutory legal-size inference from one full official list: when an unsized governing-body
  // office has template `legal_sizes` with a gap of at least two (e.g. `[5, 7]` for Arkansas
  // school boards under Ark. Code § 6-13-608), and one official roster list (never a candidate
  // filer list or fallback-only notice) names exactly an allowed number of distinct voting members
  // (excluding superintendents, students, clerks, and staff), emit a verified `body_size` fact.
  // Any count not in `legal_sizes` (such as an even number with a missing member, e.g. 4 or 6) or
  // any conflict across official lists is held without writing a size.
  if (input.refs !== undefined && input.refs.length > 0 && finalHoldings.length > 0) {
    const NON_ROSTER_SIZE_DIRECTORY_RE =
      /\b(?:filer|filers|filing|filings|candidate|candidates|ballot|notice|notices|unopposed|orestar|ethics|pdc|committee|party|precinct)\b/iu;
    const NON_VOTING_BOARD_STAFF_RE =
      /\b(?:superintendent|asst\.?\s+superintendent|assistant\s+superintendent|student\s+(?:member|rep(?:resentative)?|trustee|liaison)|(?:district|board|town|city|village|county|municipal|deputy|assistant)\s+clerk|^clerk(?:\s*[-/]\s*treasurer)?$|recording\s+secretary|business\s+manager|attorney|solicitor|counsel|ex[-\s]?officio|non[-\s]?voting)\b/iu;

    const refBySlug = new Map(input.refs.map((ref) => [ref.slug, ref]));
    const listsByOffice = new Map<
      string,
      Map<
        string,
        {
          readonly directory: string;
          readonly sourceUrl: string;
          readonly checkedAt: string;
          readonly members: Set<string>;
        }
      >
    >();

    for (const holding of finalHoldings) {
      if (holding.kind !== 'directory' || holding.directory === undefined) continue;
      if (FALLBACK_ONLY_DIRECTORIES.has(holding.directory)) continue;
      if (NON_ROSTER_SIZE_DIRECTORY_RE.test(holding.directory)) continue;
      const ref = refBySlug.get(holding.officeKey);
      if (ref === undefined || !hasLegalSizeGapOfTwo(ref.legal_sizes)) continue;
      const rec = input.records?.get(holding.officeKey);
      const unsized =
        rec?.placeholder === true ||
        rec?.seat_count_known === false ||
        ref.seat_count_known === false ||
        ref.body_size === null;
      if (!unsized) continue;
      if (
        (holding.officeTitle !== undefined &&
          holding.officeTitle !== null &&
          NON_VOTING_BOARD_STAFF_RE.test(holding.officeTitle)) ||
        (holding.role !== undefined &&
          holding.role !== null &&
          NON_VOTING_BOARD_STAFF_RE.test(holding.role))
      ) {
        continue;
      }

      const personId = nameKey(holding.first, holding.last) ?? holding.name.trim().toLowerCase();
      if (personId === '') continue;

      const sourceUrl = holding.proof.source_url;
      if (sourceUrl === null) continue;
      let byList = listsByOffice.get(holding.officeKey);
      if (byList === undefined) {
        byList = new Map();
        listsByOffice.set(holding.officeKey, byList);
      }
      const listKey = `${holding.directory}|${sourceUrl}`;
      let bucket = byList.get(listKey);
      if (bucket === undefined) {
        bucket = {
          directory: holding.directory,
          sourceUrl,
          checkedAt: holding.proof.checked_at,
          members: new Set(),
        };
        byList.set(listKey, bucket);
      }
      bucket.members.add(personId);
    }

    for (const [officeSlug, byList] of listsByOffice) {
      const ref = refBySlug.get(officeSlug);
      const legalSizes = ref?.legal_sizes;
      if (ref === undefined || legalSizes === undefined || !hasLegalSizeGapOfTwo(legalSizes)) {
        continue;
      }

      const distinctCounts = new Set<number>();
      let chosen: {
        readonly count: number;
        readonly sourceUrl: string;
        readonly checkedAt: string;
      } | null = null;
      let anyIllegal = false;

      for (const bucket of byList.values()) {
        const count = bucket.members.size;
        if (count <= 0) continue;
        distinctCounts.add(count);
        if (!legalSizes.includes(count)) {
          anyIllegal = true;
          continue;
        }
        if (chosen === null) {
          chosen = { count, sourceUrl: bucket.sourceUrl, checkedAt: bucket.checkedAt };
        }
      }

      if (anyIllegal || distinctCounts.size !== 1 || chosen === null) {
        bump('legal_size_held');
        continue;
      }

      const allowedList = [...legalSizes].sort((a, b) => a - b).join(', ');
      const quote = `Official board roster lists ${String(chosen.count)} members (statutory legal sizes: ${allowedList}).`;
      const parsedFact = FactSchema.safeParse({
        table: 'offices',
        key: officeSlug,
        field: 'body_size',
        value: chosen.count,
        evidence: {
          kind: 'page',
          value: chosen.count,
          source_url: chosen.sourceUrl,
          quote,
          rule_citation: LEGAL_SIZES_ROSTER_CITATION,
          checked_at: chosen.checkedAt,
        },
        origin: 's09-local',
      });
      if (parsedFact.success) {
        facts.push(parsedFact.data);
        bump('legal_size_inferred');
      }
    }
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
    holdings: finalHoldings,
    vacancies,
    facts,
    meetingRules,
    attempts,
    zeroYields,
    listed,
    candidates,
    counts,
    telemetry: telemetry.snapshot(),
    ...(retainedDrops.length > 0 ? { retainedDrops } : {}),
  };
}

/**
 * Expands a partial edition date (`YYYY` -> `YYYY-01-01`, `YYYY-MM` -> `YYYY-MM-01`) into a full
 * ISO date so `as_of` stays populated and conservative (never omitted as "read today").
 */
function normalizeDirectoryAsOf(row: DirectoryRow): string | undefined {
  if (row.asOf === null) return undefined;
  const trimmed = row.asOf.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/.test(trimmed)) return `${trimmed}-01-01`;
  return trimmed;
}

/** A directory row as the stored read keeps it: only the fields matching reads. */
export function directoryHolderOf(row: DirectoryRow): DirectoryHolder | null {
  if (row.holder !== null && isNonPersonDirectoryPhrase(row.holder.full)) {
    return null;
  }
  const party =
    row.directory === NYC_COUNCIL.key ||
    idRegister(row.directory) ||
    waElectedSource(row.directory) ||
    isWaPartyBatch2(row.directory) ||
    row.directory === PHILADELPHIA_COMMITTEE.key ||
    isPaPrecinctBoardSource(row.directory) ||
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
    PA_COUNTY_COMMITTEES_SOURCES.some((s) => s.key === row.directory) ||
    OH_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH21_SOURCES.some((s) => s.key === row.directory) ||
    WV_SOS_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
    COUNTY_PRIMARY_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    EV_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    STATE_PARTY_BATCH23_SOURCES.some((s) => s.key === row.directory) ||
    NJ_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    NJ_BERGEN_BALLOT_SOURCES.some((s) => s.key === row.directory) ||
    NJ_SALEM_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    IL_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    CA_PARTY_BATCH17_SOURCES.some((s) => s.key === row.directory) ||
    CA_COUNTY_CENTRAL_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
    CA_CIVERA_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    KS_IKELAB_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    KS_LVT_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    KS_RESULTS_BATCH24_SOURCES.some((s) => s.key === row.directory) ||
    KS_PARTY_ROSTER_SOURCES.some((s) => s.key === row.directory) ||
    MO_ST_CHARLES_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    MT_SILVER_BOW_PARTY_SOURCES.some((s) => s.key === row.directory) ||
    AZ_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    CA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    IL_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    MI_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    OH_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    PA_PARTY_BATCH14_SOURCES.some((s) => s.key === row.directory) ||
    MD_PARTY_BATCH1_SOURCES.some((s) => s.key === row.directory) ||
    MD_PARTY_BATCH2_SOURCES.some((s) => s.key === row.directory) ||
    row.directory === TX_SOS_PRECINCT_CHAIRS.key ||
    row.directory === TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key ||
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
    row.directory === CT_TOWN_COMMITTEE_CERTIFICATES.key ||
    MA_WARD_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
    NJ_SOMERSET_BOARD_SOURCES.some((s) => s.key === row.directory) ||
    PA_STATE_COMMITTEE_SOURCES.some((s) => s.key === row.directory) ||
    oregonCommittee(row.directory) ||
    (row.unit.kind === null &&
      ((row.party === 'democratic' &&
        /\bdemocratic\s+(?:party|(?:central|executive|county|town|ward|city|municipal)\s+committee|committee)$/iu.test(
          row.unit.name,
        )) ||
        (row.party === 'republican' &&
          /\brepublican\s+(?:party|(?:central|executive|county|town|ward|city|municipal)\s+committee|committee)$/iu.test(
            row.unit.name,
          )) ||
        (row.party === 'libertarian' &&
          /\blibertarian\s+(?:party|(?:central|executive|county)\s+committee|committee)$/iu.test(
            row.unit.name,
          )) ||
        (row.party === 'green' &&
          /\bgreen\s+(?:party|(?:central|executive|county)\s+committee|committee)$/iu.test(
            row.unit.name,
          ))))
      ? row.party
      : (singleCountyParty(row) ?? officialPartyLabel(row));
  const parsed = DirectoryHolderSchema.safeParse({
    ...(party !== null ? { roster_party: party } : {}),
    directory: row.directory,
    ...(row.unit.key ? { unit_key: row.unit.key } : {}),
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
    ...(row.electionMonth !== null ? { election_month: row.electionMonth } : {}),
    ...(row.electionYears.length > 0 ? { election_years: [...row.electionYears] } : {}),
    ...(row.seatsByYear !== null ? { seats_by_year: { ...row.seatsByYear } } : {}),
    body_size: row.bodySize,
    meeting_schedule: row.meetingSchedule,
    unit_site: row.unitSite,
    body_page: row.bodyPage,
    ...(row.personWebsite ? { person_website: row.personWebsite } : {}),
    ...(row.partial === true ? { partial: true } : {}),
    ...(row.requiresSecondProof === true ? { requires_second_proof: true } : {}),
    ...(row.vacant === true ? { vacant: true } : {}),
    source_url: row.sourceUrl,
    quote: row.quote,
    read_on: row.readOn,
    ...(row.savedAt === undefined ? {} : { saved_at: row.savedAt }),
    ...((row.holder !== null || row.vacant === true) && row.asOf !== null
      ? { as_of: normalizeDirectoryAsOf(row) }
      : {}),
    ...(row.vacant === true && row.holder === null ? { vacant: true as const } : {}),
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
export function districtHoldings(
  links: readonly SdLink[],
  checkedAt: string,
  today: string = checkedAt.slice(0, 10),
): RosterHolding[] {
  const holdings: RosterHolding[] = [];
  for (const link of links) {
    const holder = link.holder;
    if (link.officeSlug.startsWith('ca-')) {
      const guard = evaluateCaliforniaTermGuard({
        category: 'special_district',
        today,
        termStart: holder.term_start,
        termEnd: holder.term_end,
        readOn: checkedAt.slice(0, 10),
      });
      if (!guard.allow) continue;
    }
    const proof = sdHolderProof(holder, checkedAt);
    const since = fullDate(holder.term_start);
    const termEnd =
      holder.state === 'TX' ? resolveTxDistrictTermEnd(holder.term_end) : fullDate(holder.term_end);
    holdings.push({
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
      ...(holder.as_of !== undefined && holder.as_of <= holder.read_on
        ? { listedOn: holder.as_of }
        : {}),
    });
  }
  return holdings;
}

export type KnownUnitMayor = {
  readonly nameKey: string;
  /** `YYYY-MM-DD`: the day the unit's own mayor office was read. */
  readonly readOn: string;
};

export type RosterPageHoldingsOptions = {
  readonly slugRegistry?: SlugRegistry | undefined;
  readonly slugIndex?: SlugIdentityIndex | undefined;
  readonly winnerSeats?: WinnerSeatIndex | undefined;
  readonly officeTitles?: ReadonlyMap<string, string> | undefined;
  /** Known holders of a unit's own elected mayor office, keyed by unit `source_key`. */
  readonly knownMayors?: ReadonlyMap<string, KnownUnitMayor> | undefined;
};

const PAGE_MAYOR_TITLE_BEFORE_NAME_RE =
  /(?:^|[\s|,;•·—–(/-])(?:(?:the\s+)?honorable\s+)?(?:mayor|village\s+president|borough\s+president|burgess)$/iu;
const PAGE_MAYOR_DISQUALIFYING_PREFIX_RE =
  /\b(?:former|past|ex-?|retired|emerit(?:us|a)|vice|deputy|assistant|asst\.?|acting|interim|elect|council|board|by|to|of|with|and)\s+(?:the\s+)?(?:mayor|village\s+president|borough\s+president|burgess)$/iu;
const PAGE_MAYOR_DISQUALIFYING_AFTER_RE =
  /\b(?:former|past|ex-?|retired|emerit(?:us|a)|elect|pro[-\s]?tem(?:pore)?|acting|interim|assistant|asst\.?)\b|\b(?:19|20)\d{2}\b/iu;
const PAGE_ROW_SEAT_NUMBER_RE =
  /\b(?:place|seat|post|position|pos\.?|ward|district|dist\.?|zone|division|precinct)\s*(?:no\.?\s*|#\s*)?(?:\d+|[a-z])\b/iu;
const PAGE_NON_MEMBER_ROLE_RE =
  /(?:^|[\s|,;•·—–(/-])(?:(?:city|town|village|borough|municipal|deputy|assistant|asst\.?)\s+)?(?:clerk|manager|administrator|attorney|solicitor|finance\s+director|chief\s+of\s+police|police\s+chief|fire\s+chief)\b/iu;

function escapeRegexLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function pageRowHasSeatNumber(row: HolderRow): boolean {
  if (
    row.seat_label !== undefined &&
    row.seat_label.trim() !== '' &&
    !/^at[-\s]+large$/iu.test(row.seat_label.trim())
  ) {
    return true;
  }
  return PAGE_ROW_SEAT_NUMBER_RE.test(row.quote);
}

/**
 * True when a roster-page row's own quote places a qualifying chief-executive title (`Mayor`,
 * `Village President`, `Borough President`, or `Burgess`) immediately in front of the person's own
 * name, with no disqualifying qualifier (`former`, `deputy`, `vice`, `pro tem`, `assistant`,
 * `elect`, `council`), no seat number, and no year behind the name.
 */
function pageRowHasMayorTitleBeforeOwnName(row: HolderRow): boolean {
  if (pageRowHasSeatNumber(row)) return false;
  const cleanedName = row.name.trim().replace(/\s+/gu, ' ');
  if (cleanedName === '') return false;
  const quote = row.quote.replace(/\s+/gu, ' ').trim();
  if (quote === '') return false;
  const namePattern = new RegExp(
    `(?<![A-Za-z])${escapeRegexLiteral(cleanedName)}(?![A-Za-z])`,
    'iu',
  );
  const match = namePattern.exec(quote);
  if (match === null) return false;
  const before = quote
    .slice(0, match.index)
    .replace(/[\s:,\-–—]+$/u, '')
    .trim();
  const afterRaw = quote.slice(match.index + match[0].length);
  // Inspect the tail of this person's own segment (stopping before a sibling record separator).
  const afterSegment = (afterRaw.split(/[|;\n•·]/u)[0] ?? '').trim();
  if (before === '') return false;
  if (!PAGE_MAYOR_TITLE_BEFORE_NAME_RE.test(before)) return false;
  if (PAGE_MAYOR_DISQUALIFYING_PREFIX_RE.test(before)) return false;
  if (PAGE_MAYOR_DISQUALIFYING_AFTER_RE.test(afterSegment)) return false;
  return true;
}

/** True when a council page row labels a non-member staff/officer role (such as Clerk or Manager). */
function pageRowLooksLikeNonMemberRole(row: HolderRow): boolean {
  const cleanedName = row.name.trim().replace(/\s+/gu, ' ');
  const quote = row.quote.replace(/\s+/gu, ' ').trim();
  if (quote === '') return false;
  const withoutOwnName =
    cleanedName === ''
      ? quote
      : quote.replace(
          new RegExp(`(?<![A-Za-z])${escapeRegexLiteral(cleanedName)}(?![A-Za-z])`, 'giu'),
          ' ',
        );
  return PAGE_NON_MEMBER_ROLE_RE.test(withoutOwnName);
}

/**
 * The holdings of stage 6's roster pages for the state's local offices (B3, B4): the page's seat
 * and term end where it states them. Scanned rows, offices of a dataset and rosters longer than the
 * office's seats give none, as in stage 9. When a stored row references a retired office key, the
 * office slug registry maps it to the current office of that exact body (using the printed seat
 * label or the unique certified seat the person won).
 */
export function rosterPageHoldings(
  rows: readonly HolderRow[],
  refs: ReadonlyMap<string, OfficeRefRow>,
  placeholderBodies?: ReadonlySet<string>,
  options?: RosterPageHoldingsOptions,
): {
  readonly holdings: readonly RosterHolding[];
  readonly listed: readonly ListedHolderRow[];
  readonly overfullHolds: readonly OverfullRosterHold[];
  readonly capacity: readonly CapacityCheck[];
  readonly zeroYields: readonly RosterZeroYield[];
  readonly counts: Record<string, number>;
} {
  const capacity: CapacityCheck[] = [];
  const listed: ListedHolderRow[] = [];
  const overfullHolds: OverfullRosterHold[] = [];
  const counts: Record<string, number> = {
    roster_page_ambiguous: 0,
    roster_page_skipped: 0,
    roster_page_skipped_office_gone: 0,
    roster_page_skipped_other_origin: 0,
    roster_page_skipped_scan: 0,
    roster_page_remapped: 0,
    roster_page_remapped_winner_ward: 0,
  };
  const slugIndex =
    options?.slugIndex ??
    (options?.slugRegistry !== undefined && options.slugRegistry.size > 0
      ? buildSlugIdentityIndex(options.slugRegistry)
      : undefined);
  const refsByUnit = new Map<string, OfficeRefRow[]>();
  const mayorRefsByUnit = new Map<string, OfficeRefRow[]>();
  for (const ref of refs.values()) {
    if (ref.origin !== 's04-expand' || ref.jurisdiction_kind === 'state') continue;
    if (slugIndex !== undefined && slugIndex.size > 0) {
      const list = refsByUnit.get(ref.jurisdiction_key) ?? [];
      list.push(ref);
      refsByUnit.set(ref.jurisdiction_key, list);
    }
    if (ref.office_type_id === 'mayor') {
      const list = mayorRefsByUnit.get(ref.jurisdiction_key) ?? [];
      list.push(ref);
      mayorRefsByUnit.set(ref.jurisdiction_key, list);
    }
  }
  const byOffice = new Map<string, Map<string, HolderRow>>();
  const rowsByPage = new Map<string, Map<string, Map<string, HolderRow>>>();
  const remappedSlotKeys = new Set<string>();
  const attemptedByOffice = new Map<string, { checked: string; urls: Set<string> }>();
  type AcceptedPageRow = {
    readonly effectiveOfficeKey: string;
    readonly remapped: boolean;
    readonly resolvedRow: HolderRow;
    readonly baseKey: string;
    readonly suffix: string | null;
  };
  const acceptedRows: AcceptedPageRow[] = [];
  for (const row of [...rows].sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) || byteOrder(a.name, b.name) || byteOrder(a.url, b.url),
  )) {
    let ref = refs.get(row.office_key);
    let effectiveOfficeKey = row.office_key;
    let effectiveSeatLabel: string | null = row.seat_label ?? null;
    let remapped = false;
    if (ref === undefined) {
      if (row.evidence_kind === 'scanned' || looksPersonal(row.name)) {
        counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
        counts['roster_page_skipped_scan'] = (counts['roster_page_skipped_scan'] ?? 0) + 1;
        continue;
      }
      const mapped =
        slugIndex !== undefined && slugIndex.size > 0
          ? remapLostOfficeRow({
              row,
              slugIndex,
              refs,
              refsByUnit,
              officeTitles: options?.officeTitles,
              winnerSeats: options?.winnerSeats,
            })
          : null;
      if (mapped === null) {
        counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
        counts['roster_page_skipped_office_gone'] =
          (counts['roster_page_skipped_office_gone'] ?? 0) + 1;
        continue;
      }
      ref = mapped.ref;
      effectiveOfficeKey = mapped.ref.slug;
      effectiveSeatLabel = mapped.seatLabel;
      remapped = true;
      counts['roster_page_remapped'] = (counts['roster_page_remapped'] ?? 0) + 1;
      if (mapped.viaWinnerWard) {
        counts['roster_page_remapped_winner_ward'] =
          (counts['roster_page_remapped_winner_ward'] ?? 0) + 1;
      }
    } else if (ref.origin !== 's04-expand' || ref.jurisdiction_kind === 'state') {
      counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
      counts['roster_page_skipped_other_origin'] =
        (counts['roster_page_skipped_other_origin'] ?? 0) + 1;
      continue;
    }
    const existing = attemptedByOffice.get(effectiveOfficeKey);
    if (!existing) {
      attemptedByOffice.set(effectiveOfficeKey, {
        checked: row.checked_at,
        urls: new Set([row.url]),
      });
    } else {
      if (row.checked_at > existing.checked) existing.checked = row.checked_at;
      existing.urls.add(row.url);
    }
    if (row.evidence_kind === 'scanned' || looksPersonal(row.name)) {
      counts['roster_page_skipped'] = (counts['roster_page_skipped'] ?? 0) + 1;
      counts['roster_page_skipped_scan'] = (counts['roster_page_skipped_scan'] ?? 0) + 1;
      continue;
    }
    const baseKey = holderNameKey(null, null, row.name);
    if (baseKey === null) continue;
    const suffix = normalizedSuffixKey(
      parseName(row.name.trim().replace(/\s+/gu, ' '), 'auto').suffix,
    );
    const resolvedRow: HolderRow =
      effectiveSeatLabel !== null && row.seat_label === undefined
        ? { ...row, seat_label: effectiveSeatLabel }
        : row;
    acceptedRows.push({
      effectiveOfficeKey,
      remapped,
      resolvedRow,
      baseKey,
      suffix,
    });
  }
  // Keep father and son (distinct suffixes such as Jr./Sr.) separate when both appear on one page.
  const suffixesPerPageBase = new Map<string, Set<string | null>>();
  for (const item of acceptedRows) {
    const pageBaseKey = `${item.effectiveOfficeKey}\0${item.resolvedRow.url}\0${item.baseKey}`;
    const set = suffixesPerPageBase.get(pageBaseKey) ?? new Set<string | null>();
    set.add(item.suffix);
    suffixesPerPageBase.set(pageBaseKey, set);
  }
  const pageDisambiguatedSuffixes = new Map<string, Set<string>>();
  for (const [pageBaseKey, suffixes] of suffixesPerPageBase) {
    if (suffixes.size <= 1) continue;
    const [effectiveOfficeKey, , baseKey] = pageBaseKey.split('\0');
    const obKey = `${effectiveOfficeKey ?? ''}\0${baseKey ?? ''}`;
    const ordered = [...suffixes].sort((a, b) =>
      a === null ? -1 : b === null ? 1 : a.localeCompare(b),
    );
    const extra = pageDisambiguatedSuffixes.get(obKey) ?? new Set<string>();
    for (const suf of ordered.slice(1)) {
      if (suf !== null) extra.add(suf);
    }
    pageDisambiguatedSuffixes.set(obKey, extra);
  }
  for (const { effectiveOfficeKey, remapped, resolvedRow, baseKey, suffix } of acceptedRows) {
    const obKey = `${effectiveOfficeKey}\0${baseKey}`;
    const key =
      suffix !== null && pageDisambiguatedSuffixes.get(obKey)?.has(suffix) === true
        ? `${baseKey}|${suffix}`
        : baseKey;
    const slotKey = `${effectiveOfficeKey}\0${key}`;
    const names = byOffice.get(effectiveOfficeKey) ?? new Map<string, HolderRow>();
    const existingRow = names.get(key);
    const canReplace =
      existingRow === undefined ||
      (remappedSlotKeys.has(slotKey) && !remapped) ||
      (existingRow.model === ESCALATION_MODEL && resolvedRow.model !== ESCALATION_MODEL);
    if (canReplace) {
      names.set(key, resolvedRow);
      if (remapped) remappedSlotKeys.add(slotKey);
      else remappedSlotKeys.delete(slotKey);
    }
    byOffice.set(effectiveOfficeKey, names);
    const officePages =
      rowsByPage.get(effectiveOfficeKey) ?? new Map<string, Map<string, HolderRow>>();
    const pageRows = officePages.get(resolvedRow.url) ?? new Map<string, HolderRow>();
    const existingPageRow = pageRows.get(key);
    if (
      existingPageRow === undefined ||
      !remapped ||
      (existingPageRow.model === ESCALATION_MODEL && resolvedRow.model !== ESCALATION_MODEL)
    ) {
      pageRows.set(key, resolvedRow);
    }
    officePages.set(resolvedRow.url, pageRows);
    rowsByPage.set(effectiveOfficeKey, officePages);
  }
  // Index single-holder mayor rows by unit so council pages can exclude a confirmed mayor.
  const pageMayorsByUnit = new Map<string, KnownUnitMayor>();
  for (const [unitKey, mayorRefs] of mayorRefsByUnit) {
    const candidates: KnownUnitMayor[] = [];
    for (const mayorRef of mayorRefs) {
      const mayorNames = byOffice.get(mayorRef.slug);
      if (mayorNames === undefined || mayorNames.size !== 1) continue;
      const entry = [...mayorNames.entries()][0];
      if (entry === undefined) continue;
      const [mayorNameKey, mayorRow] = entry;
      candidates.push({ nameKey: mayorNameKey, readOn: mayorRow.checked_at.slice(0, 10) });
    }
    if (candidates.length === 1 && candidates[0] !== undefined) {
      pageMayorsByUnit.set(unitKey, candidates[0]);
    }
  }
  const holdings: RosterHolding[] = [];
  const placedOffices = new Set<string>();
  for (const [officeKey, names] of byOffice) {
    const ref = refs.get(officeKey);
    if (!ref) continue;
    let chosenRows: ReadonlyMap<string, HolderRow> = names;
    if (names.size > ref.seats) {
      const officePages = rowsByPage.get(officeKey);
      let excludedMayor: { readonly key: string; readonly row: HolderRow } | null = null;
      if (
        names.size === ref.seats + 1 &&
        ref.seats >= 2 &&
        ref.office_type_id === 'city-council' &&
        mayorRefsByUnit.has(ref.jurisdiction_key)
      ) {
        const knownMayor =
          pageMayorsByUnit.get(ref.jurisdiction_key) ??
          options?.knownMayors?.get(ref.jurisdiction_key);
        const matchingKeys: { readonly key: string; readonly row: HolderRow }[] = [];
        for (const [key, row] of names) {
          const rowDate = row.checked_at.slice(0, 10);
          const matchesKnownMayor =
            knownMayor !== undefined &&
            knownMayor.nameKey === key &&
            knownMayor.readOn >= rowDate &&
            !pageRowHasSeatNumber(row);
          const matchesTitle = pageRowHasMayorTitleBeforeOwnName(row);
          if (matchesKnownMayor || matchesTitle) {
            matchingKeys.push({ key, row });
          }
        }
        const onlyMatch = matchingKeys.length === 1 ? matchingKeys[0] : undefined;
        if (onlyMatch !== undefined) {
          const includedInExactSizePage =
            officePages !== undefined &&
            [...officePages.values()].some(
              (pageMap) => pageMap.size === ref.seats && pageMap.has(onlyMatch.key),
            );
          const otherRowIsNonMember = [...names.entries()].some(
            ([k, r]) => k !== onlyMatch.key && pageRowLooksLikeNonMemberRole(r),
          );
          if (!includedInExactSizePage && !otherRowIsNonMember) {
            excludedMayor = onlyMatch;
          }
        }
      }
      if (excludedMayor !== null) {
        const filtered = new Map<string, HolderRow>();
        for (const [k, r] of names) {
          if (k !== excludedMayor.key) filtered.set(k, r);
        }
        const cleanedExcluded = excludedMayor.row.name.trim().replace(/\s+/gu, ' ');
        if (cleanedExcluded !== '') {
          listed.push({
            source: 'roster_page',
            unit_key: ref.jurisdiction_key,
            office_key: officeKey,
            name: cleanedExcluded,
            seat_label: excludedMayor.row.seat_label ?? null,
            reason: 'over_seats',
            source_url: excludedMayor.row.url,
          });
        }
        chosenRows = filtered;
      } else {
        capacity.push(capacityCheck(ref, names));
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
          let heldCount = 0;
          for (const row of names.values()) {
            const cleanedName = row.name.trim().replace(/\s+/g, ' ');
            if (cleanedName === '') continue;
            listed.push({
              source: 'roster_page',
              unit_key: ref.jurisdiction_key,
              office_key: officeKey,
              name: cleanedName,
              seat_label: row.seat_label ?? null,
              reason: 'over_seats',
              source_url: row.url,
            });
            heldCount += 1;
          }
          if (heldCount > 0) {
            counts['roster_page_overfull_held'] = (counts['roster_page_overfull_held'] ?? 0) + 1;
            overfullHolds.push(
              buildOverfullRosterHold({
                officeKey,
                seats: ref.seats,
                listedCount: names.size,
                heldCount,
                stage: 'roster_page',
                sourceKinds: ['roster_page'],
              }),
            );
          }
          continue;
        }
        chosenRows = selected;
      }
    }
    placedOffices.add(officeKey);
    const caPageCategory: CaliforniaTermCategory | null = !officeKey.startsWith('ca-')
      ? null
      : ref.jurisdiction_kind === 'special_district'
        ? 'special_district'
        : ref.jurisdiction_kind === 'school_district' ||
            ref.office_type_id === 'school-board' ||
            ref.office_type_id === 'community-college-board'
          ? 'school_board'
          : null;
    for (const row of chosenRows.values()) {
      const parts = parseName(row.name.trim().replace(/\s+/g, ' '), 'auto');
      const termEnd = row.term_end === undefined ? null : termEndDate(row.term_end);
      if (caPageCategory !== null && row.term_end !== undefined) {
        const rawEnd = /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/u.test(row.term_end.trim())
          ? row.term_end.trim()
          : termEnd;
        const guard = evaluateCaliforniaTermGuard({
          category: caPageCategory,
          today: row.checked_at.slice(0, 10),
          termEnd: rawEnd,
          readOn: row.checked_at.slice(0, 10),
        });
        if (!guard.allow) continue;
      }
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
        ...(row.model === undefined ? {} : { extractionModel: row.model }),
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
  return { holdings, listed, overfullHolds, counts, capacity, zeroYields };
}

/** A results-derived current holder's name on an office, as a second source (PIPE-confidence). */
export type DerivedHolder = {
  readonly officeKey: string;
  readonly nameKey: string;
  readonly sourceUrl: string;
};

/** Default maximum sitting members allowed per printed precinct/district label on a single party list. */
export const PARTY_PRECINCT_MAX_PER_DISTRICT = 2;

/**
 * Per-state statutory upper bounds on sitting party precinct committee members per printed
 * precinct/district label for states whose law apportions more than two seats per precinct:
 * - Michigan (MCL 168.623a): county party committees apportion precinct delegates by party vote.
 * - Oregon (ORS 248.015(1)): one precinct committeeperson per 250 registered electors (min 2).
 * All other states default to `PARTY_PRECINCT_MAX_PER_DISTRICT` (2).
 */
export const PARTY_PRECINCT_MAX_PER_DISTRICT_BY_STATE: Readonly<Record<string, number>> = {
  MI: 25,
  OR: 30,
};

/** Returns the maximum sitting party committee members allowed per printed precinct for `officeKey`. */
export function partyPrecinctMaxPerDistrict(officeKey: string): number {
  const match = /^([a-z]{2})-/u.exec(officeKey);
  const state = match?.[1]?.toUpperCase();
  if (state !== undefined && Object.hasOwn(PARTY_PRECINCT_MAX_PER_DISTRICT_BY_STATE, state)) {
    return PARTY_PRECINCT_MAX_PER_DISTRICT_BY_STATE[state] ?? PARTY_PRECINCT_MAX_PER_DISTRICT;
  }
  return PARTY_PRECINCT_MAX_PER_DISTRICT;
}

function normalizePrecinctSeatKey(label: string | null | undefined): string | null {
  const trimmed = label?.trim().replace(/\s+/gu, ' ').toLowerCase() ?? '';
  if (trimmed === '') return null;
  return trimmed.replace(/\b0+(\d+)\b/gu, '$1');
}

type PartyPrecinctPartition =
  | { readonly kind: 'valid'; readonly limit: number }
  | { readonly kind: 'unlabeled'; readonly limit: number }
  | {
      readonly kind: 'partial_over_limit';
      readonly limit: number;
      readonly keptRowKeys: ReadonlySet<string>;
      readonly offendingPrecincts: number;
      readonly maxObserved: number;
    }
  | {
      readonly kind: 'all_over_limit';
      readonly limit: number;
      readonly offendingPrecincts: number;
      readonly maxObserved: number;
    };

function partitionPartyPrecinctList(
  officeKey: string,
  currentRows: readonly BOfficeholder[],
): PartyPrecinctPartition {
  const limit = partyPrecinctMaxPerDistrict(officeKey);
  if (currentRows.length === 0) return { kind: 'unlabeled', limit };
  const rowsByPrecinct = new Map<string, BOfficeholder[]>();
  for (const row of currentRows) {
    const precinctKey = normalizePrecinctSeatKey(row.seat_label);
    if (precinctKey === null) return { kind: 'unlabeled', limit };
    const bucket = rowsByPrecinct.get(precinctKey);
    if (bucket === undefined) rowsByPrecinct.set(precinctKey, [row]);
    else bucket.push(row);
  }
  const keptRowKeys = new Set<string>();
  let offendingPrecincts = 0;
  let maxObserved = 0;
  for (const group of rowsByPrecinct.values()) {
    if (group.length > maxObserved) maxObserved = group.length;
    if (group.length > limit) {
      offendingPrecincts += 1;
    } else {
      for (const row of group) keptRowKeys.add(row.source_key);
    }
  }
  if (offendingPrecincts === 0) return { kind: 'valid', limit };
  if (keptRowKeys.size === 0) {
    return { kind: 'all_over_limit', limit, offendingPrecincts, maxObserved };
  }
  return { kind: 'partial_over_limit', limit, keptRowKeys, offendingPrecincts, maxObserved };
}

/**
 * Collects county-level party precinct/ward/township committee offices (`county_approx:party:`
 * without per-precinct geometry, including both unsized placeholders and `seats === 1` county
 * precinct offices) eligible to hold a single official precinct-labeled party committee list.
 * Never includes per-VTD offices, county party chair offices, or non-party offices.
 */
export function collectPartyPrecinctOffices(input: {
  readonly offices: readonly Pick<BodyOffice, 'slug' | 'officeTypeId' | 'seats'>[];
  readonly records: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'seats' | 'body_size' | 'placeholder' | 'district_key'> &
      Partial<Pick<BOffice, 'seat_count_known'>>
  >;
  readonly refs?: ReadonlyMap<string, Pick<OfficeRefRow, 'body_size'>>;
  readonly duplicates?: ReadonlySet<string>;
}): ReadonlySet<string> {
  const out = new Set<string>();
  for (const office of input.offices) {
    if (input.duplicates?.has(office.slug) === true) continue;
    const row = input.records.get(office.slug);
    const ref = input.refs?.get(office.slug);
    if (
      row === undefined ||
      row.seats !== 1 ||
      row.body_size !== null ||
      office.seats !== 1 ||
      (ref?.body_size ?? null) !== null ||
      !row.district_key.startsWith('county_approx:party:')
    ) {
      continue;
    }
    if (
      office.officeTypeId === 'party-precinct-committee' ||
      (office.officeTypeId === 'party-committee' &&
        isUnsizedBody(row) &&
        !/\bchair(?:man|woman|person)?\b/iu.test(row.title) &&
        /\b(?:precinct|ward|township|election\s+district|committeeperson|committeeman|committeewoman)\b/iu.test(
          row.title,
        ))
    ) {
      out.add(office.slug);
    }
  }
  return out;
}

export type UnitPresidingOffices = {
  /** Separate elected `mayor` offices on the unit (with `isPresidency` when titled President/Burgess). */
  readonly mayorOffices?: readonly { readonly slug: string; readonly isPresidency: boolean }[];
  /** True when the unit has its own separately elected Vice Mayor / Deputy Mayor office. */
  readonly hasViceMayorOffice?: boolean;
  /** True when the unit has its own separately elected Council President / President of Council office. */
  readonly hasCouncilPresidentOffice?: boolean;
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
  /**
   * Subset of `placeholderBodies` representing unsized town, ward, or state party committee member
   * offices (never precinct committee offices or single-seat chair offices). Those offices from a
   * single official directory/roster are exempt from `PLACEHOLDER_BODY_MAX_SEATS` so large
   * town/ward/state committees are seated without relaxing the 45-seat guard on public governing
   * boards or the stricter per-precinct seat cap on precinct committee offices.
   */
  readonly placeholderPartyBodies?: ReadonlySet<string>;
  /**
   * Single-seat party committee chair offices where at most 1 chair plus explicit named co-chairs
   * from a single official directory may be seated together (never 2+ regular chairs).
   */
  readonly partyChairOffices?: ReadonlySet<string>;
  /**
   * County-level party precinct/ward/township committee offices (`county_approx:party:`) eligible
   * to seat a single official precinct-labeled directory list (including > 45 rows) when every row
   * carries a printed precinct/district label and no precinct/district has more than 2 names.
   */
  readonly partyPrecinctOffices?: ReadonlySet<string>;
  /**
   * Optional per-office upper bound on holders accepted onto an unsized office in
   * `placeholderBodies` (e.g. 15 for unsized constables, 16 for unsized justices of the peace).
   * Defaults to `PLACEHOLDER_BODY_MAX_SEATS` when an office is not listed.
   */
  readonly placeholderMaxSeats?: ReadonlyMap<string, number>;
  readonly derived: readonly DerivedHolder[];
  readonly vacancies?: readonly VacancyRow[];
  /**
   * Offices intentionally kept empty (winner holds, court cases, stale-city holds, manual holds)
   * that paid strong-model extractions must never fill.
   */
  readonly intentionallyEmptyOffices?: ReadonlySet<string>;
  /** Old-to-new name-key transitions (e.g. from WA PDC name-order normalization) to keep person keys stable. */
  readonly personKeyChanges?: readonly WaPdcPersonKeyChange[];
  /** Prior-run people rows used to keep existing person keys and slugs when a reversed name is normalized. */
  readonly previousPeople?: readonly BPerson[];
  /** Registered person keys from the frozen people slug registry, when available. */
  readonly registeredPersonKeys?: ReadonlySet<string>;
  /** Unit `source_key` for each office slug, used to check separate elected presiding-officer offices. */
  readonly officeUnitBySlug?: ReadonlyMap<string, string>;
  /** Separate elected presiding-officer offices keyed by unit `source_key`. */
  readonly unitPresidingOffices?: ReadonlyMap<string, UnitPresidingOffices>;
};

export type MergedSingleSeatConflict = {
  readonly officeKey: string;
  readonly sourceLists: readonly string[];
  readonly firstDays: readonly (string | null)[];
  readonly heldCount: number;
};

export type RosterMergeOutput = {
  readonly attempts: readonly Attempt[];
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly listed: readonly ListedHolderRow[];
  readonly overfullHolds: readonly OverfullRosterHold[];
  readonly singleSeatConflicts?: readonly MergedSingleSeatConflict[];
  readonly partyConflicts?: readonly ConflictRow[];
  readonly counts: Readonly<Record<string, number>>;
};

/** The proof with no contact value in its quote or address, or null when none can be kept. */
function contactFreeProof(proof: FieldMetaRow, name: string): FieldMetaRow | null {
  if (proof.source_url !== null && pageAddressLooksPersonal(proof.source_url)) return null;
  if (proof.quote === null || !looksPersonal(proof.quote)) return proof;
  const quote = contactFreeQuote(proof.quote, name);
  return quote === null ? null : { ...proof, quote };
}

/**
 * A holding with no contact value in any string it gives the people and officeholders files
 * (D-084): a name that holds one refuses the holding; a seat label or member page that does is left
 * out; a person's quote with one keeps only the name, and refuses the holding when it does not write
 * it; a date's proof loses such a quote and keeps the date.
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
  const sinceProof = holding.sinceProof === null ? null : contactFreeDateProof(holding.sinceProof);
  const termEndProof =
    holding.termEndProof === null ? null : contactFreeDateProof(holding.termEndProof);
  const rawTermEndedProof = holding.termEndedProof ?? null;
  const termEndedProof =
    rawTermEndedProof === null ? null : contactFreeDateProof(rawTermEndedProof);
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
export {
  TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY,
  buildTxSheriffBallotIndex,
  adjudicateOneSeatHoldings,
  isNewHolderSinceBaseline,
  resolveStatutoryTermDates,
  resolveTexasCountySheriffHoldings,
  resolveTexasCountyTreasurerHoldings,
  samePersonSpelling,
  txCountyOfficerTermBounds,
  type LastElectionBallot,
};

/**
 * Holds both competing directory holdings whenever two South Dakota lists disagree on a
 * single-seat county office without a verified term start, including when one list is held past
 * term end and the competing list is undated (such as the February 2025 Register of Deeds PDF).
 * Agreeing lists are kept intact so `mergeRosterHolders` corroborates the sitting holder.
 */
export function holdSouthDakotaOneSeatConflicts<
  T extends Pick<
    RosterHolding,
    'kind' | 'directory' | 'officeKey' | 'first' | 'last' | 'name' | 'since'
  >,
>(
  holdings: readonly T[],
  seats: ReadonlyMap<string, number>,
): {
  readonly holdings: readonly T[];
  readonly heldOffices: readonly string[];
  readonly heldRows: number;
} {
  const byOffice = new Map<string, T[]>();
  for (const holding of holdings) {
    if (holding.kind !== 'directory' || holding.since !== null) continue;
    if ((seats.get(holding.officeKey) ?? 1) !== 1) continue;
    const list = byOffice.get(holding.officeKey) ?? [];
    list.push(holding);
    byOffice.set(holding.officeKey, list);
  }

  const dropped = new Set<T>();
  const heldOffices: string[] = [];
  for (const [officeKey, entries] of byOffice) {
    if (entries.length < 2) continue;
    const directories = new Set<string>();
    const names = new Set<string>();
    for (const entry of entries) {
      if (entry.directory !== undefined) directories.add(entry.directory);
      const key = holderNameKey(entry.first, entry.last, entry.name);
      if (key !== null) names.add(key);
    }
    if (directories.size >= 2 && names.size >= 2) {
      for (const entry of entries) dropped.add(entry);
      heldOffices.push(officeKey);
    }
  }

  if (dropped.size === 0) {
    return { holdings, heldOffices: [], heldRows: 0 };
  }
  heldOffices.sort(byteOrder);
  return {
    holdings: holdings.filter((holding) => !dropped.has(holding)),
    heldOffices,
    heldRows: dropped.size,
  };
}

function canonicalWaReconcileSeatKey(
  officeKey: string,
  officeSeats: number,
  seatLabel: string | null,
): string | null {
  if (officeSeats <= 1) return `${officeKey}|single`;
  if (seatLabel === null) return null;
  const trimmed = seatLabel.trim().toLowerCase();
  if (trimmed === '') return null;
  const wardPos =
    /^ward\s*(?:no\.?|#)?\s*0*([0-9]+[a-z]?)\s*,?\s*(?:(?:position|pos\.?|seat)\s*(?:no\.?|#)?|no\.?|#)\s*0*([0-9]+[a-z]?)$/iu.exec(
      trimmed,
    );
  if (wardPos?.[1] !== undefined && wardPos[2] !== undefined) {
    return `${officeKey}|ward-${wardPos[1]}-position-${wardPos[2]}`;
  }
  const distPos =
    /^(?:district|dist\.?)\s*(?:no\.?|#)?\s*0*([0-9]+[a-z]?)\s*,?\s*(?:(?:position|pos\.?|seat)\s*(?:no\.?|#)?|no\.?|#)\s*0*([0-9]+[a-z]?)$/iu.exec(
      trimmed,
    );
  if (distPos?.[1] !== undefined && distPos[2] !== undefined) {
    return `${officeKey}|district-${distPos[1]}-position-${distPos[2]}`;
  }
  const pos = /^(?:position|pos\.?|seat|no\.?|#)?\s*0*([0-9]+[a-z]?)$/iu.exec(trimmed);
  if (pos?.[1] !== undefined) return `${officeKey}|position-${pos[1]}`;
  const dist = /^(?:district|dist\.?)\s*(?:no\.?|#)?\s*0*([0-9]+[a-z]?)$/iu.exec(trimmed);
  if (dist?.[1] !== undefined) return `${officeKey}|district-${dist[1]}`;
  const ward = /^ward\s*(?:no\.?|#)?\s*0*([0-9]+[a-z]?)$/iu.exec(trimmed);
  if (ward?.[1] !== undefined) return `${officeKey}|ward-${ward[1]}`;
  const atLarge = /^at[\s-]+large(?:\s+(?:position|pos\.?|seat|#)?\s*0*([a-z0-9]+))?$/iu.exec(
    trimmed,
  );
  if (atLarge !== null) {
    return atLarge[1] !== undefined
      ? `${officeKey}|at-large-${atLarge[1].toLowerCase()}`
      : `${officeKey}|at-large`;
  }
  return `${officeKey}|${trimmed.replace(/\s+/gu, ' ')}`;
}

/**
 * Reconciles Washington state race list (`wa-scheduled-races`) holdings against Washington PDC
 * disclosure (`wa-pdc-officials`) holdings seat by seat via `reconcileWaBoardSeats`, using each
 * holder's first day (`since`) instead of whole-board scrape timestamps:
 * - Agreed seats keep both holdings so `mergeRosterHolders` corroborates the sitting holder.
 * - Disputed seats with a strictly later first day keep the winning source's holding and drop
 *   the older source's holding for that seat alone (preserving midterm appointees from PDC and
 *   newer election winners from the race list without wiping other seats on the board).
 * - Disputed seats with equal or missing first days drop both conflicting holdings for that seat
 *   (`needs_site_check`) so neither list silently guesses on scrape time alone.
 */
const WA_SHORT_OR_UNEXPIRED_QUOTE_RE = /\b(?:short\s*(?:&|and)\s*full|unexpired)\b/iu;

export function reconcileWaRaceListAndDisclosureHoldings<
  T extends Pick<
    RosterHolding,
    'kind' | 'directory' | 'officeKey' | 'name' | 'seatLabel' | 'since'
  > & {
    readonly first?: string | null | undefined;
    readonly last?: string | null | undefined;
    readonly proof?: Pick<FieldMetaRow, 'quote' | 'checked_at'> | undefined;
  },
>(
  holdings: readonly T[],
  seats: ReadonlyMap<string, number>,
  today?: string,
): {
  readonly holdings: readonly T[];
  readonly agreed: number;
  readonly raceListWins: number;
  readonly disclosureWins: number;
  readonly needsSiteCheck: number;
} {
  const raceBySeat = new Map<string, T[]>();
  const disclosureBySeat = new Map<string, T[]>();

  for (const holding of holdings) {
    if (holding.kind !== 'directory') continue;
    if (holding.directory !== WA_RACE_LIST.key && holding.directory !== WA_PDC_OFFICIALS.key) {
      continue;
    }
    const officeSeats = seats.get(holding.officeKey) ?? 1;
    const seatKey = canonicalWaReconcileSeatKey(holding.officeKey, officeSeats, holding.seatLabel);
    if (seatKey === null) continue;
    const target = holding.directory === WA_RACE_LIST.key ? raceBySeat : disclosureBySeat;
    const list = target.get(seatKey) ?? [];
    list.push(holding);
    target.set(seatKey, list);
  }

  const raceSeats: WaSeatDisclosureCandidate[] = [];
  const disclosureSeats: WaSeatDisclosureCandidate[] = [];
  const pairedRace = new Map<string, T>();
  const pairedDisclosure = new Map<string, T>();

  for (const [seatKey, raceList] of raceBySeat) {
    const disclosureList = disclosureBySeat.get(seatKey);
    if (disclosureList === undefined) continue;
    if (raceList.length !== 1 || disclosureList.length !== 1) continue;
    const race = raceList[0];
    const disclosure = disclosureList[0];
    if (race === undefined || disclosure === undefined) continue;
    pairedRace.set(seatKey, race);
    pairedDisclosure.set(seatKey, disclosure);
    const shortOrUnexpired = WA_SHORT_OR_UNEXPIRED_QUOTE_RE.test(race.proof?.quote ?? '');
    const raceReadDay = today ?? race.proof?.checked_at.slice(0, 10);
    raceSeats.push({
      seatKey,
      seatLabel: race.seatLabel,
      holderName: race.name,
      firstDay: race.since,
      source: 'race_list',
      ...(shortOrUnexpired ? { shortOrUnexpired: true } : {}),
      ...(shortOrUnexpired && raceReadDay !== undefined
        ? { lastVoteCutoff: `${raceReadDay.slice(0, 4)}-01-01` }
        : {}),
    });
    disclosureSeats.push({
      seatKey,
      seatLabel: disclosure.seatLabel,
      holderName: disclosure.name,
      firstDay: disclosure.since,
      source: 'disclosure',
    });
  }

  if (raceSeats.length === 0) {
    return {
      holdings,
      agreed: 0,
      raceListWins: 0,
      disclosureWins: 0,
      needsSiteCheck: 0,
    };
  }

  const outcomes = reconcileWaBoardSeats(raceSeats, disclosureSeats, { readOn: today });
  const dropped = new Set<T>();
  let agreed = 0;
  let raceListWins = 0;
  let disclosureWins = 0;
  let needsSiteCheck = 0;

  for (const outcome of outcomes) {
    const race = pairedRace.get(outcome.seatKey);
    const disclosure = pairedDisclosure.get(outcome.seatKey);
    if (race === undefined || disclosure === undefined) continue;
    switch (outcome.status) {
      case 'agreed': {
        agreed += 1;
        // When both lists name the same person under two different spelling keys (such as Mike vs
        // Michael), keep one row so downstream seat-count checks never see two distinct people on
        // the same seat.
        const raceKey = holderNameKey(race.first ?? null, race.last ?? null, race.name);
        const disclosureKey = holderNameKey(
          disclosure.first ?? null,
          disclosure.last ?? null,
          disclosure.name,
        );
        if (raceKey !== null && disclosureKey !== null && raceKey !== disclosureKey) {
          dropped.add(outcome.winner?.source === 'disclosure' ? race : disclosure);
        }
        break;
      }
      case 'race_list_wins':
        raceListWins += 1;
        dropped.add(disclosure);
        break;
      case 'disclosure_wins':
        disclosureWins += 1;
        dropped.add(race);
        break;
      case 'needs_site_check':
        needsSiteCheck += 1;
        dropped.add(race);
        dropped.add(disclosure);
        break;
    }
  }

  return {
    holdings: dropped.size === 0 ? holdings : holdings.filter((holding) => !dropped.has(holding)),
    agreed,
    raceListWins,
    disclosureWins,
    needsSiteCheck,
  };
}

/**
 * Directories whose rows name only newly elected winners, appointees, vacancy notices, or
 * partial subsets of a board rather than a whole governing body. Partial lists never enter
 * full-list competition; after a full list is chosen, they confirm matching names or fill
 * labeled, ended-term, or open seats without evicting sitting members whose seat was not up.
 */
export const PARTIAL_DIRECTORIES: ReadonlySet<string> = new Set([
  'az-maricopa-newly-elected-boards',
  'ny-fire-district-winners-2026',
  'vt-sos-town-meetings',
  'ca-ceda-2024-winners',
  'ca-cfmr009-unopposed',
  'mn-town-results',
  'mn-paper-town-notices',
  'sd-vacancy-notices',
  'in-audit-officials',
  'fl-dos-elected',
  'vt-sos-nov-2026-winners',
  'sc-ec-winners',
  CO_NOTICE_SOURCE,
  'fl-special-district-notices',
  'fl-dos-election-notices',
  AR_COUNTY_UNOPPOSED_NOTICES.key,
  'va-election-winners',
  'ny-boe-uncontested',
  'nj-fire-district-results',
  'nv-douglas-unopposed-2026',
  'pa-county-constable-results-2021',
]);

/** Returns whether a directory reports a full board or only a partial subset of seats. */
export function directoryCoverageOf(directory: string | undefined): DirectoryCoverage {
  return directory !== undefined && PARTIAL_DIRECTORIES.has(directory) ? 'partial' : 'full';
}

export function mergeRosterHolders(rawInput: RosterMergeInput): RosterMergeOutput {
  const spelled = joinOneSeatSpellings({
    holdings: rawInput.holdings,
    seats: rawInput.seats,
    ...(rawInput.placeholderBodies !== undefined
      ? { placeholderBodies: rawInput.placeholderBodies }
      : {}),
    ...(rawInput.partyChairOffices !== undefined
      ? { partyChairOffices: rawInput.partyChairOffices }
      : {}),
    ...(rawInput.partyPrecinctOffices !== undefined
      ? { partyPrecinctOffices: rawInput.partyPrecinctOffices }
      : {}),
  });
  const input: RosterMergeInput =
    spelled.holdings === rawInput.holdings ? rawInput : { ...rawInput, holdings: spelled.holdings };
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
  if (spelled.spellingsJoined > 0) {
    bump('roster_spellings_joined', spelled.spellingsJoined);
  }
  const people = new Map(input.people.map((person) => [person.source_key, person]));
  const previousPeopleByKey = new Map(
    (input.previousPeople ?? []).map((person) => [person.source_key, person]),
  );
  type KeyJoin = ReturnType<typeof joinWaPdcPersonKeys>[number];
  const joinsByOffice = new Map<string, ReadonlyMap<string, readonly KeyJoin[]>>();
  const keyJoinsFor = (officeKey: string, normalizedKey: string): readonly KeyJoin[] => {
    const changes = input.personKeyChanges;
    if (changes === undefined || changes.length === 0) return [];
    let byNewKey = joinsByOffice.get(officeKey);
    if (byNewKey === undefined) {
      const map = new Map<string, KeyJoin[]>();
      for (const joined of joinWaPdcPersonKeys(officeKey, changes)) {
        const list = map.get(joined.newNameKey) ?? [];
        if (!list.some((existing) => existing.oldPersonKey === joined.oldPersonKey)) {
          list.push(joined);
        }
        map.set(joined.newNameKey, list);
      }
      joinsByOffice.set(officeKey, map);
      byNewKey = map;
    }
    return byNewKey.get(normalizedKey) ?? [];
  };
  const keyJoinFor = (officeKey: string, normalizedKey: string): KeyJoin | undefined =>
    keyJoinsFor(officeKey, normalizedKey)[0];
  const rows = new Map(input.officeholders.map((row) => [row.source_key, row]));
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
  // Disambiguate father and son (distinct generational suffixes such as Jr./Sr.) ONLY when two
  // people sharing a first+last key appear within a single list on the same office, keeping keys
  // of already-stored single people completely unchanged.
  const suffixesPerListBase = new Map<string, Set<string | null>>();
  const noteListSuffix = (
    officeKey: string,
    listKey: string,
    baseKey: string | null,
    suffix: string | null | undefined,
  ): void => {
    if (baseKey === null) return;
    const key = `${officeKey}\0${listKey}\0${baseKey}`;
    const set = suffixesPerListBase.get(key) ?? new Set<string | null>();
    set.add(normalizedSuffixKey(suffix));
    suffixesPerListBase.set(key, set);
  };
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const person = people.get(row.person_key);
    if (person === undefined) continue;
    const base = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
    const suf = person.suffix ?? parseName(person.name, 'auto').suffix;
    noteListSuffix(row.office_key, listKeyOfPrior(row), base, suf);
  }
  for (const holding of input.holdings) {
    const base = holderNameKey(holding.first, holding.last, holding.name);
    const suf = holding.suffix ?? parseName(holding.name, 'auto').suffix;
    noteListSuffix(holding.officeKey, listKeyOfHolding(holding), base, suf);
  }
  const disambiguatedSuffixesByOfficeBase = new Map<string, Set<string>>();
  for (const [listBaseKey, suffixes] of suffixesPerListBase) {
    if (suffixes.size <= 1) continue;
    const [officeKey, , baseKey] = listBaseKey.split('\0');
    const obKey = `${officeKey ?? ''}\0${baseKey ?? ''}`;
    const ordered = [...suffixes].sort((a, b) =>
      a === null ? -1 : b === null ? 1 : a.localeCompare(b),
    );
    const extra = disambiguatedSuffixesByOfficeBase.get(obKey) ?? new Set<string>();
    for (const suf of ordered.slice(1)) {
      if (suf !== null) extra.add(suf);
    }
    disambiguatedSuffixesByOfficeBase.set(obKey, extra);
  }
  const disambiguatedKey = (
    officeKey: string,
    baseKey: string | null,
    suffix: string | null | undefined,
  ): string | null => {
    if (baseKey === null) return null;
    const suf = normalizedSuffixKey(suffix);
    if (suf === null) return baseKey;
    return disambiguatedSuffixesByOfficeBase.get(`${officeKey}\0${baseKey}`)?.has(suf) === true
      ? `${baseKey}|${suf}`
      : baseKey;
  };
  const keyOf = (officeKey: string, personKey: string): string | null => {
    const person = people.get(personKey);
    if (person === undefined) return null;
    const base = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
    const suf = person.suffix ?? parseName(person.name, 'auto').suffix;
    return disambiguatedKey(officeKey, base, suf);
  };
  const normalizeJoinedPerson = (
    personKey: string,
    joined: KeyJoin,
    holding: RosterHolding,
  ): void => {
    const existing = people.get(personKey);
    if (existing === undefined || keyOf(holding.officeKey, personKey) !== joined.oldNameKey) return;
    people.set(
      personKey,
      BPersonSchema.parse({
        ...existing,
        name: holding.name,
        first_name: holding.first,
        middle_name: holding.middle,
        last_name: holding.last,
        suffix: holding.suffix,
      }),
    );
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
        readonly coChair?: true;
      }
    >
  >();
  const listed: ListedHolderRow[] = [];
  const partyConflicts: ConflictRow[] = [];

  type ListMember = {
    readonly sourceKey: string;
    readonly nameKey: string;
    readonly since?: string | null;
    readonly termEnd?: string | null;
    readonly termEndedOn?: string | null;
    readonly contentDay?: string | null;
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
  const fullRowFreshness = new Map<string, string>();
  const noteFullRowFreshness = (sourceKey: string, freshness: string | null): void => {
    if (freshness === null) return;
    const prev = fullRowFreshness.get(sourceKey);
    if (prev === undefined || freshness > prev) fullRowFreshness.set(sourceKey, freshness);
  };
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const nk = keyOf(row.office_key, row.person_key);
    if (nk === null) continue;
    noteFullRowFreshness(
      row.source_key,
      fullDate(row.field_meta['person']?.checked_at.slice(0, 10)),
    );
    recordListMember(
      row.office_key,
      listKeyOfPrior(row),
      authorityOfPrior(row.field_meta['person']?.source_url ?? null),
      {
        sourceKey: row.source_key,
        nameKey: nk,
        since: row.since,
        termEnd: row.term_end,
        termEndedOn: row.term_ended_on ?? null,
        proof: row.field_meta['person'],
      },
    );
  }

  // Track confidence upgrades during the holdings pass so any office that clashes never keeps
  // a raised confidence level.
  const preConfirmMeta = new Map<string, FieldMetaRow>();
  const preConfirmHighBumped = new Set<string>();
  type PresidingOfficerKind =
    'mayor' | 'village_president' | 'bare_president' | 'vice_mayor' | 'council_president';
  const presidingKindByRow = new Map<string, PresidingOfficerKind>();
  const txTeaAssistantSecretaryRows = new Set<string>();
  const PRESIDING_DISQUALIFIER_RE =
    /\b(?:former|past|ex-?|retired|emerit(?:us|a)|assistant|asst\.?|elect|acting|interim)\b/iu;
  const VICE_MAYOR_RE = /\b(?:vice|deputy)[-\s]+mayor\b/iu;
  const MAYOR_PRO_TEM_RE = /\bmayor\s+pro[-\s]?tem(?:pore)?\b/iu;
  const PRESIDENT_PRO_TEM_RE = /\bpresident\s+pro[-\s]?tem(?:pore)?\b/iu;
  const VICE_PRESIDENT_RE = /\b(?:vice|deputy)[-\s]+president\b/iu;
  const COUNCIL_PRESIDENT_RE =
    /\b(?:council\s+president|president\s+of\s+(?:the\s+)?(?:(?:city|town|village|county|common|metro(?:politan)?)\s+)?council)\b/iu;
  const VILLAGE_PRESIDENT_RE =
    /^(?:village\s+president|borough\s+president|board\s+president|president\s+of\s+(?:the\s+)?board(?:\s+of\s+trustees)?|burgess)$/iu;
  const BARE_PRESIDENT_RE = /^president$/iu;
  const MAYOR_AND_COUNCIL_RE =
    /\bmayor\s*(?:&|and)\s*(?:(?:city|town|village|borough|municipal)\s+)?(?:council|board|alder|commission)/iu;
  const presidingOfficerKind = (holding: RosterHolding): PresidingOfficerKind | null => {
    if (holding.placedAsMayorFallback === true) return 'mayor';
    const fields = [holding.role ?? '', holding.officeTitle ?? ''];
    for (const field of fields) {
      const text = field.trim();
      if (text === '' || PRESIDING_DISQUALIFIER_RE.test(text)) continue;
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
      if (
        text !== '' &&
        !PRESIDING_DISQUALIFIER_RE.test(text) &&
        !VICE_PRESIDENT_RE.test(text) &&
        !PRESIDENT_PRO_TEM_RE.test(text) &&
        !COUNCIL_PRESIDENT_RE.test(text) &&
        VILLAGE_PRESIDENT_RE.test(text)
      ) {
        return 'village_president';
      }
    }
    for (const field of fields) {
      const text = field.trim();
      if (text !== '' && !PRESIDING_DISQUALIFIER_RE.test(text) && BARE_PRESIDENT_RE.test(text)) {
        return 'bare_president';
      }
    }
    for (const field of fields) {
      const text = field.trim();
      if (text !== '' && !PRESIDING_DISQUALIFIER_RE.test(text) && VICE_MAYOR_RE.test(text)) {
        return 'vice_mayor';
      }
    }
    for (const field of fields) {
      const text = field.trim();
      if (
        text !== '' &&
        !PRESIDING_DISQUALIFIER_RE.test(text) &&
        !VICE_PRESIDENT_RE.test(text) &&
        !PRESIDENT_PRO_TEM_RE.test(text) &&
        COUNCIL_PRESIDENT_RE.test(text)
      ) {
        return 'council_president';
      }
    }
    return null;
  };
  const notePresidingKind = (sourceKey: string, holding: RosterHolding): void => {
    if (
      holding.directory === TX_TEA_SCHOOL_BOARDS.key &&
      holding.role !== undefined &&
      holding.role !== null &&
      /^board\s+assistant\s+secretary$/iu.test(holding.role.trim())
    ) {
      txTeaAssistantSecretaryRows.add(sourceKey);
    }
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
      const freshDirectoryContentAfterEnd =
        !holding.carried &&
        holding.kind === 'directory' &&
        ((holding.listedOn !== undefined && holding.listedOn > (heldEndedOn ?? '')) ||
          (holding.firstSeenOn !== undefined && holding.firstSeenOn > (heldEndedOn ?? '')));
      if (
        heldEndedOn !== null &&
        (holding.termEndedOn ?? null) === null &&
        ((!holding.carried &&
          (holding.kind === 'body_page' || holding.kind === 'roster_page') &&
          (holding.termEnd === null || holding.termEnd > heldEndedOn) &&
          holding.proof.checked_at.slice(0, 10) > heldEndedOn) ||
          freshDirectoryContentAfterEnd ||
          (holding.termEnd !== null && holding.termEnd > heldEndedOn) ||
          (holding.since !== null && holding.since > heldEndedOn))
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

  const regularHoldings = input.holdings.filter((h) => !isStrongModelHolding(h));
  const strongModelHoldings = input.holdings.filter((h) => isStrongModelHolding(h));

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
  const nonCarriedSeatPeopleByOffice = new Map<string, Map<string, Set<string>>>();
  const noteNonCarriedSeat = (
    officeKey: string,
    label: string | null | undefined,
    personNameKey: string | null,
  ): void => {
    const seat = normSeat(label);
    if (seat === null) return;
    let byLabel = nonCarriedSeatPeopleByOffice.get(officeKey);
    if (byLabel === undefined) {
      byLabel = new Map<string, Set<string>>();
      nonCarriedSeatPeopleByOffice.set(officeKey, byLabel);
    }
    const members = byLabel.get(seat) ?? new Set<string>();
    members.add(personNameKey ?? `anon:${String(members.size)}`);
    byLabel.set(seat, members);
  };
  const allLabelsByOffice = new Map<string, Set<string>>();
  const hasUnlabeledByOffice = new Set<string>();
  const perListLabelPeople = new Map<string, Set<string>>();
  const noteOfficeLabelUsage = (
    officeKey: string,
    listKey: string,
    label: string | null | undefined,
    personNameKey: string | null,
  ): void => {
    const seat = normSeat(label);
    if (seat === null) {
      hasUnlabeledByOffice.add(officeKey);
      return;
    }
    const labels = allLabelsByOffice.get(officeKey) ?? new Set<string>();
    labels.add(seat);
    allLabelsByOffice.set(officeKey, labels);
    if (personNameKey !== null) {
      const bucketKey = `${officeKey}\0${listKey}\0${seat}`;
      const members = perListLabelPeople.get(bucketKey) ?? new Set<string>();
      members.add(personNameKey);
      perListLabelPeople.set(bucketKey, members);
    }
  };
  for (const row of input.officeholders) {
    if (row.until !== null) continue;
    const nk = keyOf(row.office_key, row.person_key);
    noteNonCarriedSeat(row.office_key, row.seat_label, nk);
    noteOfficeLabelUsage(row.office_key, listKeyOfPrior(row), row.seat_label, nk);
  }
  /**
   * Directories whose rows lag behind current-year rosters or certified results (such as annual
   * surety bond filings or Texas TCEQ/county tax lists): they corroborate matching sitting holders
   * and fill otherwise empty seats, yielding once higher-priority lists fill all seats.
   */
  const isPartialHolding = (holding: RosterHolding): boolean => {
    const partial =
      holding.coverage !== undefined
        ? holding.coverage === 'partial'
        : holding.kind === 'directory' && directoryCoverageOf(holding.directory) === 'partial';
    if (!partial) return false;
    const officeSeats = input.seats.get(holding.officeKey) ?? 1;
    return officeSeats >= 2 || input.placeholderBodies?.has(holding.officeKey) === true;
  };
  const isFallbackHolding = (holding: RosterHolding): boolean => {
    if (holding.kind !== 'directory' || holding.directory === undefined) return false;
    if (
      !FALLBACK_ONLY_DIRECTORIES.has(holding.directory) &&
      !isCivicPatchVerifiedDirectory(holding.directory)
    ) {
      return false;
    }
    if (holding.directory === 'sc-ec-winners') {
      // Newly elected SC single-seat officers with a verified current/incoming term start still
      // supersede older undated county association directories, while board-level and prior-cycle
      // SC winner rows remain fallback-only so current board pages keep appointed replacements.
      if (holding.since !== null && (input.seats.get(holding.officeKey) ?? 1) === 1) {
        const checkedDay = holding.proof.checked_at.slice(0, 10);
        if (holding.since.slice(0, 4) >= checkedDay.slice(0, 4)) {
          return false;
        }
      }
    }
    return true;
  };
  const fullHoldings = regularHoldings.filter((h) => !isPartialHolding(h));
  const partialHoldings = regularHoldings.filter((h) => isPartialHolding(h));
  for (const row of fullHoldings) {
    const rowSuffix = row.suffix ?? parseName(row.name, 'auto').suffix;
    const nk = disambiguatedKey(
      row.officeKey,
      holderNameKey(row.first, row.last, row.name),
      rowSuffix,
    );
    const labelListKey = row.carried ? `carried:${listKeyOfHolding(row)}` : listKeyOfHolding(row);
    noteOfficeLabelUsage(row.officeKey, labelListKey, row.seatLabel, nk);
    if (!row.carried && !isFallbackHolding(row)) {
      occupied.add(row.officeKey);
      noteNonCarriedSeat(row.officeKey, row.seatLabel, nk);
    }
  }
  const labeledVacanciesByOffice = new Map<string, Map<string, number>>();
  const unlabeledVacanciesByOffice = new Map<string, number>();
  for (const row of input.vacancies ?? []) {
    occupied.add(row.office_key);
    const seat = normSeat(row.seat_label);
    if (seat !== null) {
      let countsMap = labeledVacanciesByOffice.get(row.office_key);
      if (countsMap === undefined) {
        countsMap = new Map<string, number>();
        labeledVacanciesByOffice.set(row.office_key, countsMap);
      }
      countsMap.set(seat, (countsMap.get(seat) ?? 0) + 1);
      const labels = allLabelsByOffice.get(row.office_key) ?? new Set<string>();
      labels.add(seat);
      allLabelsByOffice.set(row.office_key, labels);
    } else {
      hasUnlabeledByOffice.add(row.office_key);
      unlabeledVacanciesByOffice.set(
        row.office_key,
        (unlabeledVacanciesByOffice.get(row.office_key) ?? 0) + 1,
      );
    }
  }
  const maxSingleListPerLabel = new Map<string, number>();
  for (const [bucketKey, members] of perListLabelPeople) {
    const [officeKey, , seat] = bucketKey.split('\0');
    const olKey = `${officeKey ?? ''}\0${seat ?? ''}`;
    const prev = maxSingleListPerLabel.get(olKey) ?? 0;
    if (members.size > prev) maxSingleListPerLabel.set(olKey, members.size);
  }
  const totalLabeledVacanciesOf = (officeKey: string): number => {
    const map = labeledVacanciesByOffice.get(officeKey);
    if (map === undefined) return 0;
    let sum = 0;
    for (const n of map.values()) sum += n;
    return sum;
  };
  const BARE_AT_LARGE_RE = /^at[-\s]+large$/u;
  const INDIVIDUAL_SLOT_LABEL_RE = /\b(?:seat|place|post|position|pos\.?|slot)\s+[a-z0-9-]+$/u;
  /**
   * Returns how many seats a printed label represents on `officeKey`. A bare `At Large` label,
   * any label carrying 2+ people within a single list or 2+ vacancies, or the sole non-slot label
   * on a multi-seat office (such as a 2-seat ward office) represents multiple seats rather than 1.
   */
  const labelSeatCapacity = (officeKey: string, seat: string): number => {
    const officeSeats = input.seats.get(officeKey) ?? 1;
    if (officeSeats <= 1) return 1;
    const allLabels = allLabelsByOffice.get(officeKey);
    const vacCount = labeledVacanciesByOffice.get(officeKey)?.get(seat) ?? 0;
    const maxPerList = maxSingleListPerLabel.get(`${officeKey}\0${seat}`) ?? 0;
    if (BARE_AT_LARGE_RE.test(seat)) {
      const otherLabels =
        allLabels === undefined ? 0 : allLabels.size - (allLabels.has(seat) ? 1 : 0);
      return Math.max(1, officeSeats - otherLabels);
    }
    if (maxPerList >= 2 || vacCount >= 2) {
      if (allLabels === undefined || allLabels.size <= 1) return officeSeats;
      return Math.min(officeSeats, Math.max(maxPerList, vacCount));
    }
    if (
      (allLabels === undefined || allLabels.size <= 1) &&
      !hasUnlabeledByOffice.has(officeKey) &&
      !INDIVIDUAL_SLOT_LABEL_RE.test(seat)
    ) {
      return officeSeats;
    }
    return 1;
  };
  const isSingleSeatLabel = (officeKey: string, seat: string): boolean =>
    labelSeatCapacity(officeKey, seat) === 1;
  const currentCountForLabel = (officeKey: string, seat: string): number => {
    let n = 0;
    for (const row of currentOn(officeKey)) {
      if (normSeat(row.seat_label) === seat) n += 1;
    }
    return n;
  };
  // When both a directory (or special-district register) and an official/extracted page report on
  // an unsized placeholder board or county party precinct office, the directory wins so page
  // mismatches never empty the board.
  const directoryCoveredPlaceholders = new Set<string>();
  const hasDirectoryPlaceholderTargets =
    (input.placeholderBodies !== undefined && input.placeholderBodies.size > 0) ||
    (input.partyPrecinctOffices !== undefined && input.partyPrecinctOffices.size > 0);
  if (hasDirectoryPlaceholderTargets) {
    for (const found of fullHoldings) {
      if (found.kind !== 'directory' && found.kind !== 'special_district') continue;
      const eligibleTarget =
        input.placeholderBodies?.has(found.officeKey) === true ||
        input.partyPrecinctOffices?.has(found.officeKey) === true;
      if (
        !eligibleTarget ||
        (input.seats.get(found.officeKey) ?? 1) !== 1 ||
        priorOccupied.has(found.officeKey)
      ) {
        continue;
      }
      if ((found.carried && occupied.has(found.officeKey)) || isFallbackHolding(found)) continue;
      const clean = withoutContactData(found);
      if (clean === null) continue;
      if (holderNameKey(clean.first, clean.last, clean.name) !== null) {
        directoryCoveredPlaceholders.add(found.officeKey);
      }
    }
  }
  const authorityOfHolding = (holding: RosterHolding): number => {
    if (isFallbackHolding(holding)) return 0;
    if (holding.kind === 'directory' && holding.directory === TX_DISTRICT_DIRECTORIES.key) return 2;
    if (holding.kind === 'directory' && holding.directory === TX_CENSUS_DISTRICT_SITES.key)
      return 3;
    return authorityOfKind(holding.kind);
  };
  const pageSourcesByOffice = new Map<string, Map<string, Set<string>>>();
  const deferredPageHoldings: { readonly holding: RosterHolding; readonly key: string }[] = [];
  const retained = new Set<string>();
  // Process current full-list holdings before carried ones, then partial/audit fallbacks, then
  // surety-bond fallbacks (`in-gateway-bonds`), and minutes-attendance fallbacks very last so
  // official directories, pages, and certified winners always take precedence while matching names
  // still corroborate without causing conflicting-list wipes.
  const isBondFallback = (holding: RosterHolding): boolean =>
    holding.kind === 'directory' &&
    (holding.directory === 'in-gateway-bonds' || holding.directory === 'in-gateway-100r');
  const isMinutesAttendanceFallback = (holding: RosterHolding): boolean =>
    holding.kind === 'directory' && holding.directory === MINUTES_ATTENDANCE_SOURCE_ID;
  const minutesAttendanceCandidatesByOffice = new Map<string, Set<string>>();
  for (const h of input.holdings) {
    if (!isMinutesAttendanceFallback(h)) continue;
    const clean = withoutContactData(h);
    if (clean === null) continue;
    const nameKey = holderNameKey(clean.first, clean.last, clean.name);
    if (nameKey === null) continue;
    const set = minutesAttendanceCandidatesByOffice.get(h.officeKey) ?? new Set<string>();
    set.add(nameKey);
    minutesAttendanceCandidatesByOffice.set(h.officeKey, set);
  }
  const orderedHoldings = [
    ...fullHoldings.filter((h) => !h.carried && !isFallbackHolding(h)),
    ...fullHoldings.filter((h) => h.carried && !isFallbackHolding(h)),
    ...fullHoldings.filter(
      (h) => isFallbackHolding(h) && !isBondFallback(h) && !isMinutesAttendanceFallback(h),
    ),
    ...fullHoldings.filter((h) => isBondFallback(h)),
    ...fullHoldings.filter((h) => isMinutesAttendanceFallback(h)),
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
        const foundSuffix = found.suffix ?? parseName(found.name, 'auto').suffix;
        const cleanedKey = disambiguatedKey(
          found.officeKey,
          holderNameKey(found.first, found.last, found.name),
          foundSuffix,
        );
        if (
          cleanedKey !== null &&
          currentOn(found.officeKey).some(
            (row) => keyOf(found.officeKey, row.person_key) === cleanedKey,
          )
        ) {
          bump('roster_retained_superseded');
          continue;
        }
        if (seat !== null) {
          const cap = labelSeatCapacity(found.officeKey, seat);
          const vacOnLabel = labeledVacancies?.get(seat) ?? 0;
          const nonCarriedOnLabel =
            nonCarriedSeatPeopleByOffice.get(found.officeKey)?.get(seat)?.size ?? 0;
          const currentOnLabel = currentCountForLabel(found.officeKey, seat);
          if (Math.max(nonCarriedOnLabel, currentOnLabel) + vacOnLabel >= cap) {
            bump('roster_retained_superseded');
            continue;
          }
        }
        const maxNamedSeats = Math.max(
          0,
          officeSeats - totalLabeledVacanciesOf(found.officeKey) - unlabeledVacancies,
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
    const holdingSuffix = holding.suffix ?? parseName(holding.name, 'auto').suffix;
    const key = disambiguatedKey(
      holding.officeKey,
      holderNameKey(holding.first, holding.last, holding.name),
      holdingSuffix,
    );
    if (key === null) continue;
    const listKey = listKeyOfHolding(holding);
    const listAuthority = authorityOfHolding(holding);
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
    const keyJoins = keyJoinsFor(holding.officeKey, key);
    let same = currentOn(holding.officeKey).filter(
      (row) =>
        keyOf(holding.officeKey, row.person_key) === key ||
        keyJoins.some((joined) => row.person_key === joined.oldPersonKey),
    );
    if (
      same.length === 0 &&
      (input.seats.get(holding.officeKey) ?? 1) === 1 &&
      input.placeholderBodies?.has(holding.officeKey) !== true &&
      input.partyChairOffices?.has(holding.officeKey) !== true &&
      input.partyPrecinctOffices?.has(holding.officeKey) !== true
    ) {
      const spellingMatches = currentOn(holding.officeKey).filter((row) => {
        const existingPerson = people.get(row.person_key);
        return existingPerson !== undefined && samePersonSpelling(existingPerson, holding);
      });
      if (spellingMatches.length === 1) {
        same = spellingMatches;
        bump('roster_spellings_joined');
      }
    }
    if (same.length > 0) {
      for (const row of same) {
        const rowNameKey = keyOf(holding.officeKey, row.person_key);
        const matchedJoin =
          rowNameKey === key
            ? undefined
            : keyJoins.find((joined) => row.person_key === joined.oldPersonKey);
        if (matchedJoin !== undefined) {
          normalizeJoinedPerson(row.person_key, matchedJoin, holding);
          bump('roster_person_key_joined');
        }
        confirm(row.source_key, holding.proof.source_url ?? '', holding);
        notePresidingKind(row.source_key, holding);
        if (!isFallbackHolding(holding)) {
          noteFullRowFreshness(
            row.source_key,
            fullDate(holding.listedOn) ??
              fullDate(holding.firstSeenOn) ??
              fullDate(holding.proof.checked_at.slice(0, 10)),
          );
          recordListMember(holding.officeKey, listKey, listAuthority, {
            sourceKey: row.source_key,
            nameKey: rowNameKey ?? key,
            since: holding.since,
            termEnd: holding.termEnd,
            termEndedOn: holding.termEndedOn ?? null,
            contentDay: holding.listedOn ?? holding.firstSeenOn ?? null,
            proof: holding.proof,
          });
        }
      }
      bump('roster_confirmed');
      continue;
    }
    if (isFallbackHolding(holding)) {
      const officeSeats = input.seats.get(holding.officeKey) ?? 1;
      const isPlaceholderOffice =
        input.placeholderBodies?.has(holding.officeKey) === true && officeSeats === 1;
      const seat = normSeat(holding.seatLabel);
      const labeledVacancies = labeledVacanciesByOffice.get(holding.officeKey);
      const unlabeledVacancies = unlabeledVacanciesByOffice.get(holding.officeKey) ?? 0;
      const existingRows = currentOn(holding.officeKey);
      if (isPlaceholderOffice) {
        const placeholderCap =
          input.placeholderMaxSeats?.get(holding.officeKey) ?? PLACEHOLDER_BODY_MAX_SEATS;
        const hasOtherSource = existingRows.some((r) => {
          const entry = added.get(holding.officeKey)?.get(r.source_key);
          return entry === undefined || entry.directory !== holding.directory;
        });
        if (hasOtherSource || existingRows.length >= placeholderCap) {
          bump('roster_fallback_superseded');
          continue;
        }
      } else {
        const maxNamedSeats = Math.max(
          0,
          officeSeats - totalLabeledVacanciesOf(holding.officeKey) - unlabeledVacancies,
        );
        if (isMinutesAttendanceFallback(holding)) {
          const allAttendanceKeys =
            minutesAttendanceCandidatesByOffice.get(holding.officeKey) ?? new Set<string>();
          const existingKeys = new Set(
            existingRows.map((row) => keyOf(holding.officeKey, row.person_key)),
          );
          let distinctNewAttendance = 0;
          for (const candidateKey of allAttendanceKeys) {
            if (!existingKeys.has(candidateKey)) distinctNewAttendance += 1;
          }
          if (existingRows.length + distinctNewAttendance > maxNamedSeats) {
            bump('roster_fallback_superseded');
            continue;
          }
        }
        const labelFull =
          seat !== null &&
          (() => {
            const cap = labelSeatCapacity(holding.officeKey, seat);
            const vacOnLabel = labeledVacancies?.get(seat) ?? 0;
            const nonCarriedOnLabel =
              nonCarriedSeatPeopleByOffice.get(holding.officeKey)?.get(seat)?.size ?? 0;
            const currentOnLabel = currentCountForLabel(holding.officeKey, seat);
            return Math.max(nonCarriedOnLabel, currentOnLabel) + vacOnLabel >= cap;
          })();
        if (existingRows.length >= maxNamedSeats || labelFull) {
          bump('roster_fallback_superseded');
          continue;
        }
      }
    }
    const targetOfficeKey = holding.sharedPersonOfficeKey ?? holding.officeKey;
    const targetKeyJoins =
      targetOfficeKey === holding.officeKey ? keyJoins : keyJoinsFor(targetOfficeKey, key);
    const primaryMatches =
      holding.sharedPersonOfficeKey !== undefined &&
      holding.sharedPersonOfficeKey !== holding.officeKey
        ? currentOn(holding.sharedPersonOfficeKey).filter(
            (row) =>
              keyOf(targetOfficeKey, row.person_key) === key ||
              targetKeyJoins.some((joined) => row.person_key === joined.oldPersonKey),
          )
        : [];
    const defaultPersonKey = primaryMatches[0]?.person_key ?? rosterPersonKey(targetOfficeKey, key);
    const joinedOld =
      primaryMatches.length === 0 && !people.has(defaultPersonKey)
        ? targetKeyJoins.find(
            (joined) =>
              people.has(joined.oldPersonKey) ||
              previousPeopleByKey.has(joined.oldPersonKey) ||
              input.registeredPersonKeys?.has(joined.oldPersonKey) === true,
          )
        : undefined;
    const personKey = joinedOld !== undefined ? joinedOld.oldPersonKey : defaultPersonKey;
    if (joinedOld !== undefined) bump('roster_person_key_joined');
    if (!people.has(personKey)) {
      const preservedSlug =
        joinedOld !== undefined ? previousPeopleByKey.get(personKey)?.slug : undefined;
      people.set(
        personKey,
        BPersonSchema.parse({
          source_key: personKey,
          slug: preservedSlug ?? personSlug(holding.name, personKey),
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
    } else if (joinedOld !== undefined) {
      normalizeJoinedPerson(personKey, joinedOld, holding);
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
    if (!isFallbackHolding(holding)) {
      noteFullRowFreshness(
        sourceKey,
        fullDate(holding.listedOn) ??
          fullDate(holding.firstSeenOn) ??
          fullDate(holding.proof.checked_at.slice(0, 10)),
      );
      recordListMember(holding.officeKey, listKey, listAuthority, {
        sourceKey,
        nameKey: key,
        since: holding.since,
        termEnd: holding.termEnd,
        termEndedOn: holding.termEndedOn ?? null,
        contentDay: holding.listedOn ?? holding.firstSeenOn ?? null,
        proof: holding.proof,
      });
    }
    if (holding.carried) retained.add(sourceKey);
    const kinds =
      added.get(holding.officeKey) ??
      new Map<
        string,
        {
          readonly kind: RosterKind;
          readonly directory?: string;
          readonly sourceUrl?: string;
          readonly coChair?: true;
        }
      >();
    kinds.set(sourceKey, {
      kind: holding.kind,
      ...(holding.directory === undefined ? {} : { directory: holding.directory }),
      ...(holding.proof.source_url === null ? {} : { sourceUrl: holding.proof.source_url }),
      ...(holding.coChair === true ? { coChair: true as const } : {}),
    });
    added.set(holding.officeKey, kinds);
    bump('roster_new');
  }

  // Only new candidates enter this map. Confirmations never get separate credit.
  // Record the capacity decision before removing any overfull office's rejected holders.
  const pagePlaceholderSet = input.placeholderPageBodies ?? input.placeholderBodies;
  const attempts: Attempt[] = [];
  const overfullHolds: OverfullRosterHold[] = [];
  const singleSeatConflicts: MergedSingleSeatConflict[] = [];
  const resolvedClashOffices = new Set<string>();
  const clashedOffices = new Set<string>();
  const compareLists = (a: OfficeList, b: OfficeList): number =>
    b.maxDate.localeCompare(a.maxDate) ||
    b.authority - a.authority ||
    b.members.size - a.members.size;
  for (const [office, keys] of added) {
    const seats = input.seats.get(office) ?? 1;
    const currentRows = currentOn(office);
    const totalCurrent = currentRows.length;
    const isPlaceholderBody = input.placeholderBodies?.has(office) === true && seats === 1;
    const isPartyPlaceholderBody =
      isPlaceholderBody &&
      input.placeholderPartyBodies?.has(office) === true &&
      !/precinct/iu.test(office);
    const isPartyPrecinctOffice = input.partyPrecinctOffices?.has(office) === true && seats === 1;
    let rejected = totalCurrent > seats;
    let keepOnlyNameKeys: Set<string> | null = null;
    let keepOnlyRowKeys: ReadonlySet<string> | null = null;
    let holdCause: string | undefined;
    let holdDetail: string | undefined;
    if (rejected && !isPlaceholderBody) {
      // Iowa township precedence between the 2024/2026 Clarity state result files
      // (`ia-clarity-townships`) and official county pages: let an official county page printing
      // an end year >= 2028 win over a 2024 state-file winner for the same seat, while ensuring
      // stale county-page holders whose term ended `2027-01-01` never outrank fresh 2026
      // state-file winners (`2027-01-02`..`2031-01-01`).
      const iaTownshipResolution = resolveIowaTownshipPrecedence(seats, [
        ...(officeLists.get(office)?.values() ?? []),
      ]);
      if (iaTownshipResolution !== null) {
        resolvedClashOffices.add(office);
        bump('roster_conflict_resolved');
        const keptKeys = new Set<string>();
        const disputedKeptKeys: string[] = [];
        const droppedRows: BOfficeholder[] = [];
        for (const row of currentRows) {
          const nk = keyOf(office, row.person_key);
          if (nk !== null && iaTownshipResolution.keptNames.has(nk)) {
            keptKeys.add(row.source_key);
            if (!iaTownshipResolution.corroboratedNames.has(nk)) {
              disputedKeptKeys.push(row.source_key);
            }
          } else {
            droppedRows.push(row);
          }
        }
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
        for (const [key, { kind }] of keys) {
          const row = rows.get(key);
          if (row === undefined) continue;
          const rowRejected = !keptKeys.has(key);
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
        for (const dropped of droppedRows) {
          if (keys.has(dropped.source_key)) continue;
          rows.delete(dropped.source_key);
          current.get(office)?.delete(dropped.source_key);
          bump('roster_over_seats');
        }
        continue;
      }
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
              return seat !== null && nonHeldSeats.has(seat) && isSingleSeatLabel(office, seat);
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
              .map((row) => keyOf(office, row.person_key))
              .filter((nk): nk is string => nk !== null),
          );
        } else {
          // Non-held names neither fill all seats nor match held seat labels: keep held members
          // together with any prior or same-list in-term members up to capacity so a partial new
          // list never wipes the held board, while letting excess new names hit roster_over_seats.
          const listsForOffice = [...(officeLists.get(office)?.values() ?? [])];
          const heldNameKeys = new Set(
            remainingHeld
              .map((row) => keyOf(office, row.person_key))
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
              const nk = keyOf(office, row.person_key);
              return !keys.has(row.source_key) || (nk !== null && sameListAsHeld.has(nk));
            }),
          ];
          if (preservedRows.length > 0 && preservedRows.length <= seats) {
            rejected = false;
            keepOnlyNameKeys = new Set(
              preservedRows
                .map((row) => keyOf(office, row.person_key))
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
                .map((row) => keyOf(office, row.person_key))
                .filter((nk): nk is string => nk !== null),
            );
          }
        }
      }
    }
    const placeholderCap = input.placeholderMaxSeats?.get(office) ?? PLACEHOLDER_BODY_MAX_SEATS;
    if (
      rejected &&
      isPlaceholderBody &&
      !isPartyPrecinctOffice &&
      (isPartyPlaceholderBody || totalCurrent <= placeholderCap)
    ) {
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
    if (
      rejected &&
      !isPlaceholderBody &&
      seats === 1 &&
      input.partyChairOffices?.has(office) === true &&
      totalCurrent <= 4
    ) {
      // Single-seat party committee chair office: allow at most 1 regular chair plus explicit
      // named co-chairs from one official directory (never 2+ regular chairs).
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
      if (allIdentified && kindsSeen.size === 1 && sourceKeys.size === 1) {
        let coChairCount = 0;
        let nonCoChairCount = 0;
        for (const row of currentRows) {
          const addedEntry = keys.get(row.source_key);
          const quote =
            row.field_meta['person_key']?.quote ?? row.field_meta['office_key']?.quote ?? '';
          const isExplicitCoChair =
            addedEntry?.coChair === true || /\bco-?chair(?:man|woman|person)?\b/iu.test(quote);
          if (isExplicitCoChair) coChairCount += 1;
          else nonCoChairCount += 1;
        }
        if (nonCoChairCount <= 1 && coChairCount >= 1) {
          rejected = false;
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
      const contentDayOfRow = (row: BOfficeholder): string | null => {
        const nk = keyOf(office, row.person_key);
        if (nk === null) return null;
        let best: string | null = null;
        for (const list of officeLists.get(office)?.values() ?? []) {
          const member = list.members.get(nk);
          if (member?.contentDay && (best === null || member.contentDay > best)) {
            best = member.contentDay;
          }
        }
        return best;
      };
      const settleOneSeatWinner = (winner: BOfficeholder, competing: BOfficeholder[]): void => {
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
        for (const dropped of competing) {
          if (keys.has(dropped.source_key)) continue;
          rows.delete(dropped.source_key);
          current.get(office)?.delete(dropped.source_key);
          bump('roster_over_seats');
        }
      };
      const dated = remainingRows.filter((row) => verifiedSinceOf(row) !== null);
      let settledOneSeat = false;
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
              const otherContentDay = contentDayOfRow(other);
              if (otherContentDay !== null && otherContentDay < latestSince) {
                return true;
              }
              if (authorityOfRow(other) > winnerAuthority) return false;
              const otherCheckedDate = (other.field_meta['person']?.checked_at ?? '').slice(0, 10);
              if (!withinHandoverWindow(latestSince, otherCheckedDate)) return false;
              const otherTermEnd = verifiedTermEndOf(other);
              if (otherTermEnd === null) return true;
              if (otherTermEnd < latestSince) return true;
              return winnerTermEnd !== null && otherTermEnd <= winnerTermEnd;
            });
          if (allSuperseded) {
            settleOneSeatWinner(winner, competing);
            settledOneSeat = true;
          }
        }
      }
      if (!settledOneSeat) {
        // Majority of independent lists (e.g. 2 independent lists agree against 1): keep the
        // strictly better-corroborated name and attach the dissenting name as a conflict entry.
        const lists = [...(officeLists.get(office)?.values() ?? [])];
        if (lists.length >= 3) {
          const countsByRow = remainingRows.map((row) => {
            const nk = keyOf(office, row.person_key);
            const count = nk === null ? 0 : lists.filter((list) => list.members.has(nk)).length;
            return { row, count };
          });
          const maxCount = Math.max(...countsByRow.map((entry) => entry.count));
          const leaders = countsByRow.filter((entry) => entry.count === maxCount);
          if (maxCount >= 2 && leaders.length === 1 && leaders[0] !== undefined) {
            const winner = leaders[0].row;
            const competing = remainingRows.filter((row) => row.source_key !== winner.source_key);
            if (competing.length > 0) {
              settleOneSeatWinner(winner, competing);
              settledOneSeat = true;
            }
          }
        }
      }
      if (settledOneSeat) {
        continue;
      }
    }
    if (rejected && isPartyPrecinctOffice) {
      // A single official party committee precinct list may seat multiple members (including > 45
      // rows on an unsized placeholder or a county_approx party precinct office) when there are no
      // prior holders, every row comes from one official directory list, and every row carries its
      // own printed precinct/district label. Each precinct is checked against the state's per-
      // precinct statutory limit; if one precinct breaks that limit, hold only the offending
      // precinct rather than dropping the entire county, and record the office and cause.
      const priorCurrent = totalCurrent - keys.size;
      const kindsSeen = new Set<RosterKind>();
      const sourceKeys = new Set<string>();
      let allDirectory = true;
      for (const entry of keys.values()) {
        kindsSeen.add(entry.kind);
        if (entry.kind !== 'directory' || entry.directory === undefined) {
          allDirectory = false;
          break;
        }
        sourceKeys.add(entry.directory);
      }
      if (priorCurrent > 0) {
        holdCause = 'party_precinct_prior_holders';
        holdDetail = `prior=${String(priorCurrent)}`;
      } else if (!allDirectory || kindsSeen.size !== 1) {
        holdCause = 'party_precinct_non_directory';
      } else if (sourceKeys.size !== 1) {
        holdCause = 'party_precinct_multi_source';
        holdDetail = `lists=${String(sourceKeys.size)}`;
      } else {
        const partition = partitionPartyPrecinctList(office, currentRows);
        if (partition.kind === 'valid') {
          rejected = false;
        } else if (partition.kind === 'partial_over_limit') {
          rejected = false;
          keepOnlyRowKeys = partition.keptRowKeys;
          holdCause = 'party_precinct_over_limit';
          holdDetail = `limit=${String(partition.limit)} max_precinct=${String(partition.maxObserved)} offending_precincts=${String(partition.offendingPrecincts)}`;
        } else if (partition.kind === 'all_over_limit') {
          holdCause = 'party_precinct_all_over_limit';
          holdDetail = `limit=${String(partition.limit)} max_precinct=${String(partition.maxObserved)} offending_precincts=${String(partition.offendingPrecincts)}`;
        } else {
          holdCause = 'party_precinct_unlabeled';
          holdDetail = `limit=${String(partition.limit)}`;
        }
      }
    }
    if (rejected && !isPlaceholderBody && seats >= 2) {
      // Presiding-officer holdback: the lists together name `seats + 1` people. Drop a non-mayor
      // presiding officer (Vice Mayor, Deputy Mayor, Council President, Village/Borough/Board
      // President, Burgess) ONLY when the unit has its own separate elected office of that exact
      // kind; keep the plain Mayor holdback as-is; and also recognize the confirmed holder of the
      // unit's own mayor office. Never drop when a list of exactly `seats` names counts the
      // officer as a member (unless two lists agree on more names than seats).
      const liveRows = currentOn(office);
      const lists = [...(officeLists.get(office)?.values() ?? [])];
      if (liveRows.length === seats + 1) {
        const unitKey = input.officeUnitBySlug?.get(office);
        const unitPresiding =
          unitKey !== undefined ? input.unitPresidingOffices?.get(unitKey) : undefined;
        const unitMayorOffices = unitPresiding?.mayorOffices ?? [];
        const hasOwnMayorOffice = unitMayorOffices.length > 0;
        const hasOwnPresidencyMayorOffice = unitMayorOffices.some((m) => m.isPresidency);
        const matchesOwnMayorHolder = (row: BOfficeholder): boolean => {
          if (!hasOwnMayorOffice) return false;
          const rowKey = keyOf(office, row.person_key);
          if (rowKey === null) return false;
          const rowDate = (row.field_meta['person']?.checked_at ?? '').slice(0, 10);
          for (const mayorOffice of unitMayorOffices) {
            const mayorHolders = currentOn(mayorOffice.slug);
            if (mayorHolders.length !== 1) continue;
            const holder = mayorHolders[0];
            if (holder === undefined) continue;
            const holderKey = keyOf(mayorOffice.slug, holder.person_key);
            if (holderKey !== rowKey) continue;
            const mayorDate = (holder.field_meta['person']?.checked_at ?? '').slice(0, 10);
            if (mayorDate === '' || rowDate === '' || mayorDate >= rowDate) {
              return true;
            }
          }
          return false;
        };
        const mayorSide = liveRows.filter((row) => {
          if (matchesOwnMayorHolder(row)) return true;
          const kind = presidingKindByRow.get(row.source_key);
          if (kind === 'mayor') return true;
          if (kind === 'village_president') return hasOwnMayorOffice;
          if (kind === 'bare_president') return hasOwnPresidencyMayorOffice;
          return false;
        });
        const councilHeadSide = liveRows.filter((row) => {
          const kind = presidingKindByRow.get(row.source_key);
          if (kind === 'vice_mayor') return unitPresiding?.hasViceMayorOffice === true;
          if (kind === 'council_president')
            return unitPresiding?.hasCouncilPresidentOffice === true;
          return false;
        });
        const candidates = mayorSide.length > 0 ? mayorSide : councilHeadSide;
        const extra = candidates.length === 1 ? candidates[0] : undefined;
        const extraName = extra === undefined ? null : keyOf(office, extra.person_key);
        const namedByListOf = (size: number): boolean =>
          extraName !== null &&
          lists.some((list) => list.members.size === size && list.members.has(extraName));
        // That rule has no answer when two lists agree on more names than there are seats.
        const agreed = liveRows.filter((row) => {
          const nk = keyOf(office, row.person_key);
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
              .map((row) => keyOf(office, row.person_key))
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
      // Texas TEA AskTED occasionally prints a non-voting Board Assistant Secretary alongside all
      // `seats` elected trustees (e.g. 8 names for 7 seats). Drop that row only when the board has
      // exactly `seats + 1` rows and exactly one `Board Assistant Secretary`; boards where the
      // assistant secretary fits within `seats` are never touched.
      const liveRows = currentOn(office);
      if (liveRows.length === seats + 1) {
        const assistantSecretaries = liveRows.filter((row) =>
          txTeaAssistantSecretaryRows.has(row.source_key),
        );
        const extra = assistantSecretaries.length === 1 ? assistantSecretaries[0] : undefined;
        if (extra !== undefined) {
          rejected = false;
          keepOnlyNameKeys = new Set(
            liveRows
              .filter((row) => row.source_key !== extra.source_key)
              .map((row) => keyOf(office, row.person_key))
              .filter((nk): nk is string => nk !== null),
          );
          if (!keys.has(extra.source_key)) {
            rows.delete(extra.source_key);
            current.get(office)?.delete(extra.source_key);
          }
        }
      }
    }
    if (rejected && !isPlaceholderBody && seats >= 2) {
      // Seat-by-seat resolution by later first day (`since`): when multiple rows compete for the
      // same single-seat normalized seat label and every competing seat carries distinct `since`
      // dates, keep the holder with the strictly later first day on each seat independently rather
      // than letting a whole-board newest scrape date overwrite a sitting appointee. Never collapse
      // multi-seat shared labels (such as `At Large` or a 2-seat ward) down to one member.
      const liveRows = currentOn(office);
      const seatBuckets = new Map<string, BOfficeholder[]>();
      let allLabeled = liveRows.length > 0;
      for (const row of liveRows) {
        const label = normSeat(row.seat_label);
        if (label === null) {
          allLabeled = false;
          break;
        }
        const bucket = seatBuckets.get(label) ?? [];
        bucket.push(row);
        seatBuckets.set(label, bucket);
      }
      if (allLabeled && seatBuckets.size <= seats) {
        const seatWinners = new Set<string>();
        const seatDropped: BOfficeholder[] = [];
        let resolvedAllSeats = true;
        let hadDisputedSeat = false;
        for (const [label, bucket] of seatBuckets) {
          if (bucket.length === 1) {
            const only = bucket[0];
            if (only !== undefined) seatWinners.add(only.source_key);
            continue;
          }
          if (!isSingleSeatLabel(office, label)) {
            resolvedAllSeats = false;
            break;
          }
          hadDisputedSeat = true;
          const dated = bucket.filter((r) => r.since !== null);
          if (dated.length !== bucket.length) {
            resolvedAllSeats = false;
            break;
          }
          const sorted = [...dated].sort((a, b) => (b.since ?? '').localeCompare(a.since ?? ''));
          const top = sorted[0];
          const second = sorted[1];
          if (
            top === undefined ||
            second === undefined ||
            (top.since ?? '') === (second.since ?? '')
          ) {
            resolvedAllSeats = false;
            break;
          }
          seatWinners.add(top.source_key);
          for (const loser of sorted.slice(1)) {
            seatDropped.push(loser);
          }
        }
        if (resolvedAllSeats && hadDisputedSeat && seatWinners.size <= seats) {
          resolvedClashOffices.add(office);
          bump('roster_conflict_resolved');
          for (const dropped of seatDropped) {
            rows.delete(dropped.source_key);
            current.get(office)?.delete(dropped.source_key);
            keys.delete(dropped.source_key);
            bump('roster_over_seats');
          }
          rejected = false;
          keepOnlyNameKeys = new Set(
            liveRows
              .filter((r) => seatWinners.has(r.source_key))
              .map((r) => keyOf(office, r.person_key))
              .filter((nk): nk is string => nk !== null),
          );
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
            clashedOffices.add(office);
            bump('roster_conflict_resolved');
            const keptKeys = new Set<string>();
            const disputedKeptKeys: string[] = [];
            const droppedRows: BOfficeholder[] = [];
            for (const row of currentRows) {
              const nk = keyOf(office, row.person_key);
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
    let heldForOffice = 0;
    const heldSourceKinds: string[] = [];
    const heldConflictLists: string[] = [];
    const heldConflictFirstDays: (string | null)[] = [];
    for (const [key, entry] of keys) {
      const { kind } = entry;
      const row = rows.get(key);
      if (row === undefined) continue;
      const rowNameKey = keyOf(office, row.person_key);
      const rowRejected =
        rejected ||
        (keepOnlyNameKeys !== null && (rowNameKey === null || !keepOnlyNameKeys.has(rowNameKey))) ||
        (keepOnlyRowKeys !== null && !keepOnlyRowKeys.has(key));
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
      clashedOffices.add(office);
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
        heldForOffice += 1;
        heldSourceKinds.push(kind);
        const listName =
          entry.directory ??
          (entry.sourceUrl ? hostName(entry.sourceUrl) : null) ??
          hostName(url) ??
          kind;
        heldConflictLists.push(listName);
        heldConflictFirstDays.push(row.since ?? null);
      }
    }
    if ((rejected || holdCause !== undefined) && heldForOffice > 0) {
      bump('roster_over_seats_held_offices');
      overfullHolds.push(
        buildOverfullRosterHold({
          officeKey: office,
          seats,
          listedCount: totalCurrent,
          heldCount: heldForOffice,
          stage: 'roster_merge',
          sourceKinds: heldSourceKinds,
          ...(holdCause !== undefined ? { cause: holdCause } : {}),
          ...(holdDetail !== undefined ? { detail: holdDetail } : {}),
        }),
      );
      if (seats === 1 && totalCurrent >= 2) {
        // Also capture any retained prior row on this 1-seat office so both lists & both first days are visible.
        const extraLists = [...heldConflictLists];
        const extraFirstDays = [...heldConflictFirstDays];
        for (const survivingKey of current.get(office) ?? []) {
          const survivingRow = rows.get(survivingKey);
          if (survivingRow === undefined || survivingRow.until !== null) continue;
          extraLists.push(listKeyOfPrior(survivingRow));
          extraFirstDays.push(survivingRow.since ?? null);
        }
        singleSeatConflicts.push({
          officeKey: office,
          sourceLists: extraLists,
          firstDays: extraFirstDays,
          heldCount: heldForOffice,
        });
      }
    }
  }

  // Official/extracted pages on a directory-covered unsized placeholder confirm matching seated
  // holders but never displace or empty the directory's roster.
  for (const { holding, key } of deferredPageHoldings) {
    const same = currentOn(holding.officeKey).filter(
      (row) => keyOf(holding.officeKey, row.person_key) === key,
    );
    if (same.length > 0) {
      for (const row of same) confirm(row.source_key, holding.proof.source_url ?? '', holding);
      bump('roster_confirmed');
    } else {
      bump('roster_placeholder_directory_superseded');
    }
  }

  // Paid strong-model holdings fill only seats that are currently empty and not intentionally
  // empty (holds, clashes/disputes, vacancies, court cases / winner holds). They never overwrite,
  // displace, or alter an existing listed holder even when carrying a newer reading date.
  if (strongModelHoldings.length > 0) {
    const strongByOffice = new Map<
      string,
      Map<string, { readonly holding: RosterHolding; readonly key: string }>
    >();
    for (const found of strongModelHoldings) {
      const holding = withoutContactData(found);
      if (holding === null) {
        bump('roster_personal');
        continue;
      }
      if (holding !== found) bump('roster_contact_trimmed');
      const key = holderNameKey(holding.first, holding.last, holding.name);
      if (key === null) continue;
      const byName =
        strongByOffice.get(holding.officeKey) ??
        new Map<string, { readonly holding: RosterHolding; readonly key: string }>();
      if (!byName.has(key)) byName.set(key, { holding, key });
      strongByOffice.set(holding.officeKey, byName);
    }
    for (const [office, candidates] of strongByOffice) {
      const currentRows = currentOn(office);
      const hasHeldOrDisputedRow = currentRows.some(
        (row) =>
          (row.term_ended_on ?? null) !== null ||
          (row.field_meta['person']?.conflict?.length ?? 0) > 0,
      );
      if (
        input.intentionallyEmptyOffices?.has(office) === true ||
        clashedOffices.has(office) ||
        directoryCoveredPlaceholders.has(office) ||
        hasHeldOrDisputedRow
      ) {
        bump('roster_paid_skipped', candidates.size);
        continue;
      }
      const existingNameKeys = new Set(
        currentRows
          .map((row) => keyOf(office, row.person_key))
          .filter((nk): nk is string => nk !== null),
      );
      const existingSeats = new Set(
        currentRows
          .map((row) => normSeat(row.seat_label))
          .filter((seat): seat is string => seat !== null),
      );
      const labeledVacancies = labeledVacanciesByOffice.get(office);
      const unlabeledVacancies = unlabeledVacanciesByOffice.get(office) ?? 0;
      const totalVacancies = (labeledVacancies?.size ?? 0) + unlabeledVacancies;
      const fresh: { readonly holding: RosterHolding; readonly key: string }[] = [];
      let skipped = 0;
      for (const candidate of candidates.values()) {
        const seat = normSeat(candidate.holding.seatLabel);
        if (
          existingNameKeys.has(candidate.key) ||
          (seat !== null && (existingSeats.has(seat) || labeledVacancies?.has(seat) === true))
        ) {
          skipped += 1;
          continue;
        }
        fresh.push(candidate);
      }
      if (fresh.length === 0) {
        if (skipped > 0) bump('roster_paid_skipped', skipped);
        continue;
      }
      const seats = input.seats.get(office) ?? 1;
      const isPlaceholderBody = input.placeholderBodies?.has(office) === true && seats === 1;
      let canSeat = false;
      if (isPlaceholderBody && currentRows.length === 0 && totalVacancies === 0) {
        const urls = new Set(
          fresh
            .map((item) => item.holding.proof.source_url)
            .filter((url): url is string => url !== null),
        );
        canSeat =
          pagePlaceholderSet?.has(office) === true &&
          fresh.length <= PLACEHOLDER_BODY_MAX_SEATS &&
          urls.size === 1 &&
          fresh.every((item) => item.holding.proof.source_url !== null);
      } else {
        const availableEmptySeats = seats - currentRows.length - totalVacancies;
        canSeat = availableEmptySeats > 0 && fresh.length <= availableEmptySeats;
      }
      if (!canSeat) {
        bump('roster_paid_skipped', skipped + fresh.length);
        continue;
      }
      if (skipped > 0) bump('roster_paid_skipped', skipped);
      for (const { holding, key } of fresh) {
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
        const meta: Record<string, FieldMetaRow> = { person: holding.proof };
        if (safeSince !== null && holding.sinceProof !== null) meta['since'] = holding.sinceProof;
        if (safeTermEnd !== null && holding.termEndProof !== null) {
          meta['term_end'] = holding.termEndProof;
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
        if (holding.proof.source_url?.startsWith('https://') && holding.proof.checked_at) {
          attempts.push({
            office,
            method: ATTEMPT_METHOD[holding.kind],
            checked: holding.proof.checked_at,
            digest: evidenceDigest(
              office,
              personKey,
              holding.proof.source_url,
              holding.proof.checked_at,
            ),
            rejected: false,
          });
        }
        bump('roster_new');
      }
    }
  }
  // Merge partial lists (e.g., election winners, appointees, vacancy notices) AFTER the full-list
  // choice above:
  // 1. Partial lists never entered whole-board competition (`compareLists`).
  // 2. Confirm matching sitting members first.
  // 3. When a full list is newer than the partial member's first day of term and lacks that
  //    member (and prints no expired pre-term seat), hold the partial member so someone who left
  //    does not return.
  // 4. Otherwise place into a seat with the same label, an ended-term seat, or an open seat,
  //    removing nobody except the member whose seat was up, never exceeding seat count, and never
  //    combining two partial winner-only lists into a full board when no full list exists.
  if (partialHoldings.length > 0) {
    const insertPartialRow = (holding: RosterHolding, key: string): string => {
      const keyJoin = keyJoinFor(holding.officeKey, key);
      const sharedKey = holding.sharedPersonOfficeKey;
      const primaryMatches =
        sharedKey !== undefined && sharedKey !== holding.officeKey
          ? currentOn(sharedKey).filter((row) => keyOf(sharedKey, row.person_key) === key)
          : [];
      const defaultPersonKey =
        primaryMatches[0]?.person_key ??
        rosterPersonKey(holding.sharedPersonOfficeKey ?? holding.officeKey, key);
      const useJoinedOldKey =
        primaryMatches.length === 0 &&
        keyJoin !== undefined &&
        !people.has(defaultPersonKey) &&
        (people.has(keyJoin.oldPersonKey) ||
          previousPeopleByKey.has(keyJoin.oldPersonKey) ||
          input.registeredPersonKeys?.has(keyJoin.oldPersonKey) === true);
      const personKey = useJoinedOldKey ? keyJoin.oldPersonKey : defaultPersonKey;
      if (useJoinedOldKey) bump('roster_person_key_joined');
      if (!people.has(personKey)) {
        const preservedSlug = useJoinedOldKey
          ? previousPeopleByKey.get(personKey)?.slug
          : undefined;
        people.set(
          personKey,
          BPersonSchema.parse({
            source_key: personKey,
            slug: preservedSlug ?? personSlug(holding.name, personKey),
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
      if (
        safeTermEndedOn !== null &&
        termEndedProof !== null &&
        termEndedProof.source_url !== null
      ) {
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
      if (
        !holding.carried &&
        holding.proof.source_url?.startsWith('https://') &&
        holding.proof.checked_at
      ) {
        attempts.push({
          office: holding.officeKey,
          method: ATTEMPT_METHOD[holding.kind],
          checked: holding.proof.checked_at,
          digest: evidenceDigest(
            holding.officeKey,
            personKey,
            holding.proof.source_url,
            holding.proof.checked_at,
          ),
          rejected: false,
        });
      }
      bump('roster_new');
      return sourceKey;
    };

    const recordPartialHeld = (
      holding: RosterHolding,
      key: string,
      counter: 'roster_partial_held' | 'roster_partial_stale_held',
    ): void => {
      bump(counter);
      if (
        !holding.carried &&
        holding.proof.source_url?.startsWith('https://') &&
        holding.proof.checked_at
      ) {
        attempts.push({
          office: holding.officeKey,
          method: ATTEMPT_METHOD[holding.kind],
          checked: holding.proof.checked_at,
          digest: evidenceDigest(
            holding.officeKey,
            rosterPersonKey(holding.sharedPersonOfficeKey ?? holding.officeKey, key),
            holding.proof.source_url,
            holding.proof.checked_at,
          ),
          rejected: true,
        });
      }
    };

    const partialByOffice = new Map<string, RosterHolding[]>();
    for (const found of partialHoldings) {
      const bucket = partialByOffice.get(found.officeKey) ?? [];
      bucket.push(found);
      partialByOffice.set(found.officeKey, bucket);
    }

    for (const [officeKey, officePartials] of partialByOffice) {
      const officeSeats = input.seats.get(officeKey) ?? 1;
      const isPlaceholderOffice =
        input.placeholderBodies?.has(officeKey) === true && officeSeats === 1;
      const placeholderCap =
        input.placeholderMaxSeats?.get(officeKey) ?? PLACEHOLDER_BODY_MAX_SEATS;
      const labeledVacancies = labeledVacanciesByOffice.get(officeKey);
      const unlabeledVacancies = unlabeledVacanciesByOffice.get(officeKey) ?? 0;
      const maxNamedSeats = isPlaceholderOffice
        ? placeholderCap
        : Math.max(0, officeSeats - totalLabeledVacanciesOf(officeKey) - unlabeledVacancies);

      const initialFullRows = currentOn(officeKey);
      const initialFullKeys = new Set(initialFullRows.map((row) => row.source_key));
      const hasFullList = initialFullRows.length > 0;
      let fullListFreshnessDate: string | null = null;
      for (const row of initialFullRows) {
        const d =
          fullRowFreshness.get(row.source_key) ??
          fullDate(row.field_meta['person']?.checked_at.slice(0, 10));
        if (d !== null && (fullListFreshnessDate === null || d > fullListFreshnessDate)) {
          fullListFreshnessDate = d;
        }
      }

      const cleanedEntries: { readonly holding: RosterHolding; readonly key: string }[] = [];
      for (const found of officePartials) {
        const holding = withoutContactData(found);
        if (holding === null) {
          bump('roster_personal');
          continue;
        }
        if (holding !== found) bump('roster_contact_trimmed');
        const key = holderNameKey(holding.first, holding.last, holding.name);
        if (key === null) continue;
        cleanedEntries.push({ holding, key });
      }

      // First pass: confirm any sitting member already on the board.
      const unmatchedRaw: { readonly holding: RosterHolding; readonly key: string }[] = [];
      for (const entry of cleanedEntries) {
        const keyJoin = keyJoinFor(officeKey, entry.key);
        const same = currentOn(officeKey).filter(
          (row) =>
            keyOf(officeKey, row.person_key) === entry.key ||
            (keyJoin !== undefined && row.person_key === keyJoin.oldPersonKey),
        );
        if (same.length > 0) {
          for (const row of same) {
            confirm(row.source_key, entry.holding.proof.source_url ?? '', entry.holding);
          }
          bump('roster_confirmed');
          continue;
        }
        unmatchedRaw.push(entry);
      }
      if (unmatchedRaw.length === 0) continue;

      // When no full list exists on the office, never combine two partial winner-only lists into
      // a full board together: choose at most the single best partial list to place new names,
      // letting matching names from other partial lists confirm already-seated members.
      let candidates = unmatchedRaw;
      if (!hasFullList) {
        const byPartialList = new Map<
          string,
          {
            readonly listKey: string;
            maxDate: string;
            authority: number;
            readonly members: Set<string>;
            readonly entries: { readonly holding: RosterHolding; readonly key: string }[];
          }
        >();
        for (const entry of unmatchedRaw) {
          const lk = listKeyOfHolding(entry.holding);
          const date =
            fullDate(entry.holding.since) ??
            fullDate(entry.holding.listedOn) ??
            entry.holding.proof.checked_at;
          const auth = authorityOfKind(entry.holding.kind);
          let bucket = byPartialList.get(lk);
          if (bucket === undefined) {
            bucket = {
              listKey: lk,
              maxDate: date,
              authority: auth,
              members: new Set(),
              entries: [],
            };
            byPartialList.set(lk, bucket);
          } else {
            if (date > bucket.maxDate) bucket.maxDate = date;
            if (auth > bucket.authority) bucket.authority = auth;
          }
          bucket.members.add(entry.key);
          bucket.entries.push(entry);
        }
        if (byPartialList.size >= 2) {
          const listOrder = [...byPartialList.values()]
            .filter((list) => list.members.size <= maxNamedSeats)
            .sort(
              (a, b) =>
                b.maxDate.localeCompare(a.maxDate) ||
                b.authority - a.authority ||
                b.members.size - a.members.size,
            );
          const top = listOrder[0];
          const second = listOrder[1];
          const clearWinner =
            top !== undefined &&
            (second === undefined ||
              top.maxDate !== second.maxDate ||
              top.authority !== second.authority ||
              top.members.size !== second.members.size)
              ? top
              : null;
          if (clearWinner === null) {
            for (const entry of unmatchedRaw) {
              recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
            }
            continue;
          }
          candidates = clearWinner.entries;
          const winningKeys = clearWinner.members;
          for (const [lk, bucket] of byPartialList) {
            if (lk === clearWinner.listKey) continue;
            for (const entry of bucket.entries) {
              if (!winningKeys.has(entry.key)) {
                recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
              }
            }
          }
        }
      }

      // Deduplicate unmatched partial entries by normalized person name (newest first).
      const partialRankDate = (h: RosterHolding): string =>
        fullDate(h.since) ?? fullDate(h.listedOn) ?? h.proof.checked_at;
      const dedupByPerson = new Map<
        string,
        { readonly holding: RosterHolding; readonly key: string }
      >();
      for (const entry of [...candidates].sort((a, b) =>
        partialRankDate(b.holding).localeCompare(partialRankDate(a.holding)),
      )) {
        if (!dedupByPerson.has(entry.key)) dedupByPerson.set(entry.key, entry);
      }

      // Rule 4: when a full list is newer than the first day of the partial member's term and
      // omits that member (with no expired pre-term seat left on the full list), the partial name
      // waits so a past winner who later left does not return.
      const eligible: { readonly holding: RosterHolding; readonly key: string }[] = [];
      for (const entry of dedupByPerson.values()) {
        const partialTermStart = fullDate(entry.holding.since) ?? fullDate(entry.holding.listedOn);
        if (
          hasFullList &&
          partialTermStart !== null &&
          fullListFreshnessDate !== null &&
          fullListFreshnessDate > partialTermStart
        ) {
          const targetSeat = normSeat(entry.holding.seatLabel);
          const relevantFullRows =
            targetSeat !== null
              ? initialFullRows.filter((row) => normSeat(row.seat_label) === targetSeat)
              : initialFullRows;
          const hasExpiredPreTermRow = relevantFullRows.some(
            (row) =>
              (row.term_ended_on !== undefined &&
                row.term_ended_on !== null &&
                row.term_ended_on < partialTermStart) ||
              (row.term_end !== null && row.term_end < partialTermStart),
          );
          if (!hasExpiredPreTermRow) {
            recordPartialHeld(entry.holding, entry.key, 'roster_partial_stale_held');
            continue;
          }
        }
        eligible.push(entry);
      }
      if (eligible.length === 0) continue;

      // Step E: replace a sitting full-list member carrying the exact same seat label.
      const seatCounts = new Map<string, number>();
      for (const entry of eligible) {
        const seat = normSeat(entry.holding.seatLabel);
        if (seat !== null) seatCounts.set(seat, (seatCounts.get(seat) ?? 0) + 1);
      }
      const remaining: { readonly holding: RosterHolding; readonly key: string }[] = [];
      for (const entry of eligible) {
        const targetSeat = normSeat(entry.holding.seatLabel);
        if (targetSeat === null) {
          remaining.push(entry);
          continue;
        }
        if (!isSingleSeatLabel(officeKey, targetSeat)) {
          const seatCap = labelSeatCapacity(officeKey, targetSeat);
          const seatVacancies = labeledVacancies?.get(targetSeat) ?? 0;
          if (currentCountForLabel(officeKey, targetSeat) + seatVacancies < seatCap) {
            remaining.push(entry);
            continue;
          }
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
          continue;
        }
        if (labeledVacancies?.has(targetSeat) === true || (seatCounts.get(targetSeat) ?? 0) > 1) {
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
          continue;
        }
        const matchingRows = currentOn(officeKey).filter(
          (row) => initialFullKeys.has(row.source_key) && normSeat(row.seat_label) === targetSeat,
        );
        if (matchingRows.length === 0) {
          remaining.push(entry);
          continue;
        }
        if (matchingRows.length > 1) {
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
          continue;
        }
        const [target] = matchingRows;
        if (target === undefined) continue;
        const partialTermStart = fullDate(entry.holding.since) ?? fullDate(entry.holding.listedOn);
        const canReplaceSeat =
          (target.since === null || partialTermStart === null || target.since < partialTermStart) &&
          (partialTermStart !== null ||
            (target.term_ended_on ?? null) !== null ||
            target.seat_up_next === true ||
            fullListFreshnessDate === null ||
            fullListFreshnessDate <= entry.holding.proof.checked_at.slice(0, 10));
        if (!canReplaceSeat) {
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
          continue;
        }
        rows.delete(target.source_key);
        current.get(officeKey)?.delete(target.source_key);
        insertPartialRow(entry.holding, entry.key);
        bump('roster_partial_replaced');
      }

      if (remaining.length === 0) continue;

      // Step F: fill open seats or unambiguously replace ended-term seats without evicting
      // sitting members whose seat was not up and without ever exceeding seat count.
      const liveRows = currentOn(officeKey);
      const openSeats =
        isPlaceholderOffice && hasFullList ? 0 : Math.max(0, maxNamedSeats - liveRows.length);
      let earliestPartialTermStart: string | null = null;
      for (const entry of remaining) {
        const d = fullDate(entry.holding.since) ?? fullDate(entry.holding.listedOn);
        if (d !== null && (earliestPartialTermStart === null || d < earliestPartialTermStart)) {
          earliestPartialTermStart = d;
        }
      }
      const endedRows = liveRows.filter(
        (row) =>
          initialFullKeys.has(row.source_key) &&
          ((row.term_ended_on ?? null) !== null ||
            row.seat_up_next === true ||
            (earliestPartialTermStart !== null &&
              row.term_end !== null &&
              row.term_end < earliestPartialTermStart)),
      );

      if (remaining.length <= openSeats) {
        for (const entry of remaining) {
          insertPartialRow(entry.holding, entry.key);
        }
      } else if (
        endedRows.length > 0 &&
        remaining.length <= openSeats + endedRows.length &&
        remaining.length - openSeats === endedRows.length
      ) {
        for (const ended of endedRows) {
          rows.delete(ended.source_key);
          current.get(officeKey)?.delete(ended.source_key);
          bump('roster_partial_replaced');
        }
        for (const entry of remaining) {
          insertPartialRow(entry.holding, entry.key);
        }
      } else if (
        !hasFullList &&
        openSeats > 0 &&
        remaining.length <= officeSeats &&
        totalLabeledVacanciesOf(officeKey) + unlabeledVacancies > 0
      ) {
        for (const entry of remaining.slice(0, openSeats)) {
          insertPartialRow(entry.holding, entry.key);
        }
        for (const entry of remaining.slice(openSeats)) {
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
        }
      } else {
        for (const entry of remaining) {
          recordPartialHeld(entry.holding, entry.key, 'roster_partial_held');
        }
      }
    }
  }

  // Results-derived holders confirm a holder of the same name on the office; they never place one.
  for (const derived of input.derived) {
    const allowRaise = !resolvedClashOffices.has(derived.officeKey);
    for (const row of currentOn(derived.officeKey)) {
      if (keyOf(derived.officeKey, row.person_key) === derived.nameKey) {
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
    overfullHolds,
    ...(singleSeatConflicts.length > 0 ? { singleSeatConflicts } : {}),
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

/** What is left of the last run's `list_names`. */
type ListNamesBefore = {
  readonly rows: readonly ListNamesRow[];
  /** Why the state's file is gone; every list then counts as read for the first time. */
  readonly lost: 'damaged' | 'missing' | null;
};

/**
 * Reads the last run's `list_names`. A file that cannot be read is kept under another name, since
 * this run writes a new one, and either loss is told in the run's result.
 */
async function listNamesBefore(
  ctx: RunContext,
  state: string,
  dryRun: boolean,
): Promise<ListNamesBefore> {
  const name = S09_LOCAL_FILES.listNames;
  try {
    const rows = await loadStageRows(ctx, 's09-local', state, name, ListNamesRowSchema);
    return { rows: rows ?? [], lost: null };
  } catch (error) {
    if (!isUnreadable(error)) throw error;
  }
  const bytes = await ctx.bucket.getBytes(
    bucketKeys.stageOut('s09-local', state, stageFileObjectName(name)),
  );
  const lost = bytes === null ? 'missing' : 'damaged';
  ctx.log.warn('local.list_names_lost', { state, reason: lost });
  if (bytes !== null && !dryRun) {
    await ctx.bucket.putBytes(
      bucketKeys.stageOut(
        's09-local',
        state,
        stageFileObjectName(`${name}_damaged_${ctx.today.replaceAll('-', '_')}`),
      ),
      bytes,
      'application/gzip',
    );
  }
  return { rows: [], lost };
}

type RosterInputs = {
  readonly vacancies: readonly VacancyRow[];
  readonly refs: readonly OfficeRefRow[];
  readonly officeRows: readonly BOffice[];
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly previousPeople?: readonly BPerson[];
  readonly previousOfficeholders?: readonly BOfficeholder[];
  readonly previousHolderNames?: ReadonlyMap<string, string>;
  /** Since when each list gave its names, as the run before wrote it. */
  readonly listNames: ListNamesBefore;
};

/**
 * Builds post-election term handover records for offices that had a recent regular election whose
 * new term has started on or before `today`, attaching certified winners from stage 7 results when
 * available so `bodyFacts` holds unchanged undated pages past the handover date.
 */
export function buildRecentTermStarts(input: {
  readonly offices: readonly Pick<BOffice, 'slug' | 'office_type_id'>[];
  readonly refs: readonly OfficeRefRow[];
  readonly template: TermStartTemplate | null;
  readonly elections: readonly Pick<
    BElection,
    'office_key' | 'election_date' | 'kind' | 'elects_outright'
  >[];
  readonly results: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'certified' | 'candidates'
  >[];
  readonly today: string;
}): Map<string, RecentOfficeTermStart> {
  const termStartRules = resolveTermStarts(input.offices, input.refs, input.template);
  const winnersByOfficeDate = new Map<string, Set<string>>();
  const losersByOfficeDate = new Map<string, Set<string>>();
  for (const result of input.results) {
    if (!result.certified || !result.candidates) continue;
    const key = `${result.office_key}|${result.election_date}`;
    for (const candidate of result.candidates) {
      if (!candidate.name) continue;
      const target = candidate.winner ? winnersByOfficeDate : losersByOfficeDate;
      let set = target.get(key);
      if (set === undefined) {
        set = new Set<string>();
        target.set(key, set);
      }
      set.add(candidate.name);
    }
  }

  const recentTermStarts = new Map<string, RecentOfficeTermStart>();
  for (const office of input.offices) {
    const rule = termStartRules.get(office.slug) ?? null;
    if (rule === null) continue;
    const evaluated = computeRecentTermStart({
      office: { slug: office.slug },
      rule,
      elections: input.elections,
      today: input.today,
    });
    if (evaluated.kind !== 'started') continue;
    const resultKey = `${office.slug}|${evaluated.electionDate}`;
    const winners = winnersByOfficeDate.get(resultKey);
    const losers = losersByOfficeDate.get(resultKey);
    const isMiJanSchoolHandover =
      office.slug.startsWith('mi-') &&
      (office.office_type_id === 'school-board' ||
        office.office_type_id === 'community-college-board') &&
      evaluated.termStartsOn.endsWith('-01-01');
    recentTermStarts.set(office.slug, {
      electionDate: evaluated.electionDate,
      termStartsOn: evaluated.termStartsOn,
      enforcedOn: evaluated.enforcedOn,
      ...(isMiJanSchoolHandover
        ? {
            changeAfter: `${evaluated.termStartsOn.slice(0, 4)}-01-11`,
            requirePostMeetingChangeOrTerm: true,
          }
        : {}),
      ...(winners !== undefined && winners.size > 0 ? { certifiedWinners: [...winners] } : {}),
      ...(losers !== undefined && losers.size > 0 ? { certifiedLosers: [...losers] } : {}),
    });
  }
  return recentTermStarts;
}

type RosterOutputs = {
  readonly capacity: readonly CapacityCheck[];
  readonly attempts: readonly Attempt[];
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly vacancies: readonly VacancyRow[];
  readonly facts: readonly Fact[];
  readonly meetingRules: readonly MeetingRuleRow[];
  readonly listNames: readonly ListNamesRow[];
  readonly listDays: readonly ListDayRow[];
  readonly laterVotes: readonly LaterVoteRow[];
  readonly wantedResults: readonly WantedResultRow[];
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
  const unitNameByKey = new Map(units.map((u) => [u.source_key, u.name]));
  const bodyOffices: BodyOffice[] = [...refBySlug.values()].map((ref) => {
    const row = titles.get(ref.slug);
    const title = row?.title ?? null;
    const unitName = unitNameByKey.get(ref.jurisdiction_key);
    const districtBoard = !duplicateKeys.has(ref.slug)
      ? metropolitanDistrict(state, ref, row)
      : undefined;
    const rawLabel = seatLabelOf(title) ?? officeLabel(title, ref.district_key);
    const seatLabel = officeSeatLabel(title, ref.district_key, unitName);
    const named = namedSeatLabel(title, ref.office_type_id, unitName);
    const effective = seatLabel ?? named;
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
      label: effective ?? rawLabel,
      ...(rawLabel !== null && effective === null
        ? { jurisdictionDistrictLabel: true as const }
        : {}),
      ...(title !== null && title !== '' ? { title } : {}),
      ...(row?.placeholder === true ? { placeholder: true as const } : {}),
    };
  });
  const seats = new Map(bodyOffices.map((office) => [office.slug, office.seats]));
  const placeholderBodies = new Set<string>();
  const placeholderPageBodies = new Set<string>();
  const placeholderPartyBodies = new Set<string>();
  const partyChairOffices = new Set<string>();
  const placeholderMaxSeats = new Map<string, number>();
  for (const office of bodyOffices) {
    const row = titles.get(office.slug);
    const ref = refBySlug.get(office.slug);
    const isPartyChair =
      row !== undefined &&
      !duplicateKeys.has(office.slug) &&
      office.officeTypeId === 'party-committee' &&
      office.seats === 1 &&
      /\bchair(?:man|woman|person)?\b/iu.test(row.title);
    if (isPartyChair) {
      partyChairOffices.add(office.slug);
    }
    if (
      !duplicateKeys.has(office.slug) &&
      isUnsizedBody(row) &&
      row !== undefined &&
      row.seats === 1 &&
      row.body_size === null &&
      office.seats === 1 &&
      (ref?.body_size ?? null) === null
    ) {
      if (
        PLACEHOLDER_BODY_OFFICE_TYPES.has(office.officeTypeId) ||
        (PLACEHOLDER_PARTY_OFFICE_TYPES.has(office.officeTypeId) &&
          !isPartyChair &&
          !row.district_key.startsWith('tiger:vtd:'))
      ) {
        placeholderBodies.add(office.slug);
        if (PLACEHOLDER_PAGE_OFFICE_TYPES.has(office.officeTypeId)) {
          placeholderPageBodies.add(office.slug);
        }
        const partyLimit = partyCommitteePlaceholderLimit({
          officeTypeId: office.officeTypeId,
          title: row.title,
          districtKey: row.district_key,
          isPartyChair,
        });
        if (partyLimit !== null) {
          placeholderMaxSeats.set(office.slug, partyLimit);
        }
      } else if (!isPartyChair) {
        const officerLimit = unsizedMultiSeatOfficerLimit(
          office.officeTypeId,
          row.title,
          unitNameByKey.get(office.jurisdictionKey),
        );
        if (officerLimit !== null) {
          placeholderBodies.add(office.slug);
          placeholderMaxSeats.set(office.slug, officerLimit);
        }
      }
      // Scope the uncapped party-committee unsized pass strictly to town, ward, township,
      // municipal, legislative-district, convention-delegate, and state party committees (never
      // precinct committee offices or single-seat chair offices) so precinct offices keep their
      // stricter per-precinct seat cap.
      if (
        PLACEHOLDER_PARTY_OFFICE_TYPES.has(office.officeTypeId) &&
        !isPartyChair &&
        !row.district_key.startsWith('tiger:vtd:') &&
        !/\bprecinct\b/iu.test(row.title) &&
        /\b(?:(?:town|ward|township|municipal|state(?:\s+(?:central|executive))?|senatorial(?:\s+district)?(?:\s+executive)?|representative\s+district|delegate\s+executive|congressional\s+executive)\s+committee|ward\s+or\s+township\s+committeeperson|state\s+convention\s+delegate|assembly\s+district\s+delegate)\b/iu.test(
          row.title,
        )
      ) {
        placeholderPartyBodies.add(office.slug);
      }
    }
  }
  const partyPrecinctOffices = collectPartyPrecinctOffices({
    offices: bodyOffices,
    records: titles,
    refs: refBySlug,
    duplicates: duplicateKeys,
  });
  const holdings: RosterHolding[] = [];
  const directoryVacancies: VacancyRow[] = [];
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
    const watershed = await savedKsWatershed(ctx);
    if (watershed) {
      const saved = ksWatershedSeats({
        report: watershed,
        refs: input.refs,
        records: titles,
        duplicates: duplicateKeys,
        units,
        today: ctx.today,
        now: ctx.now,
      });
      const readCount = watershed.districts.reduce((sum, d) => sum + d.members.length, 0);
      add('ks_watershed_', {
        districts: watershed.districts.length,
        read: readCount,
        placed: saved.length,
      });
      appendAll(holdings, saved);
      record(
        ksWatershed.key,
        { read_on: watershed.captured_at.slice(0, 10) },
        ksWatershed.url,
        watershed.edition_date?.slice(0, 4) ?? watershed.captured_at.slice(0, 4),
      );
    }
  }
  const facts: Fact[] = [];
  const meetingRules: MeetingRuleRow[] = [];
  const meetingRuleKeys = new Set<string>();
  const pushMeetingRule = (row: MeetingRuleRow): void => {
    const key = `${row.office_key}|${row.raw}`;
    if (meetingRuleKeys.has(key)) return;
    meetingRuleKeys.add(key);
    meetingRules.push(row);
  };
  const pushMeetingRuleFromFact = (fact: Fact): void => {
    if (fact.field !== 'meeting_times') return;
    const raw = fact.evidence.quote?.trim() ?? '';
    const sourceUrl = fact.evidence.source_url;
    if (raw === '' || sourceUrl === null || looksPersonal(raw)) return;
    const rule = parseMeetingRule(raw);
    const classList = Array.isArray(fact.value) ? fact.value : null;
    const parsed = MeetingRuleRowSchema.safeParse({
      office_key: fact.key,
      raw: rule.raw,
      weeks: [...rule.weeks],
      days: [...rule.days],
      hours: [...rule.hours],
      week: rule.week,
      day: rule.day,
      hour: rule.hour,
      place: rule.place,
      classes: classList,
      source_url: sourceUrl,
      quote: raw,
      checked_at: fact.evidence.checked_at,
    });
    if (parsed.success) pushMeetingRule(parsed.data);
  };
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
  let txWaterChangedDistricts: ReadonlySet<string> = new Set();
  if (state === 'TX' && water) {
    const check = await refreshed(
      ctx,
      state,
      'tx_water',
      TexasWaterSchema,
      weekly,
      async () => {
        const rows = await water(ctx);
        return rows === null ? null : rows.map((row) => stripTxWaterContactFields(row));
      },
      dryRun,
    );
    if (check.read) {
      record(TX_WATER_SOURCE, check.read, TX_WATER_PAGE);
      txWaterChangedDistricts = check.fresh
        ? changedTxWaterDistricts(check.previous?.payload, check.read.payload)
        : new Set();
      add('tx_water_', {
        districts: check.read.payload.length,
        refreshed: Number(check.fresh),
        changed: txWaterChangedDistricts.size,
      });
      // Include both Active and Inactive districts so per-district reports can track dormant
      // districts with running terms and exclude dissolved districts (`Date Ended`).
      txWaterTargets = check.read.payload.map((row) => ({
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
    if (
      !txSosPrecinctPeriod(ctx.today) ||
      !input.refs.some(
        (r) =>
          r.ramp === 'precinct' &&
          r.office_type_id === 'party-precinct-committee' &&
          r.district_key.startsWith('precinct:TX:'),
      )
    ) {
      idleTx.add(TX_SOS_PRECINCT_CHAIRS.key);
    }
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
  const azMaricopaJusticesDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'AZ') return false;
    const status = stored?.payload.outcomes[AZ_MARICOPA_JUSTICES.key];
    if (status === undefined || status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[AZ_MARICOPA_JUSTICES.key] ?? stored?.read_at;
    return isAzMaricopaJusticesTermRefreshDue(checked, ctx.today);
  };
  const wiMunicipalJudgesDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'WI') return false;
    const status = stored?.payload.outcomes[WI_MUNICIPAL_JUDGES.key];
    if (status === undefined || status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[WI_MUNICIPAL_JUDGES.key] ?? stored?.read_at;
    return isWiMunicipalJudgesDailyRefreshDue(checked, ctx.today);
  };
  const liveReadAudits = new Map<string, DirectoryReadAudit>();
  const flCddSitesDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'FL' || !flCddSitesDailyWindow(ctx.today)) return false;
    const status = stored?.payload.outcomes[FL_CDD_SITES.key];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[FL_CDD_SITES.key] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const utUacDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'UT') return false;
    const status = stored?.payload.outcomes[UT_UAC_COUNTY_DIRECTORY.key];
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[UT_UAC_COUNTY_DIRECTORY.key] ?? stored?.read_at;
    return isUtUacDailyRefreshDue(checked, ctx.now);
  };
  const hasLargeBoardBook =
    (await boardBookBoardsForState(state).catch(() => [])).length > DEFAULT_BOARDBOOK_MAX_BOARDS;
  const boardBookRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (!hasLargeBoardBook) return false;
    const tracks =
      deps.directories === LOCAL_ROSTERS.directories ||
      stored?.payload.outcomes[BOARDBOOK_KEY] !== undefined;
    if (!tracks) return false;
    const status = stored?.payload.outcomes[BOARDBOOK_KEY];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[BOARDBOOK_KEY] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const keystoneRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'PA') return false;
    const tracks =
      deps.directories === LOCAL_ROSTERS.directories ||
      stored?.payload.outcomes[KEYSTONE_AGENDA_KEY] !== undefined;
    if (!tracks) return false;
    const status = stored?.payload.outcomes[KEYSTONE_AGENDA_KEY];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[KEYSTONE_AGENDA_KEY] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const okSaiDailyDue = (stored: RosterRead<StoredDirectories> | null, key: string): boolean => {
    if (state !== 'OK') return false;
    const tracks =
      deps.directories === LOCAL_ROSTERS.directories || stored?.payload.outcomes[key] !== undefined;
    if (!tracks) return false;
    const status = stored?.payload.outcomes[key];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[key] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const paLiquidFuelsDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean => {
    if (state !== 'PA') return false;
    const tracks =
      deps.directories === LOCAL_ROSTERS.directories ||
      stored?.payload.outcomes[PA_LIQUID_FUELS_AUDITS.key] !== undefined;
    if (!tracks) return false;
    const status = stored?.payload.outcomes[PA_LIQUID_FUELS_AUDITS.key];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[PA_LIQUID_FUELS_AUDITS.key] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const discoveredPartyPrecinctsDailyDue = (
    stored: RosterRead<StoredDirectories> | null,
  ): boolean => {
    const status = stored?.payload.outcomes[DISCOVERED_PARTY_PRECINCTS_KEY];
    if (status === undefined) return false;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked =
      stored?.payload.attempted_at?.[DISCOVERED_PARTY_PRECINCTS_KEY] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const rotatingDirectoryDailyDue = (
    stored: RosterRead<StoredDirectories> | null,
    key: string,
    enabled: boolean,
  ): boolean => {
    if (!enabled) return false;
    const tracks =
      deps.directories === LOCAL_ROSTERS.directories || stored?.payload.outcomes[key] !== undefined;
    if (!tracks) return false;
    const status = stored?.payload.outcomes[key];
    if (status === undefined) return true;
    if (status === 'refused' || status === 'terms_refused') return false;
    const checked = stored?.payload.attempted_at?.[key] ?? stored?.read_at;
    return checked === undefined || rosterDue(checked.slice(0, 10), ctx.today, 1);
  };
  const hasLargeCivicClerk =
    (await loadCivicClerkTenants().catch(() => [])).filter((t) => t.state === state).length +
      (await loadDiscoveredCivicClerkPortals().catch(() => [])).filter((p) => p.state === state)
        .length >
    DEFAULT_CIVICCLERK_MAX_TENANTS;
  const hasLargeOnBoardGov =
    matchOnBoardGovTenantsToUnits(await loadOnBoardGovTenants().catch(() => []), units).length >
    DEFAULT_ONBOARDGOV_MAX_TENANTS;
  const civicClerkRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, CIVICCLERK_ROSTERS_KEY, hasLargeCivicClerk);
  const onBoardGovRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, ONBOARDGOV_KEY, hasLargeOnBoardGov);
  const alAlmRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, AL_ALM_MUNICIPAL.key, state === 'AL');
  const msMmlRotatingDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, MS_MML_TOWN_PAGES.key, state === 'MS');
  const flAuditorMunicipalDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, FL_AUDITOR_MUNICIPAL.key, state === 'FL');
  const coOsaFilingsDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, CO_OSA_FILINGS.key, state === 'CO');
  const njMuniHubDailyDue = (stored: RosterRead<StoredDirectories> | null): boolean =>
    rotatingDirectoryDailyDue(stored, NJ_MUNIHUB_BONDS.key, state === 'NJ');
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
          ((inAncPeriod(ctx.today) && stored?.payload.outcomes[DC_ANC.key] === undefined) ||
            ancDailyDue(ctx.today, stored))) ||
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
          (stored?.payload.outcomes[SUSSEX_COMMITTEE.key] === undefined ||
            stored.payload.outcomes[SUSSEX_REPUBLICAN_COMMITTEE.key] === undefined)) ||
        (state === 'NJ' &&
          NJ_SALEM_PARTY_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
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
          paPrecinctBoardPeriod(ctx.today) &&
          PA_PRECINCT_OFFICER_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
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
          NJ_PARTY_BATCH16_SOURCES.some(
            (s) =>
              s.key !== 'nj-somerset-democratic-committee' &&
              stored?.payload.outcomes[s.key] === undefined,
          )) ||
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
        (deps.directories === LOCAL_ROSTERS.directories &&
          state === 'PA' &&
          paCountyCommitteesPeriod(ctx.today) &&
          PA_COUNTY_COMMITTEES_SOURCES.some(
            (s) => stored?.payload.outcomes[s.key] === undefined,
          )) ||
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
          state === 'AL' &&
          alStatePartyPeriod(ctx.today) &&
          STATE_PARTY_COMMITTEE_SOURCES.some(
            (s) => s.state === 'AL' && stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          state === 'CT' &&
          ctStatePartyPeriod(ctx.today) &&
          STATE_PARTY_COMMITTEE_SOURCES.some(
            (s) => s.state === 'CT' && stored?.payload.outcomes[s.key] === undefined,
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
        (state === 'NJ' &&
          njBergenBallotsPeriod(ctx.today) &&
          NJ_BERGEN_BALLOT_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'MI' &&
          miPartyBatch17Period(ctx.today) &&
          MI_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'IL' &&
          ilPartyBatch17Period(ctx.today) &&
          IL_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'CA' &&
          caPartyBatch17Period(ctx.today) &&
          CA_PARTY_BATCH17_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
        (state === 'CA' &&
          caCountyCentralCommitteePeriod(ctx.today) &&
          CA_COUNTY_CENTRAL_COMMITTEE_SOURCES.some(
            (s) => stored?.payload.outcomes[s.key] === undefined,
          )) ||
        (deps.directories === LOCAL_ROSTERS.directories &&
          ((state === 'CA' &&
            caCiveraPartyPeriod(ctx.today) &&
            CA_CIVERA_PARTY_SOURCES.some((s) => stored?.payload.outcomes[s.key] === undefined)) ||
            (state === 'KS' &&
              ((ksIkeLabPeriod(ctx.today) &&
                KS_IKELAB_PARTY_SOURCES.some(
                  (s) => stored?.payload.outcomes[s.key] === undefined,
                )) ||
                (ksLvtPartyPeriod(ctx.today) &&
                  KS_LVT_PARTY_SOURCES.some(
                    (s) => stored?.payload.outcomes[s.key] === undefined,
                  )) ||
                (ksResultsBatch24Period(ctx.today) &&
                  KS_RESULTS_BATCH24_SOURCES.some(
                    (s) => stored?.payload.outcomes[s.key] === undefined,
                  )) ||
                (ksPartyRosterPeriod(ctx.today) &&
                  KS_PARTY_ROSTER_SOURCES.some(
                    (s) => stored?.payload.outcomes[s.key] === undefined,
                  )))) ||
            (state === 'MO' &&
              moStCharlesPeriod(ctx.today) &&
              MO_ST_CHARLES_PARTY_SOURCES.some(
                (s) => stored?.payload.outcomes[s.key] === undefined,
              )) ||
            (state === 'MT' &&
              mtSilverBowPeriod(ctx.today) &&
              MT_SILVER_BOW_PARTY_SOURCES.some(
                (s) => stored?.payload.outcomes[s.key] === undefined,
              )))) ||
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
          txSosPrecinctPeriod(ctx.today) &&
          stored?.payload.outcomes[TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key] === undefined) ||
        (state === 'TX' &&
          txSosPrecinctPeriod(ctx.today) &&
          !idleTx.has(TX_SOS_PRECINCT_CHAIRS.key) &&
          stored?.payload.outcomes[TX_SOS_PRECINCT_CHAIRS.key] === undefined) ||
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
        (deps.directories === LOCAL_ROSTERS.directories &&
          gatedPartyDirectoryRefreshDue(state, ctx.today, stored)) ||
        txWaterDailyDue(stored) ||
        azMaricopaJusticesDue(stored) ||
        wiMunicipalJudgesDue(stored) ||
        flCddSitesDailyDue(stored) ||
        utUacDailyDue(stored) ||
        boardBookRotatingDailyDue(stored) ||
        keystoneRotatingDailyDue(stored) ||
        paLiquidFuelsDailyDue(stored) ||
        okSaiDailyDue(stored, OK_SAI_TOWN_BUDGETS.key) ||
        okSaiDailyDue(stored, OK_SCHOOL_AUDITS.key) ||
        discoveredPartyPrecinctsDailyDue(stored) ||
        civicClerkRotatingDailyDue(stored) ||
        onBoardGovRotatingDailyDue(stored) ||
        alAlmRotatingDailyDue(stored) ||
        msMmlRotatingDailyDue(stored) ||
        flAuditorMunicipalDailyDue(stored) ||
        coOsaFilingsDailyDue(stored) ||
        njMuniHubDailyDue(stored) ||
        (() => {
          const registered = DIRECTORY_READERS[state] ?? [];
          const tracksRegistered =
            deps.directories === LOCAL_ROSTERS.directories ||
            registered.some(([key]) => stored?.payload.outcomes[key] !== undefined);
          return (
            tracksRegistered &&
            registered.some(
              ([key]) =>
                !GATED_DIRECTORY_READERS.has(key) &&
                !isSourceDeferredByEditionDate(key, ctx.today) &&
                stored?.payload.outcomes[key] === undefined,
            )
          );
        })()
      );
    },
    async (stored) => {
      const { skip, retry } = directorySchedule(stored, ctx.now, days, ctx.isCi);
      if (manualAvailable) skip.delete(MO_MANUAL.key);
      if (txWaterDailyDue(stored)) skip.delete(TX_TCEQ_WATER_REPORTS.key);
      if (azMaricopaJusticesDue(stored)) skip.delete(AZ_MARICOPA_JUSTICES.key);
      if (wiMunicipalJudgesDue(stored)) skip.delete(WI_MUNICIPAL_JUDGES.key);
      if (utUacDailyDue(stored)) skip.delete(UT_UAC_COUNTY_DIRECTORY.key);
      if (state === 'DC' && ancDailyDue(ctx.today, stored)) skip.delete(DC_ANC.key);
      if (flCddSitesDailyDue(stored)) skip.delete(FL_CDD_SITES.key);
      if (boardBookRotatingDailyDue(stored)) skip.delete(BOARDBOOK_KEY);
      if (keystoneRotatingDailyDue(stored)) skip.delete(KEYSTONE_AGENDA_KEY);
      if (paLiquidFuelsDailyDue(stored)) skip.delete(PA_LIQUID_FUELS_AUDITS.key);
      if (okSaiDailyDue(stored, OK_SAI_TOWN_BUDGETS.key)) skip.delete(OK_SAI_TOWN_BUDGETS.key);
      if (okSaiDailyDue(stored, OK_SCHOOL_AUDITS.key)) skip.delete(OK_SCHOOL_AUDITS.key);
      if (discoveredPartyPrecinctsDailyDue(stored)) skip.delete(DISCOVERED_PARTY_PRECINCTS_KEY);
      if (civicClerkRotatingDailyDue(stored)) skip.delete(CIVICCLERK_ROSTERS_KEY);
      if (onBoardGovRotatingDailyDue(stored)) skip.delete(ONBOARDGOV_KEY);
      if (alAlmRotatingDailyDue(stored)) skip.delete(AL_ALM_MUNICIPAL.key);
      if (msMmlRotatingDailyDue(stored)) skip.delete(MS_MML_TOWN_PAGES.key);
      if (flAuditorMunicipalDailyDue(stored)) skip.delete(FL_AUDITOR_MUNICIPAL.key);
      if (coOsaFilingsDailyDue(stored)) skip.delete(CO_OSA_FILINGS.key);
      if (njMuniHubDailyDue(stored)) skip.delete(NJ_MUNIHUB_BONDS.key);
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
      // Run slow rotating readers (large BoardBook states, PA Keystone Agenda, OK SAI PDFs) in
      // Phase 2 after checkpointing completed Phase 1 directories to S3, so an interruption never
      // loses completed readers and OK SAI can skip already-read report PDFs.
      const runPhase2BoardBook =
        deps.directories === LOCAL_ROSTERS.directories &&
        hasLargeBoardBook &&
        units.length > 0 &&
        !skip.has(BOARDBOOK_KEY);
      const runPhase2Keystone =
        deps.directories === LOCAL_ROSTERS.directories &&
        state === 'PA' &&
        units.length > 0 &&
        !skip.has(KEYSTONE_AGENDA_KEY);
      const runPhase2PaLiquidFuels =
        deps.directories === LOCAL_ROSTERS.directories &&
        state === 'PA' &&
        !skip.has(PA_LIQUID_FUELS_AUDITS.key);
      const runPhase2OkSaiTowns =
        deps.directories === LOCAL_ROSTERS.directories &&
        state === 'OK' &&
        !skip.has(OK_SAI_TOWN_BUDGETS.key);
      const runPhase2OkSchoolAudits =
        deps.directories === LOCAL_ROSTERS.directories &&
        state === 'OK' &&
        !skip.has(OK_SCHOOL_AUDITS.key);
      const deferredPhase2Keys = new Set<string>();
      if (runPhase2BoardBook) deferredPhase2Keys.add(BOARDBOOK_KEY);
      if (runPhase2Keystone) deferredPhase2Keys.add(KEYSTONE_AGENDA_KEY);
      if (runPhase2PaLiquidFuels) deferredPhase2Keys.add(PA_LIQUID_FUELS_AUDITS.key);
      if (runPhase2OkSaiTowns) deferredPhase2Keys.add(OK_SAI_TOWN_BUDGETS.key);
      if (runPhase2OkSchoolAudits) deferredPhase2Keys.add(OK_SCHOOL_AUDITS.key);
      for (const key of deferredPhase2Keys) skip.add(key);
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
      const readerUnits = enrichUnitsWithCountyKey(units, input.refs);
      const seatCountByUnit = new Map<string, number>();
      for (const ref of input.refs) {
        if (!PLACEHOLDER_BODY_OFFICE_TYPES.has(ref.office_type_id)) continue;
        if (titles.get(ref.slug)?.placeholder === true) continue;
        seatCountByUnit.set(
          ref.jurisdiction_key,
          (seatCountByUnit.get(ref.jurisdiction_key) ?? 0) + ref.seats,
        );
      }
      const reads = await deps.directories(
        ctx,
        state,
        skip,
        readerUnits,
        state === 'TX' ? txTaxTargets({ units, refs: input.refs, records: titles }) : [],
        state === 'MI' ? mtaTargets({ units, refs: input.refs, records: titles }) : [],
        state === 'IA' || state === 'SC'
          ? municipalMayorTargets({ units, refs: input.refs, records: titles }, state)
          : [],
        state === 'TX' && !runTxWater ? txWaterTargets : [],
        seatCountByUnit,
      );
      // A host stop may leave some groups unread. Keep their old receipts,
      // including the original dates, without marking them attempted today.
      for (const key of profileGroups) {
        if (reads.some((r) => r.directory === key)) continue;
        skip.add(key);
        retry.delete(key);
      }
      for (const key of deferredPhase2Keys) skip.delete(key);
      const attemptedAt: Record<string, string> = {};
      const retriedOn: Record<string, string> = {};
      const readerChecks: NonNullable<StoredDirectories['reader_checks']> = {};
      const rows: DirectoryHolder[] = [];
      const outcomes: Record<string, string> = {};
      const retainedChecks: Record<string, string> = {};
      const editionChangedOn: Record<string, string> = stored?.payload.edition_changed_on
        ? { ...stored.payload.edition_changed_on }
        : {};
      const personKeyChanges: NonNullable<StoredDirectories['person_key_changes']> = {};
      const txWaterCheckedOn: Record<string, string> = stored?.payload.tx_water_checked_on
        ? { ...stored.payload.tx_water_checked_on }
        : {};
      const checkedReportUrls: Record<string, string[]> = {};
      if (stored?.payload.checked_report_urls) {
        for (const [k, urls] of Object.entries(stored.payload.checked_report_urls)) {
          checkedReportUrls[k] = [...urls];
        }
      }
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
          const priorChanges = stored.payload.person_key_changes?.[key];
          if (priorChanges && priorChanges.length > 0) personKeyChanges[key] = priorChanges;
          if (stored.payload.retried_on?.[key] === ctx.today) retriedOn[key] = ctx.today;
          appendAll(rows, prior.get(key) ?? []);
        }
      }
      let dropped = 0;
      const silentEmptyAlarms: SilentEmptyDirectoryAlarm[] = [];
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
        if (read.kind === 'ok' && read.audit !== undefined) {
          liveReadAudits.set(key, read.audit);
        }
        const previous = prior.get(key) ?? [];
        const silentEmpty = detectSilentEmptyDirectoryRead(read);
        if (silentEmpty !== null) {
          silentEmptyAlarms.push(silentEmpty);
          outcomes[key] = 'format';
          ctx.log.warn('local.directory_silent_empty_alarm', {
            state,
            directory: key,
            fetchedBytes: silentEmpty.fetchedBytes,
            documents: silentEmpty.documents,
            previousRows: previous.length,
          });
          const priorStatus = stored?.payload.outcomes[key];
          const priorAt =
            priorStatus === 'ok' || priorStatus === 'ok_partly_refused'
              ? (stored?.payload.attempted_at?.[key] ?? stored?.read_at)
              : stored?.payload.retained_checks?.[key];
          if (priorAt !== undefined && previous.length > 0) {
            retainedChecks[key] = priorAt;
            const priorChanges = stored?.payload.person_key_changes?.[key];
            if (priorChanges && priorChanges.length > 0) personKeyChanges[key] = priorChanges;
            appendAll(rows, previous);
          }
          return;
        }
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
            const priorChanges = stored?.payload.person_key_changes?.[key];
            if (priorChanges && priorChanges.length > 0) personKeyChanges[key] = priorChanges;
            appendAll(rows, previous);
            const silentHost = buildSilentDirectoryHost({
              directory: key,
              state,
              host: hostName(previous[0]?.source_url ?? null) ?? 'unknown',
              lastReadOn: at,
              cachedRows: previous.length,
              today: ctx.today,
              keepDays: ROSTER_KEEP_DAYS,
            });
            ctx.log.warn('local.directory_silent_copy', silentHost);
          }
          const cachedRows = keep ? previous.length : 0;
          ctx.log.warn(
            'local.directory_read_not_ok',
            buildNonOkDirectoryReadLogFields({
              state,
              read,
              outcome: outcomes[key] ?? outcomeOf(read),
              previousRows: previous.length,
              cachedRows,
            }),
          );
          if (previous.length > 0)
            ctx.log.warn('local.directory_interrupted', {
              state,
              directory: key,
              outcome: read.kind,
              previousRows: previous.length,
              cachedRows,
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
          const withoutEmail = stripLeadingEmailPrefix(row.holder.full);
          const stripped = stripTrailingOfficeRole(withoutEmail);
          if (withoutEmail === row.holder.full && stripped.role === null) return row;
          const nextHolder = holderName(stripped.name);
          if (nextHolder === null) return row;
          return {
            ...row,
            holder: nextHolder,
            role: row.role ?? stripped.role,
          };
        });
        const guard = validateRosterRead({
          rows: cleanedRows,
          onStoppedRow: ({ word, list, office }) => {
            ctx.log.warn('local.directory_guard_stopped_row', {
              state,
              word,
              list,
              office,
            });
          },
        });
        if (guard.holdBook) {
          counts['directory_guard_book_held'] = (counts['directory_guard_book_held'] ?? 0) + 1;
          ctx.log.warn('local.directory_guard_book_held', {
            state,
            list: key,
            offices: guard.violations
              .filter((v) => v.guard === 'over_seat_book')
              .map((v) => v.office ?? ''),
          });
          return;
        }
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
        const previousFirstSeen = new Map<string, string>();
        const firstSeenKeyOf = (holder: DirectoryHolder): string =>
          [
            holder.unit_name.trim().toLowerCase(),
            holder.unit_kind ?? '',
            (holder.office_title ?? '').trim().toLowerCase(),
            (holder.seat ?? '').trim().toLowerCase(),
            (holder.name ?? '').trim().toLowerCase(),
          ].join('|');
        for (const prev of previous) {
          if (prev.name === null) continue;
          const seenKey = firstSeenKeyOf(prev);
          const seenDate = prev.first_seen_on ?? prev.read_on;
          const existing = previousFirstSeen.get(seenKey);
          if (existing === undefined || seenDate < existing) {
            previousFirstSeen.set(seenKey, seenDate);
          }
        }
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
          else {
            const firstSeenOn =
              kept.name !== null
                ? (previousFirstSeen.get(firstSeenKeyOf(kept)) ?? kept.read_on)
                : undefined;
            const stamped: DirectoryHolder =
              firstSeenOn !== undefined ? { ...kept, first_seen_on: firstSeenOn } : kept;
            if (term)
              freshHolders.push({
                ...stamped,
                council_term: {
                  termEnd: term.termEnd,
                  sourceUrl: term.sourceUrl,
                  quote: term.quote,
                },
              });
            else freshHolders.push(stamped);
          }
        }
        const priorStatus = stored?.payload.outcomes[key];
        const priorAt =
          priorStatus === 'ok' || priorStatus === 'ok_partly_refused'
            ? (stored?.payload.attempted_at?.[key] ?? stored?.read_at)
            : stored?.payload.retained_checks?.[key];
        let mergedSucceeded: Set<string> | null = null;
        if (key === TX_TCEQ_WATER_REPORTS.key) {
          mergedSucceeded = new Set<string>(txWaterSucceeded ?? []);
          for (const row of read.rows) {
            const districtNumber = tceqDistrictNumberOfRow(row);
            if (districtNumber !== null) mergedSucceeded.add(districtNumber);
          }
          appendAll(rows, mergeTxTceqWaterRows(previous, freshHolders, mergedSucceeded));
        } else if (key === PA_PRECINCT_OFFICERS.key) {
          appendAll(
            rows,
            mergePaPrecinctOfficerRows(previous, freshHolders, [...read.failed, ...read.refused]),
          );
        } else if (key === BOARDBOOK_KEY || key === KEYSTONE_AGENDA_KEY) {
          appendAll(rows, mergeBoardBookRows(previous, freshHolders));
        } else if (key === CIVICCLERK_ROSTERS_KEY) {
          appendAll(rows, mergeCivicClerkRows(previous, freshHolders));
        } else if (key === ONBOARDGOV_KEY) {
          appendAll(rows, mergeOnBoardGovRows(previous, freshHolders));
        } else if (key === AL_ALM_MUNICIPAL.key) {
          appendAll(rows, mergeAlAlmRows(previous, freshHolders));
        } else if (key === MS_MML_TOWN_PAGES.key) {
          appendAll(rows, mergeMsMmlRows(previous, freshHolders));
        } else if (key === FL_AUDITOR_MUNICIPAL.key) {
          appendAll(rows, mergeFlAuditorMunicipalRows(previous, freshHolders));
        } else if (key === CO_OSA_FILINGS.key) {
          appendAll(rows, mergeCoOsaFilingsRows(previous, freshHolders));
        } else if (key === NJ_MUNIHUB_BONDS.key) {
          appendAll(rows, mergeNjMuniHubBondRows(previous, freshHolders));
        } else if (key === PA_LIQUID_FUELS_AUDITS.key) {
          appendAll(rows, mergePaLiquidFuelsRows(previous, freshHolders));
        } else if (key === NE_BUDGET_MINUTES.key) {
          appendAll(rows, mergeNeBudgetMinutesRows(previous, freshHolders));
        } else if (key === OK_SCHOOL_AUDITS.key) {
          appendAll(rows, mergeOkSchoolAuditRows(previous, freshHolders));
        } else if (key === OK_SAI_TOWN_BUDGETS.key) {
          appendAll(rows, mergeOkSaiTownBudgetRows(previous, freshHolders));
        } else if (key === DISCOVERED_PARTY_PRECINCTS_KEY) {
          appendAll(rows, mergeDiscoveredPartyPrecinctRows(previous, freshHolders));
        } else if (isMta(key)) {
          const read = new Set(freshHolders.map((row) => row.source_url));
          const kept = previous.filter((row) => !read.has(row.source_url));
          appendAll(rows, freshHolders);
          appendAll(rows, kept);
          if (kept.length > 0)
            ctx.log.warn('local.directory_towns_kept', {
              state,
              directory: key,
              rows: kept.length,
            });
        } else if (
          key === GA_APPELLATE_JUDGES.key &&
          (read.refused.length > 0 || read.failed.length > 0)
        ) {
          const refreshedTitles = new Set(
            freshHolders
              .map((row) => row.office_title)
              .filter((title): title is string => title !== null),
          );
          const kept = previous
            .filter((row) => row.office_title === null || !refreshedTitles.has(row.office_title))
            .map((row) =>
              row.saved_at !== undefined || priorAt === undefined
                ? row
                : { ...row, saved_at: priorAt },
            );
          appendAll(rows, freshHolders);
          appendAll(rows, kept);
          if (kept.length > 0) {
            ctx.log.warn('local.directory_partial_kept', {
              state,
              directory: key,
              freshRows: freshHolders.length,
              keptRows: kept.length,
            });
          }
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
        const ancNewTermTransition =
          key === DC_ANC.key &&
          ctx.today >= ANC_TERM_START &&
          accepted > 0 &&
          previous.length > 0 &&
          previous.every((r) => r.read_on < ANC_TERM_START);
        if (
          !ancNewTermTransition &&
          shouldKeepPreviousDirectoryRows(previous.length, accepted) &&
          priorAt !== undefined
        ) {
          rows.length = start;
          outcomes[key] = 'format';
          retainedChecks[key] = priorAt;
          const priorChanges = stored?.payload.person_key_changes?.[key];
          if (priorChanges && priorChanges.length > 0) personKeyChanges[key] = priorChanges;
          appendAll(rows, previous);
          ctx.log.warn('local.directory_rows_preserved', {
            state,
            directory: key,
            previousRows: previous.length,
            currentRows: accepted,
          });
        } else {
          const prevHolderKeys = new Set(
            previous.filter((r) => r.name !== null).map((r) => firstSeenKeyOf(r)),
          );
          const mergedHolderKeys = new Set(
            rows
              .slice(start)
              .filter((r) => r.name !== null)
              .map((r) => firstSeenKeyOf(r)),
          );
          if (
            prevHolderKeys.size > 0 &&
            (prevHolderKeys.size !== mergedHolderKeys.size ||
              [...prevHolderKeys].some((k) => !mergedHolderKeys.has(k)))
          ) {
            editionChangedOn[key] = ctx.today;
          }
          if (read.personKeyChanges && read.personKeyChanges.length > 0) {
            personKeyChanges[key] = read.personKeyChanges.map((change) => ({
              person_id: change.personId,
              old_name: change.oldName,
              new_name: change.newName,
              old_name_key: change.oldNameKey,
              new_name_key: change.newNameKey,
            }));
          }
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
      const pendingPhase2Keys = new Set<string>(deferredPhase2Keys);
      if (runTxWater) pendingPhase2Keys.add(TX_TCEQ_WATER_REPORTS.key);
      const writeDirectoryCheckpoint = async (): Promise<void> => {
        if (dryRun) return;
        const checkpointRows: DirectoryHolder[] = [];
        appendAll(checkpointRows, rows);
        const checkpointOutcomes: Record<string, string> = { ...outcomes };
        const checkpointAttemptedAt: Record<string, string> = { ...attemptedAt };
        const checkpointRetriedOn: Record<string, string> = { ...retriedOn };
        const checkpointReaderChecks: NonNullable<StoredDirectories['reader_checks']> = {
          ...readerChecks,
        };
        const checkpointRetainedChecks: Record<string, string> = { ...retainedChecks };
        if (stored) {
          for (const pendingKey of pendingPhase2Keys) {
            const priorStatus = stored.payload.outcomes[pendingKey];
            if (priorStatus === undefined) continue;
            checkpointOutcomes[pendingKey] = priorStatus;
            const priorCheck = stored.payload.reader_checks?.[pendingKey];
            if (priorCheck) checkpointReaderChecks[pendingKey] = priorCheck;
            checkpointAttemptedAt[pendingKey] =
              stored.payload.attempted_at?.[pendingKey] ?? stored.read_at;
            const priorRetained = stored.payload.retained_checks?.[pendingKey];
            if (priorRetained) checkpointRetainedChecks[pendingKey] = priorRetained;
            if (stored.payload.retried_on?.[pendingKey] === ctx.today) {
              checkpointRetriedOn[pendingKey] = ctx.today;
            }
            appendAll(checkpointRows, prior.get(pendingKey) ?? []);
          }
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
              ...(Object.keys(editionChangedOn).length
                ? { edition_changed_on: editionChangedOn }
                : {}),
              ...(Object.keys(txWaterCheckedOn).length
                ? { tx_water_checked_on: txWaterCheckedOn }
                : {}),
              ...(Object.keys(checkedReportUrls).length
                ? { checked_report_urls: checkedReportUrls }
                : {}),
              ...(Object.keys(personKeyChanges).length
                ? { person_key_changes: personKeyChanges }
                : {}),
            },
          },
          StoredDirectoriesSchema,
        );
      };
      const recordCheckedReportUrls = (key: string, newlyRead: ReadonlySet<string>): void => {
        if (newlyRead.size === 0) return;
        const merged = new Set<string>(checkedReportUrls[key] ?? []);
        for (const url of newlyRead) merged.add(url);
        checkedReportUrls[key] = [...merged].sort().slice(0, 5_000);
      };
      const boardBookUnits = units.map((u) => ({
        source_key: u.source_key,
        state: u.state,
        name: u.name,
      }));
      if (runPhase2BoardBook) {
        await writeDirectoryCheckpoint();
        let boardBookRead: DirectoryRead | null;
        try {
          boardBookRead = await readBoardBookStateRosters(ctx, state, boardBookUnits, {
            maxBoards: DEFAULT_BOARDBOOK_MAX_BOARDS,
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: BOARDBOOK_KEY,
            errorClass: errorClassOf(error),
          });
          boardBookRead = { kind: 'failed', directory: BOARDBOOK_KEY };
        }
        if (boardBookRead !== null) {
          await ingestDirectoryRead(boardBookRead);
        }
        pendingPhase2Keys.delete(BOARDBOOK_KEY);
      }
      if (runPhase2Keystone) {
        await writeDirectoryCheckpoint();
        let keystoneRead: DirectoryRead | null;
        try {
          keystoneRead = await readKeystonePaSchoolBoards(ctx, boardBookUnits, {
            maxBoards: DEFAULT_BOARDBOOK_MAX_BOARDS,
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: KEYSTONE_AGENDA_KEY,
            errorClass: errorClassOf(error),
          });
          keystoneRead = { kind: 'failed', directory: KEYSTONE_AGENDA_KEY };
        }
        if (keystoneRead !== null) {
          await ingestDirectoryRead(keystoneRead);
        }
        pendingPhase2Keys.delete(KEYSTONE_AGENDA_KEY);
      }
      if (runPhase2PaLiquidFuels) {
        await writeDirectoryCheckpoint();
        const priorUrls = new Set<string>([
          ...(checkedReportUrls[PA_LIQUID_FUELS_AUDITS.key] ?? []),
          ...(prior.get(PA_LIQUID_FUELS_AUDITS.key) ?? []).map((r) => r.source_url),
        ]);
        const newlyReadUrls = new Set<string>();
        let paLiquidFuelsRead: DirectoryRead;
        try {
          paLiquidFuelsRead = await readPaLiquidFuelsAudits(ctx, {
            maxReports: DEFAULT_PA_LIQUID_FUELS_MAX_REPORTS,
            skipReportUrls: priorUrls,
            onReportRead: (url) => {
              newlyReadUrls.add(url);
            },
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: PA_LIQUID_FUELS_AUDITS.key,
            errorClass: errorClassOf(error),
          });
          paLiquidFuelsRead = { kind: 'failed', directory: PA_LIQUID_FUELS_AUDITS.key };
        }
        await ingestDirectoryRead(paLiquidFuelsRead);
        if (paLiquidFuelsRead.kind === 'ok' && outcomes[PA_LIQUID_FUELS_AUDITS.key] !== 'format') {
          recordCheckedReportUrls(PA_LIQUID_FUELS_AUDITS.key, newlyReadUrls);
        }
        pendingPhase2Keys.delete(PA_LIQUID_FUELS_AUDITS.key);
      }
      if (runPhase2OkSaiTowns) {
        await writeDirectoryCheckpoint();
        const priorUrls = new Set<string>([
          ...(checkedReportUrls[OK_SAI_TOWN_BUDGETS.key] ?? []),
          ...(prior.get(OK_SAI_TOWN_BUDGETS.key) ?? []).map((r) => r.source_url),
        ]);
        const newlyReadUrls = new Set<string>();
        let okSaiTownsRead: DirectoryRead;
        try {
          okSaiTownsRead = await readOkSaiTownBudgets(ctx, {
            maxReports: DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS,
            skipReportUrls: priorUrls,
            onReportRead: (url) => {
              newlyReadUrls.add(url);
            },
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: OK_SAI_TOWN_BUDGETS.key,
            errorClass: errorClassOf(error),
          });
          okSaiTownsRead = { kind: 'failed', directory: OK_SAI_TOWN_BUDGETS.key };
        }
        await ingestDirectoryRead(okSaiTownsRead);
        if (okSaiTownsRead.kind === 'ok' && outcomes[OK_SAI_TOWN_BUDGETS.key] !== 'format') {
          recordCheckedReportUrls(OK_SAI_TOWN_BUDGETS.key, newlyReadUrls);
        }
        pendingPhase2Keys.delete(OK_SAI_TOWN_BUDGETS.key);
      }
      if (runPhase2OkSchoolAudits) {
        await writeDirectoryCheckpoint();
        const priorUrls = new Set<string>([
          ...(checkedReportUrls[OK_SCHOOL_AUDITS.key] ?? []),
          ...(prior.get(OK_SCHOOL_AUDITS.key) ?? []).map((r) => r.source_url),
        ]);
        const newlyReadUrls = new Set<string>();
        let okSchoolAuditsRead: DirectoryRead;
        try {
          okSchoolAuditsRead = await readOkSchoolAudits(ctx, {
            maxReports: DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS,
            skipReportUrls: priorUrls,
            onReportRead: (url) => {
              newlyReadUrls.add(url);
            },
          });
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory: OK_SCHOOL_AUDITS.key,
            errorClass: errorClassOf(error),
          });
          okSchoolAuditsRead = { kind: 'failed', directory: OK_SCHOOL_AUDITS.key };
        }
        await ingestDirectoryRead(okSchoolAuditsRead);
        if (okSchoolAuditsRead.kind === 'ok' && outcomes[OK_SCHOOL_AUDITS.key] !== 'format') {
          recordCheckedReportUrls(OK_SCHOOL_AUDITS.key, newlyReadUrls);
        }
        pendingPhase2Keys.delete(OK_SCHOOL_AUDITS.key);
      }
      if (runTxWater) {
        // Persist all non-TCEQ Texas directories (and any prior water district rows) before
        // starting the per-district water report batch, so an interruption never loses them.
        await writeDirectoryCheckpoint();
        const priorTxWaterRows = prior.get(TX_TCEQ_WATER_REPORTS.key) ?? [];
        const checkedByDistrict = txTceqDistrictLastChecked(priorTxWaterRows, txWaterCheckedOn);
        const succeededDistricts = new Set<string>();
        let txWaterRead: DirectoryRead;
        try {
          txWaterRead = await txWaterReader(ctx, txWaterTargets, {
            maxDistricts: deps.txWaterMaxDistricts ?? DEFAULT_TX_TCEQ_WATER_MAX_DISTRICTS,
            checkedByDistrict,
            ...(txWaterChangedDistricts.size > 0
              ? { changedDistricts: txWaterChangedDistricts }
              : {}),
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
        pendingPhase2Keys.delete(TX_TCEQ_WATER_REPORTS.key);
      }
      counts['directory_rows_unkept'] = dropped;
      counts['directory_retries'] = retry.size;
      counts['directory_reused'] = skip.size;
      counts['directory_silent_empty_alarms'] = silentEmptyAlarms.length;
      if (silentEmptyAlarms.length > 0) {
        checks.push({
          name: 'directory_silent_empty',
          passed: false,
          detail: silentEmptyAlarms
            .map((a) => `${a.directory}(bytes=${String(a.fetchedBytes)})`)
            .join(', '),
        });
      }
      return {
        rows,
        outcomes,
        ...(skip.size ? { attempted_at: attemptedAt } : {}),
        ...(Object.keys(retriedOn).length ? { retried_on: retriedOn } : {}),
        ...(Object.keys(readerChecks).length ? { reader_checks: readerChecks } : {}),
        ...(Object.keys(retainedChecks).length ? { retained_checks: retainedChecks } : {}),
        ...(Object.keys(editionChangedOn).length ? { edition_changed_on: editionChangedOn } : {}),
        ...(Object.keys(txWaterCheckedOn).length ? { tx_water_checked_on: txWaterCheckedOn } : {}),
        ...(Object.keys(checkedReportUrls).length
          ? { checked_report_urls: checkedReportUrls }
          : {}),
        ...(Object.keys(personKeyChanges).length ? { person_key_changes: personKeyChanges } : {}),
      };
    },
    dryRun,
  );
  const stateResults = await rowsOf(ctx, 's07-results', state, 'results', BResultSchema);
  const officeSlugRegistry = await loadSlugRegistry(ctx.bucket, 'offices');
  const slugIdentityIndex =
    officeSlugRegistry.size > 0 ? buildSlugIdentityIndex(officeSlugRegistry) : undefined;
  const winnerSeats = buildWinnerSeatIndex(stateResults, refBySlug, slugIdentityIndex);
  const officeTitleBySlug = new Map([...titles].map(([slug, rec]) => [slug, rec.title]));
  const arStateResults =
    state === 'AR' && ctx.today > AR_COUNTY_TERM_END ? stateResults : undefined;
  const arMunicipalBallot =
    arStateResults !== undefined
      ? arMunicipalNov2026BallotOutcomes(arStateResults, refBySlug)
      : undefined;
  const filterArkansasMunicipalHoldings = (
    items: readonly RosterHolding[],
    updatedUrls?: ReadonlySet<string>,
  ): RosterHolding[] => {
    if (state !== 'AR') return [...items];
    const out: RosterHolding[] = [];
    for (const item of items) {
      const ref = refBySlug.get(item.officeKey);
      if (
        ref === undefined ||
        (ref.office_type_id !== 'city-council' && ref.office_type_id !== 'mayor')
      ) {
        out.push(item);
        continue;
      }
      const decision = evaluateArkansasMunicipalHolding({
        today: ctx.today,
        officeSlug: item.officeKey,
        unitKey: ref.jurisdiction_key,
        officeSeats: ref.seats,
        holder: {
          first: item.first,
          middle: item.middle,
          last: item.last,
          suffix: item.suffix,
        },
        since: item.since,
        termEnd: item.termEnd,
        pageUpdatedAfterTurnover:
          item.proof.source_url !== null && updatedUrls?.has(item.proof.source_url) === true,
        ballot: arMunicipalBallot,
      });
      if (decision.status === 'drop') {
        counts[`ar_municipal_dropped_${decision.reason}`] =
          (counts[`ar_municipal_dropped_${decision.reason}`] ?? 0) + 1;
        continue;
      }
      if (decision.status === 'held') {
        counts['ar_municipal_held'] = (counts['ar_municipal_held'] ?? 0) + 1;
        out.push({ ...item, termEndedOn: decision.termEndedOn });
        continue;
      }
      out.push(item);
    }
    return out;
  };
  let directoryPlacementTelemetry: readonly DirectoryMatchTelemetry[] | undefined;
  if (directories.read !== null) {
    // Only roster placement gets the extra party units. Civic discovery keeps the base units.
    const directoryUnits = [...units, ...parties];
    const kyCountyDirectoryKeys = new Set<string>([
      KY_KACO_OFFICIALS.key,
      KY_DOR_PVA.key,
      ...kySources.map((s) => s.key),
    ]);
    const needsCertifiedWinners =
      (state === 'CA' &&
        directories.read.payload.rows.some((r) => r.directory === CA_OCDE_SCHOOL_BOARDS.key)) ||
      (state === 'KY' &&
        ctx.today >= KY_PVA_NEW_TERM_START &&
        directories.read.payload.rows.some((r) => kyCountyDirectoryKeys.has(r.directory))) ||
      (ctx.today > '2026-12-31' &&
        (state === 'AR' ||
          state === 'TX' ||
          state === 'KY' ||
          state === 'WI' ||
          state === 'DC' ||
          directories.read.payload.rows.some((r) => singleCountySource(r.directory))));
    const kyCertifiedNov2026Winners =
      state === 'KY' &&
      ctx.today >= KY_PVA_NEW_TERM_START &&
      directories.read.payload.rows.some((r) => kyCountyDirectoryKeys.has(r.directory))
        ? kyCertifiedNov2026WinnersByOffice(stateResults)
        : undefined;
    const meCertifiedNov2026Winners =
      state === 'ME' &&
      ctx.today >= ME_COUNTY_NEW_TERM_START &&
      directories.read.payload.rows.some(
        (r) =>
          r.directory === ME_MCCA_COUNTY_OFFICIALS.key ||
          r.directory === ME_MPA_DISTRICT_ATTORNEYS.key,
      )
        ? meCertifiedNov2026WinnersByOffice(stateResults)
        : undefined;
    const arCertified2026Ballot =
      state === 'AR' &&
      directories.read.payload.rows.some(
        (r) =>
          r.directory === AR_AAC_COUNTY_OFFICERS.key ||
          arCounties.some((county) => county.key === r.directory),
      )
        ? arCertified2026CountyBallot(stateResults)
        : undefined;
    const certifiedWinners = needsCertifiedWinners
      ? indexCertifiedWinnersByOffice(stateResults)
      : undefined;
    const dcAncTurnover =
      state === 'DC' &&
      ctx.today >= ANC_TERM_START &&
      directories.read.payload.rows.some((r) => r.directory === DC_ANC.key)
        ? ((await loadDcAncTurnoverContext(ctx)) ?? undefined)
        : undefined;
    const placed = placeDirectoryRows({
      ...(input.previousHolderNames !== undefined
        ? { existingHolderKeysByOffice: input.previousHolderNames }
        : {}),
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
      ...(arCertified2026Ballot !== undefined
        ? { arCertified2026CountyBallot: arCertified2026Ballot }
        : {}),
      ...(certifiedWinners !== undefined ? { certifiedWinners } : {}),
      ...(directories.read.payload.edition_changed_on !== undefined
        ? { editionChangedOn: directories.read.payload.edition_changed_on }
        : {}),
      ...(dcAncTurnover !== undefined ? { dcAncTurnover } : {}),
      ...(winnerSeats.size > 0 ? { winnerSeats } : {}),
      ...(meCertifiedNov2026Winners !== undefined ? { meCertifiedNov2026Winners } : {}),
      refs: input.refs,
      records: titles,
      rows:
        state === 'WY'
          ? preferWyBudgetFormDirectoryHolders(
              directories.read.payload.rows,
              COUNTY_LOCAL_DIRECTORY_KEYS,
            )
          : directories.read.payload.rows,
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
    if (state === 'SD' || state === 'ND' || state === 'MN') {
      const targetUnits =
        state === 'MN' ? filterMnNovemberTownUnits(directoryUnits) : directoryUnits;
      for (const saved of await savedPlainsTownships(ctx, state)) {
        const rows = saved.rows.map(directoryHolderOf).filter((r) => r !== null);
        const first = rows[0];
        if (!first) continue;
        const fromSave = placeDirectoryRows({
          refs: input.refs,
          records: titles,
          rows,
          outcomes: { [saved.report.item_id]: 'ok' },
          units: targetUnits,
          offices: bodyOffices,
          checkedAt: saved.checkedAt,
          today: ctx.today,
        });
        add('townships_saved_', fromSave.counts);
        appendAll(holdings, fromSave.holdings);
        appendAll(facts, fromSave.facts);
        appendAll(listed, fromSave.listed);
        record(
          saved.report.item_id,
          first,
          saved.report.source_url,
          saved.report.edition_year !== null ? String(saved.report.edition_year) : undefined,
        );
      }
    }
    add('directory_', placed.counts);
    directoryPlacementTelemetry = placed.telemetry;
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
    const countyDirectoryAudit = buildCountyDirectoryAuditReport({
      state,
      refs: input.refs,
      outcomes: directories.read.payload.outcomes,
      rows: directories.read.payload.rows,
      placedHoldings: placed.holdings,
      telemetry: placed.telemetry,
      readAudits: liveReadAudits,
    });
    if (countyDirectoryAudit.length > 0) {
      ctx.log.info('local.county_directory_audit', {
        state,
        lists: countyDirectoryAudit,
      });
    }
    const revizeDirSlice = selectRotatingRevizeDirectoryLeads({
      state,
      today: ctx.today,
    });
    if (revizeDirSlice.leads.length > 0) {
      ctx.log.info('local.discovered_revize_directory_leads', {
        state,
        total_eligible: revizeDirSlice.totalEligible,
        slice_index: revizeDirSlice.sliceIndex,
        total_slices: revizeDirSlice.totalSlices,
        leads: revizeDirSlice.leads.map((lead) => ({
          url: lead.url,
          host: lead.host,
          slug: lead.slug,
          year_hint: lead.yearHint,
          verified: lead.verified,
        })),
      });
    }
    const modeledUnitKeys = new Set(input.officeRows.map((o) => o.jurisdiction_key));
    const numberedFamilies = groupNumberedBodyFamilies(
      units
        .filter((u) => u.kind === 'special_district')
        .map((u) => ({
          unitKey: u.source_key,
          state: u.state,
          countyFips: countyOf(u) ?? '',
          legalName: u.name,
          active: u.census_active !== false,
          hasModeledOffice: modeledUnitKeys.has(u.source_key),
        })),
    );
    const activeUnmodeledFamilies = numberedFamilies.reduce(
      (sum, f) => sum + f.activeUnmodeledCount,
      0,
    );
    const inactiveSiblingFamilies = numberedFamilies.reduce(
      (sum, f) => sum + f.inactiveWithActiveSiblingCount,
      0,
    );
    if (numberedFamilies.length > 0) {
      ctx.log.info('local.numbered_body_families', {
        state,
        families: numberedFamilies.length,
        activeUnmodeled: activeUnmodeledFamilies,
        inactiveWithActiveSibling: inactiveSiblingFamilies,
      });
    }
    appendAll(holdings, placed.holdings);
    appendAll(directoryVacancies, placed.vacancies);
    appendAll(facts, placed.facts);
    for (const ruleRow of placed.meetingRules) pushMeetingRule(ruleRow);
    appendAll(linkAttempts, placed.attempts);
    appendAll(rosterZeroYields, placed.zeroYields);
    appendAll(listed, placed.listed);
    for (const [unit, list] of Object.entries(placed.candidates)) {
      const known = candidates[unit] ?? [];
      for (const candidate of list) {
        const existingIdx = known.findIndex((row) => row.url === candidate.url);
        if (existingIdx >= 0) {
          const existing = known[existingIdx];
          if (
            existing !== undefined &&
            candidate.pages !== undefined &&
            candidate.pages.length > 0
          ) {
            const merged = [...(existing.pages ?? [])].slice(0, MAX_SITE_CANDIDATE_PAGES);
            for (const page of candidate.pages) {
              if (merged.length >= MAX_SITE_CANDIDATE_PAGES) break;
              if (!merged.some((p) => p.url === page.url)) merged.push(page);
            }
            known[existingIdx] = { ...existing, pages: merged };
          }
        } else if (known.length < 8) {
          known.push(
            candidate.pages !== undefined && candidate.pages.length > MAX_SITE_CANDIDATE_PAGES
              ? { ...candidate, pages: candidate.pages.slice(0, MAX_SITE_CANDIDATE_PAGES) }
              : candidate,
          );
        }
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
  // Feed address-only held discovery registries (held boards, council minutes, other-lane URLs,
  // county local-vote papers, and free newspaper RSS feeds) into stage 9 site candidates and logs.
  try {
    const held = loadHeldDiscoveriesSync();
    const knownUnitKeys = new Set(units.map((u) => u.source_key));
    const unitKeyByOfficeSlug = new Map<string, string>();
    for (const [slug, ref] of refBySlug.entries()) {
      unitKeyByOfficeSlug.set(slug, ref.jurisdiction_key);
    }
    const countyNameByKey = new Map<string, string>();
    for (const unit of units) {
      if (unit.kind === 'county') countyNameByKey.set(unit.source_key, unit.name);
    }
    const heldUnitIndex = buildHeldBoardUnitKeyIndex({
      unitKeyByOfficeSlug,
      jurisdictions: units.map((unit) => ({
        source_key: unit.source_key,
        state: unit.state,
        kind: unit.kind,
        name: unit.name,
        county: unit.parent_key !== null ? (countyNameByKey.get(unit.parent_key) ?? null) : null,
      })),
    });
    let heldCandidateSites = 0;
    const pushHeldCandidate = (unitKey: string, url: string) => {
      if (!knownUnitKeys.has(unitKey)) return;
      const normalizedUrl = url.startsWith('http://')
        ? `https://${url.slice('http://'.length)}`
        : url;
      if (!normalizedUrl.startsWith('https://') || forbiddenPlatformOfUrl(normalizedUrl) !== null) {
        return;
      }
      const existing = candidates[unitKey] ?? [];
      if (existing.some((c) => c.url === normalizedUrl) || existing.length >= 8) return;
      candidates[unitKey] = [...existing, { url: normalizedUrl, found_via: 'state_directory' }];
      heldCandidateSites += 1;
    };
    for (const entry of held.heldBoards.entries) {
      if (entry.state !== state) continue;
      const unitKey = resolveHeldBoardUnitKey(entry, heldUnitIndex);
      if (unitKey !== null) {
        pushHeldCandidate(unitKey, entry.url);
      }
    }
    let singleBoardWatchSites = 0;
    for (const entry of held.singleBoardWatches.entries) {
      if (
        entry.state === state &&
        entry.free_recurring &&
        entry.check_verdict !== 'refused' &&
        entry.check_verdict !== 'gone_404' &&
        entry.page_kind !== 'login_walled_news'
      ) {
        const beforeCount = heldCandidateSites;
        pushHeldCandidate(entry.unit_key, entry.url);
        if (heldCandidateSites > beforeCount) singleBoardWatchSites += 1;
      }
    }
    for (const entry of held.councilMinutes.entries) {
      if (entry.state === state) {
        pushHeldCandidate(entry.unit_key, entry.url);
      }
    }
    for (const entry of held.otherLanes.entries) {
      if (entry.state === state && /^census:\d{6}$/u.test(entry.unit_key)) {
        pushHeldCandidate(entry.unit_key, entry.url);
      }
    }
    const stateCountyPapers = countyPapersForState(state, held);
    const stateRssFeeds = vacancyRssFeedsForState(state, held);
    if (
      heldCandidateSites > 0 ||
      singleBoardWatchSites > 0 ||
      stateCountyPapers.countyPapers.length > 0 ||
      stateCountyPapers.multiBoardDirectories.length > 0 ||
      stateRssFeeds.length > 0
    ) {
      add('held_', {
        candidate_sites: heldCandidateSites,
        single_board_watches: singleBoardWatchSites,
        county_papers: stateCountyPapers.countyPapers.length,
        multi_board_directories: stateCountyPapers.multiBoardDirectories.length,
        vacancy_rss_feeds: stateRssFeeds.length,
      });
    }
  } catch {
    // Optional held-discovery registries cannot break stage 9 when absent in isolated fixtures.
  }
  if (!dryRun && Object.keys(candidates).length > 0) {
    try {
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
    } catch (error) {
      ctx.log.warn('local.site_candidates_write_failed', {
        state,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const template = await readTemplateOutput(ctx, state);
  const stateTemplate =
    template?.state === state && template.template.state === state ? template.template : null;

  // The governing bodies' own pages (stored by the daily crawl; no request here).
  const schoolMembers: BodyMemberRow[] = [];
  if (!dryRun && (ctx.today.slice(5, 7) === '11' || ctx.today.slice(5, 7) === '12')) {
    await ensurePageIndexSnapshot(ctx.bucket, ctx.today.slice(0, 7), state).catch(() => false);
    if (ctx.today.endsWith('-12-31')) {
      await ensurePageIndexSnapshot(ctx.bucket, ctx.today, state).catch(() => false);
    }
  }
  const bodies = await deps.bodies(ctx, state);
  const arUpdatedBodyUrls =
    state === 'AR'
      ? new Set(
          [...bodies.pages.entries()]
            .filter(([, page]) => pageChangedAfterTermStart(page, AR_NEW_TERM_START))
            .map(([url]) => url),
        )
      : undefined;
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
    const stateElectionsList = await loadStateElections(ctx, state);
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
    const recentTermStarts = buildRecentTermStarts({
      offices: input.officeRows,
      refs: input.refs,
      template: stateTemplate,
      elections: stateElectionsList,
      results: stateResults,
      today: ctx.today,
    });
    const sameNameCounty = buildStageSameNameCountyGuard(state, units, input.refs);
    const read = bodyFacts({
      state,
      bodies: bodies.bodies.filter((b) => !txStateManagedUnits.has(b.unit_key)),
      offices: bodyOffices,
      pages: bodies.pages,
      today: ctx.today,
      placeholderBodies: placeholderPageBodies,
      ...(winnerKeys.size > 0 ? { winnerKeys } : {}),
      ...(recentTermStarts.size > 0 ? { recentTermStarts } : {}),
      ...(input.previousHolderNames !== undefined
        ? { existingHolderKeysByOffice: input.previousHolderNames }
        : {}),
      ...(sameNameCounty !== undefined ? { sameNameCounty } : {}),
    });
    add('body_', read.counts);
    appendAll(facts, read.facts);
    for (const fact of read.facts) {
      observeLink(linkAttempts, fact, 'body-page');
      pushMeetingRuleFromFact(fact);
    }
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
      filterArkansasMunicipalHoldings(
        bodyMemberHoldings(read.members.filter((m) => m.family !== 'school_board')),
        arUpdatedBodyUrls,
      ),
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

  // Copy official own-site contact page URLs from stored unit home pages onto offices that do
  // not already have a `contact_url` (any page `bodyFacts` already found stays first; judges and
  // prosecutors are excluded; zero extra HTTP requests).
  const existingContactSlugs = new Set<string>(
    facts
      .filter((fact) => fact.table === 'offices' && fact.field === 'contact_url')
      .map((fact) => fact.key),
  );
  const homePages = await readUnitHomePages(ctx, state, units, bodies.pages);
  if (homePages.size > 0) {
    const peopleByKey = new Map(people.map((p) => [p.source_key, p.name]));
    const peopleByUnit = new Map<string, Set<string>>();
    const recordUnitPerson = (unitKey: string | undefined, name: string | undefined): void => {
      if (unitKey === undefined || name === undefined || name.trim() === '') return;
      let set = peopleByUnit.get(unitKey);
      if (set === undefined) {
        set = new Set<string>();
        peopleByUnit.set(unitKey, set);
      }
      set.add(name);
    };
    for (const h of officeholders) {
      recordUnitPerson(
        refBySlug.get(h.office_key)?.jurisdiction_key,
        peopleByKey.get(h.person_key),
      );
    }
    for (const h of holdings) {
      recordUnitPerson(refBySlug.get(h.officeKey)?.jurisdiction_key, h.name);
    }
    const unitPeopleLists = new Map<string, readonly string[]>(
      [...peopleByUnit.entries()].map(([unitKey, names]) => [unitKey, [...names]]),
    );
    const homeContacts = unitHomePageContactFacts({
      jurisdictions: units,
      offices: bodyOffices,
      pages: homePages,
      existingContactSlugs,
      peopleByUnit: unitPeopleLists,
    });
    add('body_', homeContacts.counts);
    appendAll(facts, homeContacts.facts);
    for (const fact of homeContacts.facts) {
      observeLink(linkAttempts, fact, 'body-page');
    }
  }

  // Stage 6's roster pages.
  const knownPageMayors = new Map<string, KnownUnitMayor>();
  const priorPeopleByKey = new Map(people.map((person) => [person.source_key, person]));
  const recordKnownMayor = (unitKey: string, nameKeyVal: string | null, readOn: string): void => {
    if (nameKeyVal === null || readOn === '') return;
    const prev = knownPageMayors.get(unitKey);
    if (prev === undefined || readOn > prev.readOn) {
      knownPageMayors.set(unitKey, { nameKey: nameKeyVal, readOn });
    }
  };
  for (const row of officeholders) {
    if (row.until !== null) continue;
    const ref = refBySlug.get(row.office_key);
    if (ref?.office_type_id !== 'mayor') continue;
    const person = priorPeopleByKey.get(row.person_key);
    if (person === undefined) continue;
    recordKnownMayor(
      ref.jurisdiction_key,
      holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name),
      (row.field_meta['person']?.checked_at ?? '').slice(0, 10),
    );
  }
  for (const holding of holdings) {
    const ref = refBySlug.get(holding.officeKey);
    if (ref?.office_type_id !== 'mayor') continue;
    recordKnownMayor(
      ref.jurisdiction_key,
      holderNameKey(holding.first, holding.last, holding.name),
      holding.proof.checked_at.slice(0, 10),
    );
  }
  const pages = rosterPageHoldings(
    await rowsOf(ctx, 's06-extract', state, S06_EXTRACT_FILES.holders, HolderRowSchema),
    refBySlug,
    placeholderPageBodies,
    {
      slugIndex: slugIdentityIndex,
      winnerSeats,
      officeTitles: officeTitleBySlug,
      knownMayors: knownPageMayors,
    },
  );
  add('', pages.counts);
  appendAll(listed, pages.listed);
  for (const hold of pages.overfullHolds) {
    ctx.log.warn('local.overfull_roster_hold', overfullRosterHoldLogFields(state, hold));
  }
  appendAll(
    holdings,
    filterArkansasMunicipalHoldings(
      pages.holdings.filter((h) => {
        const unitKey = refBySlug.get(h.officeKey)?.jurisdiction_key;
        return unitKey === undefined || !txStateManagedUnits.has(unitKey);
      }),
      arUpdatedBodyUrls,
    ),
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

  let coReactivated: ReadonlySet<string> = new Set();
  if (state === 'CO' && (deps.colorado || deps.coloradoDistrictSites)) {
    const coUnitRefs = units
      .filter((u) => u.kind === 'special_district' && u.state === 'CO')
      .map((u) => ({
        key: u.source_key,
        name: u.name,
        kind: 'special_district' as const,
        censusActive: u.census_active,
        countyGeoid: countyOf(u),
      }));
    const rawCoReactivated = (await coDolaUnitStatus(ctx, coUnitRefs)).reactivated;
    const blockedCoUnits = new Set(
      CO_DOCUMENTED_LINEAGE_RULES.filter(
        (r) => r.kind === 'pending_hold' && r.targetCensusKey !== null,
      ).map((r) => r.targetCensusKey as string),
    );
    const unitByKeyCo = new Map(coUnitRefs.map((u) => [u.key, u]));
    coReactivated = new Set(
      [...rawCoReactivated].filter((key) => {
        if (blockedCoUnits.has(key)) return false;
        const unit = unitByKeyCo.get(key);
        if (unit === undefined) return true;
        const franchise = classifyCoSpecialDistrictFranchise(unit.name, unit.key);
        return franchise === null || franchise.includeInGeneralResidentInventory;
      }),
    );
  }

  if (state === 'CO' && deps.colorado) {
    const notices = await deps.colorado(
      ctx,
      {
        units,
        refs: input.refs,
        offices: input.officeRows,
        ...(coReactivated.size > 0 ? { reactivated: coReactivated } : {}),
        blocked: new Set([
          ...duplicateKeys,
          ...input.vacancies.map((v) => v.office_key),
          ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
          ...holdings.map((h) => h.officeKey),
        ]),
      },
      dryRun,
    );
    const { refusalAlarm: coRefusalAlarm, ...coNoticeNumericCounts } = notices.counts;
    add('co_notices_', { ...coNoticeNumericCounts, refusalAlarm: coRefusalAlarm ? 1 : 0 });
    appendAll(holdings, notices.holdings);
    if (notices.vacancies.length > 0) {
      appendAll(directoryVacancies, notices.vacancies);
    }
    if (notices.facts.length > 0) {
      appendAll(facts, notices.facts);
      for (const fact of notices.facts) pushMeetingRuleFromFact(fact);
    }
    if (notices.counts.checked > 0)
      record(CO_NOTICE_SOURCE, { read_on: ctx.today }, CO_NOTICE_INDEX);
  }

  if (state === 'CO' && deps.coloradoDistrictSites) {
    const sites = await deps.coloradoDistrictSites(
      ctx,
      {
        units,
        refs: input.refs,
        offices: input.officeRows,
        ...(coReactivated.size > 0 ? { reactivated: coReactivated } : {}),
        blocked: new Set([
          ...duplicateKeys,
          ...input.vacancies.map((v) => v.office_key),
          ...officeholders.filter((h) => h.until === null).map((h) => h.office_key),
          ...holdings.map((h) => h.officeKey),
        ]),
      },
      dryRun,
    );
    add('co_district_sites_', sites.counts);
    appendAll(holdings, sites.holdings);
    if (sites.counts.checked > 0)
      record(
        CO_DISTRICT_SITES_SOURCE,
        { read_on: ctx.today },
        'https://www.tailholtdistrict.com/board-members',
      );
  }
  if (
    (state === 'WV' || state === 'CO' || state === 'OH' || state === 'KY' || state === 'AR') &&
    directories.read &&
    stateTemplate !== null
  ) {
    const courtInput = {
      read: directories.read,
      now: ctx.now,
      units,
      areas: stateTemplate.county_sets,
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
      listed,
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

  const judgePlacedByDirectory = new Map<string, number>();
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
      for (const h of found) {
        if (h.directory !== undefined) {
          judgePlacedByDirectory.set(
            h.directory,
            (judgePlacedByDirectory.get(h.directory) ?? 0) + 1,
          );
        }
      }
      appendAll(holdings, found);
    }
  }

  if (hasStateJudgeBatch2(state) && directories.read) {
    // Uncorroborated CourtListener rows from the frozen national dump must not block a live,
    // authoritative state court or judicial district directory from seating the full bench.
    const isCourtListenerOnly = (h: (typeof officeholders)[number]): boolean =>
      h.person_key.startsWith('courtlistener:') &&
      h.field_meta['person']?.second_source_url === undefined;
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
          .filter((h) => (h.until === null || h.until >= ctx.today) && !isCourtListenerOnly(h))
          .map((h) => h.office_key),
        ...holdings.map((h) => h.officeKey),
      ]),
    });
    if (found.length > 0) {
      const replacedOffices = new Set(found.map((h) => h.officeKey));
      officeholders = officeholders.filter(
        (h) => !(replacedOffices.has(h.office_key) && isCourtListenerOnly(h)),
      );
      counts['state_judges_batch2_supplemental'] = found.length;
      for (const h of found) {
        if (h.directory !== undefined) {
          judgePlacedByDirectory.set(
            h.directory,
            (judgePlacedByDirectory.get(h.directory) ?? 0) + 1,
          );
        }
      }
      appendAll(holdings, found);
    }
  }

  // Emit one structured nightly funnel line per list AFTER the judicial placement steps so
  // judges seated by the post-local passes are counted as placed rather than lost. Includes
  // 0-row and non-ok directories recorded in `outcomes` so every reader called in a night gets
  // a funnel line.
  if (directories.read) {
    const telemetryByDir = new Map(
      (directoryPlacementTelemetry ?? []).map((entry) => [entry.directory, entry]),
    );
    const allDirectories = collectNightlyFunnelDirectories({
      telemetryDirectories: telemetryByDir.keys(),
      judgeDirectories: judgePlacedByDirectory.keys(),
      rowDirectories: directories.read.payload.rows.map((row) => row.directory),
      outcomeDirectories: Object.keys(directories.read.payload.outcomes),
    });
    const listInputs: NightlyDirectoryListInput[] = [];
    for (const directory of allDirectories) {
      const stats = telemetryByDir.get(directory);
      const judgePlaced = judgePlacedByDirectory.get(directory) ?? 0;
      const names =
        stats !== undefined
          ? stats.holders
          : directories.read.payload.rows.filter(
              (r) => r.directory === directory && r.name !== null,
            ).length;
      const placed = (stats?.placed ?? 0) + judgePlaced;
      const held = stats?.held ?? 0;
      const waitingForFirstDay = stats?.waitingForFirstDay ?? 0;
      const losses: readonly NightlyDirectoryReasonTitleLoss[] =
        stats?.lossesByReasonAndTitle ?? [];
      listInputs.push({
        directory,
        state,
        names,
        placed,
        held,
        waiting_for_first_day: waitingForFirstDay,
        losses_by_reason_title: losses,
      });
    }
    if (listInputs.length > 0) {
      const expectedLosses = loadExpectedDirectoryLossesSync();
      const nightlyLines = buildNightlyDirectoryLines(listInputs, expectedLosses);
      for (const line of nightlyLines) {
        const outcome = directories.read.payload.outcomes[line.directory] ?? 'ok';
        ctx.log.info('local.directory_list_funnel', {
          ...line,
          outcome,
          line: formatNightlyDirectoryLine(line),
        });
      }
    }
  }

  if (hasStatePensionBoards(state) && directories.read) {
    const found = statePensionBoardSeats({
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
      counts['state_pension_boards'] = found.length;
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
        ...holdings
          .filter(
            (h) =>
              h.kind !== 'directory' ||
              (h.directory !== 'sc-ethics-local' && h.directory !== 'sc-ec-winners'),
          )
          .map((h) => h.officeKey),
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
    if (state === 'TX') {
      const unitNameByOffice = new Map<string, string>();
      const unitNameByKey = new Map(units.map((u) => [u.source_key, u.name]));
      for (const ref of input.refs) {
        const uName = unitNameByKey.get(ref.jurisdiction_key);
        if (uName !== undefined) unitNameByOffice.set(ref.slug, uName);
      }
      const txOverrides = txSchoolBoardPageOverrides({
        state,
        today: ctx.today,
        rows: schoolMembers,
        seats,
        existing: officeholders,
        vacancies: input.vacancies,
        holdings,
        unitNameByOffice,
      });
      if (txOverrides.replacedOfficeKeys.size > 0) {
        const remaining = holdings.filter((h) => !txOverrides.replacedOfficeKeys.has(h.officeKey));
        holdings.length = 0;
        appendAll(holdings, remaining);
        appendAll(holdings, bodyMemberHoldings(txOverrides.overrideMembers));
        counts['tx_school_board_page_override'] = txOverrides.overrideMembers.length;
      }
    }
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
    (await rowsBefore(ctx, checks, 's10-derive', state, 'people', BPersonSchema)).map((person) => [
      person.source_key,
      person,
    ]),
  );
  const derived: DerivedHolder[] = [];
  const derivedRows = await rowsBefore(
    ctx,
    checks,
    's10-derive',
    state,
    'officeholders',
    BOfficeholderSchema,
  );
  for (const row of derivedRows) {
    const person = derivedPeople.get(row.person_key);
    const url = row.field_meta['person']?.source_url ?? null;
    if (person === undefined || row.until !== null || url === null) continue;
    const key = holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
    if (key !== null) derived.push({ officeKey: row.office_key, nameKey: key, sourceUrl: url });
  }

  let txResolvedHoldings: readonly RosterHolding[] | null = null;
  if (state === 'TX') {
    const txResults = await rowsOf(ctx, 's07-results', state, 'results', BResultSchema);
    const txCandidateExports: {
      readonly electionDate: string;
      readonly rows: readonly TxQualifiedCandidate[];
    }[] = [];
    try {
      const storedExports = await listStoredExports(ctx, TX_SOS_UNOPPOSED_SOURCE);
      for (const exp of storedExports) {
        if (exp.date > ctx.today) continue;
        const raw = await ctx.bucket.getBytes(exp.objectKey);
        if (raw === null) continue;
        try {
          const rows = parseTxQualifiedCandidates(raw);
          if (rows.length > 0) {
            txCandidateExports.push({ electionDate: exp.date, rows });
          }
        } catch {
          // Malformed cached candidate export falls back cleanly to stage 7 results.
        }
      }
    } catch {
      // Bucket without stored candidate exports falls back cleanly to stage 7 results.
    }

    const sheriffKeyByCounty = new Map<string, string>();
    const treasurerKeyByCounty = new Map<string, string>();
    const unitNameByKey = new Map(units.map((u) => [u.source_key, u.name]));
    for (const office of bodyOffices) {
      const unitName = unitNameByKey.get(office.jurisdictionKey);
      if (unitName === undefined) continue;
      const countySlug = unitName
        .replace(/\s+county$/iu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, '-')
        .replace(/^-+|-+$/gu, '');
      if (countySlug === '') continue;
      if (office.officeTypeId === 'sheriff') {
        sheriffKeyByCounty.set(countySlug, office.slug);
      } else if (office.officeTypeId === 'county-treasurer') {
        treasurerKeyByCounty.set(countySlug, office.slug);
      }
    }

    const txSheriffBallots = buildTxSheriffBallotIndex({
      today: ctx.today,
      candidates: txCandidateExports,
      results: txResults,
      officeKeyByCounty: sheriffKeyByCounty,
      role: 'sheriff',
    });
    const txTreasurerBallots = buildTxSheriffBallotIndex({
      today: ctx.today,
      candidates: txCandidateExports,
      results: txResults,
      officeKeyByCounty: treasurerKeyByCounty,
      role: 'county-treasurer',
    });

    const txPrecinctResolved = resolveTexasPrecinctChairHoldings(
      holdings,
      new Map(bodyOffices.map((o) => [o.slug, o.jurisdictionKey])),
    );
    if (txPrecinctResolved.dropped > 0) {
      counts['tx_precinct_double_source_dropped'] = txPrecinctResolved.dropped;
    }

    const txFallback = txSosPrecinctChairsFallback(
      txBatch4Fallback(
        txPartyBatch3Fallback(
          txCountyPartyFallback(
            txChairFallback(txPrecinctResolved.holdings, officeholders, input.vacancies),
            officeholders,
            input.vacancies,
          ),
          officeholders,
          input.vacancies,
        ),
        officeholders,
        input.vacancies,
      ),
      officeholders,
      input.vacancies,
    );
    const txTreasurers = resolveTexasCountyTreasurerHoldings(txFallback, {
      today: ctx.today,
      ballotsByOffice: txTreasurerBallots,
    });
    const txSheriffs = resolveTexasCountySheriffHoldings(txTreasurers.holdings, {
      today: ctx.today,
      ballotsByOffice: txSheriffBallots,
    });
    txResolvedHoldings = txSheriffs.holdings;

    if (txTreasurers.resolved > 0) {
      counts['tx_treasurer_clash_resolved'] = txTreasurers.resolved;
    }
    if (txTreasurers.ellisExcluded > 0) {
      counts['tx_treasurer_ellis_excluded'] = txTreasurers.ellisExcluded;
    }
    if (txSheriffs.resolved > 0) {
      counts['tx_sheriff_clash_resolved'] = txSheriffs.resolved;
    }
    if (txSheriffs.disputed.length > 0) {
      counts['tx_sheriff_clash_disputed'] = txSheriffs.disputed.length;
    }
    if (txSheriffs.doubtful.length > 0) {
      counts['tx_sheriff_state_doubtful'] = txSheriffs.doubtful.length;
    }
    const statutoryAdjustments =
      txTreasurers.statutoryDateAdjustments + txSheriffs.statutoryDateAdjustments;
    if (statutoryAdjustments > 0) {
      counts['tx_statutory_term_date_adjusted'] = statutoryAdjustments;
    }
  }

  const leagueAndCountyFallbackKeys = new Set<string>([
    ...COUNTY_LOCAL_DIRECTORY_KEYS,
    ...iowaDirectories.filter((s) => s.kind === 'city').map((s) => s.key),
    GA_GMA_CITIES.key,
    WI_TYPE_A_SPRING_NOTICES.key,
  ]);
  const stateHoldings = state === 'CT' ? preferOnBoardOverCtRegister(holdings) : holdings;
  const wyBudgetResolved =
    state === 'WY' ? preferWyBudgetFormHoldings(stateHoldings, COUNTY_LOCAL_DIRECTORY_KEYS) : null;
  if (wyBudgetResolved !== null && wyBudgetResolved.dropped > 0) {
    counts['wy_county_list_superseded_by_budget_form'] = wyBudgetResolved.dropped;
  }
  const baseHoldings =
    state === 'WA'
      ? waElectionFallback(stateHoldings, officeholders, input.vacancies)
      : txResolvedHoldings !== null
        ? txTmlFallback(txResolvedHoldings, officeholders, input.vacancies)
        : wyBudgetResolved !== null
          ? wyBudgetResolved.holdings
          : stateHoldings;
  let mergeHoldings = leagueFallback(
    baseHoldings,
    officeholders,
    input.vacancies,
    leagueAndCountyFallbackKeys,
  );

  const intentionallyEmptyOffices = new Set<string>();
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
      const keptSet = new Set(filtered.holdings);
      for (const h of mergeHoldings) {
        if (!keptSet.has(h)) intentionallyEmptyOffices.add(h.officeKey);
      }
      counts['ca_roster_stale_cities_held'] = filtered.heldCities.length;
      counts['ca_roster_stale_rows_held'] = filtered.heldRows;
      mergeHoldings = filtered.holdings;
    }
  }
  const winnerHoldEntries = await loadWinnerHolds();
  for (const hold of winnerHoldEntries) {
    if (hold.state !== state) continue;
    if (hold.office_slug !== undefined) {
      intentionallyEmptyOffices.add(hold.office_slug);
    }
    if (hold.district_key !== undefined) {
      for (const officeRow of input.officeRows) {
        if (
          officeRow.district_key === hold.district_key &&
          (hold.office_type_id === undefined || officeRow.office_type_id === hold.office_type_id)
        ) {
          intentionallyEmptyOffices.add(officeRow.slug);
        }
      }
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

  if (state === 'SD') {
    const sdFiltered = holdSouthDakotaOneSeatConflicts(mergeHoldings, seats);
    if (sdFiltered.heldOffices.length > 0) {
      counts['sd_one_seat_conflicts_held'] = sdFiltered.heldOffices.length;
      counts['sd_one_seat_conflict_rows_held'] = sdFiltered.heldRows;
      mergeHoldings = [...sdFiltered.holdings];
    }
  }

  if (state === 'WA') {
    const waReconciled = reconcileWaRaceListAndDisclosureHoldings(mergeHoldings, seats, ctx.today);
    if (waReconciled.agreed > 0) counts['wa_seat_reconcile_agreed'] = waReconciled.agreed;
    if (waReconciled.raceListWins > 0) {
      counts['wa_seat_reconcile_race_list'] = waReconciled.raceListWins;
    }
    if (waReconciled.disclosureWins > 0) {
      counts['wa_seat_reconcile_disclosure'] = waReconciled.disclosureWins;
    }
    if (waReconciled.needsSiteCheck > 0) {
      counts['wa_seat_reconcile_site_check'] = waReconciled.needsSiteCheck;
    }
    mergeHoldings = [...waReconciled.holdings];
  }

  if (state === 'OH' || state === 'IL' || state === 'MN') {
    const heldOffices = new Map(
      input.officeRows
        .filter((office) => !office.placeholder)
        .map((office) => [
          office.slug,
          { slug: office.slug, seats: seats.get(office.slug) ?? office.seats },
        ]),
    );
    const heldPeopleByKey = new Map(people.map((person) => [person.source_key, person]));
    const heldLoaded = await loadHeldEmptySeatsFromBucket(ctx, {
      state,
      offices: heldOffices,
      existingHoldings: mergeHoldings,
      existingOfficeholders: officeholders,
      existingPeople: heldPeopleByKey,
    });
    if (!heldLoaded.stats.missingBucketObject) {
      counts['held_empty_seats_offered'] = heldLoaded.stats.offered;
      counts['held_empty_seats_filled'] = heldLoaded.stats.filled;
      counts['held_empty_seats_skipped_occupied'] = heldLoaded.stats.skippedOccupied;
      counts['held_empty_seats_skipped_expired'] = heldLoaded.stats.skippedExpired;
      ctx.log.info('local.held_empty_seats_loaded', {
        state,
        ...heldLoaded.stats,
      });
      if (heldLoaded.holdings.length > 0) {
        mergeHoldings = [...mergeHoldings, ...heldLoaded.holdings];
      }
    }
  }

  const directoryKeyChanges: WaPdcPersonKeyChange[] = Object.values(
    directories.read?.payload.person_key_changes ?? {},
  )
    .flat()
    .map((change) => ({
      personId: change.person_id,
      oldName: change.old_name,
      newName: change.new_name,
      oldNameKey: change.old_name_key,
      newNameKey: change.new_name_key,
    }));
  const registeredPersonKeys =
    directoryKeyChanges.length > 0
      ? new Set((await loadSlugRegistry(ctx.bucket, 'people').catch(() => new Map())).keys())
      : undefined;

  const alarmUnitKinds = new Map(units.map((unit) => [unit.source_key, unit.kind]));
  const alarmOffices = new Map<string, RosterAlarmOffice>(
    input.officeRows.map((office) => [
      office.slug,
      {
        slug: office.slug,
        title: office.title,
        jurisdictionKey: office.jurisdiction_key,
        jurisdictionKind: alarmUnitKinds.get(office.jurisdiction_key) ?? '',
        seats: seats.get(office.slug) ?? office.seats,
        placeholder: office.placeholder,
      },
    ]),
  );
  const alarmPeopleByKey = new Map(people.map((person) => [person.source_key, person]));
  const alarmExisting = officeholders
    .filter((row) => row.until === null)
    .flatMap((row) => {
      const person = alarmPeopleByKey.get(row.person_key);
      return person === undefined
        ? []
        : [
            {
              officeKey: row.office_key,
              name: person.name,
              first: person.first_name ?? null,
              middle: person.middle_name ?? null,
              last: person.last_name ?? null,
            },
          ];
    });
  const alarms = analyzeRosterAlarms({
    state,
    holdings: mergeHoldings,
    offices: alarmOffices,
    existingHolders: alarmExisting,
  });
  add('', alarms.counts);
  checks.push({
    name: 'roster_alarms',
    passed: true,
    detail: formatRosterAlarmsDetail(alarms),
  });
  if (alarms.twoNamesOnOneOffice.length > 0 || alarms.oneNameOnTwoOffices.length > 0) {
    ctx.log.warn('local.roster_alarms', {
      state,
      ...alarms.counts,
      twoNamesOffices: alarms.twoNamesOnOneOffice.map((f) => ({
        office: f.officeKey,
        joined: f.joinedTitle,
        people: f.distinctPeople,
        sources: f.sources,
      })),
      oneNameOffices: alarms.oneNameOnTwoOffices.map((f) => ({
        jurisdiction: f.jurisdictionKey,
        offices: f.officeKeys,
        sources: f.sources,
      })),
    });
  }

  const OWN_COUNCIL_PRESIDENT_TITLE_RE =
    /\b(?:council\s+president|president\s+of\s+(?:the\s+)?(?:(?:city|town|village|county|common|metro(?:politan)?)\s+)?council|president\s+of\s+the\s+.+\s+council)\b/iu;
  const OWN_VICE_MAYOR_TITLE_RE = /\b(?:vice|deputy)[-\s]+mayor\b/iu;
  const officeUnitBySlug = new Map<string, string>(
    bodyOffices.map((office) => [office.slug, office.jurisdictionKey]),
  );
  const unitPresidingOffices = new Map<
    string,
    {
      mayorOffices: { readonly slug: string; readonly isPresidency: boolean }[];
      hasViceMayorOffice: boolean;
      hasCouncilPresidentOffice: boolean;
    }
  >();
  const ensureUnitPresiding = (unitKey: string) => {
    let entry = unitPresidingOffices.get(unitKey);
    if (entry === undefined) {
      entry = {
        mayorOffices: [],
        hasViceMayorOffice: false,
        hasCouncilPresidentOffice: false,
      };
      unitPresidingOffices.set(unitKey, entry);
    }
    return entry;
  };
  for (const office of bodyOffices) {
    const row = titles.get(office.slug);
    if (row?.placeholder === true) continue;
    const title = row?.title ?? office.title ?? '';
    if (office.officeTypeId === 'mayor') {
      ensureUnitPresiding(office.jurisdictionKey).mayorOffices.push({
        slug: office.slug,
        isPresidency: /\b(?:president|burgess)\b/iu.test(title),
      });
    }
    if (office.seats === 1 && OWN_COUNCIL_PRESIDENT_TITLE_RE.test(title)) {
      ensureUnitPresiding(office.jurisdictionKey).hasCouncilPresidentOffice = true;
    }
    if (office.seats === 1 && OWN_VICE_MAYOR_TITLE_RE.test(title)) {
      ensureUnitPresiding(office.jurisdictionKey).hasViceMayorOffice = true;
    }
  }
  for (const u of units) {
    if (u.state === 'TN' && u.name === 'Nashville-Davidson metropolitan government') {
      ensureUnitPresiding(u.source_key).hasViceMayorOffice = true;
    }
  }

  const merged = mergeRosterHolders({
    people,
    officeholders,
    holdings: mergeHoldings,
    seats,
    placeholderBodies,
    placeholderPageBodies,
    placeholderPartyBodies,
    partyChairOffices,
    partyPrecinctOffices,
    placeholderMaxSeats,
    derived,
    vacancies: [...input.vacancies, ...directoryVacancies],
    officeUnitBySlug,
    unitPresidingOffices,
    ...(intentionallyEmptyOffices.size > 0 ? { intentionallyEmptyOffices } : {}),
    ...(directoryKeyChanges.length > 0 ? { personKeyChanges: directoryKeyChanges } : {}),
    ...(input.previousPeople !== undefined ? { previousPeople: input.previousPeople } : {}),
    ...(registeredPersonKeys !== undefined && registeredPersonKeys.size > 0
      ? { registeredPersonKeys }
      : {}),
  });
  add('', merged.counts);
  appendAll(listed, merged.listed);
  for (const hold of merged.overfullHolds) {
    ctx.log.warn('local.overfull_roster_hold', overfullRosterHoldLogFields(state, hold));
  }
  for (const conflict of merged.singleSeatConflicts ?? []) {
    const officeParts = splitLogOfficeSlug(conflict.officeKey);
    ctx.log.warn('local.single_seat_conflict_held', {
      state,
      office: officeParts.join(' '),
      office_parts: officeParts,
      source_lists: conflict.sourceLists,
      first_days: conflict.firstDays,
      held_count: conflict.heldCount,
    });
  }

  // A list older than the last certified vote for a seat never beats the winner of that vote.
  const mergedPeople = new Map(merged.people.map((person) => [person.source_key, person]));
  const personNameKey = (person: BPerson): string | null =>
    holderNameKey(person.first_name ?? null, person.last_name ?? null, person.name);
  const peopleRead = new Map(people.map((person) => [person.source_key, person]));
  const readings: ListReading[] = [
    ...mergeHoldings.flatMap((holding) => {
      const nameKey = holderNameKey(holding.first, holding.last, holding.name);
      return nameKey === null
        ? []
        : [
            {
              officeKey: holding.officeKey,
              name: holding.name,
              nameKey,
              list: holding.directory ?? holding.proof.source_url ?? holding.kind,
              listedOn: holding.listedOn ?? null,
              firstSeenOn: holding.firstSeenOn ?? null,
              readOn: holding.proof.checked_at.slice(0, 10),
            },
          ];
    }),
    // The records and items read before the lists: each night's reading is no day of their own.
    ...officeholders.flatMap((row) => {
      const person = peopleRead.get(row.person_key);
      const nameKey = person === undefined ? null : personNameKey(person);
      const readOn = row.field_meta['person']?.checked_at.slice(0, 10);
      return row.until !== null || person === undefined || nameKey === null || readOn === undefined
        ? []
        : [
            {
              officeKey: row.office_key,
              name: person.name,
              nameKey,
              list: row.person_key.slice(0, row.person_key.lastIndexOf(':')) || row.person_key,
              listedOn: null,
              firstSeenOn: null,
              readOn,
            },
          ];
    }),
  ];
  const { rows: namesBefore, lost } = input.listNames;
  if (lost !== null) {
    checks.push({
      name: 'list_names',
      passed: false,
      detail: `list_names_${lost}: every list counts as read for the first time`,
    });
  }
  const listNames = trackListNames(
    lost === null ? readings : readings.map((reading) => ({ ...reading, firstSeenOn: null })),
    namesBefore,
    ctx.today,
  );
  const daysByName = listDays(readings, listNames);
  const daysOf = (row: BOfficeholder): readonly ListDay[] => {
    const person = mergedPeople.get(row.person_key);
    const nameKey = person === undefined ? null : personNameKey(person);
    const found = nameKey === null ? undefined : daysByName.get(`${row.office_key}|${nameKey}`);
    const readOn = row.field_meta['person']?.checked_at.slice(0, 10);
    return found ?? (readOn === undefined ? [] : [{ day: readOn, kind: 'read' }]);
  };
  const winnerHolds = deps.winnerHolds === undefined ? [] : await deps.winnerHolds();
  const voteOffices = input.officeRows.map((office) => ({
    ...office,
    seats: seats.get(office.slug) ?? office.seats,
  }));
  const stateElections = await loadStateElections(ctx, state);
  const votesOf = startedVotesByOffice({
    state,
    today: ctx.today,
    offices: voteOffices,
    results: applyWinnerHolds({
      state,
      today: ctx.today,
      offices: input.officeRows,
      results: stateResults,
      holds: winnerHolds,
    }).results,
    elections: stateResults.length === 0 ? [] : stateElections,
    termStarts: resolveTermStarts(input.officeRows, input.refs, stateTemplate),
  });
  const wantedResults = findWantedResults({
    today: ctx.today,
    offices: voteOffices,
    elections: stateElections,
    results: stateResults,
    readings,
  });
  add('', wantedResults.counts);
  // Who held an office before the new term: by the year-end holders, and by every list of then.
  const yearEnd = priorYearEndPeriod(ctx.today);
  const yearEndNames =
    stateResults.length === 0 ? null : await readHolderBaseline(ctx, yearEnd, state);
  const listsOf = new Map<string, ListNamesRow[]>();
  for (const row of namesBefore) {
    const list = listsOf.get(row.office_key) ?? [];
    list.push(row);
    listsOf.set(row.office_key, list);
  }
  const heldBefore = (officeKey: string, name: NameParts, firstDay: string): boolean => {
    const held = yearEnd < firstDay ? yearEndNames?.get(officeKey) : undefined;
    return (
      (held !== undefined && nameKeyReadings(name).some((key) => held.has(key))) ||
      (listsOf.get(officeKey) ?? []).some(
        (row) =>
          row.since < firstDay && row.names.some((old) => samePersonName(name, nameParts(old))),
      )
    );
  };
  // A list that begins to name a winner the app already shows changes neither the person nor the day.
  const crawledBefore = await shownBefore(ctx, checks, state, 's09-people');
  const kept = keepWinnerFirstDays({
    officeholders: merged.officeholders,
    people: merged.people,
    offices: voteOffices,
    votesOf,
    daysOf,
    listed: {
      officeholders: [...(input.previousOfficeholders ?? []), ...crawledBefore.officeholders],
      people: [...(input.previousPeople ?? []), ...crawledBefore.people],
    },
    voted: { officeholders: derivedRows, people: [...derivedPeople.values()] },
    checkedAt: ctx.now.toISOString(),
  });
  add('', kept.counts);
  for (const person of kept.people) mergedPeople.set(person.source_key, person);
  // When only part of a multi-seat board is up and the current roster omits term ends,
  // use certified winners from one term earlier and seat labels to mark expiring seats
  // with `seat_up_next: true` so new certified winners take office cleanly without guessing.
  const voteOfficeBySlug = new Map(voteOffices.map((o) => [o.slug, o]));
  const keptByOffice = new Map<string, BOfficeholder[]>();
  for (const row of kept.officeholders) {
    if (row.until !== null) continue;
    const list = keptByOffice.get(row.office_key) ?? [];
    list.push(row);
    keptByOffice.set(row.office_key, list);
  }
  const markedUpNextKeys = new Set<string>();
  for (const [officeKey, members] of keptByOffice) {
    const office = voteOfficeBySlug.get(officeKey);
    if (office === undefined || office.seats <= 1) continue;
    const votes = votesOf(officeKey);
    const fullVotes = votes.filter((v) => !v.special);
    const latestVote = fullVotes[0];
    if (latestVote === undefined || latestVote.term !== 'running') continue;
    const sameDayVotes = fullVotes.filter(
      (v) => v.result.election_date === latestVote.result.election_date,
    );
    const winnerCount = sameDayVotes.reduce((sum, v) => sum + v.winners.length, 0);
    if (winnerCount === 0 || winnerCount >= office.seats) continue;
    const expiring = inferExpiringBoardSeats({
      sourced: members,
      claimFrom: latestVote.firstDay,
      electionDate: latestVote.result.election_date,
      termYears: office.term_years,
      sameDay: sameDayVotes.map((v) => v.result),
      prior: fullVotes
        .filter((v) => v.result.election_date < latestVote.result.election_date)
        .map((v) => v.result),
      readingsOf: (h) => {
        const person = mergedPeople.get(h.person_key);
        if (person === undefined) return [];
        const parts = parseName(person.name, 'auto');
        return nameKeyReadings(parts);
      },
      partsOf: (h) => {
        const person = mergedPeople.get(h.person_key);
        return person === undefined ? null : parseName(person.name, 'auto');
      },
    });
    // Only apply inferred seat_up_next when it does not exceed the number of seats elected.
    if (expiring.size > 0 && expiring.size <= winnerCount) {
      for (const key of expiring) markedUpNextKeys.add(key);
    }
  }
  const annotatedHolders =
    markedUpNextKeys.size === 0
      ? kept.officeholders
      : kept.officeholders.map((row) =>
          row.seat_up_next === null && markedUpNextKeys.has(row.source_key)
            ? { ...row, seat_up_next: true }
            : row,
        );
  const afterVote = holdListsOlderThanVote({
    state,
    today: ctx.today,
    heldBefore,
    offices: voteOffices,
    votesOf,
    officeholders: annotatedHolders,
    people: kept.people,
    daysOf,
  });
  add('', afterVote.counts);
  for (const row of afterVote.held) {
    const name = mergedPeople.get(row.person_key)?.name;
    const url = row.field_meta['person']?.source_url ?? null;
    if (name === undefined || url === null) continue;
    listed.push({
      source: 'directory',
      unit_key: null,
      office_key: row.office_key,
      name,
      seat_label: row.seat_label,
      reason: OLDER_THAN_VOTE,
      source_url: url,
    });
  }
  const named = new Set(afterVote.officeholders.map((row) => row.person_key));
  const gone = new Set(
    afterVote.held.flatMap((row) => (named.has(row.person_key) ? [] : [row.person_key])),
  );
  const shownPeople = kept.people.filter((person) => !gone.has(person.source_key));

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

  const aliases = shownPeople.flatMap(personAliases);
  meetingRules.sort((a, b) => byteOrder(a.office_key, b.office_key) || byteOrder(a.raw, b.raw));
  return {
    people: shownPeople,
    aliases,
    officeholders: afterVote.officeholders,
    listNames,
    listDays: afterVote.listDays,
    laterVotes: afterVote.rows,
    vacancies: directoryVacancies,
    wantedResults: wantedResults.rows,
    attempts: [...merged.attempts, ...linkAttempts, ...zeroYieldAttempts],
    capacity: pages.capacity,
    facts,
    meetingRules,
    listed,
    partyConflicts: (merged.partyConflicts ?? []).map((row) => ({
      ...row,
      row_key: kept.newKeys.get(row.row_key) ?? row.row_key,
    })),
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

const browsers = new WeakMap<RunContext, LocalBrowser>();

/** Gives the process's runs with `ctx` a browser form session (the command opens and closes it). */
export function presetLocalBrowser(ctx: RunContext, browser: LocalBrowser): void {
  browsers.set(ctx, browser);
}

/** Minimum response body size (bytes) that makes a zero-row active directory read an alarm. */
export const SUBSTANTIAL_EMPTY_PAGE_BYTES = 1024;

/** Directory wrappers that intentionally emit zero officeholders (for example candidate-only feeds). */
export const NON_SEATING_DIRECTORY_READERS: ReadonlySet<string> = new Set([
  'mn-rice-town-candidates',
  'mt-county-school-filings',
]);

export type SilentEmptyDirectoryAlarm = {
  readonly directory: string;
  readonly fetchedBytes: number;
  readonly documents: number;
};

/** Structured log fields emitted for every non-ok directory read, including first-night runs with 0 prior rows. */
export function buildNonOkDirectoryReadLogFields(input: {
  readonly state: string;
  readonly read: Exclude<DirectoryRead, { readonly kind: 'ok' }>;
  readonly outcome: string;
  readonly previousRows: number;
  readonly cachedRows: number;
}): {
  readonly state: string;
  readonly directory: string;
  readonly kind: Exclude<DirectoryRead, { readonly kind: 'ok' }>['kind'];
  readonly status: number | null;
  readonly outcome: string;
  readonly previousRows: number;
  readonly cachedRows: number;
} {
  return {
    state: input.state,
    directory: input.read.directory,
    kind: input.read.kind,
    status: input.read.kind === 'refused' ? input.read.status : null,
    outcome: input.outcome,
    previousRows: input.previousRows,
    cachedRows: input.cachedRows,
  };
}

/** Collects every directory key that should emit a nightly funnel line, including 0-row and non-ok reads. */
export function collectNightlyFunnelDirectories(input: {
  readonly telemetryDirectories: Iterable<string>;
  readonly judgeDirectories: Iterable<string>;
  readonly rowDirectories: Iterable<string>;
  readonly outcomeDirectories: Iterable<string>;
}): ReadonlySet<string> {
  const out = new Set<string>();
  for (const key of input.telemetryDirectories) out.add(key);
  for (const key of input.judgeDirectories) out.add(key);
  for (const key of input.rowDirectories) out.add(key);
  for (const key of input.outcomeDirectories) out.add(key);
  return out;
}

/**
 * Treats a fetched page of substantial size yielding zero rows from an active directory reader
 * as a reader failure/alarm rather than a silent green pass.
 */
export function detectSilentEmptyDirectoryRead(
  read: DirectoryRead,
  opts: {
    readonly minBytes?: number;
    readonly exemptDirectories?: ReadonlySet<string>;
    readonly knownReasons?: Readonly<Record<string, string>>;
  } = {},
): SilentEmptyDirectoryAlarm | null {
  if (read.kind !== 'ok') return null;
  if (read.rows.length > 0) return null;
  const exempt = opts.exemptDirectories ?? NON_SEATING_DIRECTORY_READERS;
  if (exempt.has(read.directory)) return null;
  if (opts.knownReasons !== undefined && Object.hasOwn(opts.knownReasons, read.directory)) {
    return null;
  }
  const minBytes = opts.minBytes ?? SUBSTANTIAL_EMPTY_PAGE_BYTES;
  if (read.fetchedBytes === undefined || read.fetchedBytes < minBytes) return null;
  return {
    directory: read.directory,
    fetchedBytes: read.fetchedBytes,
    documents: read.counts.documents,
  };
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
export const LOCAL_DIRECTORY_HOSTS_IN_FLIGHT = DEFAULT_HOST_POOL_MAX_IN_FLIGHT;

export { runHostPool };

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
  winnerHolds: () => loadWinnerHolds(),
  texasWater: loadTexasWater,
  txWaterReports: readTxTceqWaterReports,
  colorado: coloradoNotices,
  coloradoDistrictSites,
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
    seatCountByUnit = new Map<string, number>(),
  ) {
    const browser = browsers.get(ctx) ?? null;
    const sourceHosts = await directoryHostsMap();
    const dueReaders = (DIRECTORY_READERS[state] ?? []).filter(
      ([directory]) => !skip.has(directory) && !isSourceDeferredByEditionDate(directory, ctx.today),
    );
    const deferredOrSwcdFallback =
      state === 'OR' && dueReaders.some(([directory]) => directory === OR_ODA_SWCD_DIRECTORS.key)
        ? dueReaders.find(([directory]) => directory === OR_ODA_SWCD.key)
        : undefined;
    const primaryReaders =
      deferredOrSwcdFallback === undefined
        ? dueReaders
        : dueReaders.filter(([directory]) => directory !== OR_ODA_SWCD.key);
    const reads: DirectoryRead[] = await runHostPool(primaryReaders, {
      maxInFlight: LOCAL_DIRECTORY_HOSTS_IN_FLIGHT,
      hostOf: ([directory]) => directoryHostKey(directory, sourceHosts),
      run: async ([directory, read]) => {
        try {
          return await attachMeasuredDirectoryBytes(ctx, (trackedCtx) =>
            read(trackedCtx, browser, units),
          );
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
    if (deferredOrSwcdFallback !== undefined) {
      const hasPrimarySwcdRows = reads.some(
        (r) =>
          r.directory === OR_ODA_SWCD_DIRECTORS.key &&
          r.kind === 'ok' &&
          r.rows.some((row) => row.holder !== null),
      );
      if (!hasPrimarySwcdRows) {
        const [directory, read] = deferredOrSwcdFallback;
        try {
          reads.push(
            await attachMeasuredDirectoryBytes(ctx, (trackedCtx) =>
              read(trackedCtx, browser, units),
            ),
          );
        } catch (error) {
          ctx.log.warn('local.directory_failed', {
            state,
            directory,
            errorClass: errorClassOf(error),
          });
          reads.push({ kind: 'failed' as const, directory });
        }
      }
    }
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
    if (!skip.has(MINUTES_ATTENDANCE_SOURCE_ID)) {
      try {
        const minutesAttendanceRead = await readMinutesAttendanceDirectory(ctx, state);
        if (
          minutesAttendanceRead !== null &&
          minutesAttendanceRead.kind === 'ok' &&
          minutesAttendanceRead.rows.length > 0
        ) {
          reads.push(minutesAttendanceRead);
        }
      } catch (error) {
        ctx.log.warn('local.directory_failed', {
          state,
          directory: MINUTES_ATTENDANCE_SOURCE_ID,
          errorClass: errorClassOf(error),
        });
      }
    }
    if (!skip.has(DISCOVERED_PARTY_PRECINCTS_KEY)) {
      try {
        const partyRead = await attachMeasuredDirectoryBytes(ctx, (trackedCtx) =>
          readDiscoveredPartyPrecincts(trackedCtx, state, {
            maxUrls: DEFAULT_MAX_DISCOVERED_PARTY_URLS_PER_STATE,
          }),
        );
        if (partyRead.kind === 'ok' && partyRead.rows.length > 0) {
          reads.push(partyRead);
        }
      } catch (error) {
        ctx.log.warn('local.directory_failed', {
          state,
          directory: DISCOVERED_PARTY_PRECINCTS_KEY,
          errorClass: errorClassOf(error),
        });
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
    const shared = await readSharedSystemDirectories(ctx, state, units, skip, {
      seatCountByUnit,
    });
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
    const priorIndex = await readPriorPageIndex(ctx.bucket, state, ctx.today);
    return {
      bodies,
      pages: await readBodyPages(
        ctx,
        state,
        bodies,
        priorIndex === undefined ? undefined : { priorIndex },
      ),
    };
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
  /** Net-new US Legistar clients from `data/discovered/exa-vendor-mirrors-and-portals.json`. */
  readonly loadDiscoveredLegistar?: () => Promise<readonly DiscoveredLegistarClient[]>;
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
  const baseClients = eligibleLocalClients(discovery, state, !!nycLegistarToken(ctx.env));
  let clients = baseClients;
  if (deps.loadDiscoveredLegistar !== undefined) {
    const [discoveredClients, stateUnits] = await Promise.all([
      deps.loadDiscoveredLegistar().catch(() => [] as readonly DiscoveredLegistarClient[]),
      rowsOf(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema),
    ]);
    if (discoveredClients.length > 0 && stateUnits.length > 0) {
      const extraClients = resolveDiscoveredLegistarClientsForState(
        state,
        discoveredClients,
        stateUnits,
        discovery.clients,
        ctx.today,
      );
      if (extraClients.length > 0) {
        clients = [...baseClients, ...extraClients];
      }
    }
  }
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
        previousPeople,
        previousOfficeholders,
        previousHolderNames,
        listNames: await listNamesBefore(ctx, state, opts.dryRun),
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
    appendAll(vacancies, rosters.vacancies);
    counts['vacancy_statements'] = vacancies.length;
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
      ...(rosters.meetingRules.length > 0
        ? [await opts.out.writeRows(S09_LOCAL_FILES.meetingRules, [...rosters.meetingRules])]
        : []),
      ...(rosters.listNames.length > 0
        ? [await opts.out.writeRows(S09_LOCAL_FILES.listNames, [...rosters.listNames])]
        : []),
      ...(rosters.listDays.length > 0
        ? [await opts.out.writeRows(S09_LOCAL_FILES.listDays, [...rosters.listDays])]
        : []),
      ...(rosters.laterVotes.length > 0
        ? [await opts.out.writeRows(S09_LOCAL_FILES.laterVotes, [...rosters.laterVotes])]
        : []),
      ...(rosters.wantedResults.length > 0
        ? [await opts.out.writeRows(S09_LOCAL_FILES.wantedResults, [...rosters.wantedResults])]
        : []),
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

/**
 * Builds the state's `SameNameCountyGuardContext` for `bodyFacts` from stage 1 jurisdictions and
 * office refs so body pages for same-name municipalities/townships in different counties must
 * prove the target county (by text mention or validated unit website host) before members pass.
 */
export function buildStageSameNameCountyGuard(
  state: string,
  units: readonly BJurisdiction[],
  refs: readonly OfficeRefRow[],
): SameNameCountyGuardContext | undefined {
  const unitByKey = new Map(units.map((u) => [u.source_key, u]));
  const countyNameByKey = new Map<string, string>();
  const countyNameByGeoid = new Map<string, string>();
  const unitCountyGeoids = new Map<string, Set<string>>();

  for (const unit of units) {
    if (unit.kind === 'county') {
      countyNameByKey.set(unit.source_key, unit.name);
    }
  }
  for (const ref of refs) {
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

  const guardUnits: SameNameCountyUnit[] = [];
  const unitCounty = new Map<string, string>();
  const provenHostsByUnit = new Map<string, Set<string>>();

  for (const unit of units) {
    if (unit.kind === 'county') continue;
    let county: string | undefined;
    if (unit.parent_key !== null) {
      county = countyNameByKey.get(unit.parent_key);
    }
    if (county === undefined) {
      const geoids = unitCountyGeoids.get(unit.source_key);
      if (geoids !== undefined && geoids.size === 1) {
        const [onlyGeoid] = geoids;
        if (onlyGeoid !== undefined) county = countyNameByGeoid.get(onlyGeoid);
      }
    }
    if (county === undefined) continue;
    unitCounty.set(unit.source_key, county);
    guardUnits.push({
      state,
      name: unit.name,
      county,
      kind: unit.kind,
      unitKey: unit.source_key,
    });
    if (unit.website !== null && unit.website.trim() !== '') {
      let hosts = provenHostsByUnit.get(unit.source_key);
      if (hosts === undefined) {
        hosts = new Set<string>();
        provenHostsByUnit.set(unit.source_key, hosts);
      }
      hosts.add(unit.website);
    }
  }

  if (unitCounty.size === 0) return undefined;
  const stateCounties = new Set<string>([
    ...countyNameByKey.values(),
    ...countyNameByGeoid.values(),
  ]);
  return {
    state,
    index: buildSameNameCountyIndex(guardUnits),
    unitCounty,
    ...(provenHostsByUnit.size > 0 ? { provenHostsByUnit } : {}),
    ...(stateCounties.size > 0 ? { stateCounties } : {}),
  };
}

/** Stage 9b over data/legistar-discovery.yaml plus net-new discovered US Legistar clients with the 700-request budget and the roster readers. */
export const s09Local: StageModule = makeS09Local({
  loadDiscovery: () => loadLegistarDiscovery(),
  loadDiscoveredLegistar: () => loadDiscoveredLegistarClients(),
  budget: LOCAL_REQUEST_BUDGET,
  rosters: LOCAL_ROSTERS,
});
