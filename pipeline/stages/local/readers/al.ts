import type { DirectoryReader } from './types.ts';
import {
  AL_COUNTY_OFFICERS,
  readAlabamaCountyOfficers,
} from '../../../sources/state-local-rosters/al-officers.ts';
import {
  AL_ALACOURT_JUDGES,
  readAlAlacourtJudges,
} from '../../../sources/state-local-rosters/al-alacourt-judges.ts';
import {
  AL_ALM_MUNICIPAL,
  DEFAULT_AL_ALM_MAX_PROFILES,
  readAlAlmMunicipal,
} from '../../../sources/state-local-rosters/al-alm-municipal.ts';
import {
  AL_DOR_OFFICERS,
  readAlDorOfficers,
} from '../../../sources/state-local-rosters/al-dor-officers.ts';
import {
  AL_APPELLATE_JUDGES,
  readAlAppellateJudges,
} from '../../../sources/state-local-rosters/al-appellate-judges.ts';
import {
  AL_OPS_ATTORNEYS,
  readAlOpsAttorneys,
} from '../../../sources/state-local-rosters/al-ops-attorneys.ts';
import {
  AL_HUNTSVILLE_COUNCIL,
  readAlHuntsvilleCouncil,
} from '../../../sources/state-local-rosters/al-huntsville-council.ts';
import {
  AL_DEMOCRATIC_COUNTY_CHAIRS,
  readAlDemocraticCountyChairs,
} from '../../../sources/state-local-rosters/al-party-batch1.ts';
import {
  AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  readAlDemocraticStateExecutiveCommittee,
  readAlRepublicanStateExecutiveCommittee,
} from '../../../sources/state-local-rosters/state-party-committees.ts';

export const READERS: readonly DirectoryReader[] = [
  [AL_COUNTY_OFFICERS.key, (ctx) => readAlabamaCountyOfficers(ctx)],
  [AL_DOR_OFFICERS.key, readAlDorOfficers],
  [AL_APPELLATE_JUDGES.key, readAlAppellateJudges],
  [AL_OPS_ATTORNEYS.key, readAlOpsAttorneys],
  [AL_DEMOCRATIC_COUNTY_CHAIRS.key, readAlDemocraticCountyChairs],
  [
    AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readAlRepublicanStateExecutiveCommittee(ctx),
  ],
  [
    AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readAlDemocraticStateExecutiveCommittee(ctx),
  ],
  [AL_HUNTSVILLE_COUNCIL.key, readAlHuntsvilleCouncil],
  [AL_ALACOURT_JUDGES.key, (ctx) => readAlAlacourtJudges(ctx)],
  [
    AL_ALM_MUNICIPAL.key,
    (ctx) =>
      readAlAlmMunicipal(ctx, {
        maxProfiles: DEFAULT_AL_ALM_MAX_PROFILES,
        rotateByDay: true,
      }),
  ],
];

export const GATED_READERS: readonly string[] = [
  AL_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key,
  AL_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
];
