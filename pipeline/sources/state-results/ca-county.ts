// California county-site results (`ca-county-results` and CA `enhanced-voting`): resolves whole-county
// and single-county municipal, school, community-college and special-district contests strictly within
// the reporting county so no cross-county district or statewide race can receive a partial result.
import { isSubUnitDistrictKey } from '../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { kindFromLabel, siteCountyFips } from './contest.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import type { ContestTally } from './types.ts';

const JOINT_OR_PORTION = /\b(?:joint|jt\.?|portion only|rcv|short term|unexpired|recall)\b/iu;

const CA_ABBREV: readonly (readonly [RegExp, string])[] = [
  [/\bsmud\b/giu, 'sacramento municipal utility district'],
  [/\bebmud\b/giu, 'east bay municipal utility district'],
  [/\bac\s+transit\b/giu, 'alameda-contra costa transit district'],
  [/\bunif\.?\s+sch\.?\s+dist\.?\b/giu, 'unified school district'],
  [/\belem\.?\s+sch\.?\s+dist\.?\b/giu, 'elementary school district'],
  [/\bhigh\s+sch\.?\s+dist\.?\b/giu, 'high school district'],
  [/\bsch\.?\s+dist\.?\b/giu, 'school district'],
  [/\bcomm\.?\s+coll\.?\s+dist\.?\b/giu, 'community college district'],
  [/\bcomm\.?\s+college\b/giu, 'community college'],
  [/\bgov\.?\s+bd\.?\s+mbr\.?\b/giu, 'governing board member'],
  [/\bbd\.?\s+of\s+ed\.?\b/giu, 'board of education'],
  [/\bmuni\.?\s+wtr\.?\s+dist\.?\b/giu, 'municipal water district'],
  [/\bcnty\.?\s+wtr\.?\s+dist\.?\b/giu, 'county water district'],
  [/\bwtr\.?\s+dist\.?\b/giu, 'water district'],
  [/\birr\.?\s+dist\.?\b/giu, 'irrigation district'],
  [/\bsan\.?\s+dist\.?\b/giu, 'sanitary district'],
  [/\bcomm\.?\s+serv\.?\s+dist\.?\b/giu, 'community services district'],
  [/\bpub\.?\s+util\.?\s+dist\.?\b/giu, 'public utility district'],
  [/\bhosp\.?\s+dist\.?\b/giu, 'hospital district'],
];

/** Normalise CA county-site contest text: expand common ballot abbreviations and drop trailing seat counts / full-term qualifiers. */
function normaliseCaCountyText(raw: string): string {
  let text = normaliseOfficeText(raw)
    .replace(/\s*\(\d+\)$/u, '')
    .replace(/(?:\s*\((?:full|\d+[- ]year) term\)|\s+(?:full|\d+[- ]year) term)$/u, '')
    .replace(/\s*\/\s*/gu, '/')
    .replace(/\s+-\s+/gu, ' - ')
    .trim();
  for (const [pattern, replacement] of CA_ABBREV) {
    text = text.replace(pattern, replacement);
  }
  return text.replace(/\s+/gu, ' ').trim();
}

function pickOne(
  offices: readonly ContestOffice[],
  electionDate: string,
  parse: ParseContext,
): string | null {
  const live = offices.filter((o) => !o.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((o) =>
    parse.elections.some((e) => e.officeSlug === o.slug && e.date === electionDate),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** Finds a single active unit wholly inside `countyFips` whose stripped folded name matches `raw`. */
function unitInCounty(
  units: readonly UnitIndexEntry[],
  countyFips: string,
  kind: UnitIndexEntry['kind'],
  raw: string,
  stripWords: readonly string[],
): UnitIndexEntry | null {
  const wanted = foldUnitName(raw, stripWords);
  if (wanted === '') return null;
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === kind &&
      u.countyGeoids.length === 1 &&
      u.countyGeoids[0] === countyFips &&
      foldUnitName(u.name, stripWords) === wanted,
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

function countyUnit(units: readonly UnitIndexEntry[], countyFips: string): UnitIndexEntry | null {
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === 'county' &&
      u.countyGeoids.length === 1 &&
      u.countyGeoids[0] === countyFips,
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

function matchOffice(
  parse: ParseContext,
  electionDate: string,
  unitKey: string,
  officeTypeId: string,
  seatSuffix: string | null,
  titleMatch?: RegExp,
): string | null {
  const candidates = parse.offices.filter(
    (o) =>
      !o.placeholder &&
      o.jurisdictionKey === unitKey &&
      o.officeTypeId === officeTypeId &&
      (titleMatch === undefined || titleMatch.test(o.title)) &&
      (seatSuffix === null
        ? !isSubUnitDistrictKey(o.districtKey)
        : o.districtKey.endsWith(seatSuffix)),
  );
  return pickOne(candidates, electionDate, parse);
}

const CITY_STRIP = ['city', 'town'] as const;
const SCHOOL_STRIP = [
  'unified school district',
  'union high school district',
  'union elementary school district',
  'elementary school district',
  'high school district',
  'school district',
] as const;
const COLLEGE_STRIP = ['community college district', 'community college'] as const;
const WATER_STRIP = [
  'county water district',
  'municipal water district',
  'irrigation district',
  'sanitary district',
  'water district',
] as const;
const HEALTH_STRIP = ['healthcare district', 'hospital district'] as const;
const CSD_STRIP = ['community services district'] as const;
const PUD_STRIP = ['public utility district'] as const;
const OTHER_DISTRICT_STRIP = [
  'memorial district',
  'police protection district',
  'harbor district',
  'airport district',
] as const;
const FIRE_STRIP = ['fire protection district', 'fire district'] as const;
const PARK_STRIP = ['recreation and park district', 'park and recreation district'] as const;
const TRANSIT_STRIP = ['transit district'] as const;

function resolveCaCountySlug(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): string | null {
  if (tally.districtText !== null || JOINT_OR_PORTION.test(tally.contestName)) return null;
  const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (countyFips === null || !/^06\d{3}$/u.test(countyFips)) return null;
  const county = countyUnit(inventory.units, countyFips);
  if (county === null) return null;

  const text = normaliseCaCountyText(tally.contestName);

  // County Board of Supervisors by district (post-2021 lines for >= 2022).
  const sup =
    /^(?:member,? )?(?:county )?(?:board of supervisors|supervisor),? (?:(?:district|dist\.?) (?:no\.? )?(\d{1,2})|(\d{1,2})(?:st|nd|rd|th) (?:supervisorial )?district)$/u.exec(
      text,
    );
  const supNum = sup?.[1] ?? sup?.[2];
  if (supNum !== undefined) {
    if (electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      county.key,
      'county-commission',
      `:district-${String(Number(supNum))}`,
    );
  }

  // Whole-county row and school officers.
  if (/^(?:county )?sheriff(?:[-/]coroner(?:[-/]public administrator)?)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'sheriff', null);
  }
  if (/^(?:county )?district attorney$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'district-attorney', null);
  }
  if (/^(?:county )?assessor(?:[-/]recorder(?:[-/](?:county )?clerk)?)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-assessor', null);
  }
  if (/^(?:county )?clerk(?:[-/]recorder)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-clerk', null);
  }
  if (/^(?:county )?treasurer(?:[-/]tax collector)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-treasurer', null);
  }
  if (
    /^(?:county )?auditor(?:[-/]controller(?:[-/](?:county )?clerk[-/]recorder)?)?$/u.test(text)
  ) {
    return matchOffice(parse, electionDate, county.key, 'county-row-other', null, /\bauditor\b/iu);
  }
  if (/^(?:county )?recorder$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-row-other', null, /\brecorder\b/iu);
  }
  if (/^(?:county )?coroner$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-row-other', null, /\bcoroner\b/iu);
  }
  if (/^(?:county )?tax collector$/u.test(text)) {
    return matchOffice(
      parse,
      electionDate,
      county.key,
      'county-row-other',
      null,
      /\btax collector\b/iu,
    );
  }
  if (/^(?:county )?public administrator$/u.test(text)) {
    return matchOffice(
      parse,
      electionDate,
      county.key,
      'county-row-other',
      null,
      /\bpublic administrator\b/iu,
    );
  }
  if (/^(?:county )?executive$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-executive', null);
  }
  if (/^(?:county )?superintendent of schools$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'school-superintendent', null);
  }

  // Municipal Mayor.
  const mayor =
    /^(?:mayor(?:,?| -) (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? mayor)$/u.exec(
      text,
    );
  const mayorCity = mayor?.groups?.['cityA'] ?? mayor?.groups?.['cityB'];
  if (mayorCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', mayorCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'mayor', null);
  }

  // Municipal officers (City Attorney, City Clerk, City Treasurer, City Controller, City Auditor, City Prosecutor).
  const officer =
    /^(?:(?:city of )?(?<cityA>[a-z][a-z .'-]+?),? (?<roleA>city attorney|city clerk|city treasurer|city controller|city auditor|city prosecutor)|(?<roleB>city attorney|city clerk|city treasurer|city controller|city auditor|city prosecutor)(?:,?| -) (?:city of )?(?<cityB>[a-z][a-z .'-]+?))$/u.exec(
      text,
    );
  const offCity = officer?.groups?.['cityA'] ?? officer?.groups?.['cityB'];
  const offRole = officer?.groups?.['roleA'] ?? officer?.groups?.['roleB'];
  if (offCity !== undefined && offRole !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', offCity, CITY_STRIP);
    if (unit === null) return null;
    const rolePattern = new RegExp(`\\b${offRole}\\b`, 'iu');
    return matchOffice(parse, electionDate, unit.key, 'city-officer', null, rolePattern);
  }

  // City Council by district, ward, seat, or area.
  const councilDist =
    /^(?:(?:members?,? )?(?:city council(?: ?member)?|council ?member),? (?<kindA>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatA>\d{1,2}) - (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? (?:members?,? )?(?:council ?member|city council(?: ?member)?),? (?<kindB>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatB>\d{1,2})|(?:members?,? )?(?:council ?member|city council(?: ?member)?),? city of (?<cityC>[a-z][a-z .'-]+?),? (?<kindC>district|dist\.?|ward|seat|area) (?:no\.? )?(?<seatC>\d{1,2}))$/u.exec(
      text,
    );
  const cCity =
    councilDist?.groups?.['cityA'] ??
    councilDist?.groups?.['cityB'] ??
    councilDist?.groups?.['cityC'];
  const cSeat =
    councilDist?.groups?.['seatA'] ??
    councilDist?.groups?.['seatB'] ??
    councilDist?.groups?.['seatC'];
  const cKindRaw =
    councilDist?.groups?.['kindA'] ??
    councilDist?.groups?.['kindB'] ??
    councilDist?.groups?.['kindC'];
  if (cCity !== undefined && cSeat !== undefined && cKindRaw !== undefined) {
    if (electionDate < '2022-01-01') return null;
    const unit = unitInCounty(inventory.units, countyFips, 'city', cCity, CITY_STRIP);
    const cKind = cKindRaw.startsWith('dist') ? 'district' : cKindRaw;
    return unit === null
      ? null
      : matchOffice(
          parse,
          electionDate,
          unit.key,
          'city-council',
          `:${cKind}-${String(Number(cSeat))}`,
        );
  }

  // City Council at large.
  const councilAtLarge =
    /^(?:(?:members?,? )?city council(?: ?member)?(?:,? at[- ]large)? - (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? (?:members?,? )?(?:council ?member|city council(?: ?member)?)(?:,? at[- ]large)?)$/u.exec(
      text,
    );
  const alCity = councilAtLarge?.groups?.['cityA'] ?? councilAtLarge?.groups?.['cityB'];
  if (alCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', alCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'city-council', null);
  }

  // Municipal Utility District (e.g. SMUD) by ward.
  const mud =
    /^(?<name>.+? municipal utility district)(?:,? (?:member,? )?(?:board of directors|director))?,? ward (?:no\.? )?(?<ward>\d{1,2})$/u.exec(
      text,
    );
  if (mud?.groups?.['name'] !== undefined && mud.groups['ward'] !== undefined) {
    if (electionDate < '2022-01-01') return null;
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      mud.groups['name'],
      [],
    );
    if (unit === null) return null;
    const suffix = `:ward-${String(Number(mud.groups['ward']))}`;
    return (
      matchOffice(parse, electionDate, unit.key, 'public-power-board', suffix) ??
      matchOffice(parse, electionDate, unit.key, 'water-district-board', suffix)
    );
  }

  // K-12 School Districts (at-large, or by Trustee Area / District post-2021).
  const school =
    /^(?:(?<nameA>.+?) (?:unified|union high|union elementary|elementary|high) school district(?:,? (?:member,? )?(?:governing board|board of education|board of trustees|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaA>\d{1,2}))?|(?:member,? )?(?:governing board|board of education|board of trustees)(?: member)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaB>\d{1,2}))? - (?<nameB>.+?) (?:unified|union high|union elementary|elementary|high) school district)$/u.exec(
      text,
    );
  const schoolName = school?.groups?.['nameA'] ?? school?.groups?.['nameB'];
  if (schoolName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      schoolName,
      SCHOOL_STRIP,
    );
    if (unit === null) return null;
    const area = school?.groups?.['areaA'] ?? school?.groups?.['areaB'];
    if (area === undefined) {
      return matchOffice(parse, electionDate, unit.key, 'school-board', null);
    }
    if (electionDate < '2022-01-01') return null;
    const n = String(Number(area));
    return (
      matchOffice(parse, electionDate, unit.key, 'school-board', `:trustee-area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'school-board', `:area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'school-board', `:district-${n}`)
    );
  }

  // Community College Districts (at-large, or by Trustee Area / Area post-2021).
  const college =
    /^(?:(?<nameA>.+?) community college district(?:,? (?:member,? )?(?:governing board|board of trustees|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaA>\d{1,2}))?|(?:member,? )?(?:governing board|board of trustees)(?: member)?(?:,? (?:trustee area|area|district) (?:no\.? )?(?<areaB>\d{1,2}))? - (?<nameB>.+?) community college district)$/u.exec(
      text,
    );
  const collegeName = college?.groups?.['nameA'] ?? college?.groups?.['nameB'];
  if (collegeName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      collegeName,
      COLLEGE_STRIP,
    );
    if (unit === null) return null;
    const area = college?.groups?.['areaA'] ?? college?.groups?.['areaB'];
    if (area === undefined) {
      return matchOffice(parse, electionDate, unit.key, 'community-college-board', null);
    }
    if (electionDate < '2022-01-01') return null;
    const n = String(Number(area));
    return (
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:trustee-area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:area-${n}`) ??
      matchOffice(parse, electionDate, unit.key, 'community-college-board', `:district-${n}`)
    );
  }

  // Water / Irrigation / Sanitary Districts (supports both Division N and Ward N, e.g. Union Sanitary Ward 3).
  const water =
    /^(?:(?<nameA>.+?) (?:county water|municipal water|irrigation|sanitary|water) district(?:,? (?:member,? )?(?:board of directors|director))?(?:,? (?<kindA>division|div\.?|ward) (?:no\.? )?(?<divA>\d{1,2}))?|(?:member,? )?(?:board of directors|director)(?:,? (?<kindB>division|div\.?|ward) (?:no\.? )?(?<divB>\d{1,2}))? - (?<nameB>.+?) (?:county water|municipal water|irrigation|sanitary|water) district)$/u.exec(
      text,
    );
  const waterName = water?.groups?.['nameA'] ?? water?.groups?.['nameB'];
  if (waterName !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      waterName,
      WATER_STRIP,
    );
    if (unit === null) return null;
    const div = water?.groups?.['divA'] ?? water?.groups?.['divB'];
    const rawKind = (water?.groups?.['kindA'] ?? water?.groups?.['kindB'] ?? '').toLowerCase();
    const prefix = rawKind === 'ward' ? 'ward' : 'division';
    if (div !== undefined && electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      unit.key,
      'water-district-board',
      div === undefined ? null : `:${prefix}-${String(Number(div))}`,
    );
  }

  // Public Utility Districts (at-large).
  const pud =
    /^(?<name>.+?) public utility district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (pud?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      pud.groups['name'],
      PUD_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'public-power-board', null);
  }

  // Healthcare / Hospital Districts.
  const health =
    /^(?<name>.+?) (?:healthcare|hospital) district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (health?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      health.groups['name'],
      HEALTH_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'hospital-district-board', null);
  }

  // Community Services Districts.
  const csd =
    /^(?<name>.+?) community services district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (csd?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      csd.groups['name'],
      CSD_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'special-district-other', null);
  }

  // Memorial / Police Protection / Harbor / Airport Districts.
  const otherDist =
    /^(?<name>.+?) (?:memorial|police protection|harbor|airport) district(?:,? (?:member,? )?(?:board of (?:directors|commissioners)|director|commissioner))?$/u.exec(
      text,
    );
  if (otherDist?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      otherDist.groups['name'],
      OTHER_DISTRICT_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'special-district-other', null);
  }

  // Fire Protection and Park/Recreation Districts.
  const fire =
    /^(?<name>.+?) fire(?: protection)? district(?:,? (?:member,? )?(?:board of (?:directors|commissioners)|director|commissioner))?$/u.exec(
      text,
    );
  if (fire?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      fire.groups['name'],
      FIRE_STRIP,
    );
    return unit === null
      ? null
      : (matchOffice(parse, electionDate, unit.key, 'fire-district-board', null) ??
          matchOffice(parse, electionDate, unit.key, 'special-district-other', null));
  }

  const park =
    /^(?<name>.+?) (?:recreation and park|park and recreation) district(?:,? (?:member,? )?(?:board of directors|director))?$/u.exec(
      text,
    );
  if (park?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      park.groups['name'],
      PARK_STRIP,
    );
    return unit === null
      ? null
      : matchOffice(parse, electionDate, unit.key, 'special-district-other', null);
  }

  // Transit Districts (at-large, or by District/Ward post-2021).
  const transit =
    /^(?<name>.+?) transit district(?:,? director)?(?:,? (?<kind>district|ward) (?<num>\d{1,2}))?$/u.exec(
      text,
    );
  if (transit?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      transit.groups['name'],
      TRANSIT_STRIP,
    );
    if (unit === null) return null;
    const num = transit.groups['num'];
    const kind = transit.groups['kind'];
    if (num !== undefined && electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      unit.key,
      'transit-board',
      num === undefined || kind === undefined ? null : `:${kind}-${String(Number(num))}`,
    );
  }
  return null;
}

/** Resolves a California county-site local contest; returns null when none fits safely. */
export function resolveCaCounty(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  if (
    parse.state !== 'CA' ||
    source.severalPerDate !== true ||
    (source.id !== 'ca-county-results' && source.id !== 'enhanced-voting') ||
    tally.partyText !== null
  ) {
    return null;
  }
  const officeSlug = resolveCaCountySlug(tally, electionDate, parse, inventory);
  if (officeSlug === null) return null;
  const elections = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate && e.party === null,
  );
  if (elections.length === 1 && elections[0] !== undefined) {
    return { officeSlug, kind: elections[0].kind, party: null, electionKey: elections[0].key };
  }
  const kind = kindFromLabel(tally.electionLabel);
  if (kind === null) return null;
  return { officeSlug, kind, party: null, electionKey: null };
}
