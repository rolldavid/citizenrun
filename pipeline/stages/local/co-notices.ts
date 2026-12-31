// Match a district only inside the existing elected-board inventory.
// Never derive a local boundary, vacancy, term or elected status from this directory.
import { createHash } from 'node:crypto';
import { CO_DISTRICT_REGULAR } from '@citizenrun/rules/states/co/special-districts';
import {
  IsoInstantSchema,
  SlugSchema,
  looksPersonal,
  type BJurisdiction,
  type BOffice,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { Fact } from '../../lib/facts.ts';
import {
  loadCoDirectNoticeUrlsSync,
  type CoDirectNoticeUrlEntry,
} from '../../lib/held-discoveries.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  NoticeEvidence,
  NoticeLink,
  isCurrentNotice,
  isNoNoticeOnFile,
  noticeElectionDates,
  noticeName,
  noticeQuote,
  noticeSeatHold,
  noticeSeatTermEnd,
  noticeSigningDay,
  noticeUrl,
  noticeVacancyQuote,
  parseCoNotice,
  parseCoNoticeLinks,
  personOf,
  readCoPage,
} from '../../sources/state-local-rosters/co-notices.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { VacancyRowSchema, type VacancyRow } from './holders.ts';
import { readRosterState, writeRosterState } from './state.ts';

// https://www2.census.gov/geo/docs/reference/codes2020/cou/st08_co_cou2020.txt
// County codes include both consolidated cities, absent from the county office list.
const countyNames = new Map<string, string>([
  ['08001', 'Adams'],
  ['08003', 'Alamosa'],
  ['08005', 'Arapahoe'],
  ['08007', 'Archuleta'],
  ['08009', 'Baca'],
  ['08011', 'Bent'],
  ['08013', 'Boulder'],
  ['08014', 'Broomfield'],
  ['08015', 'Chaffee'],
  ['08017', 'Cheyenne'],
  ['08019', 'Clear Creek'],
  ['08021', 'Conejos'],
  ['08023', 'Costilla'],
  ['08025', 'Crowley'],
  ['08027', 'Custer'],
  ['08029', 'Delta'],
  ['08031', 'Denver'],
  ['08033', 'Dolores'],
  ['08035', 'Douglas'],
  ['08037', 'Eagle'],
  ['08039', 'Elbert'],
  ['08041', 'El Paso'],
  ['08043', 'Fremont'],
  ['08045', 'Garfield'],
  ['08047', 'Gilpin'],
  ['08049', 'Grand'],
  ['08051', 'Gunnison'],
  ['08053', 'Hinsdale'],
  ['08055', 'Huerfano'],
  ['08057', 'Jackson'],
  ['08059', 'Jefferson'],
  ['08061', 'Kiowa'],
  ['08063', 'Kit Carson'],
  ['08065', 'Lake'],
  ['08067', 'La Plata'],
  ['08069', 'Larimer'],
  ['08071', 'Las Animas'],
  ['08073', 'Lincoln'],
  ['08075', 'Logan'],
  ['08077', 'Mesa'],
  ['08079', 'Mineral'],
  ['08081', 'Moffat'],
  ['08083', 'Montezuma'],
  ['08085', 'Montrose'],
  ['08087', 'Morgan'],
  ['08089', 'Otero'],
  ['08091', 'Ouray'],
  ['08093', 'Park'],
  ['08095', 'Phillips'],
  ['08097', 'Pitkin'],
  ['08099', 'Prowers'],
  ['08101', 'Pueblo'],
  ['08103', 'Rio Blanco'],
  ['08105', 'Rio Grande'],
  ['08107', 'Routt'],
  ['08109', 'Saguache'],
  ['08111', 'San Juan'],
  ['08113', 'San Miguel'],
  ['08115', 'Sedgwick'],
  ['08117', 'Summit'],
  ['08119', 'Teller'],
  ['08121', 'Washington'],
  ['08123', 'Weld'],
  ['08125', 'Yuma'],
]);
const templates = new Map<string, string>([
  ['metropolitan-district-board', 'special-district-other'],
  ['ambulance-district-board', 'special-district-other'],
  ['park-and-recreation-district-board', 'special-district-other'],
  ['fire-protection-district-board', 'fire-district-board'],
  ['health-service-district-board', 'hospital-district-board'],
  ['water-district-board', 'water-district-board'],
  ['sanitation-district-board', 'water-district-board'],
  ['water-and-sanitation-district-board', 'water-district-board'],
]);
type Input = {
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  offices: readonly BOffice[];
  blocked: ReadonlySet<string>;
  /** Census-inactive unit keys reactivated by DOLA Active status in stage 4. */
  reactivated?: ReadonlySet<string>;
};
/**
 * Checked Census-key -> SDA transparency-directory name aliases for Colorado special districts
 * whose association listing uses a variant spelling, parenthetical DBA, punctuation, or Roman
 * numeral. County verification inside `isCurrentNotice` stays enforced as the guard.
 */
export const CO_NOTICE_NAME_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'census:215904': 'The Aurora Highlands Metropolitan District No. 1 (GVREMD2)',
  'census:215905': 'The Aurora Highlands Metropolitan District No. 2 (GVREMD3)',
  'census:215906': 'The Aurora Highlands Metropolitan District No. 3 (GVREMD4)',
  'census:252122': 'The Aurora Highlands Metropolitan District No. 4',
  'census:252123': 'The Aurora Highlands Metropolitan District No. 5',
  'census:249361': 'The Brands East Metropolitan District No. 1',
  'census:249362': 'The Brands East Metropolitan District No. 2',
  'census:249363': 'The Brands East Metropolitan District No. 3',
  'census:249364': 'The Brands East Metropolitan District No. 4',
  'census:249365': 'The Brands Metropolitan District No. 1',
  'census:249366': 'The Brands Metropolitan District No. 2',
  'census:249367': 'The Brands Metropolitan District No. 3',
  'census:249368': 'The Brands Metropolitan District No. 4',
  'census:249369': 'The Brands West Metropolitan District No. 1',
  'census:249370': 'The Brands West Metropolitan District No. 2',
  'census:249371': 'The Brands West Metropolitan District No. 3',
  'census:249372': 'The Brands West Metropolitan District No. 4',
  'census:236581': 'Broadway Park North Metropolitan District No. 1 (BMP)',
  'census:236582': 'Broadway Park North Metropolitan District No. 2 (BMP)',
  'census:236583': 'Broadway Park North Metropolitan District No. 3 (BMP)',
  'census:143708': 'Canon City Area FPD',
  'census:215679': 'Canterberry Crossing Metropolitan District No. 2',
  'census:215678': 'The Canyons Metropolitan District No. 1',
  'census:215680': 'The Canyons Metropolitan District No. 2',
  'census:215681': 'The Canyons Metropolitan District No. 3',
  'census:215682': 'The Canyons Metropolitan District No. 4',
  'census:247825': 'The Canyons Metropolitan District No. 5',
  'census:247827': 'The Canyons Metropolitan District No. 7',
  'census:247831': 'Castle Pines Town Center Metropolitan District 1',
  'census:247832': 'Castle Pines Town Center Metropolitan District 2',
  'census:247833': 'Castle Pines Town Center Metropolitan District 3',
  'census:204132': 'Chaffee County FPD',
  'census:247841': 'Cherry Creek Corporate Center Metropolitan District',
  'census:123792': 'Cherry Creek Valley Water & San District',
  'census:101482': 'Cheyenne County Hospital District (Cheyenne Manor)',
  'census:123895': 'Clear Creek Valley Water & San District',
  'census:143804': 'Columbine Knolls Grove Metropolitan Recreation District',
  'census:249329': 'The Commons at East Creek Metropolitan District',
  'census:143641': 'Denver SE Suburban Water & Sanitation District (dba Pinery Water)',
  'census:123862': 'Eagle Vail Metropolitan District',
  'census:206145': 'Fraser Valley Metro Recreation District',
  'census:222463': 'The Gardens on Havana Metropolitan District No. 1',
  'census:222464': 'The Gardens on Havana Metropolitan District No. 2',
  'census:222465': 'The Gardens on Havana Metropolitan District No. 3',
  'census:215883': 'The Glen Metropolitan District No. 1',
  'census:215884': 'The Glen Metropolitan District No. 2',
  'census:215885': 'The Glen Metropolitan District No. 3',
  'census:143696': 'Green Mountain Falls Chipita Park Fire Protection District',
  'census:215911': 'The Greens Metropolitan District',
  'census:143746': 'Gunnison County Metro Recreation District',
  'census:206152': 'Inter-Canyon Fire Protection District',
  'census:192420': 'Inverness Metro Improvement District',
  'census:189747': 'Jackson 105 Fire Protection District',
  'census:143952': 'Jefferson Como Fire Protection District',
  'census:143813': 'Ken-Caryl Ranch Water & Sanitation District',
  'census:143741': 'Kremmling Memorial Hospital District (Middle Park Health)',
  'census:222885': 'The Lakes at Centerra Consolidated Metropolitan District',
  'census:222881': 'The Lakes Metropolitan District No. 1',
  'census:222882': 'The Lakes Metropolitan District No. 2',
  'census:222883': 'The Lakes Metropolitan District No. 3',
  'census:222884': 'The Lakes Metropolitan District No. 4',
  'census:222438': 'Mayberry Colorado Springs Metropolitan District No. 1',
  'census:252855': 'Mayberry Colorado Springs Metropolitan District No. 4',
  'census:251142': 'Mayberry Colorado Springs Metropolitan District No. 2',
  'census:251143': 'Mayberry Colorado Springs Metropolitan District No. 3',
  'census:251144': 'Mayberry Colorado Springs Metropolitan District No. 8',
  'census:143645': 'McArthur Ranch Metro Recreation District',
  'census:222930': 'Mesa Ridge Metropolitan District (Weld County)',
  'census:143661': 'Mid Valley Metropolitan District',
  'census:204154': 'Morrison Creek Metro Water & Sanitation District',
  'census:143450': 'Normandy Estates Metro Recreation District',
  'census:143576': 'North Fork Pool, Park & Recreation District',
  'census:143379': 'North Metro Fire Rescue District',
  'census:123957': 'Nucla Naturita Fire Protection District',
  'census:251967': 'The Overlook at Kings Point South Metropolitan District',
  'census:218031': 'The Peaks Industrial Metropolitan District',
  'census:196129': 'The Plaza Metropolitan District No. 1',
  'census:196130': 'The Plaza Metropolitan District No. 2',
  'census:216134': 'The Plaza Metropolitan District No. 3',
  'census:250126': 'The Point Metropolitan District',
  'census:247970': 'Prosper Park & Recreation Financing Metropolitan District',
  'census:251469': 'The Ranch Metropolitan District No. 1',
  'census:251470': 'The Ranch Metropolitan District No. 2',
  'census:251471': 'The Ranch Metropolitan District No. 3',
  'census:251472': 'The Ranch Metropolitan District No. 4',
  'census:124010': 'Red, White and Blue Fire Protection District',
  'census:251183': 'The Retreat Metropolitan District No. 1',
  'census:251184': 'The Retreat Metropolitan District No. 2',
  'census:251187': 'The Ridge at Sand Creek Metropolitan District',
  'census:251189': 'The River Mile Metropolitan District No. 1',
  'census:251190': 'The River Mile Metropolitan District No. 2',
  'census:251191': 'The River Mile Metropolitan District No. 3',
  'census:250152': 'The Sands Metropolitan District No. 1',
  'census:250153': 'The Sands Metropolitan District No. 2',
  'census:250155': 'The Sands Metropolitan District No. 4',
  'census:218068': "Settler's Crossing Metropolitan District No. 1",
  'census:218069': "Settler's Crossing Metropolitan District No. 2",
  'census:143481': 'Southwest Metropolitan Water & Sanitation District',
  'census:143492': 'Springfield Metro Recreation District',
  'census:218077': 'The Springs Metropolitan District',
  'census:223340': 'The Springs South Metropolitan District',
  'census:143547': "Saint Mary's Glacier Metropolitan District",
  'census:143478': 'Strasburg Metro Park & Recreation District',
  'census:144036': "Swan's Nest Metropolitan District",
  'census:247907': 'Trails at Crowfoot (Hess Ranch) Metropolitan District No. 1',
  'census:247908': 'Trails at Crowfoot (Hess Ranch) Metropolitan District No. 2',
  'census:249170': 'Trails at Crowfoot (Hess Ranch) Metropolitan District No. 3',
  'census:248052': 'The Village at Dry Creek Metropolitan District No. 1',
  'census:248053': 'The Village at Dry Creek Metropolitan District No. 2',
  'census:248054': 'The Village at Dry Creek Metropolitan District No. 3',
  'census:248055': 'The Village at Dry Creek Metropolitan District No. 4',
  'census:218100': 'The Village at Winter Park Resort Metro District No. 1',
  'census:218101': 'The Village at Winter Park Resort Metro District No. 2',
  'census:218102': 'The Village at Winter Park Resort Metro District No. 3',
  'census:196256': 'The Village Metropolitan District',
  'census:248058': 'The Village on the Green Metropolitan District No.1',
  'census:101492': 'West Custer County Hospital District (WCCHD)',
  'census:143788': 'West Metro Fire Protection District',
  'census:206189': 'Western Rio Blanco Metro Rec & Park District',
  'census:248068': 'Westgate Metropolitan District (El Paso County)',
  'census:218129': 'Windler Metropolitan District No. 1 (formerly WH MD No.1)',
  'census:251986': 'Windler Metropolitan District No. 2 (formerly WH MD No. 2)',
  'census:251987': 'Windler Metropolitan District No. 3 (formerly WH MD No. 3)',
  'census:251988': 'Windler Metropolitan District No. 4 (formerly WH MD No. 4)',
  'census:251989': 'Windler Metropolitan District No. 5 (formerly WH MD No. 5)',
  'census:251990': 'Windler Metropolitan District No. 6 (formerly WH MD No. 6)',
  'census:251991': 'Windler Metropolitan District No. 7 (formerly WH MD No. 7)',
  'census:251992': 'Windler Metropolitan District No. 8 (formerly WH MD No. 8)',
  'census:251993': 'Windler Metropolitan District No. 9 (formerly WH MD No. 9)',
  'census:101643': 'Windsor-Severance FPD',
  'census:101541': 'Winter Park Ranch Water & San District',
  'census:101500': 'Dove Creek Fire Protection',
  'census:101503': 'Dawson Trails Metropolitan District No. 2',
  'census:123771': 'Central Adams Water and Sanitation District',
  'census:123780': 'Strasburg Water & Sanitation District',
  'census:123789': 'Chapparal Metropolitan District',
  'census:123821': 'Northwest Conejos Fire Protection District',
  'census:123845': 'Dawson Trails Metropolitan District No. 1',
  'census:123879': 'West Glenwood Springs Sanitation',
  'census:123885': 'North Shore Water District',
  'census:123939': 'East Orchard Mesa Fire Protection District',
  'census:137668': 'Glenwood Springs Rural Fire Protection District',
  'census:143376': 'North Washington Street Water & Sanitation District',
  'census:143395': 'Hazeltine Heights Water & Sanitation',
  'census:143400': 'Industrial Park Sanitation District',
  'census:143405': 'East Alamosa Water & Sanitation',
  'census:143469': 'Orchard Hills Metropolitan Recreation & Parks District',
  'census:143512': 'Colorado Tech Center Metropolitan District',
  'census:143612': 'Dawson Trails Metropolitan District No. 3',
  'census:143613': 'Dawson Trails Metropolitan District No. 4',
  'census:143614': 'Dawson Trails Metropolitan District No. 5',
  'census:143615': 'Northern Douglas County Water & Sanitation',
  'census:143914': 'Olathe Fire Protection District',
  'census:144020': 'Northern Saguache County Fire Protection District',
  'census:144069': 'Galeton Water & Sanitation',
  'census:184607': 'Cherry Creek Vista Park & Recreation District',
  'census:196154': 'South Park-Parks & Recreation District',
  'census:196164': 'Turkey Canon Ranch Water District',
  'census:196184': 'Hidden Pointe Metropolitan District',
  'census:215808': 'North Station Metropolitan District No. 1',
  'census:215810': 'North Station Metropolitan District No. 3',
  'census:215940': 'Huerfano County Parks and Recreation',
  'census:215950': 'Prairie Point Metropolitan District No. 1 (previously Kings Point MD No. 1)',
  'census:215951': 'Prairie Point Metropolitan District No. 2 ( previously Kings Point MD No. 2)',
  'census:215982': 'Lanterns Metropolitan District No. 1',
  'census:216080': 'Mid Cities Metropolitan District No. 2',
  'census:216165': 'Roaring Fork Water & Sanitation',
  'census:216304': 'Traditions Metropolitan District',
  'census:216351': 'Wheatlands Metropolitan District',
  'census:217947': 'Dacono Estates Metropolitan District No. 1',
  'census:217993': 'Prairie Point Metropolitan District No. 3 (previously Kings Point MD No. 3)',
  'census:218078': 'Elora Commercial Metropolitan District',
  'census:218079': 'Elora Metropolitan District',
  'census:218098': 'Three Hills Metropolitan District',
  'census:218137': 'Waterbury Metropolitan District No. 1',
  'census:222343': 'Carriage Hills Metropolitan District',
  'census:222403': 'DeBeque Fire Protection District',
  'census:222447': 'Foundry Metropolitan District No. 1',
  'census:222522': 'Hometown Metropolitan District No. 2',
  'census:222934': 'Silverstone Metropolitan District No. 1',
  'census:222935': 'Silverstone Metropolitan District No. 2',
  'census:222936': 'Silverstone Metropolitan District No. 3',
  'census:222985': 'Keenesburg Parkway Metropolitan District No. 1',
  'census:222987': 'Keenesburg Parkway Metropolitan District No. 2',
  'census:223312': 'Sierra Ridge Metropolitan District',
  'census:236576': 'City Set Metropolitan District No.2',
  'census:236641': 'Thunder Village Metropolitan District',
  'census:236645': 'Timber Creek Water',
  'census:247809': 'Aviation Station North Metropolitan District No. 1',
  'census:247810': 'Aviation Station North Metropolitan District No. 2',
  'census:247811': 'Aviation Station North Metropolitan District No. 3',
  'census:247812': 'Aviation Station North Metropolitan District No. 4',
  'census:247813': 'Aviation Station North Metropolitan District No. 5',
  'census:247976': 'National Resort Metropolitan District',
  'census:248025': 'Sterling Ranch Metropolitan District No. 2 - El Paso',
  'census:248026': 'Sterling Ranch Metro District No. 3 - El Paso',
  'census:248946': 'Avion Metropolitan District',
  'census:249166': 'Iron Works Village Metropolitan District',
  'census:249395': 'Ridge at Johnstown Metropolitan District No. 1',
  'census:249396': 'Ridge at Johnstown Metropolitan District No. 2',
  'census:249397': 'Ridge at Johnstown Metropolitan District No. 3',
  'census:249398': 'Ridge at Johnstown Metropolitan District No. 4',
  'census:249399': 'Ridge at Johnstown Metropolitan District No. 5',
  'census:249400': 'Southridge Metropolitan District',
  'census:249401': 'Ridge at Johnstown Metropolitan District No. 7',
  'census:249402': 'Ridge at Johnstown Metropolitan District No. 8',
  'census:250186': 'Park Union Metro District No. 1',
  'census:251162': 'Pioneer Business Center Metropolitan District',
  'census:252112': 'Meadow Lake Metroplitan District No. 1',
  'census:252113': 'Meadow Lake Metroplitan District No. 2',
  'census:252114': 'Meadow Lake Metroplitan District No. 3',
  'census:252413': 'Sterling Ranch Metropolitan District No. 4 - El Paso',
  'census:252414': 'Sterling Ranch Metropolitan District No. 5 - El Paso',
  'census:253359': 'The Bend @ Lakewood Metropolitan District',
});

/**
 * Direct transparency notice PDF seeds for Colorado special districts that have no SDA directory
 * route, loaded from `data/discovered/co-direct-notice-urls.json` (addresses & metadata only).
 */
export const CO_DIRECT_NOTICE_SEEDS: readonly CoDirectNoticeUrlEntry[] = Object.freeze(
  loadCoDirectNoticeUrlsSync().entries,
);

export type MatchedDirectNoticeSeed = {
  readonly target: Target;
  readonly seed: CoDirectNoticeUrlEntry;
};

/**
 * Matches direct Colorado transparency notice URLs to inventory targets that have no SDA directory
 * route, verifying both exact `unit_key` and county agreement.
 */
export function matchDirectNoticeTargets(
  targets: ReadonlyMap<string, Target>,
  sdaMatchedUnits: ReadonlySet<string>,
  seeds: readonly CoDirectNoticeUrlEntry[] = CO_DIRECT_NOTICE_SEEDS,
): readonly MatchedDirectNoticeSeed[] {
  const byUnit = new Map<string, Target>();
  for (const target of targets.values()) {
    if (!byUnit.has(target.unit)) byUnit.set(target.unit, target);
  }
  const matched: MatchedDirectNoticeSeed[] = [];
  for (const seed of seeds) {
    if (sdaMatchedUnits.has(seed.unit_key)) continue;
    const target = byUnit.get(seed.unit_key);
    if (target === undefined) continue;
    if (target.county.toLowerCase() !== seed.county.toLowerCase()) continue;
    matched.push({ target, seed });
  }
  matched.sort((a, b) => a.target.office.localeCompare(b.target.office));
  return matched;
}
type Target = {
  office: string;
  county: string;
  unit: string;
  name: string;
  aliases: ReadonlySet<string>;
};
function unique<T>(items: readonly T[], key: (item: T) => string) {
  const index = new Map<string, T | null>();
  for (const item of items) {
    const k = key(item);
    index.set(k, index.has(k) ? null : item);
  }
  return index;
}
export function coloradoTargets(input: Input) {
  const districts = input.units.filter((u) => u.kind === 'special_district' && u.state === 'CO');
  const labels = unique(districts, (u) => noticeName(u.name));
  const units = unique(input.units, (u) => u.source_key);
  const refs = unique(input.refs, (r) => r.jurisdiction_key);
  const slugs = unique(input.refs, (r) => r.slug);
  const offices = unique(input.offices, (o) => o.jurisdiction_key);
  const records = unique(input.offices, (o) => o.source_key);
  const targets = new Map<string, Target>();
  const aliasCandidates = new Map<string, Target | null>();
  for (const d of districts) {
    const unit = d.source_key,
      label = noticeName(d.name),
      r = refs.get(unit),
      o = offices.get(unit);
    if (
      !r ||
      !o ||
      !label ||
      units.get(unit) !== d ||
      labels.get(label) !== d ||
      !/^census:\d{6}$/u.test(unit) ||
      (!d.census_active && input.reactivated?.has(unit) !== true) ||
      !r.county_geoid ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.placeholder ||
      records.get(r.slug) !== o ||
      slugs.get(r.slug) !== r ||
      input.blocked.has(r.slug) ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_kind !== 'special_district' ||
      r.district_key !== 'county_approx:' + unit ||
      o.district_key !== r.district_key ||
      !r.template_key ||
      templates.get(r.template_key) !== o.office_type_id ||
      r.office_type_id !== o.office_type_id ||
      r.schedule !== CO_DISTRICT_REGULAR ||
      // Elected directors serve staggered terms on 1-, 5-, or 7-seat boards. Only the notice
      // can identify which seats are on the upcoming ballot.
      r.elected_in_part !== true ||
      (r.seats !== 1 && r.seats !== 5 && r.seats !== 7) ||
      o.seats !== r.seats ||
      o.body_size !== r.seats ||
      o.title !== d.name + ' Board of Directors'
    )
      continue;
    const county = countyNames.get(r.county_geoid);
    if (
      !county ||
      (d.parent_key?.startsWith('tiger:county:') &&
        d.parent_key !== 'tiger:county:' + r.county_geoid)
    )
      continue;
    const aliasRaw = CO_NOTICE_NAME_ALIASES[unit];
    const aliasKey = aliasRaw ? noticeName(aliasRaw) : '';
    const aliases = new Set<string>();
    if (aliasKey && aliasKey !== label) aliases.add(aliasKey);
    const target: Target = { office: r.slug, unit, county, name: d.name, aliases };
    targets.set(label, target);
    for (const key of aliases) {
      aliasCandidates.set(key, aliasCandidates.has(key) ? null : target);
    }
  }
  for (const [aliasKey, target] of aliasCandidates) {
    if (target !== null && !targets.has(aliasKey) && !labels.has(aliasKey)) {
      targets.set(aliasKey, target);
    }
  }
  return targets;
}

export type UnmatchedCoNoticeLead = {
  readonly noticeId: string;
  readonly districtName: string;
  readonly normalizedName: string;
  readonly url: string;
  readonly publishAuthority: false;
};

/**
 * Two-pass SDA transparency-notice intake: retains every directory link that does not yet match
 * a modeled target in `coloradoTargets` as a structured intake lead with `publishAuthority: false`
 * so newly formed, renamed, or unmodeled special districts remain visible for entity matching.
 */
export function collectUnmatchedCoNoticeLeads(
  links: readonly NoticeLink[],
  targets: ReadonlyMap<string, Target>,
): readonly UnmatchedCoNoticeLead[] {
  const leads: UnmatchedCoNoticeLead[] = [];
  for (const link of links) {
    const normalizedName = noticeName(link.name);
    if (targets.has(normalizedName)) continue;
    leads.push({
      noticeId: link.id,
      districtName: link.name,
      normalizedName,
      url: noticeUrl(link.id),
      publishAuthority: false,
    });
  }
  return leads;
}

const state = 'CO',
  source = 'co_notices';
const entry = z.strictObject({
  link: NoticeLink,
  office: SlugSchema,
  unit: z.string().regex(/^census:\d{6}$/u),
  checked: IsoInstantSchema,
  evidenceChecked: IsoInstantSchema.optional(),
  contentDay: z.iso.date().nullable().optional(),
  bodySha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .optional(),
  evidence: NoticeEvidence.nullable(),
});

/** SHA-256 hex digest of a Colorado notice response body for cross-district collision detection. */
export function coNoticeBodySha256(body: string | Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

/**
 * Returns the set of SHA-256 digests shared across two or more distinct Colorado districts
 * (`unit` keys), so identical mislabeled attachments/pages linked under different districts
 * (for example, Mead Place No. 4 linked under Gunnison Rising, or Eastern Hills No. 4 linked as
 * No. 5) are never promoted to officeholders.
 */
export function collidingCoNoticeHashes(
  entries: readonly Pick<Entry, 'unit' | 'bodySha256'>[],
): ReadonlySet<string> {
  const unitsByHash = new Map<string, Set<string>>();
  for (const row of entries) {
    if (row.bodySha256 === undefined) continue;
    const units = unitsByHash.get(row.bodySha256) ?? new Set<string>();
    units.add(row.unit);
    unitsByHash.set(row.bodySha256, units);
  }
  const collisions = new Set<string>();
  for (const [hash, units] of unitsByHash) {
    if (units.size > 1) collisions.add(hash);
  }
  return collisions;
}
type Entry = z.infer<typeof entry>;
const saved = z
  .strictObject({
    version: z.literal(1),
    entries: z.array(entry).max(5000),
    stopped: z.boolean().optional(),
    unread: z.array(NoticeLink.shape.id).max(5000).optional(),
    lastRefusals: z.int().nonnegative().optional(),
  })
  .refine(
    (r) =>
      new Set(r.entries.map((e) => e.link.id)).size === r.entries.length &&
      new Set(r.entries.map((e) => e.office)).size === r.entries.length,
  );

const DAY = 86400000;
export const CO_NOTICE_BATCH = 900;
const BUDGET_MS = 42 * 60_000;
const CHECKPOINT = 20;

/**
 * Per-notice refresh cadence in days: every third night during the statutory January 5–31
 * annual renewal window (C.R.S. 32-1-809 notices due Jan 15), weekly the rest of the year.
 */
export function coNoticeRefreshDays(today: string): number {
  const mmdd = today.slice(5, 10);
  return mmdd >= '01-05' && mmdd <= '01-31' ? 3 : 7;
}

function noticeContentChanged(prev: NoticeEvidence, next: NoticeEvidence): boolean {
  return (
    JSON.stringify(prev.members) !== JSON.stringify(next.members) ||
    prev.vacancies !== next.vacancies ||
    (prev.skippedSeats ?? 0) !== (next.skippedSeats ?? 0) ||
    prev.election !== next.election ||
    (prev.meetingSchedule ?? null) !== (next.meetingSchedule ?? null)
  );
}
function matches(target: Target, row: Entry, day: string) {
  if (isNoNoticeOnFile(row.link.name)) return false;
  const linkKey = noticeName(row.link.name);
  if (!linkKey) return false;
  return (
    row.office === target.office &&
    row.unit === target.unit &&
    (linkKey === noticeName(target.name) || target.aliases.has(linkKey)) &&
    row.checked.slice(0, 10) <= day
  );
}

export function coNoticeHoldings(target: Target, row: Entry, day: string): RosterHolding[] {
  const n = row.evidence;
  const read = row.checked.slice(0, 10);
  const evidenceChecked = row.evidenceChecked ?? row.checked;
  const evidenceRead = evidenceChecked.slice(0, 10);
  if (
    !n ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 10 * DAY ||
    !isCurrentNotice(n, row.link, target.county, evidenceRead) ||
    !isCurrentNotice(n, row.link, target.county, day)
  )
    return [];
  const dates = noticeElectionDates(n);
  const out: RosterHolding[] = [];
  const url = noticeUrl(row.link.id);
  for (const member of n.members) {
    const p = personOf(member.name),
      quote = noticeQuote(n, member);
    if (!p || looksPersonal(quote) || looksPersonal(url)) return [];
    const hold = noticeSeatHold(n, member, day);
    if (hold.status === 'expired') continue;
    const proof = {
      source_url: url,
      quote,
      confidence: 'medium' as const,
      checked_at: evidenceChecked,
    };
    const termEnd = noticeSeatTermEnd(n, member);
    const beforeStatedElection = dates !== null && day <= dates.election;
    out.push({
      kind: 'special_district',
      officeKey: target.office,
      name: p.full,
      first: p.first,
      last: p.last,
      middle: p.middle,
      suffix: p.suffix,
      seatLabel: null,
      since: null,
      termEnd,
      ...(hold.status === 'held' ? { termEndedOn: hold.termEndedOn, termEndedProof: proof } : {}),
      website: null,
      sinceProof: null,
      termEndProof: termEnd === null ? null : proof,
      ...(member.up === null || !beforeStatedElection ? {} : { seatUpNext: member.up }),
      proof,
    });
  }
  return out;
}

/**
 * Emits explicit verified vacant-seat records for chairs printed as vacant on a current Colorado
 * transparency notice (carrying the notice signing date and source URL). Unreadable or missing
 * names (`skippedSeats`) are NEVER treated as vacancies.
 */
export function coNoticeVacancies(target: Target, row: Entry, day: string): VacancyRow[] {
  const n = row.evidence;
  const read = row.checked.slice(0, 10);
  const evidenceChecked = row.evidenceChecked ?? row.checked;
  const evidenceRead = evidenceChecked.slice(0, 10);
  if (
    !n ||
    n.vacancies <= 0 ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 10 * DAY ||
    !isCurrentNotice(n, row.link, target.county, evidenceRead) ||
    !isCurrentNotice(n, row.link, target.county, day)
  ) {
    return [];
  }
  const dates = noticeElectionDates(n);
  if (dates === null || day > dates.election) return [];
  const url = noticeUrl(row.link.id);
  const quote = noticeVacancyQuote(n);
  if (looksPersonal(quote) || looksPersonal(url)) return [];
  const start = noticeSigningDay(n);
  const out: VacancyRow[] = [];
  for (let i = 0; i < n.vacancies; i++) {
    out.push(
      VacancyRowSchema.parse({
        office_key: target.office,
        seat_label: null,
        start,
        end: null,
        source_url: url,
        checked_at: evidenceChecked,
        quote,
      }),
    );
  }
  return out;
}

export function coNoticeMeetingFact(target: Target, row: Entry, day: string): Fact | null {
  const n = row.evidence;
  const read = row.checked.slice(0, 10);
  const evidenceChecked = row.evidenceChecked ?? row.checked;
  const evidenceRead = evidenceChecked.slice(0, 10);
  if (
    !n?.meetingSchedule ||
    !n.meetingTimes ||
    n.meetingTimes.length === 0 ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 10 * DAY ||
    !isCurrentNotice(n, row.link, target.county, evidenceRead) ||
    !isCurrentNotice(n, row.link, target.county, day)
  ) {
    return null;
  }
  const url = noticeUrl(row.link.id);
  const quote = [n.district, n.meetingSchedule, n.dated].join(' … ');
  if (looksPersonal(quote) || looksPersonal(url)) return null;
  const value = [...n.meetingTimes];
  return {
    table: 'offices',
    key: target.office,
    field: 'meeting_times',
    value,
    evidence: {
      kind: 'page',
      value,
      rule_citation: null,
      source_url: url,
      quote,
      checked_at: evidenceChecked,
    },
    origin: 's09-local',
  };
}

// Two bounded serial passes can cover the 1,744 matched districts.
// Keep the weekly per-notice cadence and each notice's own checked_at.
// Interrupted runs reuse completed checkpoints, including negative reads.
export async function coloradoNotices(
  ctx: RunContext,
  input: Input,
  dryRun: boolean,
  read: typeof readCoPage = readCoPage,
  clock: () => number = Date.now,
) {
  const targets = coloradoTargets(input);
  const counts = {
    targets: targets.size,
    directory: 0,
    matched: 0,
    attempted: 0,
    cooling: 0,
    remaining: 0,
    checked: 0,
    missing: 0,
    identity: 0,
    scope: 0,
    board: 0,
    layout: 0,
    dates: 0,
    ok: 0,
    stopped: 0,
    prior: 0,
    preserved: 0,
    skippedSeats: 0,
    refusals: 0,
    refusalAlarm: false,
    offices: 0,
    holders: 0,
    vacancies: 0,
    next: 0,
    meetings: 0,
    unmatchedLeads: 0,
    directSeedMatched: 0,
  };
  const holdings: RosterHolding[] = [];
  const facts: Fact[] = [];
  const vacancies: VacancyRow[] = [];
  let unmatchedLeads: readonly UnmatchedCoNoticeLead[] = [];
  const directNoticeTargets: MatchedDirectNoticeSeed[] = [];
  if (!targets.size)
    return { counts, holdings, facts, vacancies, unmatchedLeads, directNoticeTargets };
  const previous = await readRosterState(ctx, state, source, saved);
  const old = new Map<string, Entry>();
  const unread = new Set<string>();
  let stopped = false;
  let priorRefusals = 0;
  const now = ctx.now.toISOString();
  if (
    previous &&
    previous.source === source &&
    previous.state === state &&
    previous.read_at <= now
  ) {
    priorRefusals = previous.payload.lastRefusals ?? 0;
    if (previous.read_on === ctx.today) {
      stopped = previous.payload.stopped === true;
      for (const id of previous.payload.unread ?? []) unread.add(id);
    }
    for (const r of previous.payload.entries) {
      const target = targets.get(noticeName(r.link.name));
      if (target && matches(target, r, ctx.today) && r.checked <= previous.read_at)
        old.set(r.link.id, r);
    }
  }
  const active = new Map<string, Entry>();
  const save = async () => {
    if (!dryRun)
      await writeRosterState(
        ctx,
        {
          source,
          state,
          read_on: ctx.today,
          read_at: now,
          payload: {
            version: 1 as const,
            stopped,
            unread: [...unread].sort(),
            lastRefusals: counts.refusals,
            entries: [...active.values()].sort((a, b) => a.office.localeCompare(b.office)),
          },
        },
        saved,
      );
  };
  // A second pass the same day may continue a bounded batch, but must
  // not immediately retry a host refusal or a failed layout.
  const page = stopped ? { kind: 'stop' as const } : await read(ctx);
  const links = page.kind === 'ok' ? parseCoNoticeLinks(page.html) : [];
  counts.directory = links.length;
  // An empty login shell or truncated index cannot validate any new notice.
  if (links.length < 1000 || links.length > 5000) {
    counts.stopped++;
    for (const [k, r] of old) active.set(k, r);
    if (!stopped) {
      stopped = true;
      await save();
    }
  } else {
    unmatchedLeads = collectUnmatchedCoNoticeLeads(links, targets);
    counts.unmatchedLeads = unmatchedLeads.length;
    if (unmatchedLeads.length > 0) {
      ctx.log.info('co_notices.unmatched_leads', { count: unmatchedLeads.length });
    }
    const queue: { target: Target; link: NoticeLink; last: string }[] = [];
    const sdaMatchedUnits = new Set<string>();
    for (const link of links) {
      const target = targets.get(noticeName(link.name));
      if (!target) continue;
      sdaMatchedUnits.add(target.unit);
      counts.matched++;
      const cached = old.get(link.id);
      const prior = cached && matches(target, cached, ctx.today) ? cached : undefined;
      if (prior) active.set(link.id, prior);
      if (unread.has(link.id)) {
        counts.cooling++;
        continue;
      }
      if (
        !prior ||
        Date.parse(ctx.today) - Date.parse(prior.checked.slice(0, 10)) >=
          coNoticeRefreshDays(ctx.today) * DAY
      )
        queue.push({ target, link, last: prior?.checked ?? '' });
    }
    // Service overdue boards before unseen ones, then rotate in stable order.
    queue.sort(
      (a, b) =>
        (a.last || '9999').localeCompare(b.last || '9999') ||
        a.target.office.localeCompare(b.target.office),
    );
    const started = clock();
    let layoutFailures = 0;
    for (const { link, target } of queue.slice(0, CO_NOTICE_BATCH)) {
      if (clock() - started >= BUDGET_MS) break;
      counts.attempted++;
      const body = await read(ctx, link.id);
      if (body.kind === 'stop') {
        stopped = true;
        counts.stopped++;
        break;
      }
      const result =
        body.kind === 'ok' ? parseCoNotice(body.html, link, target.county, ctx.today) : body;
      counts[result.kind]++;
      // A redesigned site or challenge returning HTTP 200 must not wipe
      // prior dated evidence. Stop after three consecutive unreadable pages.
      if (result.kind === 'layout') {
        unread.add(link.id);
        if (++layoutFailures >= 3) {
          stopped = true;
          counts.stopped++;
          break;
        }
        continue;
      }
      layoutFailures = 0;
      counts.checked++;
      if (result.kind === 'ok') {
        counts.skippedSeats += result.data.skippedSeats ?? 0;
        const priorEvidence = active.get(link.id)?.evidence ?? null;
        const signed = noticeSigningDay(result.data);
        const changed = priorEvidence !== null && noticeContentChanged(priorEvidence, result.data);
        const isOneYearOldTypedSlip =
          changed &&
          signed !== null &&
          Number(signed.slice(0, 4)) === Number(ctx.today.slice(0, 4)) - 1 &&
          Date.parse(ctx.today) - Date.parse(signed) >= 300 * DAY;
        const storedEvidence: NoticeEvidence = isOneYearOldTypedSlip
          ? { ...result.data, datedUnsure: true }
          : result.data;
        const contentDay = isOneYearOldTypedSlip
          ? ctx.today
          : storedEvidence.datedUnsure === true
            ? changed
              ? ctx.today
              : null
            : signed;
        const bodySha256 = body.kind === 'ok' ? coNoticeBodySha256(body.html) : undefined;
        active.set(link.id, {
          link,
          unit: target.unit,
          office: target.office,
          checked: now,
          evidenceChecked: now,
          contentDay,
          ...(bodySha256 !== undefined ? { bodySha256 } : {}),
          evidence: storedEvidence,
        });
      } else if (result.kind === 'missing') {
        active.set(link.id, {
          link,
          unit: target.unit,
          office: target.office,
          checked: now,
          contentDay: null,
          evidence: null,
        });
      } else {
        counts.refusals++;
        const prior = active.get(link.id);
        // Never overwrite a valid earlier board with null when a renewed notice
        // cannot be parsed; keep the last good board until it expires by rule.
        if (
          prior?.evidence &&
          isCurrentNotice(prior.evidence, prior.link, target.county, ctx.today)
        ) {
          counts.preserved++;
          active.set(link.id, {
            link,
            unit: target.unit,
            office: target.office,
            checked: now,
            evidenceChecked: prior.evidenceChecked ?? prior.checked,
            contentDay: prior.contentDay ?? noticeSigningDay(prior.evidence),
            evidence: prior.evidence,
          });
        } else {
          active.set(link.id, {
            link,
            unit: target.unit,
            office: target.office,
            checked: now,
            contentDay: null,
            evidence: null,
          });
        }
      }
      if (counts.checked % CHECKPOINT === 0) await save();
    }
    counts.refusalAlarm = counts.refusals - priorRefusals >= 20;
    counts.remaining = queue.length - counts.attempted;
    for (const matchedSeed of matchDirectNoticeTargets(targets, sdaMatchedUnits)) {
      directNoticeTargets.push(matchedSeed);
    }
    counts.directSeedMatched = directNoticeTargets.length;
    // Entries for dropped, changed, competing or now-ineligible links leave
    // the active set, including when a fully refreshed list requires no reads.
    await save();
  }
  const collidedHashes = collidingCoNoticeHashes([...active.values()]);
  for (const row of active.values()) {
    const target = targets.get(noticeName(row.link.name));
    if (!target) continue;
    if (row.bodySha256 !== undefined && collidedHashes.has(row.bodySha256)) {
      counts.identity++;
      counts.refusals++;
      continue;
    }
    const members = coNoticeHoldings(target, row, ctx.today);
    if (!members.length) continue;
    counts.offices++;
    if ((row.evidenceChecked ?? row.checked) !== now) counts.prior++;
    counts.next += members.filter((m) => m.seatUpNext !== undefined).length;
    const meetingFact = coNoticeMeetingFact(target, row, ctx.today);
    if (meetingFact) {
      counts.meetings++;
      facts.push(meetingFact);
    }
    const printedVacancies = coNoticeVacancies(target, row, ctx.today);
    if (printedVacancies.length > 0) {
      vacancies.push(...printedVacancies);
    }
    holdings.push(...members);
  }
  counts.holders = holdings.length;
  counts.vacancies = vacancies.length;
  return { counts, holdings, facts, vacancies, unmatchedLeads, directNoticeTargets };
}
