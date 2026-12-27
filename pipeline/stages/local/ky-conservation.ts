import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { resolveDirectoryCheckOnDay } from './roster-retention.ts';
import {
  conservationBooks,
  conservationCohortSeats,
  conservationDay,
  conservationMember,
  isActiveConservationTerm,
} from '../../sources/state-local-rosters/ky-conservation.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

// A unique active district in the same county is required independently
// of the printed name. Never place a split district or a taxing authority.
export function conservationSeats(input: {
  read: RosterRead<StoredDirectories>;
  today: string;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, today } = input;
  if (
    read.state !== 'KY' ||
    read.source !== 'directories' ||
    !conservationDay(today) ||
    read.read_at.slice(0, 10) > today
  )
    return [];
  const { payload } = read,
    out: RosterHolding[] = [];
  const offices = input.refs.filter((r) => r.office_type_id === 'soil-water-conservation-board');
  for (const book of conservationBooks) {
    const { directory, url } = book;
    const check = resolveDirectoryCheckOnDay(read, directory, today);
    if (check === null || !conservationDay(check.day)) continue;
    const { at, day } = check;
    const districtRows = payload.rows.filter(
      (r) =>
        r.directory === directory &&
        (r.source_url === url || r.unit_name === book.label + ' Conservation District'),
    );
    if (
      !districtRows.length ||
      districtRows.length > 7 ||
      districtRows.some((r) => !r.term_end || !isActiveConservationTerm(r.term_end, day))
    )
      continue;
    const rows = districtRows.filter(
      (r) => r.term_end && isActiveConservationTerm(r.term_end, today),
    );
    if (!rows.length) continue;
    const cohortCounts = new Map<string, number>();
    for (const row of rows) {
      if (!row.term_end) continue;
      cohortCounts.set(row.term_end, (cohortCounts.get(row.term_end) ?? 0) + 1);
    }
    if (
      [...cohortCounts.entries()].some(
        ([termEnd, count]) => count !== conservationCohortSeats(termEnd),
      )
    )
      continue;
    const candidates = offices.filter((r) => r.county_geoid === book.fips);
    const [r] = candidates;
    if (
      !r ||
      candidates.length !== 1 ||
      input.blocked.has(r.slug) ||
      r.template_key !== 'conservation-district-supervisors' ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_kind !== 'special_district' ||
      r.district_key !== 'county_approx:' + r.jurisdiction_key ||
      r.seats !== 7 ||
      r.body_size !== 7 ||
      r.template_seats !== 7 ||
      r.term_years !== 4 ||
      r.stagger_group !== null ||
      r.stagger.length !== 2 ||
      !r.stagger.some(
        (s) => s.group === 'A' && s.every === 4 && s.seats === 4 && s.first === 2024,
      ) ||
      !r.stagger.some(
        (s) => s.group === 'B' && s.every === 4 && s.seats === 3 && s.first === 2022,
      ) ||
      r.schedule !== 'ky_district_swcd' ||
      r.track_set !== 'ky_district_swcd' ||
      r.partisan === true ||
      r.party !== null
    )
      continue;
    const names = [
      book.label + ' Conservation District',
      book.label + ' Soil Conservation District',
    ].map((n) => n.toLowerCase());
    const matches = input.units.filter(
      (u) =>
        u.kind === 'special_district' && u.state === 'KY' && names.includes(u.name.toLowerCase()),
    );
    const [u] = matches,
      o = input.records.get(r.slug);
    if (
      !u?.census_active ||
      matches.length !== 1 ||
      u.source_key !== r.jurisdiction_key ||
      !o ||
      o.placeholder ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.title !== u.name + ' Board of Supervisors' ||
      o.office_type_id !== r.office_type_id ||
      o.jurisdiction_key !== u.source_key ||
      o.seats !== 7 ||
      o.body_size !== 7 ||
      o.term_years !== 4 ||
      o.partisan !== r.partisan ||
      o.district_key !== r.district_key
    )
      continue;
    const group: RosterHolding[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      const fact = conservationMember(book, row.name ?? '', day, row.term_end ?? '');
      const p = fact?.holder,
        key = nameKey(row.first, row.last);
      if (
        !fact ||
        !p ||
        !key ||
        seen.has(key) ||
        row.source_url !== url ||
        row.unit_name !== fact.unit.name ||
        row.unit_kind !== fact.unit.kind ||
        row.office_title !== fact.officeTitle ||
        row.quote !== fact.quote ||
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
        row.role ||
        row.seat ||
        row.council_term ||
        row.body_name ||
        row.body_size ||
        row.unit_site ||
        row.body_page ||
        row.meeting_schedule
      )
        break;
      seen.add(key);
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
        termEnd: null,
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: { source_url: url, quote: fact.quote, confidence: 'medium', checked_at: at },
      });
    }
    if (group.length === rows.length) {
      out.push(...(check.carried ? group.map((h) => ({ ...h, carried: true as const })) : group));
    }
  }
  return out;
}
