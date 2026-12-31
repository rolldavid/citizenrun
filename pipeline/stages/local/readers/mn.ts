import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { mnTownships, readTownships } from '../../../sources/state-local-rosters/mn-townships.ts';
import { MN_SOS, readMinnesotaSos } from '../../../sources/state-local-rosters/mn.ts';
import {
  MN_CFB_OFFICIALS,
  readMnCfbOfficials,
} from '../../../sources/state-local-rosters/mn-cfb-officials.ts';
import {
  MN_STPAUL_COUNCIL,
  readStPaulCouncil,
} from '../../../sources/state-local-rosters/mn-stpaul-council.ts';
import { MN_BATCH23_READERS } from '../../../sources/state-local-rosters/mn-townships-batch23.ts';
import {
  MN_MINNEAPOLIS_COUNCIL,
  readMinneapolisCouncil,
} from '../../../sources/state-local-rosters/mn-minneapolis-council.ts';
import {
  MN_AMC_CHAIRS,
  readMnAmcChairs,
} from '../../../sources/state-local-rosters/mn-amc-chairs.ts';
import {
  MN_AMC_WEBSITES,
  readMnAmcWebsites,
} from '../../../sources/state-local-rosters/mn-amc-websites.ts';
import {
  MN_FREEBORN_TOWNSHIPS,
  readMnFreebornTownships,
  MN_CLAY_TOWNSHIPS,
  readMnClayTownships,
  MN_CROWWING_TOWNSHIPS,
  readMnCrowWingTownships,
  MN_BENTON_TOWNSHIPS,
  readMnBentonTownships,
  MN_SIBLEY_TOWNSHIPS,
  readMnSibleyTownships,
  MN_FILLMORE_TOWNSHIPS,
  readMnFillmoreTownships,
  MN_MURRAY_TOWNSHIPS,
  readMnMurrayTownships,
} from '../../../sources/state-local-rosters/mn-county-townships-batch2.ts';
import {
  MN_SOS_SCHOOL_BOARDS,
  readMnSosSchoolBoards,
  mnDistrictNamesFromUnits,
} from '../../../sources/state-local-rosters/mn-sos-school-boards.ts';
import {
  MN_MASWCD_SWCD_WEBSITES,
  readMnMaswcdSwcdWebsites,
} from '../../../sources/state-local-rosters/mn-maswcd-swcd-websites.ts';
import {
  MN_PENSION_BOARDS,
  readMnPensionBoards,
} from '../../../sources/state-local-rosters/mn-pension-boards.ts';
import {
  MN_PAPER_TOWN_NOTICES,
  readMnPaperTownNotices,
} from '../../../sources/state-local-rosters/mn-paper-town-notices.ts';
import {
  MN_TOWN_BOARD_PAGES,
  readMnTownBoardPages,
} from '../../../sources/state-local-rosters/mn-town-board-pages.ts';
import {
  MN_GOODHUE_TOWNSHIPS,
  MN_ST_LOUIS_TOWNSHIPS,
  readMnGoodhueTownships,
  readMnStLouisTownships,
} from '../../../sources/state-local-rosters/mn-arcgis-townships.ts';
import {
  MN_IRON_RANGE_DEC31_CITIES,
  evaluateEaglesNestOfficerTransition,
  evaluateMnCityDec31Handover,
} from '../../../sources/state-local-rosters/mn-iron-range-guards.ts';
import {
  MN_OSA_LOCAL_ROSTER,
  readMnOsaLocalRoster,
} from '../../../sources/audit-rosters/mn-osa-local-roster.ts';
import {
  MN_TOWN_RESULTS,
  readMnTownResults,
} from '../../../sources/state-local-rosters/mn-town-results.ts';
import {
  MN_LBAE_TRAINING,
  readMnLbaeTraining,
} from '../../../sources/state-local-rosters/mn-lbae-training.ts';
import {
  MN_RICE_TOWN_CANDIDATES_KEY,
  readMnRiceTownCandidatesDirectory,
} from '../../../sources/state-local-rosters/mn-rice-town-candidates.ts';
import {
  MN_DOTGOV_TOWN_PAGES,
  readMnDotgovTownPages,
} from '../../../sources/state-local-rosters/mn-dotgov-town-pages.ts';
import { countsOf } from '../../../sources/state-local-rosters/types.ts';
import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';

const IRON_RANGE_CITY_BY_LOWER = new Map(
  MN_IRON_RANGE_DEC31_CITIES.map((spec) => [spec.city.toLowerCase(), spec]),
);

/**
 * Applies St. Louis County & Iron Range transition guards directly to Minnesota directory reads:
 * - Excludes Eagles Nest Township appointed deputy clerk/treasurer rows from elected placements;
 * - Keeps Floodwood's separately elected voting clerk distinct from city council seats and checks
 *   Iron Range Dec 31 expiring cohorts against `today`.
 */
export function applyMnIronRangeReadGuards(read: DirectoryRead, today: string): DirectoryRead {
  if (read.kind !== 'ok' || read.rows.length === 0) return read;
  const kept = [];
  let dropped = 0;

  for (const row of read.rows) {
    const unitLower = row.unit.name.trim().toLowerCase();
    const titleLower = (row.officeTitle ?? '').toLowerCase();
    const roleLower = (row.role ?? '').toLowerCase();

    if (unitLower.includes('eagles nest') && /\bdeputy\b/u.test(`${titleLower} ${roleLower}`)) {
      const role = /\btreasurer\b/u.test(`${titleLower} ${roleLower}`) ? 'treasurer' : 'clerk';
      const decision = evaluateEaglesNestOfficerTransition({
        role,
        today,
        optionBPassedOn: '2026-11-03',
        hireVoteDate: '2026-11-18',
        effectiveDate: role === 'clerk' ? '2027-01-01' : '2027-01-04',
        priorIncumbentName: 'Prior Incumbent',
        hiredName: row.holder?.full ?? 'Appointed Officer',
        deputyName: row.holder?.full ?? null,
        priorDepartureConfirmed: false,
        qualificationConfirmed: false,
      });
      if (decision.excludeDeputyFromElected) {
        dropped += 1;
        continue;
      }
    }

    const citySpec = IRON_RANGE_CITY_BY_LOWER.get(unitLower.replace(/^city\s+of\s+/u, ''));
    if (citySpec !== undefined && row.termEnd !== null) {
      const handoverRole = /\bmayor\b/u.test(titleLower)
        ? 'mayor'
        : /\bclerk\b/u.test(titleLower)
          ? 'city-clerk'
          : 'city-council';
      const handover = evaluateMnCityDec31Handover({
        city: citySpec.city,
        role: handoverRole,
        printedTermEnd: row.termEnd,
        today,
        rosterBaselineHash: row.quote,
        rosterCurrentHash: row.quote,
        baselineCapturedOn: row.readOn,
        hasCertifiedWinner: false,
      });
      if (handover.separateFromCouncilPool && row.bodyName?.toLowerCase().includes('council')) {
        kept.push({ ...row, bodyName: null, officeTitle: 'City Clerk' });
        continue;
      }
    }

    kept.push(row);
  }

  return dropped === 0
    ? { ...read, rows: kept }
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
  [MN_PENSION_BOARDS.key, (ctx) => readMnPensionBoards(ctx)],
  [
    MN_SOS_SCHOOL_BOARDS.key,
    (ctx, _browser, units) =>
      readMnSosSchoolBoards(ctx, {
        ...(units !== undefined && units.length > 0
          ? { districtNames: mnDistrictNamesFromUnits(units) }
          : {}),
      }),
  ],
  ...countyLocalDirectoryReaders('MN'),
  [MN_PAPER_TOWN_NOTICES.key, readMnPaperTownNotices],
  [
    MN_TOWN_BOARD_PAGES.key,
    async (ctx) => applyMnIronRangeReadGuards(await readMnTownBoardPages(ctx), ctx.today),
  ],
  [MN_GOODHUE_TOWNSHIPS.key, readMnGoodhueTownships],
  [
    MN_ST_LOUIS_TOWNSHIPS.key,
    async (ctx) => applyMnIronRangeReadGuards(await readMnStLouisTownships(ctx), ctx.today),
  ],
  [MN_OSA_LOCAL_ROSTER.key, (ctx) => readMnOsaLocalRoster(ctx)],
  [MN_TOWN_RESULTS.key, (ctx) => readMnTownResults(ctx)],
  [MN_RICE_TOWN_CANDIDATES_KEY, (ctx) => readMnRiceTownCandidatesDirectory(ctx)],
  [MN_DOTGOV_TOWN_PAGES.key, (ctx) => readMnDotgovTownPages(ctx)],
  [MN_LBAE_TRAINING.key, (ctx) => readMnLbaeTraining(ctx)],
];

export const GATED_READERS: readonly string[] = [...mnTownships.map((s) => s.key)];
