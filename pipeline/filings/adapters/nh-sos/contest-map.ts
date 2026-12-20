import { countyUnionDistrictKey } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { toGeoid } from '../../../sources/openstates-districts/nh.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ParseContext } from '../../types.ts';

type Target = {
  type: string;
  jurisdiction: string;
  district?: string;
  title?: string;
};

const COUNTY_OFFICES = new Map([
  ['sheriff', 'sheriff'],
  ['county attorney', 'district-attorney'],
  ['county treasurer', 'county-treasurer'],
  ['register of deeds', 'county-row-other'],
  ['register of probate', 'county-row-other'],
  ['county commissioner', 'county-commission'],
]);

function targetOf(row: AllowedFilingRow, ctx: ParseContext): Target | null {
  const text = normaliseOfficeText(row.office_text);
  const jurisdiction = 'state:NH';
  if (text === 'governor' || text === 'united states senator') {
    return {
      type: text === 'governor' ? 'governor' : 'us-senate',
      jurisdiction,
      district: 'tiger:state:33',
    };
  }
  const congress = /^representative in congress district ([12])$/u.exec(text);
  if (congress?.[1])
    return { type: 'us-house', jurisdiction, district: 'tiger:cd:330' + congress[1] };

  const council = /^executive councilor district ([1-5])$/u.exec(text);
  if (council?.[1]) {
    return {
      type: 'statewide-executive-other',
      jurisdiction,
      district: countyUnionDistrictKey('NH', 'executive-council-district-' + council[1]),
    };
  }

  const senate = /^state senator district ([1-9]\d?)$/u.exec(text);
  if (senate) {
    const geoid = toGeoid('upper', senate[1] ?? '');
    return geoid === null
      ? null
      : { type: 'state-senate', jurisdiction, district: 'tiger:sldu:' + geoid };
  }
  const house = /^state representative, ([a-z]+) county district ([1-9]\d?)$/u.exec(text);
  if (house?.[1] && house[2]) {
    const county = house[1];
    const label = county.charAt(0).toUpperCase() + county.slice(1) + ' ' + house[2];
    const id = toGeoid('lower', label);
    if (id === null) return null;
    return {
      type: 'state-house',
      jurisdiction,
      district: id.startsWith('sldl_union:') ? id : 'tiger:sldl:' + id,
    };
  }

  // Commissioners can share the same county-wide district. The title carries the seat number.
  const match = /^([a-z ]+), ([a-z]+ county)(?: district ([1-3]))?$/u.exec(text);
  if (!match || row.jurisdiction_text === null) return null;
  const [, office = '', county = '', number] = match;
  const type = COUNTY_OFFICES.get(office);
  if (!type || (type === 'county-commission') !== (number !== undefined)) return null;
  if (normaliseOfficeText(row.jurisdiction_text) !== county) return null;
  const units = ctx.jurisdictions.filter(
    (j) => j.kind === 'county' && normaliseOfficeText(j.name) === county,
  );
  const [unit] = units;
  if (!unit || units.length !== 1) return null;
  const suffix = number === undefined ? '' : ', district ' + number;
  return {
    type,
    jurisdiction: unit.key,
    title: county + ' ' + office.replace(/^county /u, '') + suffix,
  };
}

/** Only the U.S. Senate has two classes sharing the same type and geography. */
export function resolveOffice(
  row: AllowedFilingRow,
  ctx: ParseContext,
  kind: ElectionKind = row.status === 'on_ballot' ? 'general' : 'primary',
): string | null {
  if (ctx.state !== 'NH') return null;
  const target = targetOf(row, ctx);
  if (target === null) return null;
  const offices = ctx.offices.filter(
    (o) =>
      !o.placeholder &&
      o.officeTypeId === target.type &&
      o.jurisdictionKey === target.jurisdiction &&
      (target.district === undefined || o.districtKey === target.district) &&
      (target.title === undefined || normaliseOfficeText(o.title) === target.title),
  );
  const senate = target.type === 'us-senate';
  if (offices.length !== (senate ? 2 : 1)) return null;
  const slugs = new Set(offices.map((o) => o.slug));
  if (slugs.size !== offices.length) return null;
  const dated = ctx.elections.filter(
    (e) => slugs.has(e.officeSlug) && e.date === row.election_date,
  );
  // A party or election kind cannot identify a class omitted from the heading.
  if (senate && new Set(dated.map((e) => e.officeSlug)).size !== 1) return null;
  const contests = dated.filter(
    (e) =>
      e.kind === kind &&
      (kind === 'primary'
        ? e.party !== null && e.party === row.party
        : e.party === null || e.party === row.party),
  );
  const [contest] = contests;
  if (!contest || contests.length !== 1) return null;
  return ctx.offices.filter((o) => o.slug === contest.officeSlug).length === 1
    ? contest.officeSlug
    : null;
}
