import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { resolveDirectoryCheckOnDay } from './roster-retention.ts';
import {
  SC_DNR,
  isActiveScDnrTermEnd,
  isScDnrTwoSeatCohort,
  scDistricts,
  scDnrFact,
  scDnrPeriod,
} from '../../sources/state-local-rosters/sc-conservation.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

// The register and Census use different district labels. Require the same
// county name and FIPS independently, and the elected three-seat template.
export function scDnrSeats(input: {
  read: RosterRead<StoredDirectories>;
  today: string;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, today } = input;
  const { key } = SC_DNR,
    { payload } = read;
  const check = resolveDirectoryCheckOnDay(read, key, today);
  if (
    read.state !== 'SC' ||
    read.source !== 'directories' ||
    check === null ||
    !scDnrPeriod(today) ||
    !scDnrPeriod(check.day)
  )
    return [];
  const { at, day } = check;
  const out: RosterHolding[] = [],
    rows = payload.rows.filter((row) => row.directory === key);
  const identities = new Map<string, number>();
  for (const row of rows) {
    const id = nameKey(row.first, row.last);
    if (id) identities.set(id, 1 + (identities.get(id) ?? 0));
  }
  const offices = input.refs.filter((r) => r.office_type_id === 'soil-water-conservation-board');
  for (const d of scDistricts) {
    const allMembers = rows.filter(
      (row) => row.source_url === d.url || row.unit_name === d.heading,
    );
    if (
      !allMembers.length ||
      allMembers.length > 3 ||
      allMembers.some((m) => !m.term_end || !isActiveScDnrTermEnd(m.term_end, day))
    )
      continue;
    const members = allMembers.filter(
      (m) => m.term_end !== null && isActiveScDnrTermEnd(m.term_end, today),
    );
    if (
      !members.length ||
      members.length > 3 ||
      members.filter((m) => m.term_end !== null && isScDnrTwoSeatCohort(m.term_end)).length > 2 ||
      members.filter((m) => m.term_end !== null && !isScDnrTwoSeatCohort(m.term_end)).length > 1
    )
      continue;
    const candidates = offices.filter((r) => r.county_geoid === d.fips);
    const [r] = candidates;
    if (
      !r ||
      candidates.length !== 1 ||
      input.blocked.has(r.slug) ||
      r.template_key !== 'soil-water-conservation-district-commissioners' ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_kind !== 'special_district' ||
      r.district_key !== 'county_approx:' + r.jurisdiction_key ||
      r.seats !== 3 ||
      r.body_size !== 3 ||
      r.template_seats !== 3 ||
      r.term_years !== 4 ||
      r.stagger_group !== null ||
      r.stagger.length !== 2 ||
      !r.stagger.some(
        (s) => s.group === 'A' && s.every === 4 && s.seats === 2 && s.first === 1994,
      ) ||
      !r.stagger.some(
        (s) => s.group === 'B' && s.every === 4 && s.seats === 1 && s.first === 1992,
      ) ||
      r.schedule !== 'sc_district_swcd' ||
      r.track_set !== 'sc_district_nonpartisan' ||
      r.partisan !== false ||
      r.party !== null
    )
      continue;
    const norm = (s: string) =>
      s.toLowerCase().replace(/&/gu, ' and ').replace(/\s+/gu, ' ').trim();
    const suffixes = [
      ' Conservation District',
      ' Soil Conservation District',
      ' Soil and Conservation District',
      ' Soil and Water Conservation District',
    ];
    const labels = [d.county, d.area].flatMap((prefix) => suffixes.map((x) => norm(prefix + x)));
    const units = input.units.filter(
      (u) => u.state === 'SC' && u.kind === 'special_district' && labels.includes(norm(u.name)),
    );
    const [u] = units,
      o = input.records.get(r.slug);
    if (
      !u?.census_active ||
      units.length !== 1 ||
      u.source_key !== r.jurisdiction_key ||
      (u.parent_key && u.parent_key !== 'tiger:county:' + d.fips) ||
      !o ||
      o.placeholder ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.title !== u.name + ' Commissioners' ||
      o.office_type_id !== r.office_type_id ||
      o.jurisdiction_key !== u.source_key ||
      o.seats !== 3 ||
      o.body_size !== 3 ||
      o.term_years !== 4 ||
      o.partisan !== false ||
      o.district_key !== r.district_key
    )
      continue;
    const group: RosterHolding[] = [];
    for (const row of members) {
      const fact = scDnrFact(d, day, row.quote),
        p = fact?.holder;
      const id = nameKey(row.first, row.last);
      if (
        !fact ||
        !p ||
        !id ||
        identities.get(id) !== 1 ||
        row.source_url !== d.url ||
        row.unit_name !== d.heading ||
        row.unit_kind !== 'special_district' ||
        row.office_title !== fact.officeTitle ||
        row.role !== fact.role ||
        row.name !== p.full ||
        row.first !== p.first ||
        row.last !== p.last ||
        row.middle !== p.middle ||
        row.suffix !== p.suffix ||
        row.read_on !== day ||
        !fact.termEnd ||
        row.term_end !== fact.termEnd ||
        row.roster_party ||
        row.term_start ||
        row.term_years ||
        row.as_of ||
        row.saved_at ||
        row.seat ||
        row.council_term ||
        row.body_name ||
        row.body_size ||
        row.unit_site ||
        row.body_page ||
        row.meeting_schedule
      )
        break;
      const proof = {
        source_url: d.url,
        quote: fact.quote,
        confidence: 'medium' as const,
        checked_at: at,
      };
      group.push({
        kind: 'directory',
        officeKey: r.slug,
        name: p.full,
        first: p.first,
        last: p.last,
        middle: p.middle,
        suffix: p.suffix,
        seatLabel: null,
        since: null,
        termEnd: fact.termEnd,
        website: null,
        sinceProof: null,
        termEndProof: proof,
        proof,
      });
    }
    if (group.length === members.length) {
      out.push(...(check.carried ? group.map((h) => ({ ...h, carried: true as const })) : group));
    }
  }
  return out;
}
