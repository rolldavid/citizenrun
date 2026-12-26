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

function local(parse: ParseContext, name: string, place: string): string | null {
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

  const mayor = /^for mayor(?: \(unexpired term\))? (city|town) of ([a-z][a-z .'-]*)$/u.exec(name);
  if (mayor?.[1] && mayor[2]) {
    const [, kind, muni] = mayor;
    if (place !== `${kind} of ${muni}`) return null;
    return one(
      parse,
      'mayor',
      (o) =>
        /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
        normaliseOfficeText(o.title) === `${muni} ${kind} mayor`,
    );
  }

  const cityAuditor = /^for city auditor(?: \(unexpired term\))? city of ([a-z][a-z .'-]*)$/u.exec(
    name,
  );
  if (cityAuditor?.[1]) {
    const city = cityAuditor[1];
    if (place !== `city of ${city}`) return null;
    return one(
      parse,
      'city-officer',
      (o) =>
        /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
        normaliseOfficeText(o.title) === `${city} city city auditor`,
    );
  }

  const townOfficer =
    /^for town (clerk|treasurer)(?: \(unexpired term\))? town of ([a-z][a-z .'-]*)$/u.exec(name);
  if (townOfficer?.[1] && townOfficer[2]) {
    const [, role, town] = townOfficer;
    if (place !== `town of ${town}`) return null;
    return one(
      parse,
      'city-officer',
      (o) =>
        /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
        normaliseOfficeText(o.title) === `${town} town town ${role}`,
    );
  }

  const townBoard =
    /^for (?:board of trustees|trustee)(?: \(unexpired term\))? town of ([a-z][a-z .'-]*)$/u.exec(
      name,
    );
  if (townBoard?.[1]) {
    const town = townBoard[1];
    if (place !== `town of ${town}`) return null;
    return one(
      parse,
      'city-council',
      (o) =>
        /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
        normaliseOfficeText(o.title) === `${town} town board of trustees`,
    );
  }

  const wholeCouncil =
    /^for (?:city )?council(?: member)?(?: at[- ]large)?(?: \(unexpired term\))? city of ([a-z][a-z .'-]*)$/u.exec(
      name,
    );
  if (wholeCouncil?.[1]) {
    const city = wholeCouncil[1];
    if (place !== `city of ${city}`) return null;
    return one(
      parse,
      'city-council',
      (o) =>
        /^tiger:place:40\d{5}$/u.test(o.districtKey) &&
        normaliseOfficeText(o.title) === `${city} city city council`,
    );
  }

  const council =
    /^for (?:council|council member) (ward|district) ([1-9]\d?)(?: \(unexpired term\))? city of ([a-z][a-z .'-]*)$/u.exec(
      name,
    );
  if (!council) return null;
  const [, unit, number, city] = council;
  if (!unit || !number || !city || place !== `city of ${city}`) return null;
  const suffix = `${unit}-${number}`;
  return one(
    parse,
    'city-council',
    (o) =>
      normaliseOfficeText(o.title) === `${city} city council, ${unit} ${number}` &&
      (o.districtKey === `parent_fallback:${o.jurisdictionKey}:${suffix}` ||
        (/^ward:40\d{5}:/u.test(o.districtKey) && o.districtKey.endsWith(`:${suffix}`))),
  );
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
