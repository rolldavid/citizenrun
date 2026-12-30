import type { DirectoryReader } from './types.ts';
import { KY_COURTS, readKyCourts } from '../../../sources/state-local-rosters/ky-courts.ts';
import {
  KY_APPELLATE_JUDGES,
  readKyAppellateJudges,
} from '../../../sources/state-local-rosters/ky-appellate-judges.ts';
import { kySources, readKentucky } from '../../../sources/state-local-rosters/ky.ts';
import {
  KY_COUNTY_WEBSITES,
  readKentuckyCountyWebsites,
} from '../../../sources/state-local-rosters/ky-websites.ts';
import { KY_DOR_PVA, readKyDorPva } from '../../../sources/state-local-rosters/ky-dor-pva.ts';
import {
  KY_KACO_OFFICIALS,
  readKyKacoOfficials,
} from '../../../sources/state-local-rosters/ky-kaco-officials.ts';
import {
  KY_DLG_CITIES,
  readKyDlgCities,
} from '../../../sources/state-local-rosters/ky-dlg-cities.ts';
import {
  KY_KREF_CONSERVATION,
  readKyKrefConservation,
} from '../../../sources/state-local-rosters/ky-kref-conservation.ts';

export const READERS: readonly DirectoryReader[] = [
  ...kySources.map((s): DirectoryReader => [s.key, (ctx) => readKentucky(ctx, s)]),
  [KY_COURTS.key, readKyCourts],
  [KY_APPELLATE_JUDGES.key, readKyAppellateJudges],
  [KY_COUNTY_WEBSITES.key, (ctx) => readKentuckyCountyWebsites(ctx)],
  [KY_DOR_PVA.key, (ctx) => readKyDorPva(ctx)],
  [KY_KACO_OFFICIALS.key, readKyKacoOfficials],
  [KY_DLG_CITIES.key, (ctx) => readKyDlgCities(ctx)],
  [KY_KREF_CONSERVATION.key, (ctx) => readKyKrefConservation(ctx)],
];

export const GATED_READERS: readonly string[] = [...kySources.map((s) => s.key), KY_COURTS.key];
