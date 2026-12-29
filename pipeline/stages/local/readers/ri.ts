import type { DirectoryReader } from './types.ts';
import {
  RI_MUNICIPAL_WEBSITES,
  readRhodeIslandMunicipalWebsites,
} from '../../../sources/state-local-rosters/ri-websites.ts';
import {
  RI_EV_PARTY_COMMITTEES,
  readRiEvPartyCommittees,
} from '../../../sources/state-local-rosters/ev-party-batch21.ts';
import {
  RI_PAWTUCKET_COUNCIL,
  readRiPawtucketCouncil,
} from '../../../sources/state-local-rosters/ri-pawtucket-council.ts';
import {
  RI_EASTPROV_COUNCIL,
  readRiEastProvidenceCouncil,
} from '../../../sources/state-local-rosters/ri-eastprovidence-council.ts';
import {
  RI_SOS_MUNICIPAL_OFFICIALS,
  readRiSosMunicipalOfficials,
} from '../../../sources/state-local-rosters/ri-sos-municipal-officials.ts';
import {
  RI_FOSTER_CANVASSERS,
  readRiFosterCanvassers,
} from '../../../sources/state-local-rosters/ri-foster-canvassers.ts';

export const READERS: readonly DirectoryReader[] = [
  [RI_MUNICIPAL_WEBSITES.key, (ctx) => readRhodeIslandMunicipalWebsites(ctx)],
  [RI_SOS_MUNICIPAL_OFFICIALS.key, readRiSosMunicipalOfficials],
  [RI_PAWTUCKET_COUNCIL.key, readRiPawtucketCouncil],
  [RI_EASTPROV_COUNCIL.key, readRiEastProvidenceCouncil],
  [RI_FOSTER_CANVASSERS.key, (ctx) => readRiFosterCanvassers(ctx)],
  [RI_EV_PARTY_COMMITTEES.key, (ctx) => readRiEvPartyCommittees(ctx)],
];

export const GATED_READERS: readonly string[] = [RI_EV_PARTY_COMMITTEES.key];
