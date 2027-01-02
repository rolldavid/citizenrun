import type { DirectoryReader } from './types.ts';
import { okCounties, readOklahoma } from '../../../sources/state-local-rosters/ok.ts';
import {
  OK_SCHOOL_BOARDS,
  readOkSchoolBoardsForState,
} from '../../../sources/state-local-rosters/ok-school-boards.ts';
import {
  OK_SCHOOL_WEBSITES,
  readOkSchoolWebsites,
} from '../../../sources/state-local-rosters/ok-school-websites.ts';
import {
  OK_SEB_COUNTY_OFFICERS,
  readOkSebCountyOfficers,
} from '../../../sources/state-local-rosters/ok-seb-county-officers.ts';
import {
  OK_SEB_JUDGES,
  readOkSebJudges,
} from '../../../sources/state-local-rosters/ok-seb-judges.ts';
import {
  OK_DAC_ATTORNEYS,
  readOkDacAttorneys,
} from '../../../sources/state-local-rosters/ok-dac-attorneys.ts';
import {
  OK_TULSA_COUNCIL,
  readTulsaCouncil,
} from '../../../sources/state-local-rosters/ok-tulsa-council.ts';
import {
  OK_OKC_COUNCIL,
  readOkcCouncil,
} from '../../../sources/state-local-rosters/ok-okc-council.ts';
import {
  OK_OSDE_BOARD_PRESIDENTS,
  readOkOsdeBoardPresidents,
} from '../../../sources/state-local-rosters/ok-osde-board-presidents.ts';
import {
  OK_CAAOK_ASSESSORS,
  readOkCaaokAssessors,
} from '../../../sources/state-local-rosters/ok-caaok-assessors.ts';
import {
  OK_CTAO_TREASURERS,
  readOkCtaoTreasurers,
} from '../../../sources/state-local-rosters/ok-ctao-treasurers.ts';
import {
  DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS,
  OK_SCHOOL_AUDITS,
  readOkSchoolAudits,
} from '../../../sources/audit-rosters/ok-school-audits.ts';
import {
  OK_WATER_REGISTER,
  loadWaterRegisterTargets,
  readWaterRegisterState,
} from '../../../sources/state-local-rosters/water-register.ts';
import {
  DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS,
  OK_OPA_BUDGET_NOTICES,
  OK_SAI_TOWN_BUDGETS,
  readOkOpaBudgetNotices,
  readOkSaiTownBudgets,
} from '../../../sources/state-local-rosters/ok-town-budgets.ts';
import {
  OK_SWODA_DIRECTORY,
  readOkSwodaDirectory,
} from '../../../sources/state-local-rosters/ok-swoda-directory.ts';

export const READERS: readonly DirectoryReader[] = [
  [OK_OKC_COUNCIL.key, readOkcCouncil],
  [OK_DAC_ATTORNEYS.key, readOkDacAttorneys],
  ...okCounties.map((s): DirectoryReader => [s.key, (ctx) => readOklahoma(ctx, s)]),
  [OK_TULSA_COUNCIL.key, readTulsaCouncil],
  [OK_SCHOOL_WEBSITES.key, (ctx) => readOkSchoolWebsites(ctx)],
  [OK_SCHOOL_BOARDS.key, (ctx, _browser, units) => readOkSchoolBoardsForState(ctx, units)],
  [OK_OSDE_BOARD_PRESIDENTS.key, readOkOsdeBoardPresidents],
  [OK_CAAOK_ASSESSORS.key, readOkCaaokAssessors],
  [OK_CTAO_TREASURERS.key, readOkCtaoTreasurers],
  [OK_SEB_COUNTY_OFFICERS.key, (ctx) => readOkSebCountyOfficers(ctx)],
  [OK_SEB_JUDGES.key, (ctx) => readOkSebJudges(ctx)],
  [
    OK_WATER_REGISTER.key,
    (ctx) => readWaterRegisterState(ctx, 'OK', { targets: loadWaterRegisterTargets('OK') }),
  ],
  [
    OK_SAI_TOWN_BUDGETS.key,
    (ctx) => readOkSaiTownBudgets(ctx, { maxReports: DEFAULT_OK_SAI_TOWN_BUDGETS_MAX_REPORTS }),
  ],
  [OK_OPA_BUDGET_NOTICES.key, (ctx) => readOkOpaBudgetNotices(ctx)],
  [OK_SWODA_DIRECTORY.key, (ctx) => readOkSwodaDirectory(ctx)],
  [
    OK_SCHOOL_AUDITS.key,
    (ctx) => readOkSchoolAudits(ctx, { maxReports: DEFAULT_OK_SCHOOL_AUDITS_MAX_REPORTS }),
  ],
];

export const GATED_READERS: readonly string[] = [...okCounties.map((s) => s.key)];
