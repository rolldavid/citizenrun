import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { allSites, type OfficerSite, type ReviewedSite } from '../../lib/data-files-officers.ts';
export type { OfficerSite } from '../../lib/data-files-officers.ts';
const states = new Map<string, ReviewedSite[]>();
export const siteByKey = new Map(allSites.map((s) => [s.key, s]));
for (const site of allSites) {
  const group = states.get(site.state) ?? [];
  group.push(site);
  states.set(site.state, group);
}
export const sitesFor = (state: string): readonly ReviewedSite[] => states.get(state) ?? [];
export const isSiteKey = (key: string) => /^(?:mi-township|nj-borough)-/u.test(key);

// The NJ borough offices turn over on January 1 (N.J.S.A. 40A:9-156).
// MI township offices have a four-year cycle, December 1 after the election
// (MCL 168.358 and 168.362). Hold the transition day itself for the noon handoff.
export function currentSite(site: OfficerSite, day: string) {
  if (day < site.leadDate || (site.holdFrom && day >= site.holdFrom)) return false;
  const year = Number(day.slice(0, 4));
  if (site.state === 'NJ') return site.leadDate > String(year) + '-01-01';
  const cycle = year - (year % 4);
  if (day === String(cycle) + '-12-01') return false;
  const latest = day > String(cycle) + '-12-01' ? cycle : cycle - 4;
  return site.leadDate > String(latest) + '-12-01';
}

// Stable once-a-week host rotation within each state.
export function siteDay(state: string, day: string) {
  const group = Math.floor(Date.parse(day) / 86400000) % 7;
  return new Set(
    sitesFor(state)
      .filter((s, i) => i % 7 === group && currentSite(s, day))
      .map((s) => s.key),
  );
}

export type SiteReference = Pick<
  OfficeRefRow,
  | 'template_key'
  | 'jurisdiction_kind'
  | 'jurisdiction_key'
  | 'office_type_id'
  | 'district_key'
  | 'county_geoid'
  | 'origin'
  | 'seats'
>;
export function officerReference<T extends SiteReference>(
  s: Pick<OfficerSite, 'state' | 'seats' | 'kind' | 'district' | 'unit'>,
  role: string,
  refs: readonly T[],
) {
  const nj = s.state === 'NJ',
    trustees = role === 'Trustee',
    seats = trustees || role === 'Council' ? s.seats : 1;
  const type = nj
    ? role === 'Mayor'
      ? 'mayor'
      : 'city-council'
    : trustees || role === 'Supervisor'
      ? 'township-board'
      : 'township-officer';
  const template = nj
    ? 'borough-' + role.toLowerCase()
    : trustees
      ? seats === 4
        ? 'mi-muni-charter-township-trustees'
        : 'mi-muni-township-trustees'
      : 'mi-muni-township-' + role.toLowerCase();
  const list = refs.filter((r) => r.template_key === template && r.jurisdiction_key === s.unit);
  const ref = list[0];
  if (
    !ref ||
    list.length !== 1 ||
    ref.origin !== 's04-expand' ||
    ref.jurisdiction_kind !== s.kind ||
    ref.district_key !== s.district ||
    (!nj && ref.county_geoid !== s.district.slice(-10, -5)) ||
    ref.office_type_id !== type ||
    ref.seats !== seats
  )
    return null;

  return ref;
}
