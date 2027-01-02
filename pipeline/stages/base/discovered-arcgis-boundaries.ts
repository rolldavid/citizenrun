// Consumer and strict electoral classifier for ArcGIS polygon layers discovered in
// `data/discovered/exa-arcgis-polygon-layers.json`. Converts verified official municipal,
// county, and school-board sub-district polygon layers into schema-validated `BoundarySource`
// entries for base geometry loading and office expansion, while excluding non-electoral GIS
// layers, conditioned-vote special districts, stale/single-slice layers, and cross-unit
// mismatches.
import { BoundarySourceSchema } from '../../lib/data-files.ts';
import type { BoundarySource, WholeUnitDistrictEntry } from '../../lib/data-files.ts';
import {
  DISCOVERED_ARCGIS_BOUNDARIES_FILE,
  DiscoveredArcGisBoundariesFileSchema,
  discoveredDir,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
} from '../../lib/exa-discovered.ts';
import type { DiscoveredArcGisBoundary } from '../../lib/exa-discovered.ts';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { nameKey, sameGovernmentHost } from './ward-discover.ts';
import { kebab } from './wards.ts';

export type DiscoveredArcGisOfficeType = 'city-council' | 'county-commission' | 'school-board';
export type DiscoveredArcGisUnitKind = 'city' | 'county' | 'school_district';

export type DiscoveredArcGisRejectReason =
  | 'unofficial_or_forbidden_host'
  | 'invalid_layer_url'
  | 'state_mismatch'
  | 'single_district_slice'
  | 'pre_2020_vintage'
  | 'non_electoral_or_conditioned_vote'
  | 'no_electoral_signal'
  | 'no_valid_label_field';

export type DiscoveredArcGisCandidate = {
  readonly state: string;
  readonly bucket: string;
  readonly url: string;
  readonly host: string;
  readonly layerName: string;
  readonly unitKey: string | null;
  readonly geoid: string | null;
  readonly name: string | null;
  readonly officeType: DiscoveredArcGisOfficeType;
  readonly unitKind: DiscoveredArcGisUnitKind;
  readonly labelField: string;
  readonly labelPrefix: string;
  readonly labelExtract?: 'last_integer';
  readonly unitField: string | null;
  readonly isMultiUnit: boolean;
  readonly strongLabelField: boolean;
  readonly queryUrl: string;
};

export type DiscoveredArcGisCatalog = {
  readonly verifiedOn: string;
  readonly totalEntries: number;
  readonly candidates: readonly DiscoveredArcGisCandidate[];
  readonly rejectedByReason: Readonly<Record<DiscoveredArcGisRejectReason, number>>;
};

export type DiscoveredArcGisUnitContext = {
  readonly jurisdictionKey: string;
  readonly kind: DiscoveredArcGisUnitKind;
  readonly name: string;
  readonly geoid: string;
  readonly website?: string | null;
};

const ARCGIS_LAYER_URL_RE = /\/(FeatureServer|MapServer)\/\d+$/i;
const SAFE_DISSOLVE_FIELD_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SINGLE_SLICE_RE =
  /^(?:district|ward|voting[\s_]*district|council[\s_]*district|precinct)[\s_]*\d+$|_dist_\d+$/i;
const PRE_2020_RE = /(?:^|[\s_/.\-(])(200\d|201\d)(?:$|[\s_/.\-)])/;

// Strictly exclude non-electoral GIS infrastructure, whole-unit outlines, federal/state/judicial
// layers, generic voting precincts, proposed/draft plans, and conditioned-vote special districts.
const EXCLUDE_NON_ELECTORAL_OR_CONDITIONED_RE = new RegExp(
  '(?:^|[\\s_/.\\-(])(' +
    [
      'zoning',
      'parcel',
      'parcels',
      'flood',
      'floodplain',
      'fema',
      'wetland',
      'wetlands',
      'soil',
      'stormwater',
      'sewer',
      'water[\\s_]*main',
      'hydrant',
      'road',
      'roads',
      'street',
      'streets',
      'highway',
      'alley',
      'sidewalk',
      'bridge',
      'building',
      'buildings',
      'footprint',
      'address',
      'addresses',
      'lot',
      'lots',
      'subdivision',
      'plat',
      'easement',
      'right[\\s-]*of[\\s-]*way',
      'park',
      'parks',
      'trail',
      'trails',
      'recreation',
      'cemetery',
      'historic',
      'landmark',
      'census[\\s_]*tracts?',
      'block[\\s_]*groups?',
      'zip[\\s_]*codes?',
      'zcta',
      'urban[\\s_]*growth',
      'annexation',
      'city[\\s_]*limits?',
      'city[\\s_]*boundar(?:y|ies)',
      'municipal[\\s_]*boundar(?:y|ies)',
      'county[\\s_]*boundar(?:y|ies)',
      'state[\\s_]*boundar(?:y|ies)',
      'state[\\s_]*outline',
      'incorporated[\\s_]*cit(?:y|ies)\\d*',
      'jurisdictional[\\s_]*limits?',
      'townships?',
      'civil[\\s_]*townships?',
      'neighborhoods?',
      'downtown',
      'urban[\\s_]*renewal',
      'planning[\\s_]*districts?',
      'slope',
      'water[\\s_]*body',
      'maintenance[\\s_]*districts?',
      'business[\\s_]*improvement',
      'bid',
      'tif',
      'tifdistrict\\w*',
      'tax[\\s_]*increment',
      'redevelopment',
      'opportunity[\\s_]*zones?',
      'enterprise[\\s_]*zones?',
      'planned[\\s_]*development',
      'cpdd',
      'street[\\s_]*light',
      'lighting[\\s_]*districts?',
      'wildland',
      'dispatch',
      'fire[\\s_]*hydrants?',
      'fire[\\s_]*stations?',
      'polling[\\s_]*places?',
      'voting[\\s_]*precincts?',
      'election[\\s_]*precincts?',
      'voter[\\s_]*precincts?',
      'precinct[\\s_]*splits?',
      'vote[\\s_]*precincts?',
      'precincts?',
      'vtd',
      'vtds',
      'vistaballotareas',
      'congressional',
      'cong[\\s_]*districts?',
      'u\\.?s\\.?[\\s_]*house',
      'u\\.?s\\.?[\\s_]*senate',
      'state[\\s_]*house',
      'state[\\s_]*senate',
      'cthousedistricts',
      'voter[\\s_]*house',
      'house[\\s_]*districts?',
      'senate[\\s_]*districts?',
      'legislative[\\s_]*districts?',
      'assembly[\\s_]*districts?',
      'general[\\s_]*assembly',
      'ga[\\s_]*districts?',
      'judicial[\\s_]*circuits?',
      'justice[\\s_]*of[\\s_]*the[\\s_]*peace',
      'justice[\\s_]*peace',
      'magistrates?',
      'constables?',
      'proposed',
      'draft',
      'alternative',
      'scenario',
      'option[\\s_]*\\d+',
      '110th',
      '111th',
      '112th',
      '113th',
      '114th',
      '115th',
      '116th',
      '117th',
      '118th',
      'tax[\\s_]*districts?',
      'tax[\\s_]*entities',
      'school[\\s_]*sections?',
      'elementary[\\s_]*school[\\s_]*areas?',
      'high[\\s_]*school[\\s_]*areas?',
      'attendance[\\s_]*(?:areas?|zones?|boundar(?:y|ies))',
      'livestock',
      'development[\\s_]*districts?',
      'drainage',
      'irrigation',
      'reclamation',
      'levee',
      'conservancy',
      'groundwater',
      'water[\\s_]*conservation',
      'soil[\\s_]*conservation',
      'sanitation',
      'sanitary',
      'mosquito',
      'vector',
      'weed',
      'pest',
      'improvement[\\s_]*districts?',
      'assessment[\\s_]*districts?',
      'community[\\s_]*facilities',
      'cfd',
      'mello[\\s-]*roos',
      'public[\\s_]*improvement',
      'pid',
      'imp[\\s_]*distr',
      'rural[\\s_]*water',
      'water[\\s_]*districts?',
      'water[\\s_]*service',
      'waterdistricts',
      'fire[\\s_]*districts?',
      'fire[\\s_]*service',
      'fire[\\s_]*jurisdiction',
      'firedistricts?',
      'firepolygon',
      'hospital[\\s_]*districts?',
      'ambulance[\\s_]*districts?',
      'community[\\s_]*college',
      'cpu[\\s_]*commissioner',
      'add[\\s_]*districts?',
      'nso[\\s_]*districts?',
      'lockportsections',
      'councillabels',
      'residence',
      'my[\\s_]*avondale',
      'aoi_city',
      'cities',
      'voterinfo',
      'districts_all',
      'nyc_election_districts',
      'town[\\s_]*and[\\s_]*gown',
      'state[\\s_]*board[\\s_]*of[\\s_]*education',
      'state[\\s_]*school[\\s_]*board',
      'kansas[\\s_]*board[\\s_]*of[\\s_]*education',
      'pgc[\\s_]*commissioner',
    ].join('|') +
    ')(?:$|[\\s_/.\\-)])',
  'i',
);

const COMMISSIONER_PRECINCT_RE = /commissioner[\s_]*precinct/i;
const SCHOOL_BOARD_PRECINCT_RE = /school[\s_]*board[\s_]*precinct/i;
const COUNTY_LEGISLATIVE_RE = /county[\s_]*legislative[\s_]*district/i;

const CITY_ELECTORAL_RE =
  /(?:^|[\s_/.-])(wards?|voting[\s_]*wards?|election[\s_]*wards?|city[\s_]*wards?|municipal[\s_]*wards?|council[\s_]*wards?|aldermanic[\s_]*wards?|alderman(?:ic)?[\s_]*districts?|city[\s_]*council[\s_]*(?:districts?|wards?|areas?)?|council[\s_]*districts?|council[\s_]*areas?|councilmanic[\s_]*districts?|town[\s_]*council[\s_]*districts?|borough[\s_]*council[\s_]*districts?|village[\s_]*council[\s_]*districts?|municipal[\s_]*council[\s_]*districts?|city[\s_]*commission[\s_]*districts?|voting[\s_]*districts?|election[\s_]*districts?|electoral[\s_]*districts?|councildistricts?|councilwards?|cotwards|ward_cot|miltoncitywards|abq[\s_]*council|electiondistricts_council|district[\s_]*election[\s_]*boundary|miramardistricts|single[\s-]*member)/i;

const COUNTY_ELECTORAL_RE =
  /(?:^|[\s_/.-])(commissioner[\s_]*precincts?|commissioner[\s_]*districts?|commission[\s_]*districts?|commisioner[\s_]*districts?|comm[\s_]*districts?|county[\s_]*commission(?:er)?s?[\s_]*(?:districts?)?|board[\s_]*of[\s_]*commissioners?|supervisor(?:ial)?[\s_]*districts?|sup[\s_]*dist|board[\s_]*of[\s_]*supervisors?|bos[\s_]*districts?|county[\s_]*council[\s_]*(?:districts?)?|board[\s_]*of[\s_]*county[\s_]*councilors?|county[\s_]*board[\s_]*districts?|county[\s_]*legislative[\s_]*districts?|quorum[\s_]*court|levy[\s_]*court|parish[\s_]*council|police[\s_]*jury|borough[\s_]*assembly|magisterial[\s_]*districts?|countycommissionerdistricts?|ok_cnty_commissioner|bnd_dcd_supdist|county[\s_]*political[\s_]*boundaries)/i;

const SCHOOL_ELECTORAL_RE =
  /(?:^|[\s_/.-])(trustee[\s_]*areas?|trustee[\s_]*districts?|director[\s_]*districts?|school[\s_]*director[\s_]*districts?|school[\s_]*board[\s_]*districts?|school[\s_]*board[\s_]*disrticts?|school[\s_]*board[\s_]*zones?|school[\s_]*board[\s_]*areas?|school[\s_]*board[\s_]*nominating[\s_]*districts?|school[\s_]*board[\s_]*precincts?|board[\s_]*of[\s_]*education[\s_]*districts?|board[\s_]*of[\s_]*trustees|opendataschoolboarddistricts|school[\s_]*single[\s_]*member|boe[\s_]*districts?|aps[\s_]*districts?|cms[\s_]*school[\s_]*board|peoria[\s_]*150[\s_]*board[\s_]*districts?)/i;

// Fields that are row IDs, geometry metadata, edit audit fields, or personal/contact columns.
const IGNORED_FIELD_RE =
  /^(objectid(_\d+)?|fid|oid|gid|id|globalid|esri_oid|shape.*|acres|sqmiles|sq_?mi|area|length|perimeter|created_.*|last_edited_.*|lastupdate|lasteditor|st_area.*|st_length.*|sde_state_id|color|hyperlink|url|link|web.*|email|phone|fax|address|photo|image|pic|picture|bio|notes?|comments?|description|desc|source|user_id|version.*|effective.*|revised.*|publish.*|geosync.*|asofdate|updated.*|created.*|pop\d*|total.*|target_dev|cvap.*|locked|members|person|official.*|rep\d*|rep_?name.*|repemail|council_?member|council_?person|councilor.*|commissioner_?name|commname|sup_?name|elected_?official|elected_?representative|representative|name2|full_?name.*|party.*|senator.*|title.*|term.*|period.*|year|vote_?location|polling.*|precinct_?map.*|map_?link|bldcnt|cn2bal.*|gml_id|ruleid|override|highschool.*|elementaryschool.*|middleschool.*|grade_.*|dem_?pct|rep_?pct|white_?pct|pop_?dev_?pct|dx_?dev|next_?elect|facilityid|legacyid|location|narrative|subtypeid|metaid|jurisid|contact|weblabel)$/i;

const CONTACT_OR_PERSON_FIELD_RE =
  /^(email|phone|fax|address|council_?member|council_?person|councilor.*|commissioner_?name|sup_?name|official_?name|rep_?name.*|repemail|elected_?official|elected_?representative|representative|person)$/i;

const STRONG_LABEL_FIELD_RE =
  /^(wards?|ward_?(no|num|number|nbr|id|name|fullname|code|dist|label|full)?|city_?ward|muni_?ward|og_?ward|new_?ward|council_?dist(rict)?|council_?di|council_?ward|coun_?dist|c_?district|cncl_?id|city_?cc|citycouncil|dist(rict)?(_?(no|num|number|nbr|n|id|name|code|label))?|dis_?name|distr_?num|sup_?dist(rict)?|sup_?num|super_?dist|comm_?dist(rict)?(_?id)?|comm_?num|com_?dist(_?id)?|bocc_?dist(rict)?|commissioner_?dist(rict)?(_?id)?|commissioner_?pct|pct|precinct_?no|trustee(_?(area|dist|no|num|id|name))?|director_?dist(rict)?(_?(number|nbr))?|dir_?dist|dirdst|sb_?dist(rict)?|zone(_?(no|num|id|name))?|subdist(rict)?|area(_?(no|num|id|name))?|aldermanic(_?dist)?|alder_?dist|alderperson_?district|seat(_?(no|num|id))?|label|distname|districtname|districtnumber|district_?id|dist_?id|dist_?num|dist_?no|districtno|wardnum|wardno|wardid|wardname|wardnbr|wardfullname|councildist|councildistrict|commdist|supdist|prec_?no|ccdist|cdist|cd_?num|council|supervisor|commissioner|magisterial|election_?dist(rict)?|voting_?dist(rict)?|vote_?dist|city_?dist|ndistrict|designation|boarddistr|brddistric|schoolzone|towncncl|display_?name|dispname|dsplayname)$/i;

const MULTI_UNIT_GEOID_FIELD_RE = /^(lea|leaid|geoid|city_?fips|place_?fips|county_?fips|fips)$/i;
const MULTI_UNIT_NAME_FIELD_RE =
  /^(municipality|muni|city_?name|cityname|town|county|county_?name|countyname|schooldist|school_?dist|schooldistrictname|school_?district_?name|jurisdiction|jur_?name|entityname)$/i;

const SCHOOL_ATTENDANCE_FIELD_RE = /^(highschool|elementaryschool|middleschool|elem_desc)$/i;

const CONSOLIDATED_CITY_COUNTY_RE =
  /\b(city and county|consolidated|unified government|metropolitan government|san francisco|denver|honolulu|jacksonville|nashville|indianapolis|philadelphia|new orleans|athens[- ]clarke|augusta[- ]richmond|columbus[- ]muscogee|macon[- ]bibb|broomfield|anchorage|juneau|sitka|louisville|lexington[- ]fayette|lynchburg|wyandotte)\b/i;

const SHARED_GIS_HOSTS = new Set([
  'arcgis.com',
  'sandag.org',
  'tighebond.com',
  'acimap.us',
  'kcsgis.com',
  'crc.ga.gov',
  'wcicc.com',
]);

// Explicit two-letter state markers in domain labels (e.g., `*.ca.gov`, `*.tx.us`, `washcowisco.gov`).
const STATE_TLD_RE = /\.([a-z]{2})\.(?:gov|us)$/i;
const EXPLICIT_HOST_STATE_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/wisco(?:nsin)?/i, 'WI'],
  [/kingcounty\.gov$/i, 'WA'],
  [/seattle/i, 'WA'],
  [/virginia|arlingtonva|alexandriava|lynchburgva/i, 'VA'],
  [/arkansas/i, 'AR'],
  [/delaware/i, 'DE'],
  [/alaska/i, 'AK'],
  [/texas|austintexas|galvestontx/i, 'TX'],
  [/illinois|cookcountyil|kendall\.il/i, 'IL'],
  [/california|lacounty|napacounty|venturacounty|yolocounty|sonomacounty|cccounty/i, 'CA'],
  [/florida|leoncountyfl|santarosa\.fl/i, 'FL'],
  [/georgia|fultoncountyga/i, 'GA'],
  [/indiana|hamiltoncounty\.in|indy\.gov/i, 'IN'],
  [/minnesota|dakota\.mn|renvillecountymn|gisdata\.mn/i, 'MN'],
  [/northcarolina|chathamcountync|highpointnc|mecklenburgcountync/i, 'NC'],
  [/ohio|troyohio/i, 'OH'],
  [/colorado|mesacounty|clearcreekcounty|jeffco\.us/i, 'CO'],
  [/utah|cachecounty|boxeldercountyut|webercountyutah/i, 'UT'],
  [/oregon/i, 'OR'],
  [/alabama|auburnalabama|montgomeryal|phenixcityal/i, 'AL'],
  [/arizona|peoriaaz|greenlee\.az|maricopa\.gov|gilacountyaz/i, 'AZ'],
  [/louisiana|nola\.gov|brla\.gov/i, 'LA'],
  [/maryland|harfordcountymd/i, 'MD'],
  [/missouri|bransonmo/i, 'MO'],
  [/newmexico|cabq\.gov|bernco\.gov|santafenm/i, 'NM'],
  [/tennessee|franklintn/i, 'TN'],
  [/wyoming|campbellcountywy|gillettewy/i, 'WY'],
];

const US_STATE_CODES = new Set([
  'AL',
  'AK',
  'AZ',
  'AR',
  'CA',
  'CO',
  'CT',
  'DE',
  'DC',
  'FL',
  'GA',
  'HI',
  'ID',
  'IL',
  'IN',
  'IA',
  'KS',
  'KY',
  'LA',
  'ME',
  'MD',
  'MA',
  'MI',
  'MN',
  'MS',
  'MO',
  'MT',
  'NE',
  'NV',
  'NH',
  'NJ',
  'NM',
  'NY',
  'NC',
  'ND',
  'OH',
  'OK',
  'OR',
  'PA',
  'RI',
  'SC',
  'SD',
  'TN',
  'TX',
  'UT',
  'VT',
  'VA',
  'WA',
  'WV',
  'WI',
  'WY',
]);

/** Normalizes an ArcGIS layer URL by removing trailing slashes and any `/query...` suffix. */
export function normalizeArcGisLayerUrl(url: string): string {
  const withoutQuery = url.split('/query')[0] ?? url;
  return withoutQuery.split('?')[0]?.trim().replace(/\/+$/, '').toLowerCase() ?? '';
}

/** True when a layer's host or layer name explicitly contradicts its tagged U.S. state. */
export function hasStateMismatch(
  entry: Pick<DiscoveredArcGisBoundary, 'state' | 'host' | 'url' | 'layerName'>,
): boolean {
  const host = entry.host.toLowerCase();
  const state = entry.state.toUpperCase();
  const tldMatch = STATE_TLD_RE.exec(host);
  if (tldMatch?.[1] !== undefined) {
    const hostState = tldMatch[1].toUpperCase();
    if (US_STATE_CODES.has(hostState) && hostState !== state) {
      return true;
    }
  }
  const haystack = `${host} ${entry.layerName}`;
  for (const [pattern, expectedState] of EXPLICIT_HOST_STATE_HINTS) {
    if (pattern.test(haystack) && expectedState !== state) {
      return true;
    }
  }
  return false;
}

/**
 * Selects the best non-ID, non-PII district label field from an ArcGIS layer's `fields` list.
 * Never returns geometry/ID/audit/contact/person columns, and refuses generic `NAME` when
 * personal contact columns (`Email`, `Phone`, etc.) are present alongside it.
 */
export function selectArcGisLabelField(
  fields: readonly string[] | undefined,
  fallbackLabelField: string | null,
): { readonly field: string; readonly strong: boolean } | null {
  const list = fields !== undefined && fields.length > 0 ? fields : [];
  if (list.length > 0) {
    // Reject school attendance layers that only list school names rather than board districts.
    const hasAttendanceOnly =
      list.some((f) => SCHOOL_ATTENDANCE_FIELD_RE.test(f)) &&
      !list.some((f) => STRONG_LABEL_FIELD_RE.test(f));
    if (hasAttendanceOnly) return null;

    for (const field of list) {
      if (IGNORED_FIELD_RE.test(field)) continue;
      if (STRONG_LABEL_FIELD_RE.test(field)) {
        return { field, strong: true };
      }
    }
    const hasContactOrPerson = list.some((f) => CONTACT_OR_PERSON_FIELD_RE.test(f));
    if (!hasContactOrPerson) {
      const nameField = list.find((f) => /^name$/i.test(f));
      if (nameField !== undefined) {
        return { field: nameField, strong: false };
      }
    }
    return null;
  }
  if (
    fallbackLabelField !== null &&
    fallbackLabelField.trim() !== '' &&
    !IGNORED_FIELD_RE.test(fallbackLabelField) &&
    STRONG_LABEL_FIELD_RE.test(fallbackLabelField)
  ) {
    return { field: fallbackLabelField, strong: true };
  }
  return null;
}

/** Selects an optional multi-unit grouping field (GEOID/FIPS/LEA or municipality/county name). */
function selectMultiUnitField(
  fields: readonly string[] | undefined,
  labelField: string,
  officeType: DiscoveredArcGisOfficeType,
): { readonly field: string; readonly isGeoid: boolean } | null {
  if (fields === undefined || fields.length === 0) return null;
  const labelLower = labelField.toLowerCase();
  for (const field of fields) {
    if (field.toLowerCase() === labelLower) continue;
    if (officeType === 'school-board' && /^(lea|leaid|geoid)$/i.test(field)) {
      return { field, isGeoid: true };
    }
    if (officeType === 'city-council' && /^(city_?fips|place_?fips|geoid)$/i.test(field)) {
      return { field, isGeoid: true };
    }
    if (officeType === 'county-commission' && /^(county_?fips|fips|geoid)$/i.test(field)) {
      return { field, isGeoid: true };
    }
  }
  for (const field of fields) {
    if (field.toLowerCase() === labelLower) continue;
    if (
      officeType === 'city-council' &&
      /^(municipality|muni|city_?name|cityname|town)$/i.test(field)
    ) {
      return { field, isGeoid: false };
    }
    if (officeType === 'county-commission' && /^(county|county_?name|countyname)$/i.test(field)) {
      return { field, isGeoid: false };
    }
    if (
      officeType === 'school-board' &&
      /^(schooldist|school_?dist|schooldistrictname|school_?district_?name)$/i.test(field)
    ) {
      return { field, isGeoid: false };
    }
  }
  return null;
}

/** Builds a minimal-column ArcGIS GeoJSON query URL so zero personal contact fields are fetched. */
export function buildArcGisGeoJsonQueryUrl(layerUrl: string, outFields: readonly string[]): string {
  const cleanBase = layerUrl.split('/query')[0]?.split('?')[0]?.replace(/\/+$/, '') ?? layerUrl;
  const uniqueFields = [...new Set(outFields.filter((f) => f.trim() !== ''))];
  const params = new URLSearchParams({
    where: '1=1',
    outFields: uniqueFields.join(','),
    returnGeometry: 'true',
    outSR: '4326',
    f: 'geojson',
  });
  return `${cleanBase}/query?${params.toString()}`;
}

function inferLabelPrefix(
  layerName: string,
  labelField: string,
  officeType: DiscoveredArcGisOfficeType,
): { readonly labelPrefix: string; readonly labelExtract?: 'last_integer' } {
  const combined = `${layerName} ${labelField}`;
  if (/\bward/i.test(combined) && officeType === 'city-council') {
    return { labelPrefix: 'Ward ', labelExtract: 'last_integer' };
  }
  if (/\bzone/i.test(combined) && officeType === 'school-board') {
    return { labelPrefix: 'Zone ', labelExtract: 'last_integer' };
  }
  if (/\btrustee[\s_]*area/i.test(combined) && officeType === 'school-board') {
    return { labelPrefix: 'Area ', labelExtract: 'last_integer' };
  }
  if (/\bcommissioner[\s_]*precinct/i.test(combined) && officeType === 'county-commission') {
    return { labelPrefix: 'Precinct ', labelExtract: 'last_integer' };
  }
  return { labelPrefix: 'District ', labelExtract: 'last_integer' };
}

/** Classifies a single discovered ArcGIS polygon layer strictly into electoral vs rejected. */
export function classifyDiscoveredArcGisLayer(
  entry: DiscoveredArcGisBoundary,
):
  | { readonly ok: true; readonly candidate: DiscoveredArcGisCandidate }
  | { readonly ok: false; readonly reason: DiscoveredArcGisRejectReason } {
  if (!isOfficialDiscoveredEntry(entry) || isForbiddenDiscoveredHost(entry.host)) {
    return { ok: false, reason: 'unofficial_or_forbidden_host' };
  }
  if (!ARCGIS_LAYER_URL_RE.test(entry.url)) {
    return { ok: false, reason: 'invalid_layer_url' };
  }
  if (hasStateMismatch(entry)) {
    return { ok: false, reason: 'state_mismatch' };
  }
  const ln = entry.layerName.trim();
  if (SINGLE_SLICE_RE.test(ln)) {
    return { ok: false, reason: 'single_district_slice' };
  }
  if (PRE_2020_RE.test(ln)) {
    return { ok: false, reason: 'pre_2020_vintage' };
  }
  // Pennsylvania Magisterial Districts are judicial court districts, not county commission boards.
  if (entry.state.toUpperCase() === 'PA' && /magisterial/i.test(ln)) {
    return { ok: false, reason: 'non_electoral_or_conditioned_vote' };
  }
  const allowPrecinctException =
    COMMISSIONER_PRECINCT_RE.test(ln) ||
    SCHOOL_BOARD_PRECINCT_RE.test(ln) ||
    COUNTY_LEGISLATIVE_RE.test(ln);
  if (!allowPrecinctException && EXCLUDE_NON_ELECTORAL_OR_CONDITIONED_RE.test(ln)) {
    return { ok: false, reason: 'non_electoral_or_conditioned_vote' };
  }

  const servicesIdx = entry.url.toLowerCase().indexOf('/services/');
  const urlTail = servicesIdx >= 0 ? entry.url.slice(servicesIdx + '/services/'.length) : '';

  let officeType: DiscoveredArcGisOfficeType | null = null;
  if (SCHOOL_ELECTORAL_RE.test(ln)) {
    officeType = 'school-board';
  } else if (COUNTY_ELECTORAL_RE.test(ln)) {
    officeType = 'county-commission';
  } else if (CITY_ELECTORAL_RE.test(ln)) {
    officeType = 'city-council';
  } else if (
    (entry.bucket === 'arcgis_city_ward' ||
      entry.bucket === 'city-council' ||
      entry.bucket === 'municipal-wards') &&
    CITY_ELECTORAL_RE.test(urlTail) &&
    /^(districts?|ward|council)/i.test(ln)
  ) {
    officeType = 'city-council';
  } else if (
    (entry.bucket === 'county-gis' || entry.bucket === 'arcgis_county_gis') &&
    COUNTY_ELECTORAL_RE.test(urlTail) &&
    /^(districts?|commission)/i.test(ln)
  ) {
    officeType = 'county-commission';
  } else if (
    (entry.bucket === 'school-board' || entry.bucket === 'county-school') &&
    SCHOOL_ELECTORAL_RE.test(urlTail) &&
    /^(districts?|trustee|area|zone)/i.test(ln)
  ) {
    officeType = 'school-board';
  }

  if (officeType === null) {
    return { ok: false, reason: 'no_electoral_signal' };
  }

  const label = selectArcGisLabelField(entry.fields, entry.labelField);
  if (label === null) {
    return { ok: false, reason: 'no_valid_label_field' };
  }

  const unitKind: DiscoveredArcGisUnitKind =
    officeType === 'city-council'
      ? 'city'
      : officeType === 'county-commission'
        ? 'county'
        : 'school_district';

  const multiUnit = selectMultiUnitField(entry.fields, label.field, officeType);
  // Treat a layer as multi-unit when it has no single unitKey/geoid and carries a unit column,
  // or when a statewide service explicitly has a `COUNTY` column.
  const isStatewideCountyMulti =
    officeType === 'county-commission' &&
    multiUnit !== null &&
    /firstmap|arkansas\.gov|gisservice\.mt\.gov|gis\.mo\.gov/i.test(entry.host);
  const multiUnitField =
    multiUnit !== null &&
    (isStatewideCountyMulti || (entry.unitKey === undefined && entry.geoid === undefined))
      ? multiUnit.field
      : null;
  const isMultiUnit = multiUnitField !== null;

  const outFields = multiUnitField !== null ? [multiUnitField, label.field] : [label.field];
  const { labelPrefix, labelExtract } = inferLabelPrefix(ln, label.field, officeType);

  return {
    ok: true,
    candidate: {
      state: entry.state,
      bucket: entry.bucket,
      url: entry.url,
      host: entry.host,
      layerName: ln,
      unitKey: entry.unitKey ?? null,
      geoid: entry.geoid ?? null,
      name: entry.name ?? null,
      officeType,
      unitKind,
      labelField: label.field,
      labelPrefix,
      ...(labelExtract === undefined ? {} : { labelExtract }),
      unitField: multiUnitField,
      isMultiUnit,
      strongLabelField: label.strong,
      queryUrl: buildArcGisGeoJsonQueryUrl(entry.url, outFields),
    },
  };
}

function emptyRejectCounts(): Record<DiscoveredArcGisRejectReason, number> {
  return {
    unofficial_or_forbidden_host: 0,
    invalid_layer_url: 0,
    state_mismatch: 0,
    single_district_slice: 0,
    pre_2020_vintage: 0,
    non_electoral_or_conditioned_vote: 0,
    no_electoral_signal: 0,
    no_valid_label_field: 0,
  };
}

/** Builds the filtered electoral ArcGIS candidate catalog from raw registry entries. */
export function buildDiscoveredArcGisCatalog(
  entries: readonly DiscoveredArcGisBoundary[],
  verifiedOn: string,
): DiscoveredArcGisCatalog {
  const candidates: DiscoveredArcGisCandidate[] = [];
  const rejectedByReason = emptyRejectCounts();
  for (const entry of entries) {
    const result = classifyDiscoveredArcGisLayer(entry);
    if (!result.ok) {
      rejectedByReason[result.reason] += 1;
      continue;
    }
    candidates.push(result.candidate);
  }
  return {
    verifiedOn,
    totalEntries: entries.length,
    candidates,
    rejectedByReason,
  };
}

let cachedCatalog: { readonly path: string; readonly catalog: DiscoveredArcGisCatalog } | null =
  null;

/** Loads and filters `data/discovered/exa-arcgis-polygon-layers.json` synchronously. */
export function loadDiscoveredArcGisBoundaryCatalogSync(
  dir: string = discoveredDir(),
): DiscoveredArcGisCatalog {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (cachedCatalog?.path === path) return cachedCatalog.catalog;
  if (!existsSync(path)) {
    return {
      verifiedOn: '',
      totalEntries: 0,
      candidates: [],
      rejectedByReason: emptyRejectCounts(),
    };
  }
  const parsed = DiscoveredArcGisBoundariesFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const catalog = buildDiscoveredArcGisCatalog(parsed.entries, parsed.verified_on);
  cachedCatalog = { path, catalog };
  return catalog;
}

/** Loads and filters `data/discovered/exa-arcgis-polygon-layers.json` asynchronously. */
export async function loadDiscoveredArcGisBoundaryCatalog(
  dir: string = discoveredDir(),
): Promise<DiscoveredArcGisCatalog> {
  const path = join(dir, DISCOVERED_ARCGIS_BOUNDARIES_FILE);
  if (cachedCatalog?.path === path) return cachedCatalog.catalog;
  if (!existsSync(path)) {
    return {
      verifiedOn: '',
      totalEntries: 0,
      candidates: [],
      rejectedByReason: emptyRejectCounts(),
    };
  }
  const parsed = DiscoveredArcGisBoundariesFileSchema.parse(
    JSON.parse(await readFile(path, 'utf8')),
  );
  const catalog = buildDiscoveredArcGisCatalog(parsed.entries, parsed.verified_on);
  cachedCatalog = { path, catalog };
  return catalog;
}

/** Normalizes a listing web address (`www.example.gov`) or full URL for domain comparison. */
function normalizeWebsiteUrl(website: string | null | undefined): string | null {
  if (website === null || website === undefined) return null;
  const trimmed = website.trim();
  if (trimmed === '') return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/** True when `host` and `website` share a dedicated local government domain (never shared state/example TLDs). */
function sameLocalGovernmentHost(host: string, website: string | null | undefined): boolean {
  const normalized = normalizeWebsiteUrl(website);
  if (normalized === null) return false;
  let siteHost = '';
  try {
    siteHost = new URL(normalized).hostname.toLowerCase();
  } catch {
    return false;
  }
  // Prevent two different cities under a shared second-level domain (e.g. `*.ca.gov` or `*.example.gov`)
  // from matching each other unless their full host labels beyond `www.`/`gis.` align.
  const sharedSecondLevelRe = /(?:^|\.)([a-z]{2}|example)\.(?:gov|us|org|com|net)$/i;
  if (sharedSecondLevelRe.test(siteHost) || sharedSecondLevelRe.test(host)) {
    const stripPrefix = (h: string) =>
      h.replace(/^(?:www\d?|gis\d?|maps\d?|arcgis|portal|data)\./i, '');
    const a = stripPrefix(host.toLowerCase());
    const b = stripPrefix(siteHost);
    return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
  }
  return sameGovernmentHost(host, normalized);
}

function isSharedGisHost(host: string): boolean {
  const lower = host.toLowerCase();
  for (const shared of SHARED_GIS_HOSTS) {
    if (lower === shared || lower.endsWith(`.${shared}`)) return true;
  }
  return false;
}

function compactAlphaNum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function significantNameTokens(unitName: string): string[] {
  return nameKey(unitName)
    .split(' ')
    .filter((token) => token.length >= 3);
}

/** Returns initials of a multi-word unit name (e.g., `San Bernardino` -> `sb`, `Des Moines` -> `dm`). */
function nameInitials(unitName: string): string | null {
  const words = nameKey(unitName)
    .split(' ')
    .filter((word) => word !== '');
  if (words.length < 2) return null;
  return words.map((w) => w[0] ?? '').join('');
}

function unitMatchesCandidateIdentity(
  candidate: DiscoveredArcGisCandidate,
  unit: DiscoveredArcGisUnitContext,
  otherUnitKeysInState: ReadonlySet<string>,
): { readonly matched: boolean; readonly viaWebsite: boolean } {
  if (sameLocalGovernmentHost(candidate.host, unit.website)) {
    return { matched: true, viaWebsite: true };
  }

  const unitKeyName = nameKey(unit.name);
  const unitCompact = compactAlphaNum(unitKeyName);
  const tokens = significantNameTokens(unit.name);
  if (tokens.length === 0 || unitCompact.length < 3) {
    return { matched: false, viaWebsite: false };
  }

  const servicesIdx = candidate.url.toLowerCase().indexOf('/services/');
  const serviceTail =
    servicesIdx >= 0 ? candidate.url.slice(servicesIdx + '/services/'.length) : '';
  const hostCompact = compactAlphaNum(candidate.host);
  const serviceCompact = compactAlphaNum(serviceTail);
  const layerCompact = compactAlphaNum(candidate.layerName);
  const combinedCompact = `${hostCompact} ${serviceCompact} ${layerCompact}`;

  // Reject if a dedicated municipal/county host or layer name explicitly names another unit.
  const hostTextKey = nameKey(candidate.host.replace(/\.(gov|us|org|com|net|city|info)$/i, ''));
  const layerTextKey = nameKey(candidate.layerName);
  if (!isSharedGisHost(candidate.host) && hostTextKey.length >= 5) {
    for (const other of otherUnitKeysInState) {
      if (other.length >= 5 && other !== unitKeyName && !unitKeyName.includes(other)) {
        const otherCompact = compactAlphaNum(other);
        if (
          otherCompact.length >= 5 &&
          (hostCompact.includes(otherCompact) || layerCompact.includes(otherCompact)) &&
          !hostCompact.includes(unitCompact) &&
          !layerCompact.includes(unitCompact)
        ) {
          return { matched: false, viaWebsite: false };
        }
      }
    }
  }
  if (layerTextKey.length >= 5 && !layerCompact.includes(unitCompact)) {
    for (const other of otherUnitKeysInState) {
      if (other.length >= 5 && other !== unitKeyName && !unitKeyName.includes(other)) {
        const otherCompact = compactAlphaNum(other);
        if (otherCompact.length >= 5 && layerCompact.includes(otherCompact)) {
          return { matched: false, viaWebsite: false };
        }
      }
    }
  }

  // Positive confirmation: full compact name or all significant tokens appear in host/path/layer.
  if (combinedCompact.includes(unitCompact)) {
    return { matched: true, viaWebsite: false };
  }
  if (tokens.length >= 2 && tokens.every((token) => combinedCompact.includes(token))) {
    return { matched: true, viaWebsite: false };
  }
  // Allow official .gov/.us/.city host acronym match (e.g., `sbcity.org`, `dsm.city`, `accgov.com`).
  const initials = nameInitials(unit.name);
  if (
    initials !== null &&
    initials.length >= 2 &&
    !isSharedGisHost(candidate.host) &&
    /\.(gov|us|city|org)$/i.test(candidate.host)
  ) {
    const firstLabel = candidate.host.split('.')[0]?.toLowerCase() ?? '';
    const regDomain = candidate.host.split('.').slice(-2, -1)[0]?.toLowerCase() ?? '';
    if (
      regDomain.startsWith(initials) &&
      (regDomain.includes('city') ||
        regDomain.includes('gov') ||
        regDomain.includes('co') ||
        regDomain === initials)
    ) {
      return { matched: true, viaWebsite: false };
    }
    if (firstLabel === `${initials}gis` || firstLabel === initials) {
      return { matched: true, viaWebsite: false };
    }
  }

  return { matched: false, viaWebsite: false };
}

function candidateQualityScore(candidate: DiscoveredArcGisCandidate, viaWebsite: boolean): number {
  let score = 0;
  if (viaWebsite) score += 100;
  if (/\.(gov|us)$/i.test(candidate.host)) score += 30;
  if (/\/FeatureServer\/\d+$/i.test(candidate.url)) score += 15;
  if (candidate.strongLabelField) score += 20;
  if (candidate.unitKey !== null || candidate.geoid !== null) score += 10;
  return score;
}

function buildDiscoveredKey(
  prefix: string,
  state: string,
  idPart: string,
  officeType: string,
): string {
  const base = `${prefix}-${state.toLowerCase()}-${kebab(idPart)}-${officeType}`;
  return base.slice(0, 100).replace(/-+$/, '');
}

function buildUnitNameMap(
  units: readonly DiscoveredArcGisUnitContext[],
  kind: DiscoveredArcGisUnitKind,
): Record<string, string> {
  const byAlias = new Map<string, Set<string>>();
  const addAlias = (alias: string, geoid: string) => {
    const key = alias.trim();
    if (key.length < 3) return;
    const set = byAlias.get(key.toLowerCase()) ?? new Set<string>();
    set.add(geoid);
    byAlias.set(key.toLowerCase(), set);
  };
  const displayAlias = new Map<string, string>();
  for (const unit of units) {
    if (unit.kind !== kind) continue;
    const full = unit.name.trim();
    const short = nameKey(unit.name);
    for (const variant of [full, short]) {
      const lower = variant.toLowerCase();
      addAlias(variant, unit.geoid);
      if (!displayAlias.has(lower)) displayAlias.set(lower, variant);
    }
  }
  const map: Record<string, string> = {};
  for (const [lower, geoids] of byAlias) {
    if (geoids.size !== 1) continue;
    const [only] = geoids;
    const label = displayAlias.get(lower);
    if (only !== undefined && label !== undefined) {
      map[label] = only;
    }
  }
  return map;
}

export type ResolvedDiscoveredArcGisResult = {
  readonly entries: readonly BoundarySource[];
  readonly skipped: Readonly<Record<string, number>>;
};

/**
 * Resolves verified discovered ArcGIS electoral polygon layers for a single state against that
 * state's loaded units, existing `data/boundary_sources.yaml` entries, and
 * `data/whole-unit-districts.yaml` exclusions.
 */
export function resolveDiscoveredArcGisBoundarySources(input: {
  readonly state: string;
  readonly stateFips: string;
  readonly candidates: readonly DiscoveredArcGisCandidate[];
  readonly units: readonly DiscoveredArcGisUnitContext[];
  readonly existingBoundarySources: readonly BoundarySource[];
  readonly wholeUnitDistricts?: readonly WholeUnitDistrictEntry[];
  readonly verifiedOn?: string;
}): ResolvedDiscoveredArcGisResult {
  const state = input.state.toUpperCase();
  const verifiedOn = input.verifiedOn ?? new Date().toISOString().slice(0, 10);
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };

  const existingUrls = new Set(
    input.existingBoundarySources.map((entry) => normalizeArcGisLayerUrl(entry.url)),
  );
  const existingKeys = new Set(input.existingBoundarySources.map((entry) => entry.key));
  const existingUnitOffice = new Set<string>();
  for (const entry of input.existingBoundarySources) {
    const unitGeoid = entry.place_geoid ?? entry.county_geoid ?? entry.school_geoid;
    if (unitGeoid === undefined) continue;
    const types = entry.office_types ?? ['city-council', 'county-commission', 'school-board'];
    for (const officeType of types) {
      existingUnitOffice.add(`${unitGeoid}|${officeType}`);
    }
  }

  const wholeUnitBlocked = new Set<string>();
  for (const row of input.wholeUnitDistricts ?? []) {
    if (row.state !== state) continue;
    if (row.unit_geoid !== undefined) {
      wholeUnitBlocked.add(`${row.unit_geoid}|${row.office_type}`);
    }
    if (row.jurisdiction_key !== undefined) {
      wholeUnitBlocked.add(`${row.jurisdiction_key}|${row.office_type}`);
    }
  }

  const unitsByKey = new Map<string, DiscoveredArcGisUnitContext>();
  const unitsByGeoidKind = new Map<string, DiscoveredArcGisUnitContext>();
  const unitsByKind = new Map<DiscoveredArcGisUnitKind, DiscoveredArcGisUnitContext[]>([
    ['city', []],
    ['county', []],
    ['school_district', []],
  ]);
  const otherNamesByKind = new Map<DiscoveredArcGisUnitKind, Set<string>>([
    ['city', new Set()],
    ['county', new Set()],
    ['school_district', new Set()],
  ]);

  for (const unit of input.units) {
    unitsByKey.set(unit.jurisdictionKey, unit);
    unitsByGeoidKind.set(`${unit.kind}|${unit.geoid}`, unit);
    unitsByKind.get(unit.kind)?.push(unit);
    const keyName = nameKey(unit.name);
    if (keyName.length >= 5) {
      otherNamesByKind.get(unit.kind)?.add(keyName);
    }
  }

  type ChosenSingle = {
    readonly candidate: DiscoveredArcGisCandidate;
    readonly unit: DiscoveredArcGisUnitContext;
    readonly officeType: DiscoveredArcGisOfficeType;
    readonly score: number;
  };
  const bestSingle = new Map<string, ChosenSingle>();
  const pendingMultiCandidates: {
    readonly candidate: DiscoveredArcGisCandidate;
    readonly unitField: string;
    readonly unitMap: Record<string, string> | undefined;
  }[] = [];
  const usedMultiUrls = new Set<string>();

  for (const candidate of input.candidates) {
    if (candidate.state !== state) continue;
    const normUrl = normalizeArcGisLayerUrl(candidate.url);
    if (existingUrls.has(normUrl)) {
      skip('already_registered_url');
      continue;
    }

    // 1. Multi-unit statewide or countywide electoral layer (deferred until single-unit winners
    // are known so dedicated single-unit layers are excluded from multi-unit rollups).
    if (candidate.isMultiUnit && candidate.unitField !== null) {
      if (usedMultiUrls.has(normUrl)) {
        skip('duplicate_multi_unit_url');
        continue;
      }
      const isGeoidField = MULTI_UNIT_GEOID_FIELD_RE.test(candidate.unitField);
      const isNameField = MULTI_UNIT_NAME_FIELD_RE.test(candidate.unitField);
      if (!isGeoidField && !isNameField) {
        skip('unsupported_multi_unit_field');
        continue;
      }
      const unitMap = isNameField ? buildUnitNameMap(input.units, candidate.unitKind) : undefined;
      if (isNameField && (unitMap === undefined || Object.keys(unitMap).length === 0)) {
        skip('empty_multi_unit_map');
        continue;
      }
      usedMultiUrls.add(normUrl);
      pendingMultiCandidates.push({ candidate, unitField: candidate.unitField, unitMap });
      continue;
    }

    // 2. Single-unit resolution.
    let matchedUnit: DiscoveredArcGisUnitContext | null = null;
    let viaWebsite = false;
    let effectiveOfficeType: DiscoveredArcGisOfficeType = candidate.officeType;

    if (candidate.unitKey !== null) {
      const unit = unitsByKey.get(candidate.unitKey);
      if (unit === undefined) {
        skip('unit_not_loaded');
        continue;
      }
      if (unit.kind === 'city' && candidate.officeType === 'county-commission') {
        if (!CONSOLIDATED_CITY_COUNTY_RE.test(unit.name)) {
          skip('office_kind_mismatch');
          continue;
        }
        effectiveOfficeType = 'city-council';
      } else if (unit.kind !== candidate.unitKind) {
        skip('unit_kind_mismatch');
        continue;
      }
      const identity = unitMatchesCandidateIdentity(
        candidate,
        unit,
        otherNamesByKind.get(unit.kind) ?? new Set(),
      );
      if (!identity.matched) {
        skip('unit_identity_mismatch');
        continue;
      }
      matchedUnit = unit;
      viaWebsite = identity.viaWebsite;
    } else if (candidate.geoid !== null) {
      const unit = unitsByGeoidKind.get(`county|${candidate.geoid}`);
      if (unit === undefined) {
        skip('county_not_loaded');
        continue;
      }
      if (candidate.officeType !== 'county-commission') {
        if (
          candidate.officeType === 'city-council' &&
          CONSOLIDATED_CITY_COUNTY_RE.test(unit.name)
        ) {
          effectiveOfficeType = 'county-commission';
        } else {
          skip('office_kind_mismatch');
          continue;
        }
      }
      const identity = unitMatchesCandidateIdentity(
        candidate,
        unit,
        otherNamesByKind.get('county') ?? new Set(),
      );
      if (!identity.matched) {
        skip('county_identity_mismatch');
        continue;
      }
      matchedUnit = unit;
      viaWebsite = identity.viaWebsite;
    } else {
      // Unkeyed single-unit layer: require unique domain proof or unique strong name match.
      const pool = unitsByKind.get(candidate.unitKind) ?? [];
      const domainMatches: DiscoveredArcGisUnitContext[] = [];
      for (const unit of pool) {
        if (sameLocalGovernmentHost(candidate.host, unit.website)) {
          domainMatches.push(unit);
        }
      }
      if (domainMatches.length === 1) {
        matchedUnit = domainMatches[0] ?? null;
        viaWebsite = true;
      } else if (domainMatches.length === 0) {
        const nameMatches: DiscoveredArcGisUnitContext[] = [];
        const otherNames = otherNamesByKind.get(candidate.unitKind) ?? new Set();
        for (const unit of pool) {
          if (nameKey(unit.name).length < 5) continue;
          const identity = unitMatchesCandidateIdentity(candidate, unit, otherNames);
          if (identity.matched) nameMatches.push(unit);
        }
        if (nameMatches.length === 1) {
          matchedUnit = nameMatches[0] ?? null;
        } else {
          skip(nameMatches.length === 0 ? 'unmatched_unkeyed' : 'ambiguous_unkeyed');
          continue;
        }
      } else {
        skip('ambiguous_domain_match');
        continue;
      }
    }

    if (matchedUnit === null) {
      skip('unmatched');
      continue;
    }

    const pairKey = `${matchedUnit.geoid}|${effectiveOfficeType}`;
    if (existingUnitOffice.has(pairKey)) {
      skip('already_registered_unit');
      continue;
    }
    if (
      wholeUnitBlocked.has(pairKey) ||
      wholeUnitBlocked.has(`${matchedUnit.jurisdictionKey}|${effectiveOfficeType}`)
    ) {
      skip('whole_unit_voters_excluded');
      continue;
    }

    const score = candidateQualityScore(candidate, viaWebsite);
    const prev = bestSingle.get(pairKey);
    if (
      prev === undefined ||
      score > prev.score ||
      (score === prev.score && candidate.url < prev.candidate.url)
    ) {
      bestSingle.set(pairKey, {
        candidate,
        unit: matchedUnit,
        officeType: effectiveOfficeType,
        score,
      });
    }
  }

  const singleEntries: BoundarySource[] = [];
  const coveredUnitOffice = new Set<string>(existingUnitOffice);
  for (const [, chosen] of [...bestSingle.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const { candidate, unit, officeType } = chosen;
    const geoidField =
      unit.kind === 'county'
        ? { county_geoid: unit.geoid }
        : unit.kind === 'school_district'
          ? { school_geoid: unit.geoid }
          : { place_geoid: unit.geoid };

    let key = buildDiscoveredKey('disc-arcgis', state, `${unit.name}-${unit.geoid}`, officeType);
    if (existingKeys.has(key)) {
      key = `${key.slice(0, 92)}-${unit.geoid.slice(-5)}`;
    }
    const parsed = BoundarySourceSchema.safeParse({
      key,
      ...geoidField,
      ...(SAFE_DISSOLVE_FIELD_RE.test(candidate.labelField)
        ? { dissolve_field: candidate.labelField }
        : {}),
      voters: 'district',
      office_types: [officeType],
      url: candidate.queryUrl,
      publisher: unit.name.slice(0, 200),
      licence_text: `Published on official public ArcGIS REST map server (${candidate.host}, layer "${candidate.layerName}").`,
      retrieved_on: verifiedOn,
      label_field: candidate.labelField,
      ...(candidate.labelExtract !== undefined ? { label_extract: candidate.labelExtract } : {}),
      ...(candidate.labelPrefix !== '' ? { label_prefix: candidate.labelPrefix } : {}),
      skip_invalid_features: true,
      format: 'geojson',
    });
    if (!parsed.success) {
      skip('schema_invalid');
      continue;
    }
    existingKeys.add(parsed.data.key);
    coveredUnitOffice.add(`${unit.geoid}|${officeType}`);
    singleEntries.push(parsed.data);
  }

  const multiUnitEntries: BoundarySource[] = [];
  for (const { candidate, unitField, unitMap } of pendingMultiCandidates) {
    const excludedGeoids = [
      ...new Set(
        input.units
          .filter(
            (unit) =>
              unit.kind === candidate.unitKind &&
              (coveredUnitOffice.has(`${unit.geoid}|${candidate.officeType}`) ||
                wholeUnitBlocked.has(`${unit.geoid}|${candidate.officeType}`) ||
                wholeUnitBlocked.has(`${unit.jurisdictionKey}|${candidate.officeType}`)),
          )
          .map((unit) => unit.geoid),
      ),
    ].sort();
    // BoundarySourceSchema caps exclude_geoids at 200 items.
    const boundedExcludes = excludedGeoids.slice(0, 200);
    let key = buildDiscoveredKey(
      'disc-arcgis-multi',
      state,
      `${candidate.host}-${candidate.layerName}`,
      candidate.officeType,
    );
    if (existingKeys.has(key)) {
      key = `${key.slice(0, 92)}-${String(multiUnitEntries.length + 1)}`;
    }
    const parsed = BoundarySourceSchema.safeParse({
      key,
      state_fips: input.stateFips,
      unit_field: unitField,
      ...(unitMap !== undefined ? { unit_map: unitMap } : {}),
      ...(SAFE_DISSOLVE_FIELD_RE.test(candidate.labelField)
        ? { dissolve_field: candidate.labelField }
        : {}),
      voters: 'district',
      office_types: [candidate.officeType],
      ...(boundedExcludes.length > 0 ? { exclude_geoids: boundedExcludes } : {}),
      url: candidate.queryUrl,
      publisher: candidate.host,
      licence_text: `Published on official public ArcGIS REST map server (${candidate.host}, layer "${candidate.layerName}").`,
      retrieved_on: verifiedOn,
      label_field: candidate.labelField,
      ...(candidate.labelExtract !== undefined ? { label_extract: candidate.labelExtract } : {}),
      ...(candidate.labelPrefix !== '' ? { label_prefix: candidate.labelPrefix } : {}),
      skip_invalid_features: true,
      paginate: true,
      format: 'geojson',
    });
    if (!parsed.success) {
      skip('schema_invalid');
      continue;
    }
    existingKeys.add(parsed.data.key);
    multiUnitEntries.push(parsed.data);
  }

  const entries = [...singleEntries, ...multiUnitEntries].sort((a, b) =>
    Buffer.compare(Buffer.from(a.key), Buffer.from(b.key)),
  );
  return { entries, skipped };
}

/**
 * Convenience async loader combining `loadDiscoveredArcGisBoundaryCatalog` with per-state unit
 * resolution so stage 1 (`s01-base`) and stage 4 (`s04-expand`) share identical resolved sources.
 */
export async function loadDiscoveredArcGisBoundarySourcesForState(input: {
  readonly state: string;
  readonly stateFips: string;
  readonly units: readonly DiscoveredArcGisUnitContext[];
  readonly existingBoundarySources: readonly BoundarySource[];
  readonly wholeUnitDistricts?: readonly WholeUnitDistrictEntry[];
  readonly discoveredDirectory?: string;
}): Promise<ResolvedDiscoveredArcGisResult> {
  const catalog = await loadDiscoveredArcGisBoundaryCatalog(input.discoveredDirectory);
  return resolveDiscoveredArcGisBoundarySources({
    state: input.state,
    stateFips: input.stateFips,
    candidates: catalog.candidates,
    units: input.units,
    existingBoundarySources: input.existingBoundarySources,
    ...(input.wholeUnitDistricts === undefined
      ? {}
      : { wholeUnitDistricts: input.wholeUnitDistricts }),
    verifiedOn: catalog.verifiedOn,
  });
}
