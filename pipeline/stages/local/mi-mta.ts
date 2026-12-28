import { weeklyRotation } from '../../sources/state-local-rosters/weekly.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import {
  isMta,
  mtaDays,
  mtaDay,
  mtaGroup,
  mtaProfile,
  mtaPrimary,
  mtaRoles,
  mtaFact,
  type MtaRole,
  type MtaTarget,
} from '../../sources/state-local-rosters/mi-mta.ts';
import { officerReference } from '../../sources/state-local-rosters/officer-sites.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

// Michigan township boards elected in November 2024 serve through 2028-11-19 (MCL 168.362).
export const MTA_TERM_END = '2028-11-20';

export function mtaRotation(
  today: string,
  outcomes: Readonly<Record<string, string>> = {},
  attempted: Readonly<Record<string, string>> = {},
  fallback?: string,
) {
  return weeklyRotation(mtaDays, mtaDay(today), today, outcomes, attempted, fallback);
}
export function retainMta(today: string, row: Pick<DirectoryHolder, 'read_on' | 'directory'>) {
  return (
    today >= '2026-12-20' &&
    today < MTA_TERM_END &&
    mtaDay(row.read_on) !== undefined &&
    isMta(row.directory) &&
    row.read_on <= today
  );
}
type Office = Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>;
type Input = {
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<string, Office>;
};
type Target = MtaTarget & { unit: string; offices: Map<string, OfficeRefRow> };

// Cross-check the county via its own Census geography. Require one active
// Michigan township per five-digit suffix, never a statewide name lookup.
export function mtaTargets(input: Input) {
  const units = new Map(
    input.units.filter((u) => u.state === 'MI' && u.census_active).map((u) => [u.source_key, u]),
  );
  const counties = new Map<string, BJurisdiction | null>();
  const byUnit = new Map<string, OfficeRefRow[]>();
  const ids = new Map<string, Set<string>>();
  for (const ref of input.refs ?? []) {
    const unit = units.get(ref.jurisdiction_key);
    if (!unit || ref.origin !== 's04-expand' || !ref.county_geoid) continue;
    const fips = ref.county_geoid;
    if (
      unit.kind === 'county' &&
      ref.jurisdiction_kind === 'county' &&
      ref.district_key === 'tiger:county:' + fips &&
      unit.name.endsWith(' County')
    ) {
      const old = counties.get(fips);
      counties.set(fips, old === undefined || old === unit ? unit : null);
    }
    if (
      unit.kind !== 'township' ||
      ref.jurisdiction_kind !== 'township' ||
      !/^tiger:cousub:26\d{8}$/.test(ref.district_key)
    )
      continue;
    const group = byUnit.get(unit.source_key) ?? [];
    group.push(ref);
    byUnit.set(unit.source_key, group);
    const code = ref.district_key.slice(-5);
    const set = ids.get(code) ?? new Set<string>();
    set.add(unit.source_key);
    ids.set(code, set);
  }
  const targets: Target[] = [];
  for (const [unit, refs] of byUnit) {
    const site = units.get(unit),
      district = refs[0]?.district_key;
    if (
      !site ||
      !district ||
      !site.name.endsWith(' township') ||
      refs.some((r) => r.district_key !== district)
    )
      continue;
    const code = district.slice(-5),
      county = counties.get(district.slice(-10, -5));
    if (!county || ids.get(code)?.size !== 1) continue;
    const offices = new Map<string, OfficeRefRow>();
    const trustees = refs.filter((r) => r.template_key?.endsWith('-trustees'));
    const seats = trustees[0]?.seats;
    for (const role of mtaRoles) {
      if (
        role === 'Trustee' &&
        (trustees.length !== 1 ||
          (seats !== 2 && seats !== 4) ||
          trustees[0]?.body_size !== seats + 3)
      )
        continue;
      const ref: OfficeRefRow | null = officerReference(
        { state: 'MI', kind: 'township', district, unit, seats: seats ?? 2 },
        role,
        refs,
      );
      if (!ref) continue;
      const record: Office | undefined = input.records?.get(ref.slug);
      if (
        !record ||
        record.placeholder ||
        record.district_key !== district ||
        record.title !== site.name + ' ' + role
      )
        continue;
      offices.set(role, ref);
    }
    if (['Supervisor', 'Treasurer', 'Clerk'].every((r) => offices.has(r)))
      targets.push({ unit, fips: code, town: site.name, county: county.name, offices });
  }
  return targets.sort((a, b) => a.fips.localeCompare(b.fips));
}

type Position = { unit: string; slug: string };
export function mtaSeats(
  input: Input & { rows: readonly DirectoryHolder[]; today: string },
  direct: ReadonlyMap<DirectoryHolder, Position> | null,
) {
  const placed = new Map<DirectoryHolder, Position>();
  const existing = new Set(Array.from(direct?.values() ?? [], (r) => r.slug));
  const groups = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows)
    if (isMta(row.directory)) {
      const group = groups.get(row.source_url) ?? [];
      group.push(row);
      groups.set(row.source_url, group);
    }
  for (const target of mtaTargets(input)) {
    const rows = groups.get(mtaProfile(target.fips));
    if (!rows || rows.length > 7 || new Set(rows.map((r) => r.read_on)).size !== 1) continue;
    const names = new Set<string>(),
      byRole = new Map<MtaRole, DirectoryHolder[]>();
    for (const r of rows) {
      const role = r.office_title && mtaPrimary(r.office_title);
      const [heading = '', name = '', title = ''] = r.quote.split(' … ');
      const proof = mtaFact(target, heading, name, title);
      const key = nameKey(r.first, r.last);
      if (
        !key ||
        names.has(key) ||
        !role ||
        r.office_title !== title ||
        !proof ||
        proof.quote !== r.quote ||
        r.name !== proof.holder.full ||
        r.first !== proof.holder.first ||
        r.middle !== proof.holder.middle ||
        r.last !== proof.holder.last ||
        r.suffix !== proof.holder.suffix ||
        r.unit_name !== target.town ||
        r.unit_kind !== 'township' ||
        r.directory !== mtaGroup(target.fips) ||
        !retainMta(input.today, r) ||
        r.role !== null ||
        r.seat !== null ||
        r.term_start !== null ||
        r.term_end !== null ||
        r.saved_at ||
        r.as_of ||
        r.roster_party ||
        r.council_term
      )
        break;
      names.add(key);
      const group = byRole.get(role) ?? [];
      group.push(r);
      byRole.set(role, group);
    }
    if (
      names.size !== rows.length ||
      mtaRoles.slice(0, 3).some((role) => (byRole.get(role)?.length ?? 0) > 1)
    )
      continue;
    for (const [role, group] of byRole) {
      const ref = target.offices.get(role);
      // The municipality's verified current register takes precedence over
      // this association. A second roster must not displace a known officer.
      // Fewer trustees than seats is a vacancy; more is another board.
      if (!ref || existing.has(ref.slug) || group.length > ref.seats) continue;
      for (const row of group) placed.set(row, { unit: target.unit, slug: ref.slug });
    }
  }
  return placed;
}
