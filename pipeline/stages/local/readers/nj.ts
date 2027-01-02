import type { DirectoryReader } from './types.ts';
import { countyLocalDirectoryReaders } from '../../../sources/state-local-rosters/county-local-directories.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  NJ_FIRE_DISTRICTS,
  readNjFireDistricts,
} from '../../../sources/state-local-rosters/nj-fire-districts.ts';
import {
  DEFAULT_MAX_MUNIHUB_ISSUERS,
  NJ_MUNIHUB_BONDS,
  readNjMuniHubBonds,
} from '../../../sources/state-local-rosters/small-public-rosters.ts';
import {
  NJ_FIRE_DISTRICT_SITES,
  readNjFireDistrictSites,
} from '../../../sources/state-local-rosters/nj-fire-district-sites.ts';
import { NJ_NJSBA, readNjNjsba } from '../../../sources/state-local-rosters/nj-njsba.ts';
import {
  SUSSEX_COMMITTEE,
  SUSSEX_REPUBLICAN_COMMITTEE,
  readSussex,
  readSussexRepublican,
} from '../../../sources/state-local-rosters/nj-sussex.ts';
import {
  NJ_SALEM_DEMOCRATIC_COMMITTEE,
  NJ_SALEM_REPUBLICAN_COMMITTEE,
  readNjSalemDemocraticCommittee,
  readNjSalemRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-salem-party.ts';
import { NJ_DCA, readNjMayors } from '../../../sources/state-local-rosters/nj-mayors.ts';
import {
  NJ_DOS_COUNTY_CLERKS,
  readNjCountyClerks,
} from '../../../sources/state-local-rosters/nj-county-clerks.ts';
import {
  NJ_GOV_WEBSITES,
  readNjWebsites,
} from '../../../sources/state-local-rosters/nj-websites.ts';
import {
  NJ_OCEAN_DEMOCRATIC_COMMITTEE,
  readNjOceanDemocraticCommittee,
  NJ_OCEAN_REPUBLICAN_COMMITTEE,
  readNjOceanRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-party-batch17.ts';
import {
  NJ_BERGEN_DEMOCRATIC_COMMITTEE,
  readNjBergenDemocraticCommittee,
  NJ_BERGEN_REPUBLICAN_COMMITTEE,
  readNjBergenRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-bergen-ballots.ts';
import {
  NJ_ESSEX_DEMOCRATIC_COMMITTEE,
  readNjEssexDemocraticCommittee,
  NJ_CUMBERLAND_REPUBLICAN_COMMITTEE,
  readNjCumberlandRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-party-batch16.ts';
import {
  NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE,
  readNjSomersetBoardDemocraticCommittee,
  NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE,
  readNjSomersetBoardRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-somerset-board.ts';
import {
  NJ_MORRIS_DEMOCRATIC_COMMITTEE,
  readMorrisDemocraticCommittee,
  NJ_MORRIS_REPUBLICAN_COMMITTEE,
  readMorrisRepublicanCommittee,
  NJ_ATLANTIC_DEMOCRATIC_COMMITTEE,
  readAtlanticDemocraticCommittee,
  NJ_ATLANTIC_REPUBLICAN_COMMITTEE,
  readAtlanticRepublicanCommittee,
  NJ_HUNTERDON_DEMOCRATIC_CHAIRS,
  readHunterdonDemocraticChairs,
} from '../../../sources/state-local-rosters/nj-party-batch2.ts';
import {
  NJ_DOE_SCHOOL_ETHICS,
  readNjDoeSchoolEthics,
} from '../../../sources/state-local-rosters/nj-doe-school-ethics.ts';
import {
  NJ_NJSBA_UNOPPOSED,
  readNjNjsbaUnopposed,
} from '../../../sources/state-local-rosters/nj-njsba-unopposed.ts';
import {
  NJ_JERSEYCITY_COUNCIL,
  readJerseyCityCouncil,
} from '../../../sources/state-local-rosters/nj-jerseycity-council.ts';
import {
  NJ_HUNTERDON_DEMOCRATIC_COMMITTEE,
  readNjHunterdonDemocraticCommittee,
  NJ_HUNTERDON_REPUBLICAN_COMMITTEE,
  readNjHunterdonRepublicanCommittee,
  NJ_BURLINGTON_DEMOCRATIC_COMMITTEE,
  readNjBurlingtonDemocraticCommittee,
  NJ_CAMDEN_REPUBLICAN_COMMITTEE,
  readNjCamdenRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-party-batch15.ts';
import {
  NJ_UNION_DEMOCRATIC_COMMITTEE,
  readNjUnionDemocraticCommittee,
  NJ_UNION_REPUBLICAN_COMMITTEE,
  readNjUnionRepublicanCommittee,
} from '../../../sources/state-local-rosters/nj-party-batch3.ts';
import {
  NJ_COANJ_OFFICERS,
  readNjCoanjOfficers,
} from '../../../sources/state-local-rosters/nj-coanj-officers.ts';
import {
  NJ_DEMOCRATIC_COUNTY_CHAIRS,
  readNjDemocraticCountyChairs,
  NJ_DEMOCRATIC_STATE_COMMITTEE,
  readNjDemocraticStateCommittee,
  NJ_REPUBLICAN_COUNTY_CHAIRS,
  readNjRepublicanCountyChairs,
} from '../../../sources/state-local-rosters/nj-party-batch4.ts';
import {
  NY_NJ_PARTY_DISTRICTS,
  readNyNjPartyDistricts,
} from '../../../sources/state-local-rosters/party-districts.ts';

export const READERS: readonly DirectoryReader[] = [
  [NJ_DCA, readNjMayors],
  [NJ_DOS_COUNTY_CLERKS.key, readNjCountyClerks],
  [SUSSEX_COMMITTEE.key, (ctx) => readSussex(ctx)],
  [SUSSEX_REPUBLICAN_COMMITTEE.key, (ctx) => readSussexRepublican(ctx)],
  [NJ_SALEM_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjSalemDemocraticCommittee(ctx)],
  [NJ_SALEM_REPUBLICAN_COMMITTEE.key, (ctx) => readNjSalemRepublicanCommittee(ctx)],
  [NJ_DEMOCRATIC_COUNTY_CHAIRS.key, readNjDemocraticCountyChairs],
  [NJ_DEMOCRATIC_STATE_COMMITTEE.key, readNjDemocraticStateCommittee],
  [NJ_REPUBLICAN_COUNTY_CHAIRS.key, readNjRepublicanCountyChairs],
  [NJ_UNION_DEMOCRATIC_COMMITTEE.key, readNjUnionDemocraticCommittee],
  [NJ_UNION_REPUBLICAN_COMMITTEE.key, readNjUnionRepublicanCommittee],
  [NJ_MORRIS_DEMOCRATIC_COMMITTEE.key, readMorrisDemocraticCommittee],
  [NJ_MORRIS_REPUBLICAN_COMMITTEE.key, readMorrisRepublicanCommittee],
  [NJ_ATLANTIC_DEMOCRATIC_COMMITTEE.key, readAtlanticDemocraticCommittee],
  [NJ_ATLANTIC_REPUBLICAN_COMMITTEE.key, readAtlanticRepublicanCommittee],
  [NJ_HUNTERDON_DEMOCRATIC_CHAIRS.key, readHunterdonDemocraticChairs],
  [NJ_GOV_WEBSITES.key, readNjWebsites],
  [NJ_JERSEYCITY_COUNCIL.key, readJerseyCityCouncil],
  [NJ_HUNTERDON_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjHunterdonDemocraticCommittee(ctx)],
  [NJ_HUNTERDON_REPUBLICAN_COMMITTEE.key, (ctx) => readNjHunterdonRepublicanCommittee(ctx)],
  [NJ_BURLINGTON_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjBurlingtonDemocraticCommittee(ctx)],
  [NJ_CAMDEN_REPUBLICAN_COMMITTEE.key, (ctx) => readNjCamdenRepublicanCommittee(ctx)],
  [NJ_ESSEX_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjEssexDemocraticCommittee(ctx)],
  [
    NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE.key,
    (ctx) => readNjSomersetBoardDemocraticCommittee(ctx),
  ],
  [
    NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE.key,
    (ctx) => readNjSomersetBoardRepublicanCommittee(ctx),
  ],
  [NJ_CUMBERLAND_REPUBLICAN_COMMITTEE.key, (ctx) => readNjCumberlandRepublicanCommittee(ctx)],
  [NJ_COANJ_OFFICERS.key, readNjCoanjOfficers],
  [NJ_OCEAN_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjOceanDemocraticCommittee(ctx)],
  [NJ_OCEAN_REPUBLICAN_COMMITTEE.key, (ctx) => readNjOceanRepublicanCommittee(ctx)],
  [NJ_BERGEN_DEMOCRATIC_COMMITTEE.key, (ctx) => readNjBergenDemocraticCommittee(ctx)],
  [NJ_BERGEN_REPUBLICAN_COMMITTEE.key, (ctx) => readNjBergenRepublicanCommittee(ctx)],
  [NJ_DOE_SCHOOL_ETHICS.key, (ctx) => readNjDoeSchoolEthics(ctx)],
  [NJ_NJSBA_UNOPPOSED.key, (ctx) => readNjNjsbaUnopposed(ctx)],
  [NJ_FIRE_DISTRICTS.key, (ctx) => readNjFireDistricts(ctx)],
  [NJ_FIRE_DISTRICT_SITES.key, (ctx) => readNjFireDistrictSites(ctx)],
  [NJ_NJSBA.key, (ctx) => readNjNjsba(ctx)],
  ...countyLocalDirectoryReaders('NJ'),
  civicPatchVerifiedReader('NJ'),
  [NY_NJ_PARTY_DISTRICTS.key, (ctx) => readNyNjPartyDistricts(ctx, 'NJ')],
  [
    NJ_MUNIHUB_BONDS.key,
    (ctx) =>
      readNjMuniHubBonds(ctx, {
        maxIssuers: DEFAULT_MAX_MUNIHUB_ISSUERS,
        rotateByDay: true,
      }),
  ],
];

export const GATED_READERS: readonly string[] = [
  NJ_DCA,
  SUSSEX_COMMITTEE.key,
  SUSSEX_REPUBLICAN_COMMITTEE.key,
  NJ_SALEM_DEMOCRATIC_COMMITTEE.key,
  NJ_SALEM_REPUBLICAN_COMMITTEE.key,
  NJ_MORRIS_DEMOCRATIC_COMMITTEE.key,
  NJ_MORRIS_REPUBLICAN_COMMITTEE.key,
  NJ_ATLANTIC_DEMOCRATIC_COMMITTEE.key,
  NJ_ATLANTIC_REPUBLICAN_COMMITTEE.key,
  NJ_HUNTERDON_DEMOCRATIC_CHAIRS.key,
  NJ_HUNTERDON_DEMOCRATIC_COMMITTEE.key,
  NJ_HUNTERDON_REPUBLICAN_COMMITTEE.key,
  NJ_BURLINGTON_DEMOCRATIC_COMMITTEE.key,
  NJ_CAMDEN_REPUBLICAN_COMMITTEE.key,
  NJ_ESSEX_DEMOCRATIC_COMMITTEE.key,
  NJ_SOMERSET_BOARD_DEMOCRATIC_COMMITTEE.key,
  NJ_SOMERSET_BOARD_REPUBLICAN_COMMITTEE.key,
  NJ_CUMBERLAND_REPUBLICAN_COMMITTEE.key,
  NJ_OCEAN_DEMOCRATIC_COMMITTEE.key,
  NJ_OCEAN_REPUBLICAN_COMMITTEE.key,
  NJ_BERGEN_DEMOCRATIC_COMMITTEE.key,
  NJ_BERGEN_REPUBLICAN_COMMITTEE.key,
];
