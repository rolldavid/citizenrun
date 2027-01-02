import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  CO_OSA_EXEMPTIONS,
  extractCoOsaPdfPages,
  readCoOsaExemptions,
} from '../../../sources/audit-rosters/co-osa-exemptions.ts';
import { CO_COURTS, readCoCourts } from '../../../sources/state-local-rosters/co-courts.ts';
import {
  CO_DOLA_WEBSITES,
  readCoDolaWebsites,
} from '../../../sources/state-local-rosters/co-dola-websites.ts';
import {
  CO_DENVER_COURTS,
  readDenverCourtJudges,
} from '../../../sources/state-local-rosters/co-denver-courts.ts';
import {
  CO_DEMOCRATIC_COUNTY_CHAIRS,
  readCoDemocraticCountyChairs,
  CO_DEMOCRATIC_OFFICERS,
  readCoDemocraticOfficers,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  CO_CML_MUNICIPAL,
  readCoCmlMunicipal,
} from '../../../sources/state-local-rosters/co-cml-municipal.ts';
import {
  CO_DENVER_COUNCIL,
  readDenverCouncil,
} from '../../../sources/state-local-rosters/co-denver-council.ts';
import {
  CO_APPELLATE_JUDGES,
  readCoAppellateJudges,
} from '../../../sources/state-local-rosters/co-appellate-judges.ts';
import {
  CO_AURORA_COUNCIL,
  readAuroraCouncil,
} from '../../../sources/state-local-rosters/co-aurora-council.ts';
import { CO_SPECIAL_DISTRICT_BOARD_READERS } from '../../../sources/state-local-rosters/co-special-district-boards.ts';
import {
  CO_CCCA_CLERKS,
  readCoCccaClerks,
} from '../../../sources/state-local-rosters/co-ccca-clerks.ts';
import {
  CO_CCI_COMMISSIONERS,
  readCoCciCommissioners,
} from '../../../sources/state-local-rosters/co-cci-commissioners.ts';
import {
  CO_CCTPTA_TREASURERS,
  readCoCctptaTreasurers,
} from '../../../sources/state-local-rosters/co-cctpta-treasurers.ts';
import {
  CO_OSA_FILINGS,
  DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES,
  readCoOsaFilings,
} from '../../../sources/state-local-rosters/co-osa-filings.ts';
import {
  CO_BID_ROSTERS,
  readCoBidRosters,
} from '../../../sources/state-local-rosters/co-bid-rosters.ts';
import {
  CO_MANAGEMENT_NOTICES,
  readCoManagementNotices,
} from '../../../sources/state-local-rosters/co-management-notices.ts';
import {
  CO_ELECTION_CANCELLATIONS,
  readCoElectionCancellations,
} from '../../../sources/state-local-rosters/declared-elected-cancellations.ts';
import {
  classifyCoSpecialDistrictFranchise,
  detectRepealedDrainageCitation,
} from '../../../sources/state-local-rosters/co-conservation-irrigation-rosters.ts';
import {
  CO_DOCUMENTED_LINEAGE_RULES,
  evaluateCoDolaActivation,
  hasExplicitCoCancellationElectionDeclaration,
} from '../../../sources/state-local-rosters/co-dola-reconciliation.ts';
import { countsOf } from '../../../sources/state-local-rosters/types.ts';
import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';

const CO_BLOCKED_PENDING_OR_MERGED_NOTES = new Set(
  CO_DOCUMENTED_LINEAGE_RULES.filter(
    (r) => r.kind === 'pending_hold' || r.kind === 'merger',
  ).flatMap((r) => r.sourceLgIds),
);

/**
 * Guards Colorado DOLA website rows against restricted-electorate/appointed special districts
 * (soil conservation, groundwater, irrigation, cemetery, library, county pest, urban drainage)
 * and pending-formation / merged DOLA registrations.
 */
export function guardCoDolaWebsitesRead(read: DirectoryRead): DirectoryRead {
  if (read.kind !== 'ok' || read.rows.length === 0) return read;
  const kept = [];
  let dropped = 0;

  for (const row of read.rows) {
    if (row.unit.kind === 'special_district') {
      const franchise = classifyCoSpecialDistrictFranchise(row.unit.name);
      if (franchise !== null && !franchise.includeInGeneralResidentInventory) {
        dropped += 1;
        continue;
      }
      const lgMatch = /\bLG\s*(\d{5})\b/iu.exec(row.quote);
      const lgId = lgMatch?.[1] ?? '';
      const activation = evaluateCoDolaActivation({
        registration: {
          lgId: lgId || '00000',
          name: row.unit.name,
          priorName: null,
          typeName: row.unit.name,
          typeCategory: 'special_district',
          status:
            lgId !== '' && CO_BLOCKED_PENDING_OR_MERGED_NOTES.has(lgId)
              ? 'Pending Formation'
              : 'Active',
          url: row.unitSite,
          counties: row.unit.county !== null ? [row.unit.county] : [],
        },
        issuerDeclaresInactive: false,
      });
      if (!activation.allowActiveOffice) {
        dropped += 1;
        continue;
      }
    }
    kept.push(row);
  }

  return dropped === 0
    ? read
    : {
        ...read,
        rows: kept,
        counts: countsOf(
          kept,
          read.counts.documents,
          read.counts.droppedContact + dropped,
          read.counts.unread,
        ),
      };
}

/**
 * Guards Colorado management/cancellation notice rows: refuses rows citing repealed
 * C.R.S. 32-1-804.1 or cancellation notices lacking an explicit statutory declaration of election.
 */
export function guardCoManagementNoticesRead(read: DirectoryRead): DirectoryRead {
  if (read.kind !== 'ok' || read.rows.length === 0) return read;
  const kept = [];
  let dropped = 0;

  for (const row of read.rows) {
    if (detectRepealedDrainageCitation(row.quote)) {
      dropped += 1;
      continue;
    }
    if (
      /\bcancel(?:ed|led|lation)\b/iu.test(row.quote) &&
      row.holder !== null &&
      !hasExplicitCoCancellationElectionDeclaration(row.quote)
    ) {
      dropped += 1;
      continue;
    }
    kept.push(row);
  }

  return dropped === 0
    ? read
    : {
        ...read,
        rows: kept,
        counts: countsOf(
          kept,
          read.counts.documents,
          read.counts.droppedContact + dropped,
          read.counts.unread,
        ),
      };
}

export const READERS: readonly DirectoryReader[] = [
  [CO_COURTS.key, readCoCourts],
  [CO_DENVER_COURTS.key, readDenverCourtJudges],
  [CO_APPELLATE_JUDGES.key, readCoAppellateJudges],
  [CO_DOLA_WEBSITES.key, async (ctx) => guardCoDolaWebsitesRead(await readCoDolaWebsites(ctx))],
  [CO_DENVER_COUNCIL.key, readDenverCouncil],
  [CO_CCTPTA_TREASURERS.key, readCoCctptaTreasurers],
  [CO_AURORA_COUNCIL.key, readAuroraCouncil],
  [CO_CCCA_CLERKS.key, (ctx) => readCoCccaClerks(ctx)],
  [CO_CCI_COMMISSIONERS.key, (ctx) => readCoCciCommissioners(ctx)],
  [CO_CML_MUNICIPAL.key, (ctx) => readCoCmlMunicipal(ctx)],
  ...CO_SPECIAL_DISTRICT_BOARD_READERS,
  [CO_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readCoDemocraticCountyChairs(ctx)],
  [CO_DEMOCRATIC_OFFICERS.key, (ctx) => readCoDemocraticOfficers(ctx)],
  [
    CO_MANAGEMENT_NOTICES.key,
    async (ctx) => guardCoManagementNoticesRead(await readCoManagementNotices(ctx)),
  ],
  [
    CO_OSA_EXEMPTIONS.key,
    (ctx, _browser, units) =>
      readCoOsaExemptions(ctx, {
        ...(units !== undefined ? { units } : {}),
        extractPages: extractCoOsaPdfPages,
      }),
  ],
  [
    CO_OSA_FILINGS.key,
    (ctx, _browser, units) =>
      readCoOsaFilings(ctx, {
        ...(units !== undefined ? { units } : {}),
        maxSearchPages: DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES,
        rotateByDay: true,
      }),
  ],
  [CO_BID_ROSTERS.key, (ctx) => readCoBidRosters(ctx)],
  civicPatchVerifiedReader('CO'),
  [CO_ELECTION_CANCELLATIONS.key, (ctx) => readCoElectionCancellations(ctx)],
];

export const GATED_READERS: readonly string[] = [
  CO_COURTS.key,
  CO_DENVER_COURTS.key,
  CO_DEMOCRATIC_COUNTY_CHAIRS.key,
  CO_DEMOCRATIC_OFFICERS.key,
];
