// Places Kansas Conservation District supervisors from the contact-free
// owner-save projection onto verified active special-district supervisor offices
// (K.S.A. 2-1907: five at-large supervisors serving three-year terms).
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  currentKsConservation,
  ksConservation,
  KsConservationLineSchema,
  resolveKsConservationTermEnd,
} from '../../sources/state-local-rosters/ks-conservation.ts';
import type {
  KsConservationNotice,
  KsConservationReport,
} from '../../sources/state-local-rosters/ks-conservation.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

function normalizeDistrictKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bcounty\s+conservation\s+district$/u, 'conservation district')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function ksConservationSeats(input: {
  readonly report: KsConservationReport;
  readonly units: readonly Pick<
    BJurisdiction,
    'source_key' | 'kind' | 'state' | 'name' | 'census_active'
  >[];
  readonly refs: readonly OfficeRefRow[];
  readonly records: ReadonlyMap<
    string,
    Pick<
      BOffice,
      | 'title'
      | 'partisan'
      | 'seats'
      | 'body_size'
      | 'term_years'
      | 'placeholder'
      | 'district_key'
      | 'jurisdiction_key'
      | 'office_type_id'
    >
  >;
  readonly duplicates: ReadonlySet<string>;
  readonly today: string;
  readonly now: Date;
  readonly notices?: readonly KsConservationNotice[];
}): RosterHolding[] {
  const { report } = input;
  if (!currentKsConservation(report.captured_at, input.today, input.now)) return [];

  const activeUnits = input.units.filter(
    (u) => u.state === 'KS' && u.kind === 'special_district' && u.census_active === true,
  );
  const unitByExact = new Map<string, (typeof activeUnits)[number] | null>();
  const unitByShort = new Map<string, (typeof activeUnits)[number] | null>();
  for (const unit of activeUnits) {
    const exact = unit.name.toLowerCase();
    unitByExact.set(exact, unitByExact.has(exact) ? null : unit);
    const short = normalizeDistrictKey(unit.name);
    unitByShort.set(short, unitByShort.has(short) ? null : unit);
  }

  const refByUnit = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (
      ref.office_type_id !== 'soil-water-conservation-board' ||
      ref.template_key !== 'conservation-district-supervisors'
    ) {
      continue;
    }
    refByUnit.set(ref.jurisdiction_key, refByUnit.has(ref.jurisdiction_key) ? null : ref);
  }

  const byDistrict = new Map<string, { full: string; role: string }[]>();
  for (const line of report.rows) {
    const parsed = KsConservationLineSchema.safeParse(line);
    if (!parsed.success) return [];
    const [district, full, role] = parsed.data;
    const list = byDistrict.get(district) ?? [];
    list.push({ full, role });
    byDistrict.set(district, list);
  }

  const out: RosterHolding[] = [];
  for (const [districtName, members] of byDistrict) {
    if (members.length === 0 || members.length > 5) continue;
    const unit =
      unitByExact.get(districtName.toLowerCase()) ??
      unitByShort.get(normalizeDistrictKey(districtName)) ??
      null;
    if (!unit) continue;

    const ref = refByUnit.get(unit.source_key);
    if (
      !ref ||
      input.duplicates.has(ref.slug) ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== 'special_district' ||
      ref.seats !== 5 ||
      ref.body_size !== 5 ||
      ref.template_seats !== 5 ||
      ref.term_years !== 3 ||
      ref.schedule !== 'ks_district_conservation_meeting' ||
      ref.track_set !== 'ks_district_meeting' ||
      ref.partisan === true ||
      ref.party !== null
    ) {
      continue;
    }

    const record = input.records.get(ref.slug);
    if (
      !record ||
      record.placeholder ||
      record.title !== `${unit.name} Supervisor` ||
      record.office_type_id !== 'soil-water-conservation-board' ||
      record.jurisdiction_key !== unit.source_key ||
      record.seats !== 5 ||
      record.body_size !== 5 ||
      record.term_years !== 3 ||
      record.partisan !== ref.partisan ||
      record.district_key !== ref.district_key
    ) {
      continue;
    }

    const seenNames = new Set<string>();
    const group: RosterHolding[] = [];
    let valid = true;
    for (const { full, role } of members) {
      const holder = holderName(full);
      const key = holder ? nameKey(holder.first, holder.last) : null;
      if (!holder || !key || holder.full !== full || seenNames.has(key)) {
        valid = false;
        break;
      }
      seenNames.add(key);
      const resolvedTerm =
        input.notices && input.notices.length > 0
          ? resolveKsConservationTermEnd({
              district: districtName,
              supervisorName: full,
              reportCapturedAt: report.captured_at,
              notices: input.notices,
            })
          : null;
      group.push({
        kind: 'directory',
        officeKey: ref.slug,
        name: full,
        first: holder.first,
        last: holder.last,
        middle: holder.middle,
        suffix: holder.suffix,
        seatLabel: null,
        since: null,
        termEnd: resolvedTerm?.termEnd ?? null,
        sinceProof: null,
        termEndProof: resolvedTerm
          ? {
              source_url: resolvedTerm.notice.sourceUrl,
              confidence: 'medium',
              checked_at: `${resolvedTerm.notice.paperDate}T00:00:00.000Z`,
              quote: resolvedTerm.notice.quote,
              rule_citation: ksConservation.statute,
            }
          : null,
        website: null,
        proof: {
          source_url: ksConservation.url,
          confidence: 'medium',
          checked_at: report.captured_at,
          quote: [districtName, 'Board Of Supervisors', full, role].join(' … '),
          rule_citation: ksConservation.statute,
        },
      });
    }
    if (valid && group.length === members.length) {
      out.push(...group);
    }
  }
  return out;
}
