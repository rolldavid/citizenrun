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
  [MN_TOWN_BOARD_PAGES.key, (ctx) => readMnTownBoardPages(ctx)],
  [MN_OSA_LOCAL_ROSTER.key, (ctx) => readMnOsaLocalRoster(ctx)],
  [MN_TOWN_RESULTS.key, (ctx) => readMnTownResults(ctx)],
  [MN_RICE_TOWN_CANDIDATES_KEY, (ctx) => readMnRiceTownCandidatesDirectory(ctx)],
  [MN_DOTGOV_TOWN_PAGES.key, (ctx) => readMnDotgovTownPages(ctx)],
  [MN_LBAE_TRAINING.key, (ctx) => readMnLbaeTraining(ctx)],
];

export const GATED_READERS: readonly string[] = [...mnTownships.map((s) => s.key)];
