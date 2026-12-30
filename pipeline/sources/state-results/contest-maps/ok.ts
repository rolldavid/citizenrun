// Oklahoma's statewide general export puts district numbers in the contest name.
// A county or municipal entity is a constraint, never a statewide fallback.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { matchesSubDistrictKey } from '../../../lib/district-keys.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateClassOfYear } from './senate.ts';

const STATEWIDE = new Map<string, readonly [string, string]>([
  ['for governor', ['governor', 'governor of oklahoma']],
  ['for lieutenant governor', ['statewide-executive-other', 'lieutenant governor of oklahoma']],
  ['for attorney general', ['attorney-general', 'attorney general of oklahoma']],
  [
    'for state auditor and inspector',
    ['statewide-executive-other', 'state auditor and inspector of oklahoma'],
  ],
  ['for commissioner of labor', ['labor-commissioner', 'commissioner of labor of oklahoma']],
  ['for corporation commissioner', ['utility-commission', 'corporation commissioner']],
  ['for insurance commissioner', ['insurance-commissioner', 'insurance commissioner of oklahoma']],
  ['for state treasurer', ['state-treasurer', 'state treasurer of oklahoma']],
  [
    'for superintendent of public instruction',
    ['state-education-board', 'state superintendent of public instruction'],
  ],
  [
    'for state superintendent of public instruction',
    ['state-education-board', 'state superintendent of public instruction'],
  ],
]);

function one(
  parse: ParseContext,
  type: string,
  matches: (office: ContestOffice) => boolean,
): string | null {
  const offices = parse.offices.filter(
    (o) => !o.placeholder && o.officeTypeId === type && matches(o),
  );
  return offices.length === 1 ? (offices[0]?.slug ?? null) : null;
}

function statewide(parse: ParseContext, type: string, title: string): string | null {
  return one(
    parse,
    type,
    (o) =>
      o.jurisdictionKey === 'state:OK' &&
      o.districtKey === 'tiger:state:40' &&
      normaliseOfficeText(o.title) === title,
  );
}

function normalizeOkPlace(raw: string): string {
  return raw.replace(/\bleflore\b/gu, 'le flore');
}

function cleanSchoolName(raw: string, stripNumber: boolean): string {
  let s = raw
    .replace(
      /\b(?:board of education|public schools?|independent school district|elementary school district|dependent school district|technology center school district|technology center|tech center|school district|isd|esd|usd)\b/gu,
      ' ',
    )
    .replace(/\s+/gu, ' ')
    .trim();
  if (stripNumber) {
    s = s
      .replace(/\b(?:no\.?\s*)?(?:[ic]-?\d{1,3}|#\d{1,3}|\d{1,3})\b$/u, '')
      .replace(/\s+/gu, ' ')
      .trim();
  }
  return s;
}

function matchOkSchoolBoard(parse: ParseContext, place: string): string | null {
  const normPlace = normalizeOkPlace(place);
  if (normPlace === '' || /\bfire\b/u.test(normPlace)) return null;

  // Prefer exact title or numbered-district match first so same-named districts (e.g. two Wilsons)
  // disambiguate when numbered and safely return null when ambiguous.
  const exact = one(parse, 'school-board', (o) => {
    const base = normaliseOfficeText(o.title)
      .replace(/\s+board of education$/u, '')
      .trim();
    return base === normPlace || cleanSchoolName(base, false) === cleanSchoolName(normPlace, false);
  });
  if (exact !== null) return exact;

  const stripped = cleanSchoolName(normPlace, true);
  if (stripped === '') return null;
  return one(parse, 'school-board', (o) => {
    const base = normaliseOfficeText(o.title)
      .replace(/\s+board of education$/u, '')
      .trim();
    return cleanSchoolName(base, true) === stripped;
  });
}

function matchWholeCityCouncil(parse: ParseContext, city: string): string | null {
  // Never collapse a ward/district race onto a city that models individual ward/district seats.
  const hasWardSeats = parse.offices.some(
    (o) =>
      !o.placeholder &&
      o.officeTypeId === 'city-council' &&
      normaliseOfficeText(o.title).startsWith(`${city} city council, `),
  );
  if (hasWardSeats) return null;
  return one(
    parse,
    'city-council',
    (o) =>
      /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
      normaliseOfficeText(o.title) === `${city} city city council`,
  );
}

function local(parse: ParseContext, name: string, rawPlace: string): string | null {
  const place = normalizeOkPlace(rawPlace);
  if (/^[a-z][a-z .'-]* county$/u.test(place)) {
    const commissioner =
      /^for county commissioner district (?:no\. )?([1-3])(?: \(unexpired term\))?$/u.exec(name);
    if (commissioner?.[1]) {
      const district = commissioner[1];
      return one(
        parse,
        'county-commission',
        (o) =>
          matchesSubDistrictKey(o.districtKey, o.jurisdictionKey, `district-${district}`) &&
          normaliseOfficeText(o.title) === `${place} commissioner, district ${district}`,
      );
    }
    const courtClerk = /^for (?:county )?court clerk(?: \(unexpired term\))?$/u.exec(name);
    if (courtClerk) {
      return one(
        parse,
        'county-row-other',
        (o) =>
          /^tiger:county:40\d{3}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${place} court clerk`,
      );
    }
    const county = /^for county (assessor|clerk|treasurer|sheriff)(?: \(unexpired term\))?$/u.exec(
      name,
    );
    if (county?.[1]) {
      const role = county[1];
      return one(
        parse,
        role === 'sheriff' ? role : `county-${role}`,
        (o) =>
          /^tiger:county:40\d{3}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${place} ${role}`,
      );
    }
  }

  // School board contests: `FOR BOARD MEMBER OFFICE NO. 1 ...`, `FOR SCHOOL BOARD MEMBER ...`,
  // `FOR MEMBER OF THE BOARD OF EDUCATION ...`, `FOR OFFICE NO. 2 ...` with school district place.
  const isSchoolContest =
    /^for (?:(?:school )?board(?: of education)? member|member(?: of the)? board of education|board of education|(?:office|seat|post|district|zone)(?: no\.?)? \d{1,2})\b/u.test(
      name,
    );
  const isMunicipalPlace = /^(?:city|town) of /u.test(place);
  if (isSchoolContest && !isMunicipalPlace && !/\bfire\b/u.test(name) && !/\bfire\b/u.test(place)) {
    const placedSchool = matchOkSchoolBoard(parse, place);
    if (placedSchool !== null) return placedSchool;
  }

  // Extract municipal kind and name from `place` (`CITY OF X` / `TOWN OF X`).
  const placeMuni = /^(city|town) of ([a-z][a-z .'-]*)$/u.exec(place);
  const strippedName = name
    .replace(/\s*\((?:unexpired|short|partial) term\)/gu, '')
    .replace(/\s+unexpired term$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();

  // If the contest name explicitly embeds another city/town, require it to agree with `place`.
  const embeddedMuni = / (city|town) of ([a-z][a-z .'-]*)$/u.exec(strippedName);
  if (embeddedMuni?.[1] && embeddedMuni[2]) {
    if (place !== `${embeddedMuni[1]} of ${embeddedMuni[2]}`) return null;
  }
  const coreName =
    embeddedMuni !== null ? strippedName.slice(0, embeddedMuni.index).trim() : strippedName;

  if (placeMuni?.[1] && placeMuni[2]) {
    const [, kind, muni] = placeMuni;

    if (/^for mayor(?: at[- ]large)?$/u.test(coreName)) {
      return one(
        parse,
        'mayor',
        (o) =>
          /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${muni} ${kind} mayor`,
      );
    }

    if (kind === 'city' && /^for city auditor$/u.test(coreName)) {
      return one(
        parse,
        'city-officer',
        (o) =>
          /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${muni} city city auditor`,
      );
    }

    const clerkTreasurer = /^for (?:(?:town|city) )?clerk[- /]?treasurer$/u.exec(coreName);
    if (clerkTreasurer !== null) {
      return one(
        parse,
        'city-officer',
        (o) =>
          /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${muni} ${kind} ${kind} clerk-treasurer`,
      );
    }

    const townOfficer = /^for (?:town )?(clerk|treasurer)$/u.exec(coreName);
    if (kind === 'town' && townOfficer?.[1]) {
      const role = townOfficer[1];
      return one(
        parse,
        'city-officer',
        (o) =>
          /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${muni} town town ${role}`,
      );
    }

    // Town Board of Trustees (with optional ward / office / seat / at-large qualifier).
    if (
      kind === 'town' &&
      /^for (?:(?:town )?board of trustees|(?:town )?trustee(?:s)?)(?: (?:(?:ward|district|office|seat|place|position)(?: no\.?)? [1-9]\d?|no\.? [1-9]\d?|at[- ]large))*$/u.test(
        coreName,
      )
    ) {
      return one(
        parse,
        'city-council',
        (o) =>
          /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
          normaliseOfficeText(o.title) === `${muni} town board of trustees`,
      );
    }

    if (kind === 'city') {
      // Explicit ward or district council seat (`FOR COUNCIL [MEMBER] WARD/DISTRICT N`).
      const wardCouncil =
        /^for (?:city )?(?:council ?(?:member|man|woman|person)?|councilor|commissioner)(?: (?:office|seat|place|position)(?: no\.?)? [1-9]\d?)? (ward|district) (?:no\.? )?([1-9]\d?)(?: (?:office|seat|place|position)(?: no\.?)? [1-9]\d?)?$/u.exec(
          coreName,
        );
      if (wardCouncil?.[1] && wardCouncil[2]) {
        const [, unit, number] = wardCouncil;
        const suffix = `${unit}-${number}`;
        const exactWard = one(
          parse,
          'city-council',
          (o) =>
            normaliseOfficeText(o.title) === `${muni} city council, ${unit} ${number}` &&
            (o.districtKey === `parent_fallback:${o.jurisdictionKey}:${suffix}` ||
              (/^ward:40\d{5}:/u.test(o.districtKey) && o.districtKey.endsWith(`:${suffix}`))),
        );
        if (exactWard !== null) return exactWard;
        return matchWholeCityCouncil(parse, muni);
      }

      // Whole-council, at-large, numbered office/seat/place, or city commissioner contests.
      const generalCouncil =
        /^for (?:(?:city )?(?:council ?(?:member|man|woman|person)?|councilor|commissioner)(?: (?:(?:office|seat|place|position)(?: no\.?)? [1-9]\d?|no\.? [1-9]\d?|at[- ]large))?|ward (?:no\.? )?[1-9]\d? (?:city )?(?:council ?(?:member|man|woman|person)?|councilor|commissioner))$/u.exec(
          coreName,
        );
      if (generalCouncil !== null) {
        return matchWholeCityCouncil(parse, muni);
      }
    }
  }

  return null;
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'OK' || row.district_text !== null) return null;
  const name = normaliseOfficeText(row.office_text);
  if (row.jurisdiction_text !== null)
    return local(parse, name, normaliseOfficeText(row.jurisdiction_text));
  const executive = STATEWIDE.get(name);
  if (executive) return statewide(parse, executive[0], executive[1]);

  if (name === 'for united states senator') {
    const seat = senateClassOfYear(Number(row.election_date.slice(0, 4)));
    if (seat === null) return null;
    const slug = statewide(parse, 'us-senate', `u.s. senator, class ${String(seat)}`);
    // A second or different Senate seat on this date requires a more specific label.
    const conflict = parse.elections.some(
      (e) =>
        e.date === row.election_date &&
        e.officeSlug !== slug &&
        parse.offices.some((o) => o.officeTypeId === 'us-senate' && o.slug === e.officeSlug),
    );
    return conflict ? null : slug;
  }

  const legislature =
    /^for (united states representative|state representative|state senator) district (\d{1,3})(?: \(unexpired term\))?$/u.exec(
      name,
    );
  if (legislature) {
    const number = Number(legislature[2]);
    const federal = legislature[1] === 'united states representative';
    const upper = legislature[1] === 'state senator';
    const type = federal ? 'us-house' : upper ? 'state-senate' : 'state-house';
    const layer = federal ? 'cd' : upper ? 'sldu' : 'sldl';
    if (number < 1 || number > (federal ? 5 : upper ? 48 : 101)) return null;
    const district = `tiger:${layer}:40${String(number).padStart(federal ? 2 : 3, '0')}`;
    return one(parse, type, (o) => o.jurisdictionKey === 'state:OK' && o.districtKey === district);
  }

  const associate =
    /^for associate district judge ([a-z][a-z .'-]* county)(?: \(unexpired term\))?$/u.exec(name);
  if (associate?.[1]) {
    const title = `${associate[1]} associate district judge`;
    return one(
      parse,
      'trial-judge',
      (o) =>
        /^tiger:county:40\d{3}$/u.test(o.districtKey) && normaliseOfficeText(o.title) === title,
    );
  }
  const judge =
    /^for district judge district ([1-9]\d?), office ([1-9]\d?)(?: \(unexpired term\))?$/u.exec(
      name,
    );
  if (!judge?.[1] || !judge[2]) return null;
  const key = `county_union:OK:court-district-${judge[1]}`;
  const title = `district judge, district ${judge[1]}, office ${judge[2]}`;
  return one(
    parse,
    'trial-judge',
    (o) =>
      normaliseOfficeText(o.title) === title &&
      ((o.jurisdictionKey === 'state:OK' &&
        (o.districtKey === key || o.districtKey.startsWith(`${key}-offices-`))) ||
        /^tiger:county:40\d{3}$/u.test(o.districtKey)),
  );
}
