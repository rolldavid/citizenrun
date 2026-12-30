import type { DirectoryReader } from './types.ts';
import {
  DE_LOCAL_WEBSITES,
  readDelawareLocalWebsites,
} from '../../../sources/state-local-rosters/de-websites.ts';
import {
  DE_SCHOOL_WEBSITES,
  readDeSchoolWebsites,
} from '../../../sources/state-local-rosters/de-school-websites.ts';
import {
  DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  readDeDemocraticStateExecutiveCommittee,
} from '../../../sources/state-local-rosters/state-party-batch20.ts';
import {
  DE_SCHOOL_BOARDS,
  readDeSchoolBoards,
} from '../../../sources/state-local-rosters/de-school-boards.ts';
import {
  DE_SUSSEX_COUNCIL,
  readSussexCouncil,
} from '../../../sources/state-local-rosters/de-sussex-council.ts';
import {
  DE_UDEL_MUNICIPAL,
  readDeUdelMunicipal,
} from '../../../sources/state-local-rosters/de-udel-municipal.ts';

export const READERS: readonly DirectoryReader[] = [
  [DE_LOCAL_WEBSITES.key, (ctx) => readDelawareLocalWebsites(ctx)],
  [DE_SCHOOL_BOARDS.key, readDeSchoolBoards],
  [DE_SCHOOL_WEBSITES.key, readDeSchoolWebsites],
  [DE_SUSSEX_COUNCIL.key, readSussexCouncil],
  [
    DE_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readDeDemocraticStateExecutiveCommittee(ctx),
  ],
  [DE_UDEL_MUNICIPAL.key, (ctx) => readDeUdelMunicipal(ctx)],
];

export const GATED_READERS: readonly string[] = [];
