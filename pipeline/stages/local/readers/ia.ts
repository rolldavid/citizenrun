import type { DirectoryReader } from './types.ts';
import { iowaDirectories, readIowaOfficials } from '../../../sources/state-local-rosters/ia.ts';
import {
  IA_LOCAL_WEBSITES,
  readIowaLocalWebsites,
} from '../../../sources/state-local-rosters/ia-websites.ts';
import {
  IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  readIaDemocraticStateCentralCommittee,
  IA_DEMOCRATIC_COUNTY_CHAIRS,
  readIaDemocraticCountyChairs,
} from '../../../sources/state-local-rosters/state-party-batch22.ts';
import {
  IA_IDALS_SWCD_COMMISSIONERS,
  readIaIdalsSwcdCommissioners,
} from '../../../sources/state-local-rosters/ia-idals-swcd-commissioners.ts';
import {
  IA_APPELLATE_JUDGES,
  readIaAppellateJudges,
} from '../../../sources/state-local-rosters/ia-appellate-judges.ts';
import {
  IA_IDALS_SWCD_WEBSITES,
  readIaSwcdWebsites,
} from '../../../sources/state-local-rosters/ia-swcd-websites.ts';
import {
  IA_ICAA_ATTORNEYS,
  readIaIcaaAttorneys,
} from '../../../sources/state-local-rosters/ia-icaa-attorneys.ts';
import {
  IA_ILR_RECORDERS,
  readIaIlrRecorders,
} from '../../../sources/state-local-rosters/ia-ilr-recorders.ts';
import {
  IA_ISSDA_SHERIFFS,
  readIaIssdaSheriffs,
} from '../../../sources/state-local-rosters/ia-issda-sheriffs.ts';
import {
  IA_CLARITY_SCHOOL_BOARDS,
  readIaClaritySchoolBoards,
} from '../../../sources/state-local-rosters/ia-clarity-school-boards.ts';
import {
  IA_CLARITY_TOWNSHIPS,
  readIaClarityTownships,
} from '../../../sources/state-local-rosters/ia-clarity-townships.ts';
import {
  IA_ISACA_AUDITORS,
  readIaIsacaAuditors,
} from '../../../sources/state-local-rosters/ia-isaca-auditors.ts';
import {
  IA_SUPERVISOR_MINUTES,
  readIaSupervisorMinutes,
} from '../../../sources/state-local-rosters/ia-supervisor-minutes.ts';

export const READERS: readonly DirectoryReader[] = [
  ...iowaDirectories.map((s): DirectoryReader => [s.key, (ctx) => readIowaOfficials(ctx, s)]),
  [IA_LOCAL_WEBSITES.key, (ctx) => readIowaLocalWebsites(ctx)],
  [IA_APPELLATE_JUDGES.key, readIaAppellateJudges],
  [IA_IDALS_SWCD_WEBSITES.key, readIaSwcdWebsites],
  [IA_ICAA_ATTORNEYS.key, readIaIcaaAttorneys],
  [IA_ILR_RECORDERS.key, readIaIlrRecorders],
  [IA_ISSDA_SHERIFFS.key, (ctx) => readIaIssdaSheriffs(ctx)],
  [IA_ISACA_AUDITORS.key, readIaIsacaAuditors],
  [IA_IDALS_SWCD_COMMISSIONERS.key, (ctx) => readIaIdalsSwcdCommissioners(ctx)],
  [IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE.key, (ctx) => readIaDemocraticStateCentralCommittee(ctx)],
  [IA_DEMOCRATIC_COUNTY_CHAIRS.key, (ctx) => readIaDemocraticCountyChairs(ctx)],
  [IA_CLARITY_SCHOOL_BOARDS.key, (ctx) => readIaClaritySchoolBoards(ctx)],
  [IA_CLARITY_TOWNSHIPS.key, (ctx) => readIaClarityTownships(ctx)],
  [IA_SUPERVISOR_MINUTES.key, (ctx) => readIaSupervisorMinutes(ctx)],
];

export const GATED_READERS: readonly string[] = [...iowaDirectories.map((s) => s.key)];
