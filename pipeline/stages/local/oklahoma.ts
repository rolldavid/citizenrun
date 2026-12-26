import { matchesSubDistrictKey } from '../../lib/district-keys.ts';
import { isRosterReadKept } from './roster-retention.ts';
import {
  okCardRole,
  okCounties,
  okCurrent,
  okOfficer,
  okQuote,
} from '../../sources/state-local-rosters/ok.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';

const sources = new Map(okCounties.map((s) => [s.key, s]));
const roles = new Map([
  ['County Clerk', { suffix: 'Clerk', template: 'county-clerk', type: 'county-clerk' }],
  ['Court Clerk', { suffix: 'Court Clerk', template: 'court-clerk', type: 'county-row-other' }],
  ['County Sheriff', { suffix: 'Sheriff', template: 'sheriff', type: 'sheriff' }],
  [
    'County Treasurer',
    { suffix: 'Treasurer', template: 'county-treasurer', type: 'county-treasurer' },
  ],
  ['County Assessor', { suffix: 'Assessor', template: 'county-assessor', type: 'county-assessor' }],
]);
export function oklahomaSeats(input: {
  readonly today: string;
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
}) {
  const result = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records) return result;
  const units = new Map<string, string | null>();
  for (const unit of input.units) {
    if (unit.state === 'OK' && unit.kind === 'county' && unit.census_active === true)
      units.set(unit.name, units.has(unit.name) ? null : unit.source_key);
  }
  const refs = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (!ref.template_key || ref.jurisdiction_kind !== 'county') continue;
    const id = ref.jurisdiction_key + '|' + ref.template_key;
    refs.set(id, refs.has(id) ? null : ref);
  }
  const unique = new Map<string, DirectoryHolder | null>();
  for (const r of input.rows) {
    const site = sources.get(r.directory);
    if (!site || !r.office_title) continue;
    const id = r.directory + '|' + okCardRole(site, r.office_title);
    unique.set(id, unique.has(id) ? null : r);
  }
  for (const row of unique.values()) {
    if (!row?.name || !row.office_title) continue;
    const source = sources.get(row.directory);
    if (!source) continue;
    const title = okCardRole(source, row.office_title);
    const okPartyLetter =
      row.roster_party === 'republican'
        ? 'R'
        : row.roster_party === 'democratic'
          ? 'D'
          : row.roster_party === 'independent'
            ? 'I'
            : row.roster_party === 'libertarian'
              ? 'L'
              : null;
    const validQuote =
      row.quote === okQuote(row.unit_name, row.office_title, row.name, okPartyLetter) ||
      (okPartyLetter === null && row.quote === okQuote(row.unit_name, row.office_title, row.name));
    if (
      row.unit_kind !== 'county' ||
      row.unit_name !== source.county ||
      row.source_url !== source.url ||
      !validQuote ||
      row.term_start !== null ||
      row.term_end !== null ||
      row.saved_at !== undefined ||
      row.as_of !== undefined ||
      !okCurrent(title, input.today) ||
      !okCurrent(title, row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const h = okOfficer(row.name);
    if (
      !h ||
      h.first !== row.first ||
      h.last !== row.last ||
      h.middle !== row.middle ||
      h.suffix !== row.suffix
    )
      continue;
    const unit = units.get(source.county);
    const district = /^Commissioner District ([123])$/u.exec(title)?.[1];
    const role = district
      ? {
          suffix: 'Commissioner, District ' + district,
          template: 'county-commissioner-district-' + district,
          type: 'county-commission',
        }
      : roles.get(title);
    if (!unit || !role || row.seat !== (district ? 'District ' + district : null)) continue;
    const ref = refs.get(unit + '|' + role.template);
    // The numbered commission office is exact even without published geometry.
    // Never treat its fallback as a county-wide office or build a new boundary.
    const boundaryMatches = (key: string | undefined): boolean =>
      key !== undefined &&
      (district
        ? matchesSubDistrictKey(key, unit, 'district-' + district, source.fips)
        : key === 'tiger:county:' + source.fips);
    if (
      !ref ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== role.type ||
      ref.county_geoid !== source.fips ||
      !boundaryMatches(ref.district_key) ||
      ref.seats !== 1
    )
      continue;
    const office = input.records.get(ref.slug);
    if (
      office &&
      !office.placeholder &&
      office.title === source.county + ' ' + role.suffix &&
      office.district_key === ref.district_key
    )
      result.set(row, { unit, slug: ref.slug });
  }
  return result;
}
