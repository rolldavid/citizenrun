import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { miSites } from '../../sources/state-local-rosters/mi-sites.ts';
import { miCard } from '../../sources/state-local-rosters/mi-townships.ts';
import { officialUnit } from '../../sources/state-local-rosters/official-site.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const pages = new Set<string>(miSites.map((s) => s.url));
// Two paths on the same township site are not independent reports.
export function sameTownshipSite(a: string | null, b: string) {
  if (!a || (!pages.has(a) && !pages.has(b))) return false;
  const host = (u: string) => URL.parse(u)?.hostname.replace(/^www\./u, '');
  return host(a) === host(b);
}

export function miTownshipSeats(input: {
  readonly refs?: readonly OfficeRefRow[];
  readonly units: readonly BJurisdiction[];
  readonly rows: readonly DirectoryHolder[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const out = new Map<DirectoryHolder, { unit: string; slug: string }>();
  if (!input.refs || !input.records) return out;
  for (const s of miSites) {
    const rows = input.rows.filter((r) => r.directory === s.key);
    const day = rows[0]?.read_on;
    if (
      !day ||
      day > input.today ||
      !(Date.parse(input.today) - Date.parse(day) <= 7 * 86400000) ||
      !officialUnit(s, input.units)
    )
      continue;
    const keys = new Set<string>();
    const groups = new Map<string, DirectoryHolder[]>();
    for (const r of rows) {
      const card = miCard(r.quote),
        k = nameKey(r.first, r.last);
      if (
        !k ||
        keys.has(k) ||
        !card ||
        r.name !== card.holder.full ||
        r.office_title !== card.role ||
        r.first !== card.holder.first ||
        r.middle !== card.holder.middle ||
        r.last !== card.holder.last ||
        r.suffix !== card.holder.suffix ||
        r.unit_kind !== s.kind ||
        r.unit_name !== s.name ||
        r.source_url !== s.url ||
        r.read_on !== day ||
        r.term_start !== null ||
        r.term_end !== null ||
        r.seat !== null ||
        r.role !== null ||
        r.as_of !== undefined ||
        r.saved_at !== undefined
      )
        break;
      keys.add(k);
      const group = groups.get(card.role) ?? [];
      group.push(r);
      groups.set(card.role, group);
    }
    if (
      keys.size !== rows.length ||
      ['Clerk', 'Supervisor', 'Treasurer'].some((role) => groups.get(role)?.length !== 1)
    )
      continue;
    const refs = input.refs.filter((r) => r.jurisdiction_key === s.unit);
    for (const [role, group] of groups) {
      const trustees = role === 'Trustee',
        seats = trustees ? s.trustees : 1;
      const template = trustees
        ? seats === 4
          ? 'mi-muni-charter-township-trustees'
          : 'mi-muni-township-trustees'
        : 'mi-muni-township-' + role.toLowerCase();
      const list = refs.filter((r) => r.template_key === template);
      const ref = list[0];
      if (
        !ref ||
        list.length !== 1 ||
        ref.origin !== 's04-expand' ||
        ref.jurisdiction_kind !== 'township' ||
        ref.district_key !== s.district ||
        ref.county_geoid !== s.district.slice(-10, -5) ||
        ref.office_type_id !==
          (trustees || role === 'Supervisor' ? 'township-board' : 'township-officer') ||
        ref.seats !== seats ||
        group.length !== seats
      )
        continue;
      const office = input.records.get(ref.slug);
      if (
        !office ||
        office.placeholder ||
        office.title !== s.name + ' ' + role ||
        office.district_key !== s.district
      )
        continue;
      for (const row of group) out.set(row, { unit: s.unit, slug: ref.slug });
    }
  }
  return out;
}
