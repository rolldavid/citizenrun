import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import {
  siteByKey,
  currentSite,
  currentOfficerRowTerm,
  officerReference,
} from '../../sources/state-local-rosters/officer-sites.ts';
import { officerCard } from '../../sources/state-local-rosters/site-officers.ts';
import { officialUnit, unitHosts } from '../../sources/state-local-rosters/official-site.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const pages = new Set<string>([...siteByKey.values()].map((s) => s.url));
// Two paths on the same official site are not independent reports.
export function sameOfficerSite(a: string | null, b: string) {
  if (!a || (!pages.has(a) && !pages.has(b))) return false;
  const host = (u: string) => URL.parse(u)?.hostname.replace(/^www\./u, '');
  return host(a) === host(b);
}

function groupBy<T>(rows: readonly T[], key: (row: T) => string) {
  const byKey = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = byKey.get(k) ?? [];
    group.push(row);
    byKey.set(k, group);
  }
  return byKey;
}
export function directOfficerSeats(input: {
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
  const hosts = unitHosts(input.units);
  const byUnit = groupBy(input.refs, (r) => r.jurisdiction_key);
  for (const [key, rows] of groupBy(input.rows, (r) => r.directory)) {
    const s = siteByKey.get(key);
    if (!s) continue;
    const day = rows[0]?.read_on;
    if (
      !day ||
      day < s.checked ||
      day > input.today ||
      !currentSite(s, day) ||
      !currentSite(s, input.today) ||
      !isRosterReadKept(day, input.today) ||
      !officialUnit(s, hosts)
    )
      continue;
    const keys = new Set<string>();
    const groups = new Map<string, DirectoryHolder[]>();
    for (const r of rows) {
      const card = officerCard(r.quote, s),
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
        r.term_end !== card.termEnd ||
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
    const njDatedOnly =
      s.state === 'NJ' &&
      rows.length > 0 &&
      rows.every((r) => r.term_end !== null) &&
      (groups.get('Mayor')?.length ?? 0) <= 1;
    if (
      keys.size !== rows.length ||
      (!njDatedOnly &&
        (s.state === 'MI' ? ['Clerk', 'Supervisor', 'Treasurer'] : ['Mayor']).some(
          (role) => groups.get(role)?.length !== 1,
        ))
    )
      continue;
    const refs = byUnit.get(s.unit) ?? [];
    for (const [role, group] of groups) {
      const ref = officerReference(s, role, refs);
      if (!ref) continue;
      const allDated = group.every((r) => r.term_end !== null);
      const seatCountValid =
        s.state === 'NJ' && allDated
          ? group.length >= 1 && group.length <= ref.seats
          : group.length === ref.seats;
      if (!seatCountValid) continue;
      const office = input.records.get(ref.slug);
      if (
        !office ||
        office.placeholder ||
        office.title !== s.name + ' ' + role ||
        office.district_key !== s.district
      )
        continue;
      const hasExpired = group.some((row) => !currentOfficerRowTerm(row.term_end, input.today));
      for (const row of group) {
        if (!currentOfficerRowTerm(row.term_end, input.today)) continue;
        if (hasExpired && row.term_end === null) continue;
        out.set(row, { unit: s.unit, slug: ref.slug });
      }
    }
  }
  return out;
}
