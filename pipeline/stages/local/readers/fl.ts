import type { DirectoryReader } from './types.ts';
import { FL_DOS, readFloridaDos } from '../../../sources/state-local-rosters/fl.ts';
import {
  FL_HILLSBOROUGH_COMMISSION,
  readHillsboroughCommission,
} from '../../../sources/state-local-rosters/fl-hillsborough-commission.ts';
import {
  FL_PALMBEACH_COMMISSION,
  readPalmBeachCommission,
} from '../../../sources/state-local-rosters/fl-palmbeach-commission.ts';
import {
  FL_BROWARD_DEMOCRATIC_COMMITTEE,
  readBrowardDemocraticCommittee,
  FL_BROWARD_REPUBLICAN_COMMITTEE,
  readBrowardRepublicanCommittee,
} from '../../../sources/state-local-rosters/fl-party-batch1.ts';
import {
  FL_11CIR_JUDGES,
  readFl11CirJudges,
} from '../../../sources/state-local-rosters/fl-11cir-judges.ts';
import {
  FL_12CIR_JUDGES,
  readFl12CirJudges,
} from '../../../sources/state-local-rosters/fl-12cir-judges.ts';
import {
  FL_19CIR_JUDGES,
  readFl19CirJudges,
} from '../../../sources/state-local-rosters/fl-19cir-judges.ts';
import {
  FL_9CIR_JUDGES,
  readFl9CirJudges,
} from '../../../sources/state-local-rosters/fl-9cir-judges.ts';
import {
  FL_1CIR_JUDGES,
  readFl1CirJudges,
} from '../../../sources/state-local-rosters/fl-1cir-judges.ts';
import {
  FL_2CIR_JUDGES,
  readFl2CirJudges,
} from '../../../sources/state-local-rosters/fl-2cir-judges.ts';
import {
  FL_VOTER_FOCUS_KEY,
  readFlVoterFocus,
} from '../../../sources/state-local-rosters/fl-voter-focus.ts';
import {
  FL_VOTERFOCUS_WINNERS_KEY,
  readFlVoterFocusWinners,
} from '../../../sources/state-local-rosters/fl-voterfocus-winners.ts';
import {
  FL_FAC_COUNTIES,
  readFlFacCounties,
} from '../../../sources/state-local-rosters/fl-fac-counties.ts';
import {
  FL_JACKSONVILLE_COUNCIL,
  readJacksonvilleCouncil,
} from '../../../sources/state-local-rosters/fl-jacksonville-council.ts';
import {
  FL_TAMPA_COUNCIL,
  readTampaCouncil,
} from '../../../sources/state-local-rosters/fl-tampa-council.ts';
import {
  FL_STPETE_COUNCIL,
  readStPeteCouncil,
} from '../../../sources/state-local-rosters/fl-stpete-council.ts';
import {
  FL_MIAMI_OFFICIALS,
  readMiamiOfficials,
} from '../../../sources/state-local-rosters/fl-miami-officials.ts';
import {
  FL_ORLANDO_COUNCIL,
  readOrlandoCouncil,
} from '../../../sources/state-local-rosters/fl-orlando-council.ts';
import {
  FL_FSA_SHERIFFS,
  readFlFsaSheriffs,
} from '../../../sources/state-local-rosters/fl-fsa-sheriffs.ts';
import {
  FL_FSE_SUPERVISORS,
  readFlFseSupervisors,
} from '../../../sources/state-local-rosters/fl-fse-supervisors.ts';
import {
  FL_DOR_WEBSITES,
  readFlDorWebsites,
} from '../../../sources/state-local-rosters/fl-dor-websites.ts';
import {
  FL_5CIR_JUDGES,
  readFl5CirJudges,
} from '../../../sources/state-local-rosters/fl-5cir-judges.ts';
import {
  FL_8CIR_JUDGES,
  readFl8CirJudges,
} from '../../../sources/state-local-rosters/fl-8cir-judges.ts';
import {
  FL_20CIR_JUDGES,
  readFl20CirJudges,
} from '../../../sources/state-local-rosters/fl-20cir-judges.ts';
import {
  FL_FPDA_PUBLIC_DEFENDERS,
  readFlFpdaPublicDefenders,
} from '../../../sources/state-local-rosters/fl-fpda-public-defenders.ts';
import {
  FL_FAC_COMMISSIONERS,
  readFlFacCommissioners,
} from '../../../sources/state-local-rosters/fl-fac-commissioners.ts';
import {
  FL_SPECIAL_DISTRICT_NOTICES,
  readFlSpecialDistrictNotices,
} from '../../../sources/state-local-rosters/fl-special-district-notices.ts';
import {
  FL_ETHICS_DISTRICTS,
  readFlEthicsSpecialDistricts,
} from '../../../sources/state-local-rosters/fl-ethics-districts.ts';
import {
  FL_3CIR_JUDGES,
  readFl3CirJudges,
} from '../../../sources/state-local-rosters/fl-3cir-judges.ts';
import {
  FL_4CIR_JUDGES,
  readFl4CirJudges,
} from '../../../sources/state-local-rosters/fl-4cir-judges.ts';
import {
  FL_6CIR_JUDGES,
  readFl6CirJudges,
} from '../../../sources/state-local-rosters/fl-6cir-judges.ts';
import {
  FL_7CIR_JUDGES,
  readFl7CirJudges,
} from '../../../sources/state-local-rosters/fl-7cir-judges.ts';
import {
  FL_10CIR_JUDGES,
  readFl10CirJudges,
} from '../../../sources/state-local-rosters/fl-10cir-judges.ts';
import {
  FL_13CIR_JUDGES,
  readFl13CirJudges,
} from '../../../sources/state-local-rosters/fl-13cir-judges.ts';
import {
  FL_14CIR_JUDGES,
  readFl14CirJudges,
} from '../../../sources/state-local-rosters/fl-14cir-judges.ts';
import {
  FL_15CIR_JUDGES,
  readFl15CirJudges,
} from '../../../sources/state-local-rosters/fl-15cir-judges.ts';
import {
  FL_16CIR_JUDGES,
  readFl16CirJudges,
} from '../../../sources/state-local-rosters/fl-16cir-judges.ts';
import {
  FL_17CIR_JUDGES,
  readFl17CirJudges,
} from '../../../sources/state-local-rosters/fl-17cir-judges.ts';
import {
  FL_18CIR_JUDGES,
  readFl18CirJudges,
} from '../../../sources/state-local-rosters/fl-18cir-judges.ts';
import {
  FL_DCA_JUDGES,
  readFlDcaJudges,
} from '../../../sources/state-local-rosters/fl-dca-judges.ts';
import {
  FL_LEE_DEMOCRATIC_COMMITTEE,
  readLeeDemocraticCommittee,
} from '../../../sources/state-local-rosters/fl-party-batch2.ts';
import {
  FL_ENR_PARTY_ROSTERS,
  readFlEnrPartyRosters,
} from '../../../sources/state-local-rosters/fl-enr-party-rosters.ts';
import {
  FL_DOS_ELECTED,
  readFlDosElected,
} from '../../../sources/state-local-rosters/fl-dos-elected.ts';
import {
  FL_ZEPHYRHILLS_COUNCIL,
  readFlZephyrhillsCouncil,
} from '../../../sources/state-local-rosters/fl-zephyrhills-council.ts';
import {
  DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES,
  FL_AUDITOR_MUNICIPAL,
  loadFlAuditorLastElectionDateResolver,
  readFlAuditorMunicipal,
} from '../../../sources/audit-rosters/fl-auditor-municipal.ts';
import { FL_CDD_SITES, readFlCddSites } from '../../../sources/state-local-rosters/fl-cdd-sites.ts';
import {
  FL_SWCD_REVIEWS,
  readFlSwcdReviews,
} from '../../../sources/state-local-rosters/fl-soil-reviews.ts';

export const READERS: readonly DirectoryReader[] = [
  [FL_DOS.key, () => Promise.resolve(readFloridaDos())],
  [FL_JACKSONVILLE_COUNCIL.key, readJacksonvilleCouncil],
  [FL_TAMPA_COUNCIL.key, readTampaCouncil],
  [FL_STPETE_COUNCIL.key, readStPeteCouncil],
  [FL_MIAMI_OFFICIALS.key, readMiamiOfficials],
  [FL_HILLSBOROUGH_COMMISSION.key, readHillsboroughCommission],
  [FL_PALMBEACH_COMMISSION.key, readPalmBeachCommission],
  [FL_ORLANDO_COUNCIL.key, readOrlandoCouncil],
  [FL_BROWARD_DEMOCRATIC_COMMITTEE.key, readBrowardDemocraticCommittee],
  [FL_BROWARD_REPUBLICAN_COMMITTEE.key, readBrowardRepublicanCommittee],
  [FL_LEE_DEMOCRATIC_COMMITTEE.key, readLeeDemocraticCommittee],
  [FL_FSA_SHERIFFS.key, readFlFsaSheriffs],
  [FL_FSE_SUPERVISORS.key, readFlFseSupervisors],
  [FL_DOR_WEBSITES.key, readFlDorWebsites],
  [FL_FPDA_PUBLIC_DEFENDERS.key, readFlFpdaPublicDefenders],
  [FL_FAC_COMMISSIONERS.key, (ctx) => readFlFacCommissioners(ctx)],
  [FL_11CIR_JUDGES.key, (ctx) => readFl11CirJudges(ctx)],
  [FL_9CIR_JUDGES.key, (ctx) => readFl9CirJudges(ctx)],
  [FL_12CIR_JUDGES.key, (ctx) => readFl12CirJudges(ctx)],
  [FL_19CIR_JUDGES.key, (ctx) => readFl19CirJudges(ctx)],
  [FL_3CIR_JUDGES.key, readFl3CirJudges],
  [FL_4CIR_JUDGES.key, readFl4CirJudges],
  [FL_6CIR_JUDGES.key, readFl6CirJudges],
  [FL_7CIR_JUDGES.key, readFl7CirJudges],
  [FL_10CIR_JUDGES.key, readFl10CirJudges],
  [FL_13CIR_JUDGES.key, (ctx) => readFl13CirJudges(ctx)],
  [FL_14CIR_JUDGES.key, readFl14CirJudges],
  [FL_15CIR_JUDGES.key, readFl15CirJudges],
  [FL_16CIR_JUDGES.key, readFl16CirJudges],
  [FL_17CIR_JUDGES.key, readFl17CirJudges],
  [FL_18CIR_JUDGES.key, readFl18CirJudges],
  [FL_DCA_JUDGES.key, readFlDcaJudges],
  [FL_5CIR_JUDGES.key, readFl5CirJudges],
  [FL_8CIR_JUDGES.key, readFl8CirJudges],
  [FL_20CIR_JUDGES.key, readFl20CirJudges],
  [FL_1CIR_JUDGES.key, (ctx) => readFl1CirJudges(ctx)],
  [FL_2CIR_JUDGES.key, (ctx) => readFl2CirJudges(ctx)],
  [FL_VOTER_FOCUS_KEY, (ctx) => readFlVoterFocus(ctx)],
  [FL_VOTERFOCUS_WINNERS_KEY, (ctx) => readFlVoterFocusWinners(ctx)],
  [FL_FAC_COUNTIES.key, (ctx) => readFlFacCounties(ctx)],
  [FL_SPECIAL_DISTRICT_NOTICES.key, (ctx) => readFlSpecialDistrictNotices(ctx)],
  [FL_ETHICS_DISTRICTS.key, (ctx) => readFlEthicsSpecialDistricts(ctx)],
  [FL_DOS_ELECTED.key, (ctx) => readFlDosElected(ctx)],
  [FL_ENR_PARTY_ROSTERS.key, (ctx) => readFlEnrPartyRosters(ctx)],
  [FL_ZEPHYRHILLS_COUNCIL.key, (ctx) => readFlZephyrhillsCouncil(ctx)],
  [
    FL_AUDITOR_MUNICIPAL.key,
    async (ctx) =>
      readFlAuditorMunicipal(ctx, {
        maxMunicipalities: DEFAULT_FL_AUDITOR_MAX_MUNICIPALITIES,
        rotateByDay: true,
        resolveLastElectionDate: await loadFlAuditorLastElectionDateResolver(),
      }),
  ],
  [FL_CDD_SITES.key, (ctx) => readFlCddSites(ctx)],
  [FL_SWCD_REVIEWS.key, (ctx) => readFlSwcdReviews(ctx)],
];

export const GATED_READERS: readonly string[] = [
  FL_BROWARD_DEMOCRATIC_COMMITTEE.key,
  FL_BROWARD_REPUBLICAN_COMMITTEE.key,
  FL_ENR_PARTY_ROSTERS.key,
];
