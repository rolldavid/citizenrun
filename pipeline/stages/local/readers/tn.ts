import type { DirectoryReader } from './types.ts';
import {
  TN_LOCAL_BOARDS,
  readTnLocalBoards,
} from '../../../sources/state-local-rosters/tn-local-boards.ts';
import { civicPatchVerifiedReader } from '../../../sources/state-local-rosters/civicpatch-verified.ts';
import {
  TN_COMPTROLLER,
  readTennesseeComptroller,
  TN_SHERIFFS,
  readTennesseeSheriffs,
} from '../../../sources/state-local-rosters/tn.ts';
import {
  TN_MEMPHIS_COUNCIL,
  readMemphisCouncil,
} from '../../../sources/state-local-rosters/tn-memphis-council.ts';
import {
  TN_TNDAGC_ATTORNEYS,
  readTnTndagcAttorneys,
} from '../../../sources/state-local-rosters/tn-tndagc-attorneys.ts';
import {
  TN_CTAS_COUNTY_OFFICERS,
  readTnCtasCountyOfficers,
} from '../../../sources/state-local-rosters/tn-ctas-county-officers.ts';
import {
  TN_CTAS_COUNTY_MAYORS,
  readTnCtasCountyMayors,
} from '../../../sources/state-local-rosters/tn-ctas-county-mayors.ts';
import {
  TN_CTAS_COUNTY_COMMISSIONERS,
  readTnCtasCountyCommissioners,
} from '../../../sources/state-local-rosters/tn-ctas-county-commissioners.ts';
import {
  TN_CTAS_COUNTY_WEBSITES,
  readTnCtasCountyWebsites,
} from '../../../sources/state-local-rosters/tn-ctas-county-websites.ts';
import {
  TN_MTAS_MAYORS,
  readTnMtasMayors,
} from '../../../sources/state-local-rosters/tn-mtas-mayors.ts';
import {
  TN_MTAS_GOVERNING_BODIES,
  readTnMtasGoverningBodies,
} from '../../../sources/state-local-rosters/tn-mtas-governing-bodies.ts';
import {
  TN_CTAS_CIRCUIT_CLERKS,
  readTnCtasCircuitClerks,
} from '../../../sources/state-local-rosters/tn-ctas-circuit-clerks.ts';
import {
  TN_REPUBLICAN_COUNTY_CHAIRS,
  readTnGopCountyChairs,
  TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  readTnGopStateExecutiveCommittee,
  TN_DEMOCRATIC_COUNTY_CHAIRS,
  readTnDemocraticCountyChairs,
  TN_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  readTnDemocraticExecutiveCommittee,
} from '../../../sources/state-local-rosters/tn-party-batch1.ts';
import {
  TN_FIREFLY_SCHOOL_BOARDS,
  readTnFireflySchoolBoards,
} from '../../../sources/state-local-rosters/tn-firefly-school-boards.ts';

export const READERS: readonly DirectoryReader[] = [
  [TN_COMPTROLLER.key, readTennesseeComptroller],
  [TN_SHERIFFS.key, readTennesseeSheriffs],
  [TN_MEMPHIS_COUNCIL.key, readMemphisCouncil],
  [TN_TNDAGC_ATTORNEYS.key, readTnTndagcAttorneys],
  [TN_CTAS_COUNTY_OFFICERS.key, readTnCtasCountyOfficers],
  [TN_CTAS_COUNTY_MAYORS.key, readTnCtasCountyMayors],
  [TN_CTAS_COUNTY_COMMISSIONERS.key, readTnCtasCountyCommissioners],
  [TN_CTAS_COUNTY_WEBSITES.key, readTnCtasCountyWebsites],
  [TN_MTAS_MAYORS.key, readTnMtasMayors],
  [TN_MTAS_GOVERNING_BODIES.key, readTnMtasGoverningBodies],
  [TN_CTAS_CIRCUIT_CLERKS.key, readTnCtasCircuitClerks],
  [TN_REPUBLICAN_COUNTY_CHAIRS.key, readTnGopCountyChairs],
  [TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key, readTnGopStateExecutiveCommittee],
  [TN_DEMOCRATIC_COUNTY_CHAIRS.key, readTnDemocraticCountyChairs],
  [TN_DEMOCRATIC_EXECUTIVE_COMMITTEE.key, readTnDemocraticExecutiveCommittee],
  [TN_LOCAL_BOARDS.key, (ctx) => readTnLocalBoards(ctx)],
  [TN_FIREFLY_SCHOOL_BOARDS.key, (ctx) => readTnFireflySchoolBoards(ctx)],
  civicPatchVerifiedReader('TN'),
];

export const GATED_READERS: readonly string[] = [TN_COMPTROLLER.key, TN_SHERIFFS.key];
