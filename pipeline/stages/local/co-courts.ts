import { nameKey, type BOffice } from '@citizenrun/shared';
import {
  coMember,
  coPages,
  coPeriod,
  CO_COURTS,
  type CoPage,
} from '../../sources/state-local-rosters/co-courts.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
  areas: readonly { id: string; name: string; counties: readonly string[] }[];
};
type Scope = { court: 'District Court' | 'County Court'; pages: CoPage[] };
function scope(r: OfficeRefRow, input: Input): Scope | null {
  const o = input.records.get(r.slug);
  if (
    !o ||
    o.placeholder ||
    o.source_key !== r.slug ||
    o.slug !== r.slug ||
    r.office_type_id !== 'trial-judge' ||
    o.office_type_id !== r.office_type_id ||
    r.jurisdiction_kind !== 'state' ||
    r.jurisdiction_key !== 'state:CO' ||
    o.jurisdiction_key !== r.jurisdiction_key ||
    o.district_key !== r.district_key ||
    o.term_years !== r.term_years ||
    r.stagger_group !== null ||
    r.party !== null ||
    r.partisan !== false ||
    o.partisan !== false ||
    r.track_set !== 'co_court_retention' ||
    r.schedule !== r.track_set ||
    r.origin !== 's04-expand' ||
    r.seats < 1 ||
    r.template_seats !== r.seats ||
    o.seats !== r.seats ||
    o.body_size !== r.body_size
  )
    return null;
  const matches = input.areas.filter((a) => r.district_key === 'county_union:CO:' + a.id);
  const a = matches[0];
  if (!a || matches.length !== 1) return null;
  const pages = coPages.filter((p) => a.counties.includes(p.fips)),
    p = pages[0];
  if (!p || pages.length !== a.counties.length) return null;
  if (a.id === 'court-county-' + p.fips) {
    const county =
      p.county === 'Broomfield' ? 'City and County of Broomfield' : p.county + ' County';
    if (
      p.county === 'Denver' ||
      pages.length !== 1 ||
      a.name !== county ||
      r.template_key !== 'county-court-judge-' + p.county.toLowerCase().replace(/ /g, '-') ||
      o.title !== 'Judge of the County Court, ' + county ||
      r.term_years !== 4
    )
      return null;
    return { court: 'County Court', pages };
  }
  if (
    a.id !== 'court-judicial-district-' + String(p.number) ||
    a.name !== p.area ||
    r.template_key !== 'district-court-judge-' + String(p.number) ||
    o.title !== 'Judge of the District Court, ' + a.name ||
    r.term_years !== 6 ||
    coPages.some((q) => a.counties.includes(q.fips) !== (q.number === p.number))
  )
    return null;
  return { court: 'District Court', pages };
}
function verify(page: CoPage, row: DirectoryHolder, day: string) {
  const fact = coMember(page, row.office_title ?? '', row.name ?? '', day);
  const p = fact?.holder;
  if (
    !p ||
    row.body_name !== fact.bodyName ||
    row.seat !== fact.seat ||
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

// The district bench can be split across counties. Its chief, for example,
// may appear in several lists. Require each page and a complete seat count.
function grouped(s: Scope, rows: readonly DirectoryHolder[], day: string, seats: number) {
  const observed = new Map<string, DirectoryHolder>();
  for (const p of s.pages) {
    const candidates = rows.filter(
      (r) => r.body_name === s.court && (r.unit_name === p.county || r.source_url === p.url),
    );
    if (!candidates.length) return null;
    const seen = new Set<string>();
    for (const row of candidates) {
      const id = verify(p, row, day);
      if (!id || seen.has(id)) return null;
      const prior = observed.get(id);
      if (
        prior &&
        (row.name !== prior.name ||
          row.office_title !== prior.office_title ||
          row.seat !== prior.seat)
      )
        return null;
      seen.add(id);
      if (!prior) observed.set(id, row);
    }
  }
  return observed.size === seats ? observed : null;
}
export function coSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    { key } = CO_COURTS;
  const at = payload.attempted_at?.[key] ?? read.read_at,
    day = at.slice(0, 10);
  if (
    read.state !== 'CO' ||
    read.source !== 'directories' ||
    payload.outcomes[key] !== 'ok' ||
    payload.retained_checks?.[key] !== undefined ||
    !coPeriod(day) ||
    (day < '2027-01-12' && now.toISOString().slice(0, 10) >= '2027-01-12') ||
    !coPeriod(now.toISOString().slice(0, 10)) ||
    !(Date.parse(at) <= Date.parse(read.read_at)) ||
    Date.parse(read.read_at) > now.getTime() ||
    now.getTime() - Date.parse(at) > 7 * 86400000
  )
    return [];
  const rows = payload.rows.filter((r) => r.directory === key);
  const refs = input.refs.filter((r) => r.office_type_id === 'trial-judge');
  const batches = new Map<string, Map<string, DirectoryHolder>>();
  const keys = new Set<string>(),
    conflicts = new Set<string>();
  for (const r of refs) {
    const s = scope(r, input);
    if (!s || refs.filter((q) => q.district_key === r.district_key).length !== 1) continue;
    const judges = grouped(s, rows, day, r.seats);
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
