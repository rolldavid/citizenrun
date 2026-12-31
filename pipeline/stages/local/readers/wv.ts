import type { DirectoryReader } from './types.ts';
import { WV_COURTS, readWvCourts } from '../../../sources/state-local-rosters/wv-courts.ts';
import {
  WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES,
  readWvDemocraticCountyExecutiveCommittees,
  WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES,
  readWvRepublicanCountyExecutiveCommittees,
  WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  readWvDemocraticStateExecutiveCommittee,
  WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  readWvRepublicanStateExecutiveCommittee,
  WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES,
  readWvDemocraticDistrictExecutiveCommittees,
  WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES,
  readWvRepublicanDistrictExecutiveCommittees,
} from '../../../sources/state-local-rosters/wv-sos-party-batch23.ts';
import {
  WV_BERKELEY_COMMISSION,
  readBerkeleyCommission,
} from '../../../sources/state-local-rosters/wv-berkeley-commission.ts';
import {
  WV_SOS_CLERKS,
  readWvCountyClerks,
} from '../../../sources/state-local-rosters/wv-sos-clerks.ts';
import {
  WV_APPELLATE_JUDGES,
  readWvAppellateJudges,
} from '../../../sources/state-local-rosters/wv-appellate-judges.ts';
import {
  WV_CONSERVATION_SUPERVISORS,
  readWvConservationSupervisors,
} from '../../../sources/state-local-rosters/wv-conservation.ts';
import { WV_SAO_AUDITS, readWvSaoAudits } from '../../../sources/audit-rosters/wv-sao-audits.ts';
import {
  WV_WVML_MUNICIPAL_WEBSITES,
  readWvWvmlMunicipalWebsites,
} from '../../../sources/state-local-rosters/wv-wvml-municipal-websites.ts';
import {
  WV_MUNICIPAL_VOTE_ARTICLES,
  readWvMunicipalVoteArticles,
} from '../../../sources/state-local-rosters/wv-municipal-vote-articles.ts';

export const READERS: readonly DirectoryReader[] = [
  [WV_COURTS.key, readWvCourts],
  [WV_APPELLATE_JUDGES.key, readWvAppellateJudges],
  [WV_SOS_CLERKS.key, readWvCountyClerks],
  [WV_WVML_MUNICIPAL_WEBSITES.key, readWvWvmlMunicipalWebsites],
  [WV_BERKELEY_COMMISSION.key, readBerkeleyCommission],
  [WV_CONSERVATION_SUPERVISORS.key, readWvConservationSupervisors],
  [
    WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES.key,
    (ctx) => readWvDemocraticCountyExecutiveCommittees(ctx),
  ],
  [
    WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES.key,
    (ctx) => readWvRepublicanCountyExecutiveCommittees(ctx),
  ],
  [
    WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readWvDemocraticStateExecutiveCommittee(ctx),
  ],
  [
    WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key,
    (ctx) => readWvRepublicanStateExecutiveCommittee(ctx),
  ],
  [
    WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES.key,
    (ctx) => readWvDemocraticDistrictExecutiveCommittees(ctx),
  ],
  [
    WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES.key,
    (ctx) => readWvRepublicanDistrictExecutiveCommittees(ctx),
  ],
  [WV_MUNICIPAL_VOTE_ARTICLES.key, (ctx) => readWvMunicipalVoteArticles(ctx)],
  [WV_SAO_AUDITS.key, (ctx) => readWvSaoAudits(ctx)],
];

export const GATED_READERS: readonly string[] = [
  WV_COURTS.key,
  WV_DEMOCRATIC_COUNTY_EXECUTIVE_COMMITTEES.key,
  WV_REPUBLICAN_COUNTY_EXECUTIVE_COMMITTEES.key,
  WV_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE.key,
  WV_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key,
  WV_DEMOCRATIC_DISTRICT_EXECUTIVE_COMMITTEES.key,
  WV_REPUBLICAN_DISTRICT_EXECUTIVE_COMMITTEES.key,
];
