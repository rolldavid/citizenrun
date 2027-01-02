import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import {
  GA_APPELLATE_JUDGES,
  readGaAppellateJudges,
} from '../../../sources/state-local-rosters/ga-appellate-judges.ts';
import { GA_SHERIFFS, readGaSheriffs } from '../../../sources/state-local-rosters/ga-sheriffs.ts';
import { GA_TAX, readGaTax } from '../../../sources/state-local-rosters/ga-tax.ts';
import { GA_CLERKS, readGaClerks } from '../../../sources/state-local-rosters/ga-clerks.ts';
import {
  GA_SWCC_SUPERVISORS,
  readGaSwccSupervisors,
} from '../../../sources/state-local-rosters/ga-swcc.ts';
import {
  GA_ATLANTA_COUNCIL,
  readGaAtlantaCouncil,
} from '../../../sources/state-local-rosters/ga-atlanta-council.ts';
import {
  GA_FULTON_COMMISSION,
  readFultonCommission,
} from '../../../sources/state-local-rosters/ga-fulton-commission.ts';
import {
  GA_DEMOCRATIC_OFFICERS,
  readGaDemocraticOfficers,
} from '../../../sources/state-local-rosters/state-party-batch20.ts';
import {
  GA_ETHICS_LOCAL_FILINGS,
  readGaEthicsLocalFilings,
} from '../../../sources/state-local-rosters/ga-ethics-local-filings.ts';
import {
  GA_DEKALB_COMMISSION,
  readDeKalbCommission,
} from '../../../sources/state-local-rosters/ga-dekalb-commission.ts';
import {
  GA_ACCG_COUNTY_WEBSITES,
  readGaAccgCountyWebsites,
} from '../../../sources/state-local-rosters/ga-accg-county-websites.ts';
import {
  GA_CPCJ_PROBATE_JUDGES,
  readGaCpcjProbateJudges,
} from '../../../sources/state-local-rosters/ga-cpcj-probate-judges.ts';
import {
  GA_GMA_CITIES,
  readGaGmaCities,
} from '../../../sources/state-local-rosters/ga-gma-cities.ts';
import {
  GA_CANCELLED_ELECTION_NOTICES_SOURCE,
  readGaCancelledElectionNotices,
} from '../../../sources/state-local-rosters/south-local-ga-ar-ms-la.ts';
import {
  GA_PACGA_PROSECUTORS,
  readGaPacgaProsecutors,
} from '../../../sources/state-local-rosters/ga-pacga-prosecutors.ts';
import {
  GA_SUPERIOR_JUDGES,
  readGaSuperiorJudges,
} from '../../../sources/state-local-rosters/ga-superior-judges.ts';
import {
  GA_WATER_REGISTER,
  loadWaterRegisterTargets,
  readWaterRegisterState,
} from '../../../sources/state-local-rosters/water-register.ts';

export const READERS: readonly DirectoryReader[] = [
  [GA_SHERIFFS.key, readGaSheriffs],
  [GA_CLERKS.key, readGaClerks],
  [GA_TAX.key, readGaTax],
  [GA_FULTON_COMMISSION.key, readFultonCommission],
  [GA_ATLANTA_COUNCIL.key, (ctx) => readGaAtlantaCouncil(ctx)],
  [GA_APPELLATE_JUDGES.key, readGaAppellateJudges],
  [GA_SWCC_SUPERVISORS.key, readGaSwccSupervisors],
  [GA_DEKALB_COMMISSION.key, readDeKalbCommission],
  [GA_ACCG_COUNTY_WEBSITES.key, readGaAccgCountyWebsites],
  [GA_CPCJ_PROBATE_JUDGES.key, readGaCpcjProbateJudges],
  [GA_PACGA_PROSECUTORS.key, readGaPacgaProsecutors],
  [GA_SUPERIOR_JUDGES.key, readGaSuperiorJudges],
  [GA_DEMOCRATIC_OFFICERS.key, (ctx) => readGaDemocraticOfficers(ctx)],
  [GA_ETHICS_LOCAL_FILINGS.key, (ctx) => readGaEthicsLocalFilings(ctx)],
  [GA_GMA_CITIES.key, (ctx) => readGaGmaCities(ctx)],
  [
    GA_WATER_REGISTER.key,
    (ctx) => readWaterRegisterState(ctx, 'GA', { targets: loadWaterRegisterTargets('GA') }),
  ],
  [GA_CANCELLED_ELECTION_NOTICES_SOURCE.key, (ctx) => readGaCancelledElectionNotices(ctx)],
  ...countyLocalDirectoryReaders('GA'),
];

export const GATED_READERS: readonly string[] = [GA_SHERIFFS.key, GA_CLERKS.key, GA_TAX.key];
