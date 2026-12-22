// California county-site results (`ca-county-results` and CA `enhanced-voting`): resolves whole-county
// and single-county municipal, school, community-college and special-district contests strictly within
// the reporting county so no cross-county district or statewide race can receive a partial result.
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

const JOINT_OR_PORTION = /\b(?:joint|jt\.?|portion only|rcv)\b/iu;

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
        ? !o.districtKey.startsWith('parent_fallback:')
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

  const text = normaliseOfficeText(tally.contestName);

  // County Board of Supervisors by district (post-2021 lines for >= 2022).
  const sup =
    /^(?:(?:county )?(?:board of supervisors|supervisor),? (?:district|dist\.?) (\d{1,2})|(?:county )?supervisor,? (\d{1,2})(?:st|nd|rd|th) district)$/u.exec(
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
  if (/^(?:county )?sheriff(?:-coroner)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'sheriff', null);
  }
  if (/^(?:county )?district attorney$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'district-attorney', null);
  }
  if (/^(?:county )?assessor(?:[-/](?:recorder(?:[-/](?:county )?clerk)?))?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-assessor', null);
  }
  if (/^(?:county )?clerk(?:[-/]recorder)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-clerk', null);
  }
  if (/^(?:county )?treasurer(?:[-/]tax collector)?$/u.test(text)) {
    return matchOffice(parse, electionDate, county.key, 'county-treasurer', null);
  }
  if (/^(?:county )?auditor(?:[-/]controller)?$/u.test(text)) {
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
    /^(?:mayor(?:,?| -) (?:city of )?(?<cityA>[a-z][a-z .'-]+?)|city of (?<cityB>[a-z][a-z .'-]+?),? mayor)$/u.exec(
      text,
    );
  const mayorCity = mayor?.groups?.['cityA'] ?? mayor?.groups?.['cityB'];
  if (mayorCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', mayorCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'mayor', null);
  }

  // Municipal officers (City Attorney, City Clerk, City Treasurer, City Controller, City Prosecutor, City Auditor).
  const officer =
    /^(?:city of )?(?<city>[a-z][a-z .'-]+?),? (?<role>city attorney|city clerk|city treasurer|city controller|city prosecutor|city auditor)$/u.exec(
      text,
    );
  if (officer?.groups?.['city'] !== undefined && officer.groups['role'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'city',
      officer.groups['city'],
      CITY_STRIP,
    );
    if (unit === null) return null;
    const rolePattern = new RegExp(`\\b${officer.groups['role']}\\b`, 'iu');
    return matchOffice(parse, electionDate, unit.key, 'city-officer', null, rolePattern);
  }

  // City Council by district, ward, seat, or area.
  const councilDist =
    /^(?:(?:members?,? city council|city council(?: member)?),? (?<kindA>district|dist\.?|ward|seat|area) (?<seatA>\d{1,2}) - (?<cityA>[a-z][a-z .'-]+?)|(?:city of )?(?<cityB>[a-z][a-z .'-]+?),? (?:council ?member|city council(?: member)?),? (?<kindB>district|dist\.?|ward|seat|area) (?<seatB>\d{1,2})|council ?member,? city of (?<cityC>[a-z][a-z .'-]+?),? (?<kindC>district|dist\.?|ward|seat|area) (?<seatC>\d{1,2}))$/u.exec(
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
    /^(?:members?,? city council(?: at[- ]large)? - (?<cityA>[a-z][a-z .'-]+?)|city of (?<cityB>[a-z][a-z .'-]+?),? (?:council ?member|city council(?: member)?)(?:,? at[- ]large)?)$/u.exec(
      text,
    );
  const alCity = councilAtLarge?.groups?.['cityA'] ?? councilAtLarge?.groups?.['cityB'];
  if (alCity !== undefined) {
    const unit = unitInCounty(inventory.units, countyFips, 'city', alCity, CITY_STRIP);
    return unit === null ? null : matchOffice(parse, electionDate, unit.key, 'city-council', null);
  }

  // Municipal Utility District (e.g. SMUD) by ward.
  const mud = /^(?<name>.+? municipal utility district),? ward (?<ward>\d{1,2})$/u.exec(text);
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
    /^(?<name>.+?) (?:unified|union high|union elementary|elementary|high) school district(?:,? (?:governing board|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?<area>\d{1,2}))?$/u.exec(
      text,
    );
  if (school?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      school.groups['name'],
      SCHOOL_STRIP,
    );
    if (unit === null) return null;
    const area = school.groups['area'];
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
    /^(?<name>.+?) community college district(?:,? (?:governing board|board|trustee)(?: member)?)?(?:,? (?:trustee area|area|district) (?<area>\d{1,2}))?$/u.exec(
      text,
    );
  if (college?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'school_district',
      college.groups['name'],
      COLLEGE_STRIP,
    );
    if (unit === null) return null;
    const area = college.groups['area'];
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

  // Water / Irrigation / Sanitary Districts.
  const water =
    /^(?<name>.+?) (?:county water|municipal water|irrigation|sanitary) district(?:,? director)?(?:,? division (?<div>\d{1,2}))?$/u.exec(
      text,
    );
  if (water?.groups?.['name'] !== undefined) {
    const unit = unitInCounty(
      inventory.units,
      countyFips,
      'special_district',
      water.groups['name'],
      WATER_STRIP,
    );
    if (unit === null) return null;
    const div = water.groups['div'];
    if (div !== undefined && electionDate < '2022-01-01') return null;
    return matchOffice(
      parse,
      electionDate,
      unit.key,
      'water-district-board',
      div === undefined ? null : `:division-${String(Number(div))}`,
    );
  }

  // Healthcare / Hospital Districts.
  const health = /^(?<name>.+?) (?:healthcare|hospital) district(?:,? director)?$/u.exec(text);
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
  const csd = /^(?<name>.+?) community services district(?:,? director)?$/u.exec(text);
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

  // Fire Protection and Park/Recreation Districts.
  const fire =
    /^(?<name>.+?) fire(?: protection)? district(?:,? (?:director|commissioner))?$/u.exec(text);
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
    /^(?<name>.+?) (?:recreation and park|park and recreation) district(?:,? director)?$/u.exec(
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
