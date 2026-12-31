import type { DirectoryReader } from './types.ts';
import { CT_OPM_CEOS, readCtOpmCeos } from '../../../sources/state-local-rosters/ct-opm-ceos.ts';
import { CT_OPM_FORMS, readCtOpmForms } from '../../../sources/state-local-rosters/ct-opm-forms.ts';
import {
  CT_OPM_TAX_COLLECTORS,
  readCtOpmTaxCollectors,
} from '../../../sources/state-local-rosters/ct-opm-tax-collectors.ts';
import {
  CT_GOV_WEBSITES,
  readCtWebsites,
} from '../../../sources/state-local-rosters/ct-websites.ts';
import { ctBooks, readCtTown } from '../../../sources/state-local-rosters/ct-towns.ts';
import {
  CT_SOTS_REGISTER,
  readCtSotsRegister,
} from '../../../sources/state-local-rosters/ct-sots-register.ts';
import {
  CT_PROBATE_JUDGES,
  readCtProbateJudges,
} from '../../../sources/state-local-rosters/ct-probate-judges.ts';
import {
  CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS,
  readCtGopTownChairs,
} from '../../../sources/state-local-rosters/ct-party-batch1.ts';
import {
  CT_TOWN_COMMITTEE_CERTIFICATES,
  readCtTownCommitteeCertificates,
} from '../../../sources/state-local-rosters/ct-town-committee-certificates.ts';
import {
  CT_STAMFORD_BOARD_OF_REPS,
  readCtStamfordBoardOfReps,
} from '../../../sources/state-local-rosters/ct-stamford.ts';

export const READERS: readonly DirectoryReader[] = [
  ...ctBooks.map((s): DirectoryReader => [s.key, (ctx) => readCtTown(ctx, s)]),
  [CT_OPM_FORMS.key, readCtOpmForms],
  [CT_OPM_CEOS.key, (ctx) => readCtOpmCeos(ctx)],
  [CT_OPM_TAX_COLLECTORS.key, (ctx) => readCtOpmTaxCollectors(ctx)],
  [CT_GOV_WEBSITES.key, readCtWebsites],
  [CT_PROBATE_JUDGES.key, readCtProbateJudges],
  [CT_REPUBLICAN_TOWN_COMMITTEE_CHAIRS.key, readCtGopTownChairs],
  [CT_TOWN_COMMITTEE_CERTIFICATES.key, (ctx) => readCtTownCommitteeCertificates(ctx)],
  [CT_SOTS_REGISTER.key, (ctx) => readCtSotsRegister(ctx)],
  [CT_STAMFORD_BOARD_OF_REPS.key, (ctx) => readCtStamfordBoardOfReps(ctx)],
];

export const GATED_READERS: readonly string[] = [...ctBooks.map((s) => s.key)];
