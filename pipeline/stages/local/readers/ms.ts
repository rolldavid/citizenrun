import type { DirectoryReader } from './types.ts';
import { MS_DIRECTORY, readMississippi } from '../../../sources/state-local-rosters/ms.ts';
import {
  MS_MSA_SHERIFFS,
  readMsMsaSheriffs,
} from '../../../sources/state-local-rosters/ms-msa-sheriffs.ts';
import {
  MS_JACKSON_COUNCIL,
  readMsJacksonCouncil,
} from '../../../sources/state-local-rosters/ms-jackson-council.ts';
import {
  MS_BILOXI_COUNCIL,
  readMsBiloxiCouncil,
} from '../../../sources/state-local-rosters/ms-biloxi-council.ts';
import {
  DEFAULT_MS_MML_MAX_PAGES,
  MS_MML_TOWN_PAGES,
  readMsMmlTownPages,
} from '../../../sources/state-local-rosters/ms-mml-town-pages.ts';
import {
  MS_MSCHCA_CHANCERY_CLERKS,
  readMsMschcaChanceryClerks,
} from '../../../sources/state-local-rosters/ms-mschca-chancery-clerks.ts';
import {
  MS_LEVEE_BOARDS,
  readMsLeveeBoards,
} from '../../../sources/state-local-rosters/ms-levee-boards.ts';
import {
  MS_WATER_REGISTER,
  loadWaterRegisterTargets,
  readWaterRegisterState,
} from '../../../sources/state-local-rosters/water-register.ts';

export const READERS: readonly DirectoryReader[] = [
  [MS_DIRECTORY.key, readMississippi],
  [MS_MSCHCA_CHANCERY_CLERKS.key, readMsMschcaChanceryClerks],
  [MS_MSA_SHERIFFS.key, readMsMsaSheriffs],
  [MS_JACKSON_COUNCIL.key, readMsJacksonCouncil],
  [MS_BILOXI_COUNCIL.key, readMsBiloxiCouncil],
  [
    MS_MML_TOWN_PAGES.key,
    (ctx, _browser, units) =>
      readMsMmlTownPages(ctx, {
        units,
        maxPages: DEFAULT_MS_MML_MAX_PAGES,
        rotateByDay: true,
      }),
  ],
  [MS_LEVEE_BOARDS.key, readMsLeveeBoards],
  [
    MS_WATER_REGISTER.key,
    (ctx) => readWaterRegisterState(ctx, 'MS', { targets: loadWaterRegisterTargets('MS') }),
  ],
];

export const GATED_READERS: readonly string[] = [MS_DIRECTORY.key];
