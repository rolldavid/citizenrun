// One office per statutory circuit or county. Compare complete county copies
// of the same circuit as one observation. Never pool partial lists.
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import {
  circuitKey,
  wvPages,
  wvPeriod,
  wvMember,
  WV_COURTS,
  type WvCourt,
  type WvPage,
} from '../../sources/state-local-rosters/wv-courts.ts';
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
  units: readonly BJurisdiction[];
  areas: readonly Area[];
};
type Scope = { court: WvCourt; pages: WvPage[]; area: string | null };
function scope(r: OfficeRefRow, input: Input): Scope | null {
  const o = input.records.get(r.slug);
  if (
    r.office_type_id !== 'trial-judge' ||
    r.stagger_group !== null ||
    r.party !== null ||
    r.partisan !== false ||
    r.track_set !== 'wv_court_nonpartisan' ||
    r.origin !== 's04-expand' ||
    r.seats < 1 ||
    r.template_seats !== r.seats ||
    !o ||
    o.placeholder ||
    o.slug !== r.slug ||
    o.source_key !== r.slug ||
    o.district_key !== r.district_key ||
    o.jurisdiction_key !== r.jurisdiction_key ||
    o.office_type_id !== r.office_type_id ||
    o.term_years !== r.term_years ||
    o.seats !== r.seats ||
    o.body_size !== r.body_size ||
    o.partisan !== false
  )
    return null;
  if (r.schedule === 'wv_court_magistrate') {
    const page = wvPages.find((p) => p.fips === r.county_geoid);
    const matches = input.units.filter((u) => u.source_key === r.jurisdiction_key);
    const u = matches[0];
    if (
      !page ||
      !u?.census_active ||
      u.kind !== 'county' ||
      u.state !== 'WV' ||
      matches.length !== 1 ||
      u.name !== page.county + ' County' ||
      r.jurisdiction_kind !== 'county' ||
      r.district_key !== 'tiger:county:' + page.fips ||
      r.term_years !== 4 ||
      r.template_key !== 'magistrate-' + page.county.toLowerCase() ||
      o.title !== u.name + ' Magistrate'
    )
      return null;
    return { court: 'Magistrate Court', pages: [page], area: null };
  }
  const family = r.schedule === 'wv_court_family';
  if (!family && r.schedule !== 'wv_court_circuit') return null;
  const prefix = family ? 'family-court-judge-' : 'circuit-judge-';
  const code = r.template_key?.slice(prefix.length);
  if (
    !code ||
    !/^\d{1,2}$/.test(code) ||
    r.template_key !== prefix + code ||
    r.term_years !== 8 ||
    r.jurisdiction_key !== 'state:WV' ||
    r.jurisdiction_kind !== 'state'
  )
    return null;
  const id = (family ? 'court-family-' : 'court-circuit-') + code;
  const matches = input.areas.filter((a) => a.id === id),
    area = matches[0];
  if (
    !area ||
    matches.length !== 1 ||
    r.district_key !== 'county_union:WV:' + id ||
    o.title !== (family ? 'Family Court Judge, ' : 'Judge of the Circuit Court, ') + area.name
  )
    return null;
  const pages = wvPages.filter((p) => area.counties.includes(p.fips));
  if (!pages.length || pages.length !== area.counties.length) return null;
  return { court: family ? 'Family Court' : 'Circuit Court', pages, area: area.name };
}

function verify(page: WvPage, s: Scope, row: DirectoryHolder, day: string) {
  if (s.area !== null && circuitKey(row.seat ?? '') !== circuitKey(s.area)) return null;
  const fact = wvMember(page, s.court, row.seat, row.name ?? '', day);
  const p = fact?.holder;
  if (
    !p ||
    row.unit_kind !== fact.unit.kind ||
    row.unit_name !== fact.unit.name ||
    row.source_url !== fact.sourceUrl ||
    row.office_title !== fact.officeTitle ||
    row.quote !== fact.quote ||
    row.first !== p.first ||
    row.middle !== p.middle ||
    row.last !== p.last ||
    row.suffix !== p.suffix ||
    row.read_on !== day ||
    row.as_of ||
    row.saved_at ||
    row.term_start ||
    row.term_end ||
    row.term_years ||
    row.role ||
    row.roster_party ||
    row.council_term ||
    row.body_size ||
    row.unit_site ||
    row.body_page ||
    row.meeting_schedule
  )
    return null;
  return nameKey(p.first, p.last);
}
function agreed(s: Scope, rows: readonly DirectoryHolder[], day: string, seats: number) {
  let first: Map<string, DirectoryHolder> | undefined;
  for (const p of s.pages) {
    const candidates = rows.filter(
      (row) =>
        row.body_name === s.court && (row.unit_name === p.county || row.source_url === p.url),
    );
    const validCount =
      s.court === 'Magistrate Court'
        ? candidates.length >= 1 && candidates.length <= seats
        : candidates.length === seats;
    if (!validCount) return null;
    const current = new Map<string, DirectoryHolder>();
    for (const row of candidates) {
      const key = verify(p, s, row, day);
      if (!key || current.has(key) || (first && first.get(key)?.name !== row.name)) return null;
      current.set(key, row);
    }
    first ??= current;
  }
  return first;
}

export function wvSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    { key } = WV_COURTS;
  const check = resolveDirectoryCheck(read, key, now.getTime());
  if (
    read.state !== 'WV' ||
    read.source !== 'directories' ||
    check === null ||
    !wvPeriod(check.day) ||
    !wvPeriod(now.toISOString().slice(0, 10))
  )
    return [];
  const { at, day } = check;
  const rows = payload.rows.filter((r) => r.directory === key);
  const refs = input.refs.filter((r) => r.office_type_id === 'trial-judge');
  const batches = new Map<string, Map<string, DirectoryHolder>>();
  const keys = new Set<string>(),
    conflicts = new Set<string>();
  for (const r of refs) {
    const s = scope(r, input);
    if (!s || refs.filter((q) => q.district_key === r.district_key).length !== 1) continue;
    const judges = agreed(s, rows, day, r.seats);
    if (!judges) continue;
    for (const id of judges.keys()) {
      if (keys.has(id)) conflicts.add(id);
      keys.add(id);
    }
    batches.set(r.slug, judges);
  }
  const out: RosterHolding[] = [];
  for (const [officeKey, judges] of batches) {
    if (input.blocked.has(officeKey) || [...judges.keys()].some((k) => conflicts.has(k))) continue;
    for (const row of judges.values()) {
      if (!row.name) continue;
      out.push({
        kind: 'directory',
        ...(check.carried ? { carried: true as const } : {}),
        officeKey,
        name: row.name,
        first: row.first,
        middle: row.middle,
        last: row.last,
        suffix: row.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof: {
          source_url: row.source_url,
          quote: row.quote,
          confidence: 'medium',
          checked_at: at,
        },
      });
    }
  }
  return out;
}
