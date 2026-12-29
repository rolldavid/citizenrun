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

/**
 * Compares an individual officer row's reported term end against `day`.
 * Returns true when the row carries no printed term end or its term ends on or after `day`.
 */
export function currentOfficerRowTerm(termEnd: string | null, day: string): boolean {
  if (termEnd === null) return true;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(termEnd)) return termEnd >= day;
  const ym = /^(\d{4})-(\d{2})$/u.exec(termEnd);
  if (ym !== null) {
    const year = Number(ym[1]);
    const month = Number(ym[2]);
    if (month >= 1 && month <= 12) {
      const lastDay = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
      return lastDay >= day;
    }
    return false;
  }
  if (/^\d{4}$/u.test(termEnd)) return `${termEnd}-12-31` >= day;
  return false;
}

// NJ borough officers serve staggered multi-year terms (four-year mayor, three-year council,
// N.J.S.A. 40A:60-2 and 40A:60-3), so individual row terms are checked against `day` instead of
// stopping the whole site on January 1. MI township offices turn over together on a four-year
// cycle: November 20 for officers elected in or before 2024 and December 1 for officers elected
// after December 31, 2024 (MCL 168.358 and 168.362); hold that handoff day.
function miTownshipHandoff(cycle: number): string {
  return `${String(cycle)}-${cycle <= 2024 ? '11-20' : '12-01'}`;
}

export function currentSite(site: OfficerSite, day: string) {
  if (day < site.leadDate || (site.holdFrom && day >= site.holdFrom)) return false;
  if (site.state === 'NJ') return true;
  const year = Number(day.slice(0, 4));
  const cycle = year - (year % 4);
  const handoff = miTownshipHandoff(cycle);
  if (day === handoff) return false;
  const latest = day > handoff ? cycle : cycle - 4;
  return site.leadDate > miTownshipHandoff(latest);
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
  const templates = nj
    ? ['borough-' + role.toLowerCase()]
    : trustees
      ? seats === 4
        ? ['mi-muni-charter-township-trustees', 'mi-muni-large-township-trustees']
        : ['mi-muni-township-trustees', 'mi-muni-large-township-trustees']
      : ['mi-muni-township-' + role.toLowerCase()];
  const list = refs.filter(
    (r) =>
      r.template_key !== null &&
      templates.includes(r.template_key) &&
      r.jurisdiction_key === s.unit,
  );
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
