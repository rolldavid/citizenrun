import type { DirectoryReader } from './types.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  NC_COUNTY_WEBSITES,
  readNorthCarolinaCountyWebsites,
} from '../../../sources/state-local-rosters/nc-websites.ts';
import { NC_SOG_FORMS, readNorthCarolinaForms } from '../../../sources/state-local-rosters/nc.ts';
import {
  NC_BOE_WEBSITES,
  readNcBoeWebsites,
} from '../../../sources/state-local-rosters/nc-boe-websites.ts';
import {
  NC_DEMOCRATIC_OFFICERS,
  readNcDemocraticOfficers,
  NC_REPUBLICAN_OFFICERS,
  readNcRepublicanOfficers,
} from '../../../sources/state-local-rosters/state-party-batch23.ts';
import {
  NC_SWCD_SUPERVISORS,
  readNcSwcdSupervisors,
} from '../../../sources/state-local-rosters/nc-swcd.ts';
import {
  NC_CHARLOTTE_COUNCIL,
  readCharlotteCouncil,
} from '../../../sources/state-local-rosters/nc-charlotte-council.ts';
import {
  NC_NCSA_SHERIFFS,
  readNcNcsaSheriffs,
} from '../../../sources/state-local-rosters/nc-ncsa-sheriffs.ts';
import {
  NC_NCARD_REGISTERS,
  readNcNcardRegisters,
} from '../../../sources/state-local-rosters/nc-ncard-registers.ts';
import {
  NC_NCCDA_ATTORNEYS,
  readNcNccdaAttorneys,
} from '../../../sources/state-local-rosters/nc-nccda-attorneys.ts';
import {
  NC_COURTS_JUDGES,
  readNcCourtsJudges,
} from '../../../sources/state-local-rosters/nc-courts.ts';
import {
  NC_DEMOCRATIC_COUNTY_CHAIRS,
  readNcDemocraticCountyChairs,
  NC_BUNCOMBE_DEMOCRATIC_COMMITTEE,
  readBuncombeDemocraticCommittee,
} from '../../../sources/state-local-rosters/nc-party-batch1.ts';
import {
  NC_LGC_AUDITS_KEY,
  readNcLgcAudits,
} from '../../../sources/audit-rosters/nc-lgc-audits.ts';

export const READERS: readonly DirectoryReader[] = [
  [NC_SOG_FORMS.key, (ctx) => readNorthCarolinaForms(ctx)],
  [NC_COUNTY_WEBSITES.key, (ctx) => readNorthCarolinaCountyWebsites(ctx)],
  [NC_BOE_WEBSITES.key, (ctx) => readNcBoeWebsites(ctx)],
  [NC_SWCD_SUPERVISORS.key, readNcSwcdSupervisors],
  [NC_CHARLOTTE_COUNCIL.key, readCharlotteCouncil],
  [NC_NCSA_SHERIFFS.key, readNcNcsaSheriffs],
  [NC_DEMOCRATIC_COUNTY_CHAIRS.key, readNcDemocraticCountyChairs],
  [NC_BUNCOMBE_DEMOCRATIC_COMMITTEE.key, readBuncombeDemocraticCommittee],
  [NC_NCARD_REGISTERS.key, readNcNcardRegisters],
  [NC_NCCDA_ATTORNEYS.key, readNcNccdaAttorneys],
  [NC_COURTS_JUDGES.key, (ctx) => readNcCourtsJudges(ctx)],
  [NC_DEMOCRATIC_OFFICERS.key, (ctx) => readNcDemocraticOfficers(ctx)],
  [NC_REPUBLICAN_OFFICERS.key, (ctx) => readNcRepublicanOfficers(ctx)],
  [NC_LGC_AUDITS_KEY, (ctx) => readNcLgcAudits(ctx, { resolveLastElectionDate: () => null })],
  civicPatchVerifiedReader('NC'),
];

export const GATED_READERS: readonly string[] = [
  NC_DEMOCRATIC_OFFICERS.key,
  NC_REPUBLICAN_OFFICERS.key,
];
