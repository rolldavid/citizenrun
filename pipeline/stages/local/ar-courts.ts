import { nameKey, type BOffice } from '@citizenrun/shared';
import { evaluateLocalTermHold, resolveDirectoryCheck } from './roster-retention.ts';
import { arCounties } from '../../sources/state-local-rosters/ar.ts';
import {
  AR_CIRCUITS,
  circuitHoldPeriod,
  circuitJudge,
  circuitPeriod,
} from '../../sources/state-local-rosters/ar-courts.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Area = { id: string; name: string; counties: readonly string[] };
type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
  areas: readonly Area[];
};

/**
 * Resolves the statutory term-end date (`YYYY-MM-DD`) for a matched Arkansas circuit judge
 * office from its template stagger groups, or `null` when the office mixes election cycles
 * or carries no stagger groups so mid-term divisions stay unmarked without expiring.
 */
export function arCircuitOfficeTermEnd(r: OfficeRefRow): string | null {
  if (r.stagger.length === 0) return null;
  if (r.stagger.every((g) => (2026 - g.first) % g.every === 0)) return '2026-12-31';
  if (r.stagger.every((g) => (2028 - g.first) % g.every === 0)) return '2028-12-31';
  if (r.stagger.every((g) => (2030 - g.first) % g.every === 0)) return '2030-12-31';
  return null;
}

function scope(area: Area, input: Input) {
  const id = area.id.slice('court-circuit-'.length);
  const district = 'county_union:AR:' + area.id;
  const refs = input.refs.filter(
    (r) => r.office_type_id === 'trial-judge' && r.district_key === district,
  );
  // The state models these divisions in separate office groups. Do not
  // move a division between groups or assume its election year.
  const extra =
    id === '4'
      ? { suffix: '-division-6', title: ', Division 6', numbers: [6], total: 8 }
      : id === '6'
        ? {
            suffix: '-divisions-16-17',
            title: ', Divisions 16 and 17',
            numbers: [16, 17],
            total: 17,
          }
        : null;
  if (refs.length !== (extra ? 2 : 1)) return null;
  const size = refs.reduce((n, r) => n + r.seats, 0);
  if (size < 1 || size > 17 || (extra && size !== extra.total)) return null;
  const offices = new Map<string, OfficeRefRow>();
  for (let i = 1; i <= size; i++) {
    const separate = extra?.numbers.includes(i) ? extra : null;
    const template = 'circuit-judge-district-' + id + (separate?.suffix ?? '');
    const r = refs.find((x) => x.template_key === template),
      o = r && input.records.get(r.slug);
    if (
      !r ||
      !o ||
      o.placeholder ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.title !== 'Circuit Judge, ' + area.name + (separate?.title ?? '') ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_kind !== 'state' ||
      r.jurisdiction_key !== 'state:AR' ||
      o.jurisdiction_key !== r.jurisdiction_key ||
      o.district_key !== district ||
      o.office_type_id !== r.office_type_id ||
      r.stagger_group !== null ||
      r.party !== null ||
      r.partisan !== false ||
      o.partisan !== false ||
      r.track_set !== 'ar_court_judicial' ||
      r.schedule !== r.track_set ||
      r.term_years !== 6 ||
      o.term_years !== 6 ||
      r.seats !== (separate?.numbers.length ?? size - (extra?.numbers.length ?? 0)) ||
      o.seats !== r.seats ||
      r.template_seats !== r.seats ||
      o.body_size !== r.seats ||
      r.body_size !== r.seats
    )
      return null;
    offices.set('Division ' + String(i), r);
  }
  return offices;
}

function verify(row: DirectoryHolder, day: string) {
  const source = circuitJudge(
    row.unit_name,
    row.body_name ?? '',
    row.seat ?? '',
    row.name ?? '',
    day,
  );
  const holder = source?.holder;
  if (
    !holder ||
    row.quote !== source.quote ||
    row.source_url !== source.sourceUrl ||
    row.office_title !== source.officeTitle ||
    row.unit_kind !== source.unit.kind ||
    row.read_on !== day ||
    row.first !== holder.first ||
    row.last !== holder.last ||
    row.middle !== holder.middle ||
    row.suffix !== holder.suffix ||
    row.saved_at ||
    row.as_of ||
    row.roster_party ||
    row.council_term ||
    row.term_start ||
    row.term_end ||
    row.term_years ||
    row.role ||
    row.unit_site ||
    row.body_page ||
    row.body_size ||
    row.meeting_schedule
  )
    return null;
  return nameKey(row.first, row.last);
}

function bench(
  area: Area,
  rows: DirectoryHolder[],
  offices: Map<string, OfficeRefRow>,
  day: string,
  today: string,
) {
  const counties = new Set<string>(
    arCounties.filter((c) => area.counties.includes(c.fips)).map((c) => c.name),
  );
  if (!counties.size || counties.size !== area.counties.length) return null;
  const active = new Map<string, OfficeRefRow>();
  for (const [seat, ref] of offices) {
    if (evaluateLocalTermHold(arCircuitOfficeTermEnd(ref), today).status !== 'expired') {
      active.set(seat, ref);
    }
  }
  if (!active.size) return null;
  const members = new Map<string, DirectoryHolder>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.body_name !== area.name && !counties.has(row.unit_name)) continue;
    if (row.body_name === area.name && row.seat && offices.has(row.seat) && !active.has(row.seat))
      continue;
    const key = verify(row, day);
    if (
      !key ||
      row.body_name !== area.name ||
      !counties.has(row.unit_name) ||
      !row.seat ||
      !active.has(row.seat)
    )
      return null;
    const token = row.unit_name + '|' + row.seat;
    if (seen.has(token)) return null;
    seen.add(token);
    const prior = members.get(row.seat);
    if (prior && prior.name !== row.name) return null;
    if (!prior) members.set(row.seat, row);
  }
  return seen.size === counties.size * active.size ? members : null;
}

export function arCircuitSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    { key } = AR_CIRCUITS;
  // Full reads carry a single receipt. Incremental reads must supply
  // this source's own timestamp, even when another source just refreshed.
  const check = resolveDirectoryCheck(read, key, now.getTime(), {
    requireExplicitAttemptedAt: true,
  });
  const today = now.toISOString().slice(0, 10);
  if (
    read.state !== 'AR' ||
    read.source !== 'directories' ||
    check === null ||
    !circuitPeriod(check.day) ||
    !circuitHoldPeriod(today)
  )
    return [];
  const { at, day } = check;
  const rows = payload.rows.filter((r) => r.directory === key);
  // A judge may be repeated by county, never by circuit or division.
  const seatByName = new Map<string, string>(),
    conflicts = new Set<string>();
  for (const row of rows) {
    const id = nameKey(row.first, row.last);
    if (!id) continue;
    const seat = [row.body_name, row.seat].join('|');
    if (seatByName.has(id) && seatByName.get(id) !== seat) conflicts.add(id);
    seatByName.set(id, seat);
  }
  const result: RosterHolding[] = [];
  const areas = input.areas.filter((a) => a.id.startsWith('court-circuit-'));
  for (const area of areas) {
    if (
      areas.some(
        (other) =>
          other !== area &&
          (other.id === area.id ||
            other.name === area.name ||
            other.counties.some((c) => area.counties.includes(c))),
      )
    )
      continue;
    const offices = scope(area, input);
    if (!offices) continue;
    const group = bench(area, rows, offices, day, today);
    if (!group || [...group.values()].some((r) => conflicts.has(nameKey(r.first, r.last) ?? '')))
      continue;
    for (const [seat, row] of group) {
      const ref = offices.get(seat);
      if (!ref || !row.name || input.blocked.has(ref.slug)) continue;
      const proof = {
        source_url: row.source_url,
        quote: row.quote,
        confidence: 'medium' as const,
        checked_at: at,
      };
      const hold = evaluateLocalTermHold(arCircuitOfficeTermEnd(ref), today);
      result.push({
        kind: 'directory',
        ...(check.carried ? { carried: true as const } : {}),
        officeKey: ref.slug,
        name: row.name,
        first: row.first,
        last: row.last,
        middle: row.middle,
        suffix: row.suffix,
        seatLabel: seat,
        since: null,
        termEnd: null,
        ...(hold.status === 'held' ? { termEndedOn: hold.termEndedOn, termEndedProof: proof } : {}),
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof,
      });
    }
  }
  return result;
}
