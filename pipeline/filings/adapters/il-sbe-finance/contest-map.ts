// Illinois State Board of Elections (ISBE) campaign-disclosure contest mapper:
// maps committee-registered candidate rows (`Office`, `DistrictType`, `District`, `ResidenceCounty`)
// to exact OpenSeats office slugs while failing closed on ambiguous or unmodeled rows:
// - Chicago: Mayor, Clerk, Treasurer, and Wards 1-50 Alderperson (`DistrictType === 'Ward'` or
//   explicit `Chicago <n>` with an alderperson office title).
// - Never maps party committeepersons (`Committeeperson`/`Committeeman`/`Committeewoman`) or
//   Police District Council rows onto municipal council/alderperson wards.
// - Never guesses a ward when a council/alderperson row carries no ward number.
// - Never treats a bare trailing number on a `DistrictType === 'City'` row (such as `Peoria 2`) as
//   a ward number.
// - School rows (`DistrictType === 'School'`): matches by district number and county when unique.
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';

export type IlSbeContestInput = {
  readonly office: string;
  readonly districtType: string;
  readonly district: string;
  readonly residenceCounty: string;
  readonly electionDate: string;
};

const PARTY_OR_UNMODELED_OFFICE_RE =
  /\b(?:committeeperson|committeeman|committeewoman|committee\s+member|police\s+district\s+council|ward\s+committeeperson|township\s+committeeperson|precinct\s+committeeperson|delegate|alternate)\b/iu;

const ALDER_OFFICE_RE =
  /^(?:alderperson|alderman|alderwoman|council\s*member|councilman|councilwoman|councilperson|council)$/iu;

const MAYOR_OFFICE_RE = /^(?:mayor|village\s+president|president)$/iu;
const CLERK_OFFICE_RE = /^(?:city\s+clerk|village\s+clerk|town\s+clerk|clerk)$/iu;
const TREASURER_OFFICE_RE =
  /^(?:city\s+treasurer|village\s+treasurer|town\s+treasurer|treasurer)$/iu;
const VILLAGE_TRUSTEE_RE = /^(?:village\s+trustee|trustee)$/iu;
const SCHOOL_OFFICE_RE = /^(?:member|board\s+member|school\s+board\s+member|trustee|director)$/iu;
const PARK_OFFICE_RE = /^(?:commissioner|park\s+commissioner|trustee|president)$/iu;
const COLLEGE_OFFICE_RE = /^(?:trustee|board\s+member|member)$/iu;

const PLACE_SUFFIX_RE = /\s+(?:city|village|town|municipality)$/iu;
const SCHOOL_NUM_RE = /\b(\d{1,4})\b/u;

function norm(value: string): string {
  return normaliseOfficeText(value);
}

function normPlace(value: string): string {
  return norm(value)
    .replace(/^(?:city|village|town)\s+of\s+/u, '')
    .replace(PLACE_SUFFIX_RE, '')
    .trim();
}

function normCounty(value: string): string {
  return norm(value)
    .replace(/\s+county$/u, '')
    .trim();
}

function countyKeysForName(countyName: string, parse: ParseContext): ReadonlySet<string> {
  const target = normCounty(countyName);
  if (target === '') return new Set();
  const out = new Set<string>();
  for (const unit of parse.jurisdictions) {
    if (unit.kind === 'county' && normCounty(unit.name) === target) {
      out.add(unit.key);
    }
  }
  return out;
}

function pickUniqueOffice(
  candidates: readonly ParseContext['offices'][number][],
  electionDate: string,
  parse: ParseContext,
): string | null {
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0]?.slug ?? null;
  // When staggered ward halves share a ward number, disambiguate only if exactly one has a contest
  // on the exact election date.
  const dated = candidates.filter((office) =>
    parse.elections.some((e) => e.officeSlug === office.slug && e.date === electionDate),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

function extractWardNumber(
  district: string,
  districtType: string,
): {
  readonly place: string | null;
  readonly ward: number;
} | null {
  const trimmed = district.trim();
  if (trimmed === '') return null;

  // Explicit `Ward <n>` anywhere in district text.
  const explicit = /^(.*?)\bward\s*#?\s*(\d{1,2})\b/iu.exec(trimmed);
  if (explicit?.[2] !== undefined) {
    const ward = Number(explicit[2]);
    if (ward >= 1 && ward <= 50) {
      const place = (explicit[1] ?? '').replace(/[,\-\s]+$/u, '').trim();
      return { place: place === '' ? null : place, ward };
    }
  }

  // Only treat trailing bare numbers as wards when ISBE marks `DistrictType` as `Ward`.
  // This prevents non-ward numbered municipal rows (for example `Councilman, Peoria 2`,
  // `DistrictType: City`) from landing on a guessed ward.
  if (districtType.toLowerCase() !== 'ward') return null;

  const bare = /^(\d{1,2})$/u.exec(trimmed);
  if (bare?.[1] !== undefined) {
    const ward = Number(bare[1]);
    if (ward >= 1 && ward <= 50) {
      return { place: null, ward };
    }
  }

  const placeAndNum = /^([A-Za-z][A-Za-z .'-]+?)\s+(\d{1,2})$/u.exec(trimmed);
  if (placeAndNum?.[1] !== undefined && placeAndNum[2] !== undefined) {
    const ward = Number(placeAndNum[2]);
    if (ward >= 1 && ward <= 50) {
      return { place: placeAndNum[1].trim(), ward };
    }
  }
  return null;
}

function matchesWard(office: ParseContext['offices'][number], ward: number): boolean {
  const suffix = `ward-${String(ward)}`;
  if (office.districtKey.endsWith(`:${suffix}`)) return true;
  if (office.slug.endsWith(`-${suffix}`) || new RegExp(`-${suffix}-\\d+$`, 'u').test(office.slug)) {
    return true;
  }
  return new RegExp(`\\bward\\s+${String(ward)}\\b`, 'iu').test(office.title);
}

function resolveChicago(input: IlSbeContestInput, parse: ParseContext): string | null {
  const office = input.office.trim();
  const district = input.district.trim();
  const distType = input.districtType.trim().toLowerCase();
  const isChicagoText = /^chicago(?:\s+\d{1,2}|\s+ward\s+\d{1,2})?$/iu.test(district);
  const isBareWardInCook =
    distType === 'ward' &&
    /^\d{1,2}$/u.test(district) &&
    (input.residenceCounty === '' || normCounty(input.residenceCounty) === 'cook');

  if (!isChicagoText && !isBareWardInCook) return null;

  const chicagoUnits = new Set(
    parse.jurisdictions
      .filter((u) => u.kind === 'city' && normPlace(u.name) === 'chicago')
      .map((u) => u.key),
  );
  if (chicagoUnits.size === 0) return null;
  const chicagoOffices = parse.offices.filter(
    (o) => !o.placeholder && chicagoUnits.has(o.jurisdictionKey),
  );

  if (MAYOR_OFFICE_RE.test(office) && normPlace(district) === 'chicago') {
    return pickUniqueOffice(
      chicagoOffices.filter((o) => o.officeTypeId === 'mayor'),
      input.electionDate,
      parse,
    );
  }
  if (CLERK_OFFICE_RE.test(office) && normPlace(district) === 'chicago') {
    return pickUniqueOffice(
      chicagoOffices.filter(
        (o) => o.officeTypeId === 'city-officer' && /\bclerk\b/iu.test(o.title),
      ),
      input.electionDate,
      parse,
    );
  }
  if (TREASURER_OFFICE_RE.test(office) && normPlace(district) === 'chicago') {
    return pickUniqueOffice(
      chicagoOffices.filter(
        (o) => o.officeTypeId === 'city-officer' && /\btreasurer\b/iu.test(o.title),
      ),
      input.electionDate,
      parse,
    );
  }
  if (ALDER_OFFICE_RE.test(office)) {
    const parsedWard = extractWardNumber(district, input.districtType);
    if (parsedWard === null) return null;
    if (parsedWard.place !== null && normPlace(parsedWard.place) !== 'chicago') return null;
    return pickUniqueOffice(
      chicagoOffices.filter(
        (o) => o.officeTypeId === 'city-council' && matchesWard(o, parsedWard.ward),
      ),
      input.electionDate,
      parse,
    );
  }
  return null;
}

function resolveSchool(input: IlSbeContestInput, parse: ParseContext): string | null {
  if (!SCHOOL_OFFICE_RE.test(input.office.trim())) return null;
  const numMatch = SCHOOL_NUM_RE.exec(input.district);
  if (numMatch?.[1] === undefined) return null;
  const targetNum = String(Number(numMatch[1]));
  const countyKeys = countyKeysForName(input.residenceCounty, parse);

  const schoolUnits = parse.jurisdictions.filter((u) => {
    if (u.kind !== 'school_district') return false;
    const nums = [...u.name.matchAll(/\b(\d{1,4})\b/gu)].map((m) => String(Number(m[1])));
    if (!nums.includes(targetNum)) return false;
    if (countyKeys.size > 0 && u.parentKey !== null && !countyKeys.has(u.parentKey)) {
      return false;
    }
    return true;
  });

  // Narrow by district name words when more than one school district shares the number in a county.
  const districtWords = norm(input.district)
    .replace(/\b\d+\b/gu, '')
    .replace(/\b(?:school|district|cusd|ccsd|esd|hsd|sd|chsd|thsd|unit|no|number)\b/gu, '')
    .trim();

  const narrowedUnits =
    schoolUnits.length > 1 && districtWords !== ''
      ? schoolUnits.filter((u) => norm(u.name).includes(districtWords))
      : schoolUnits;

  const finalUnits = narrowedUnits.length > 0 ? narrowedUnits : schoolUnits;
  if (finalUnits.length !== 1) return null;
  const unitKey = finalUnits[0]?.key;
  if (unitKey === undefined) return null;

  const boardOffices = parse.offices.filter(
    (o) => !o.placeholder && o.jurisdictionKey === unitKey && o.officeTypeId === 'school-board',
  );
  return pickUniqueOffice(boardOffices, input.electionDate, parse);
}

function resolveMunicipality(input: IlSbeContestInput, parse: ParseContext): string | null {
  const office = input.office.trim();
  const distType = input.districtType.trim().toLowerCase();
  const district = input.district.trim();
  if (district === '') return null;

  // Reject bare trailing numbers on `City`/`Village` council rows so non-ward numbers (Peoria 2)
  // never map onto a ward seat.
  if (ALDER_OFFICE_RE.test(office)) {
    const parsedWard = extractWardNumber(district, input.districtType);
    if (parsedWard === null || parsedWard.place === null) return null;
    const placeNorm = normPlace(parsedWard.place);
    const matchingUnits = new Set(
      parse.jurisdictions
        .filter((u) => u.kind === 'city' && normPlace(u.name) === placeNorm)
        .map((u) => u.key),
    );
    if (matchingUnits.size !== 1) return null;
    const offices = parse.offices.filter(
      (o) =>
        !o.placeholder &&
        matchingUnits.has(o.jurisdictionKey) &&
        o.officeTypeId === 'city-council' &&
        matchesWard(o, parsedWard.ward),
    );
    return pickUniqueOffice(offices, input.electionDate, parse);
  }

  if (distType !== 'city' && distType !== 'village' && distType !== 'town') {
    return null;
  }
  const placeNorm = normPlace(district);
  if (placeNorm === '' || /\d/u.test(placeNorm)) return null;

  const countyKeys = countyKeysForName(input.residenceCounty, parse);
  let units = parse.jurisdictions.filter(
    (u) => u.kind === 'city' && normPlace(u.name) === placeNorm,
  );
  if (units.length > 1 && countyKeys.size > 0) {
    const inCounty = units.filter((u) => u.parentKey !== null && countyKeys.has(u.parentKey));
    if (inCounty.length > 0) units = inCounty;
  }
  if (units.length !== 1) return null;
  const unitKey = units[0]?.key;
  if (unitKey === undefined) return null;

  const unitOffices = parse.offices.filter((o) => !o.placeholder && o.jurisdictionKey === unitKey);

  if (MAYOR_OFFICE_RE.test(office)) {
    return pickUniqueOffice(
      unitOffices.filter((o) => o.officeTypeId === 'mayor'),
      input.electionDate,
      parse,
    );
  }
  if (CLERK_OFFICE_RE.test(office)) {
    return pickUniqueOffice(
      unitOffices.filter((o) => o.officeTypeId === 'city-officer' && /\bclerk\b/iu.test(o.title)),
      input.electionDate,
      parse,
    );
  }
  if (TREASURER_OFFICE_RE.test(office)) {
    return pickUniqueOffice(
      unitOffices.filter(
        (o) => o.officeTypeId === 'city-officer' && /\btreasurer\b/iu.test(o.title),
      ),
      input.electionDate,
      parse,
    );
  }
  if (VILLAGE_TRUSTEE_RE.test(office) && distType === 'village') {
    return pickUniqueOffice(
      unitOffices.filter((o) => o.officeTypeId === 'city-council'),
      input.electionDate,
      parse,
    );
  }
  return null;
}

function resolveSpecialDistrict(input: IlSbeContestInput, parse: ParseContext): string | null {
  const distType = input.districtType.trim().toLowerCase();
  const office = input.office.trim();
  const district = norm(input.district);
  if (district === '') return null;

  if (distType === 'park' && PARK_OFFICE_RE.test(office)) {
    const units = parse.jurisdictions.filter(
      (u) =>
        u.kind === 'special_district' &&
        norm(u.name).includes('park') &&
        norm(u.name).includes(district),
    );
    if (units.length !== 1) return null;
    const unitKey = units[0]?.key;
    const offices = parse.offices.filter((o) => !o.placeholder && o.jurisdictionKey === unitKey);
    return pickUniqueOffice(offices, input.electionDate, parse);
  }

  if (distType === 'comm college' && COLLEGE_OFFICE_RE.test(office)) {
    const units = parse.jurisdictions.filter(
      (u) =>
        (u.kind === 'school_district' || u.kind === 'special_district') &&
        norm(u.name).includes('college') &&
        norm(u.name).includes(district),
    );
    if (units.length !== 1) return null;
    const unitKey = units[0]?.key;
    const offices = parse.offices.filter((o) => !o.placeholder && o.jurisdictionKey === unitKey);
    return pickUniqueOffice(offices, input.electionDate, parse);
  }
  return null;
}

/** Resolves one ISBE campaign-disclosure candidate row to a unique office slug, or null. */
export function resolveIlSbeOffice(input: IlSbeContestInput, parse: ParseContext): string | null {
  const office = input.office.trim();
  if (office === '' || PARTY_OR_UNMODELED_OFFICE_RE.test(office)) {
    return null;
  }

  const chicago = resolveChicago(input, parse);
  if (chicago !== null) return chicago;

  const distType = input.districtType.trim().toLowerCase();
  if (distType === 'school') {
    return resolveSchool(input, parse);
  }
  if (distType === 'park' || distType === 'comm college') {
    return resolveSpecialDistrict(input, parse);
  }
  return resolveMunicipality(input, parse);
}
