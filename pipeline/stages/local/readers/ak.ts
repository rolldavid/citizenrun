import type { DirectoryReader } from './types.ts';
import { AK_COUNCILS, readAkCouncils } from '../../../sources/state-local-rosters/ak-councils.ts';
import { AK_JUDGES, readAkJudges } from '../../../sources/state-local-rosters/ak-judges.ts';
import {
  AK_JUNEAU_ASSEMBLY,
  readJuneauAssembly,
} from '../../../sources/state-local-rosters/ak-juneau-assembly.ts';
import {
  AK_MATSU_ASSEMBLY,
  readMatsuAssembly,
} from '../../../sources/state-local-rosters/ak-matsu-assembly.ts';
import {
  AK_AML_MUNICIPAL_WEBSITES,
  readAkAmlMunicipalWebsites,
} from '../../../sources/state-local-rosters/ak-aml-municipal-websites.ts';
import {
  AK_LOCAL_COUNCIL_PAGES,
  AK_LOCAL_SCHOOL_BOARD_PAGES,
  readAkLocalCouncilPages,
  readAkLocalSchoolBoardPages,
} from '../../../sources/state-local-rosters/ak-local-pages.ts';
import {
  AK_COMMUNITY_COUNCILS,
  readAkCommunityCouncils,
} from '../../../sources/state-local-rosters/ak-community-councils.ts';
import {
  AK_AML_CITY_SHEETS,
  readAkAmlCitySheets,
} from '../../../sources/state-local-rosters/ak-aml-city-sheets.ts';

export const READERS: readonly DirectoryReader[] = [
  [AK_COUNCILS.key, readAkCouncils],
  [AK_LOCAL_COUNCIL_PAGES.key, readAkLocalCouncilPages],
  [AK_LOCAL_SCHOOL_BOARD_PAGES.key, readAkLocalSchoolBoardPages],
  [AK_AML_MUNICIPAL_WEBSITES.key, readAkAmlMunicipalWebsites],
  [AK_AML_CITY_SHEETS.key, (ctx) => readAkAmlCitySheets(ctx)],
  [AK_JUDGES.key, readAkJudges],
  [AK_JUNEAU_ASSEMBLY.key, readJuneauAssembly],
  [AK_MATSU_ASSEMBLY.key, readMatsuAssembly],
  [AK_COMMUNITY_COUNCILS.key, (ctx) => readAkCommunityCouncils(ctx)],
];

export const GATED_READERS: readonly string[] = [AK_COUNCILS.key];
