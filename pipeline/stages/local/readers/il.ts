import {
  IL_IACCR_CLERKS,
  readIlIaccrClerks,
} from '../../../sources/state-local-rosters/wild-apricot-county-rosters.ts';
import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  IL_SUPREME_COURT,
  readIlSupremeCourt,
} from '../../../sources/state-local-rosters/il-supreme-court.ts';
import {
  illinoisTownships,
  readIllinoisTownships,
} from '../../../sources/state-local-rosters/il-townships.ts';
import {
  rockIsland,
  readIllinoisRegister,
} from '../../../sources/state-local-rosters/il-register.ts';
import {
  IL_CIRCUIT_CLERKS,
  readIllinoisCircuitClerks,
} from '../../../sources/state-local-rosters/il-clerks.ts';
import {
  SANGAMON_COMMITTEE,
  readSangamon,
} from '../../../sources/state-local-rosters/il-committee.ts';
import {
  MCHENRY_DEMOCRATIC_PCS,
  readMcHenryDemocraticPcs,
} from '../../../sources/state-local-rosters/il-mchenry.ts';
import {
  MACON_DEMOCRATIC_PCS,
  readMaconDemocraticPcs,
} from '../../../sources/state-local-rosters/il-macon.ts';
import {
  WINNEBAGO_REPUBLICAN_PCS,
  readWinnebagoRepublicanPcs,
} from '../../../sources/state-local-rosters/il-winnebago.ts';
import { KANE_COMMITTEE, readKane } from '../../../sources/state-local-rosters/il-kane.ts';
import {
  IL_DEKALB_COMMITTEE,
  readDeKalbCommittee,
  IL_LIVINGSTON_COMMITTEE,
  readLivingstonCommittee,
  IL_RANDOLPH_COMMITTEE,
  readRandolphCommittee,
} from '../../../sources/state-local-rosters/il-party-batch3.ts';
import {
  IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS,
  readIlMontgomeryDemocraticCommitteepersons,
  IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS,
  readIlMontgomeryRepublicanCommitteepersons,
} from '../../../sources/state-local-rosters/county-primary-party-batch21.ts';
import {
  IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS,
  readIlWilliamsonDemocraticCommitteepersons,
  IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS,
  readIlWilliamsonRepublicanCommitteepersons,
  IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS,
  readIlTazewellDemocraticCommitteepersons,
} from '../../../sources/state-local-rosters/il-party-batch17.ts';
import {
  IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS,
  readIlDuPageDemocraticCommitteepersons,
  IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS,
  readIlDuPageRepublicanCommitteepersons,
  IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS,
  readIlMadisonDemocraticCommitteepersons,
  IL_MADISON_REPUBLICAN_COMMITTEEPERSONS,
  readIlMadisonRepublicanCommitteepersons,
  IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS,
  readIlMcHenryRepublicanCommitteepersons,
  IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS,
  readIlKankakeeDemocraticCommitteepersons,
  IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS,
  readIlKankakeeRepublicanCommitteepersons,
  IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS,
  readIlBloomingtonDemocraticCommitteepersons,
  IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS,
  readIlBloomingtonRepublicanCommitteepersons,
} from '../../../sources/state-local-rosters/il-party-batch16.ts';
import {
  IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS,
  readIlWilliamsonEvCommitteepersons,
} from '../../../sources/state-local-rosters/ev-party-batch20.ts';
import { WILL_COMMITTEE, readWillCommittee } from '../../../sources/state-local-rosters/il-will.ts';
import {
  ST_CLAIR_DEMOCRATIC_PCS,
  readStClairCommittee,
} from '../../../sources/state-local-rosters/il-stclair.ts';
import {
  IL_DEMOCRATIC_COUNTY_CHAIRS,
  readIlDemocraticCountyChairs,
} from '../../../sources/state-local-rosters/il-party-batch14.ts';
import {
  IL_COOK_WEBSITES,
  readCookMunicipalWebsites,
} from '../../../sources/state-local-rosters/il-cook-websites.ts';
import { IL_BATCH23_READERS } from '../../../sources/state-local-rosters/wi-mi-il-officials-batch23.ts';
import {
  IL_COOK_OFFICIALS,
  readIlCookOfficials,
} from '../../../sources/state-local-rosters/il-cook-officials.ts';
import {
  IL_COOK_CLERK_OFFICIALS,
  readIlCookClerkOfficials,
} from '../../../sources/state-local-rosters/il-cook-clerk.ts';
import {
  IL_DEKALB_TOWNSHIPS,
  readIlDeKalbTownships,
  IL_WHITESIDE_TOWNSHIPS,
  readIlWhitesideTownships,
} from '../../../sources/state-local-rosters/il-county-townships-batch2.ts';
import {
  IL_ISA_SHERIFFS,
  readIlIsaSheriffs,
} from '../../../sources/state-local-rosters/il-isa-sheriffs.ts';
import {
  IL_ILSAAP_STATES_ATTORNEYS,
  readIlIlsaapStatesAttorneys,
} from '../../../sources/state-local-rosters/il-ilsaap-states-attorneys.ts';
import {
  IL_CHICAGO_ALDERPERSONS,
  readIlChicagoAlderpersons,
} from '../../../sources/state-local-rosters/il-chicago-alderpersons.ts';
import {
  IL_IARSS_SUPERINTENDENTS,
  readIlIarssSuperintendents,
} from '../../../sources/state-local-rosters/il-iarss-superintendents.ts';
import {
  COUNTY_OFFICE_PAGES,
  readCountyOfficePagesForState,
} from '../../../sources/state-local-rosters/county-office-pages.ts';
import {
  IL_SBE_OFFICIALS,
  readIlSbeOfficials,
} from '../../../sources/state-local-rosters/il-sbe-officials.ts';
import {
  IL_COOK_CIRCUIT_JUDGES,
  readIlCookCircuitJudges,
} from '../../../sources/state-local-rosters/il-cook-circuit-judges.ts';
import {
  IL_APPELLATE_JUDGES,
  readIlAppellateJudges,
} from '../../../sources/state-local-rosters/il-appellate-judges.ts';
import {
  IL_COOK_DEMOCRATIC_COMMITTEEPERSONS,
  readCookDemocraticCommitteepersons,
} from '../../../sources/state-local-rosters/il-party-batch4.ts';
import {
  IL_LASALLE_PRECINCT_COMMITTEEPERSONS,
  readLaSalleCommitteepersons,
} from '../../../sources/state-local-rosters/il-party-batch5.ts';
import {
  IL_LASALLE_TOWNSHIPS,
  readIlLaSalleTownships,
} from '../../../sources/state-local-rosters/il-lasalle-townships.ts';
import { IL_CLERK_FEED_READERS } from '../../../sources/state-local-rosters/il-clerk-feed.ts';
import {
  IL_COUNTY_BOARDS,
  readIlCountyBoards,
} from '../../../sources/state-local-rosters/il-county-boards.ts';
import {
  IL_WATER_REGISTER,
  loadWaterRegisterTargets,
  readWaterRegisterState,
} from '../../../sources/state-local-rosters/water-register.ts';
import {
  IL_CORONERS_ROSTER,
  readIlCoronersRoster,
} from '../../../sources/state-local-rosters/il-coroners.ts';
import {
  IL_COMPTROLLER_AFR,
  readIlComptrollerAfr,
} from '../../../sources/audit-rosters/il-comptroller-afr.ts';
import {
  IL_PTAX1175_ASSESSORS,
  readIlPtax1175Assessors,
} from '../../../sources/state-local-rosters/il-ptax1175-assessors.ts';
import {
  LIBRARY_DISTRICT_BOARDS,
  loadLibraryDistrictTargets,
  readLibraryDistrictBoards,
} from '../../../sources/state-local-rosters/library-districts.ts';
import {
  IL_MUNICIPAL_TOWNSHIP_LIBRARIES,
  IL_MUNICIPAL_TOWNSHIP_LIBRARY_TARGETS,
  readIlMunicipalTownshipLibraries,
} from '../../../sources/imls-library-districts.ts';
import {
  IL_LRSEIS_NORTH_SOURCE,
  IL_LRSEIS_SOUTH_SOURCE,
  readIlLrseisFilers,
} from '../../../sources/state-local-rosters/il-lrseis-filers.ts';
import {
  SOURCE_IDS as IL_COUNTY_PARTY_LOOKUP_SOURCE_IDS,
  readIlCountyBookPartyLookup,
  type IlCountyPartyLoadResult,
} from '../../../sources/state-local-rosters/il-county-party-lookup.ts';
import type { RunContext } from '../../../lib/runner.ts';

export const READERS: readonly DirectoryReader[] = [
  ...illinoisTownships.map((s): DirectoryReader => [s.key, (ctx) => readIllinoisTownships(ctx, s)]),
  [IL_DEKALB_TOWNSHIPS.key, readIlDeKalbTownships],
  [IL_WHITESIDE_TOWNSHIPS.key, readIlWhitesideTownships],
  [IL_LASALLE_TOWNSHIPS.key, readIlLaSalleTownships],
  [IL_CIRCUIT_CLERKS.key, readIllinoisCircuitClerks],
  [IL_COOK_OFFICIALS.key, readIlCookOfficials],
  [IL_COOK_CLERK_OFFICIALS.key, readIlCookClerkOfficials],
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
  [IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS.key, (ctx) => readIlDuPageDemocraticCommitteepersons(ctx)],
  [IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS.key, (ctx) => readIlDuPageRepublicanCommitteepersons(ctx)],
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
  [
    IL_WATER_REGISTER.key,
    (ctx) => readWaterRegisterState(ctx, 'IL', { targets: loadWaterRegisterTargets('IL') }),
  ],
  [COUNTY_OFFICE_PAGES.key, (ctx) => readCountyOfficePagesForState(ctx, 'IL')],
  ...IL_BATCH23_READERS,
  ...IL_CLERK_FEED_READERS,
  [IL_COUNTY_BOARDS.key, (ctx) => readIlCountyBoards(ctx)],
  [IL_COMPTROLLER_AFR.key, (ctx) => readIlComptrollerAfr(ctx)],
  [IL_PTAX1175_ASSESSORS.key, (ctx) => readIlPtax1175Assessors(ctx)],
  [IL_IACCR_CLERKS.key, (ctx) => readIlIaccrClerks(ctx)],
  [IL_CORONERS_ROSTER.key, (ctx) => readIlCoronersRoster(ctx)],
  ...countyLocalDirectoryReaders('IL'),
  [
    LIBRARY_DISTRICT_BOARDS.key,
    (ctx) => readLibraryDistrictBoards(ctx, 'IL', loadLibraryDistrictTargets('IL')),
  ],
  [
    IL_MUNICIPAL_TOWNSHIP_LIBRARIES.key,
    (ctx) => readIlMunicipalTownshipLibraries(ctx, IL_MUNICIPAL_TOWNSHIP_LIBRARY_TARGETS),
  ],
  [IL_LRSEIS_NORTH_SOURCE.key, (ctx) => readIlLrseisFilers(ctx, 'north')],
  [IL_LRSEIS_SOUTH_SOURCE.key, (ctx) => readIlLrseisFilers(ctx, 'south')],
];

export const GATED_READERS: readonly string[] = [
  ...illinoisTownships.map((s) => s.key),
  IL_CIRCUIT_CLERKS.key,
  rockIsland.key,
  SANGAMON_COMMITTEE.key,
  MCHENRY_DEMOCRATIC_PCS.key,
  MACON_DEMOCRATIC_PCS.key,
  WINNEBAGO_REPUBLICAN_PCS.key,
  WILL_COMMITTEE.key,
  ST_CLAIR_DEMOCRATIC_PCS.key,
  KANE_COMMITTEE.key,
  IL_DEKALB_COMMITTEE.key,
  IL_LIVINGSTON_COMMITTEE.key,
  IL_RANDOLPH_COMMITTEE.key,
  IL_DUPAGE_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_DUPAGE_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_MADISON_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_MADISON_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_MCHENRY_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_KANKAKEE_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_KANKAKEE_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_BLOOMINGTON_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_BLOOMINGTON_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_DEMOCRATIC_COUNTY_CHAIRS.key,
  IL_WILLIAMSON_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_WILLIAMSON_REPUBLICAN_COMMITTEEPERSONS.key,
  IL_TAZEWELL_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_WILLIAMSON_PRECINCT_COMMITTEEPERSONS.key,
  IL_MONTGOMERY_DEMOCRATIC_COMMITTEEPERSONS.key,
  IL_MONTGOMERY_REPUBLICAN_COMMITTEEPERSONS.key,
];

/**
 * Non-seating Illinois county officers party-lookup feeder (ISBE `coofficers.pdf`).
 * Strictly returns `OfficialPartyRow[]` facts via `readIlCountyBookPartyLookup` with zero PII and
 * never emits officeholder seating rows (`DirectoryRow[]`).
 */
export async function loadIlCountyPartyLookup(
  ctx: RunContext,
  opts?: Parameters<typeof readIlCountyBookPartyLookup>[1],
): Promise<IlCountyPartyLoadResult> {
  try {
    return await readIlCountyBookPartyLookup(ctx, opts);
  } catch (error) {
    const reason = error instanceof Error ? error.name : 'unexpected_error';
    const previousRows = opts?.previousRows ?? [];
    if (previousRows.length > 0) {
      return {
        kind: 'preserved_last_good',
        partyRows: previousRows,
        asOf: opts?.previousAsOf ?? null,
        contentHash: opts?.previousHash ?? null,
        changed: false,
        preservedLastGood: true,
        reason,
      };
    }
    return {
      kind: 'failed',
      partyRows: [],
      asOf: null,
      contentHash: null,
      changed: false,
      preservedLastGood: false,
      reason,
    };
  }
}

/** Non-seating official party-table feeders for Illinois (never registered in seating `READERS`). */
export const NON_SEATING_PARTY_FEEDERS = [
  [IL_COUNTY_PARTY_LOOKUP_SOURCE_IDS[0], loadIlCountyPartyLookup],
] as const;
