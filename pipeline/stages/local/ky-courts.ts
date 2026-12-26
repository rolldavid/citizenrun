import { nameKey, type BJurisdiction, type BOffice, type BResult } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import {
  kyCourtFact,
  kyCourtPeriod,
  kyDistrictHoldStatus,
  kyPages,
  kyPosition,
  KY_COURTS,
  type KyCourtKind,
  type KyPage,
} from '../../sources/state-local-rosters/ky-courts.ts';
import { holderName, words } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  units: readonly BJurisdiction[];
  areas: readonly { id: string; name: string; counties: readonly string[] }[];
  blocked: ReadonlySet<string>;
  /** Certified Kentucky election results used to confirm November district judge winners. */
  results?: readonly BResult[];
  /** Pre-handover district judge `nameKey` per seat label (e.g. `29th Judicial District`) for change detection. */
  priorDistrictNames?: ReadonlyMap<string, string>;
};
type Scope = { area: string | null; pages: KyPage[] };

function scope(r: OfficeRefRow, input: Input): Scope | null {
  const o = input.records.get(r.slug);
  if (
    !o ||
    o.placeholder ||
    o.slug !== r.slug ||
    o.source_key !== r.slug ||
    o.jurisdiction_key !== r.jurisdiction_key ||
    o.district_key !== r.district_key ||
    o.office_type_id !== r.office_type_id ||
    o.partisan !== r.partisan ||
    o.term_years !== r.term_years ||
    r.seats < 1 ||
    r.seats !== o.seats ||
    o.body_size !== r.seats ||
    r.body_size !== r.seats ||
    r.template_seats !== r.seats ||
    r.stagger_group !== null ||
    r.party !== null ||
    r.origin !== 's04-expand'
  )
    return null;
  if (r.template_key === 'circuit-court-clerk') {
    const p = kyPages.find((q) => q.fips === r.county_geoid);
    const u = input.units.filter((unit) => unit.source_key === r.jurisdiction_key);
    if (
      !p ||
      r.jurisdiction_kind !== 'county' ||
      r.office_type_id !== 'county-row-other' ||
      r.seats !== 1 ||
      r.schedule !== 'ky_county_partisan' ||
      r.track_set !== 'ky_county_partisan' ||
      r.partisan !== true ||
      r.district_key !== 'tiger:county:' + p.fips ||
      r.term_years !== 6 ||
      o.title !== p.county + ' Circuit Court Clerk' ||
      u.length !== 1 ||
      u[0]?.name !== p.county ||
      u[0].state !== 'KY' ||
      !u[0].census_active ||
      u[0].kind !== 'county'
    )
      return null;
    return { area: null, pages: [p] };
  }
  const match = /^(circuit|district)-judge-\1-([1-9]\d?)$/.exec(r.template_key ?? '');
  if (
    !match ||
    r.office_type_id !== 'trial-judge' ||
    r.jurisdiction_key !== 'state:KY' ||
    r.jurisdiction_kind !== 'state' ||
    r.partisan !== false ||
    r.track_set !== 'ky_court_judicial'
  )
    return null;
  const circuit = match[1] === 'circuit',
    id = 'court-' + (circuit ? 'circuit' : 'district') + '-' + String(match[2]);
  const sets = input.areas.filter((a) => a.id === id),
    a = sets[0];
  if (
    !a ||
    sets.length !== 1 ||
    !a.counties.length ||
    new Set(a.counties).size !== a.counties.length ||
    r.district_key !== 'county_union:KY:' + id ||
    o.title !== (circuit ? 'Circuit Judge, ' : 'District Judge, ') + a.name ||
    r.schedule !== (circuit ? 'ky_court_circuit' : 'ky_court_district') ||
    r.term_years !== (circuit ? 8 : 4)
  )
    return null;
  const pages = kyPages.filter((p) => a.counties.includes(p.fips));
  return pages.length === a.counties.length ? { area: id, pages } : null;
}

function verify(page: KyPage, row: DirectoryHolder, day: string) {
  const fact = kyCourtFact(
    page,
    row.name ?? '',
    row.office_title ?? '',
    row.body_name ?? '',
    row.seat ?? 'Circuit Court Clerk',
    day,
  );
  if (!fact?.holder) return null;
  const p = fact.holder;
  if (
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

// All participating county pages must show the same complete bench by
// division, including the family divisions of circuit court. Repeats across
// counties provide one observation, not additional seats or confidence.
function grouped(s: Scope, rows: readonly DirectoryHolder[], day: string, seats: number) {
  const observed = new Map<string, DirectoryHolder>();
  for (const [i, p] of s.pages.entries()) {
    const candidates = rows.filter(
      (r) =>
        (r.unit_name === p.county || r.source_url === p.url) &&
        (s.area === null
          ? r.office_title === 'Circuit Court Clerk'
          : kyPosition(r.seat ?? '')?.area === s.area),
    );
    if (candidates.length !== seats) return null;
    const seen = new Set<string>(),
      divisions = new Set<number>();
    for (const row of candidates) {
      const id = verify(p, row, day);
      if (!id || seen.has(id)) return null;
      const n = row.seat ? kyPosition(row.seat)?.division : null;
      if (seats > 1 && !n) return null;
      const division = n ?? 1;
      if (division > seats || divisions.has(division)) return null;
      divisions.add(division);
      seen.add(id);
      const prior = observed.get(id);
      if (
        i &&
        (!prior ||
          row.name !== prior.name ||
          row.office_title !== prior.office_title ||
          row.body_name !== prior.body_name ||
          row.seat !== prior.seat)
      )
        return null;
      if (!i) observed.set(id, row);
    }
  }
  return observed.size === seats ? observed : null;
}
export function kyCourtSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    { key } = KY_COURTS;
  const check = resolveDirectoryCheck(read, key, now.getTime()),
    nowDay = now.toISOString().slice(0, 10);
  if (
    read.state !== 'KY' ||
    read.source !== 'directories' ||
    check === null ||
    !kyCourtPeriod(check.day) ||
    !kyCourtPeriod(nowDay)
  )
    return [];
  const { at, day } = check;
  const rows = payload.rows.filter((r) => r.directory === key);
  const refs = input.refs.filter(
    (r) => r.office_type_id === 'trial-judge' || r.template_key === 'circuit-court-clerk',
  );
  const certifiedNovWinnersByOffice = new Map<string, Set<string>>();
  for (const r of input.results ?? []) {
    if (!r.certified || r.kind !== 'general' || !r.candidates) continue;
    if (!/^2026-11-\d{2}$/u.test(r.election_date)) continue;
    for (const c of r.candidates) {
      if (!c.winner || !c.name) continue;
      const parsed = holderName(words(c.name));
      const keyName = parsed?.first && parsed.last ? nameKey(parsed.first, parsed.last) : null;
      if (!keyName) continue;
      const set = certifiedNovWinnersByOffice.get(r.office_key) ?? new Set<string>();
      set.add(keyName);
      certifiedNovWinnersByOffice.set(r.office_key, set);
    }
  }

  const batches = new Map<
    string,
    {
      readonly judges: Map<
        string,
        { readonly row: DirectoryHolder; readonly heldTermEndedOn: string | null }
      >;
    }
  >();
  const keys = new Set<string>(),
    conflicts = new Set<string>();
  for (const r of refs) {
    const s = scope(r, input);
    if (
      !s ||
      refs.filter((q) => q.district_key === r.district_key || q.slug === r.slug).length !== 1
    )
      continue;
    const kind: KyCourtKind =
      s.area === null ? 'clerk' : s.area.startsWith('court-circuit-') ? 'circuit' : 'district';
    if (!kyCourtPeriod(day, kind) || !kyCourtPeriod(nowDay, kind)) continue;
    const judges = grouped(s, rows, day, r.seats);
    if (!judges) continue;

    const officeWinners = certifiedNovWinnersByOffice.get(r.slug);
    const active = new Map<
      string,
      { readonly row: DirectoryHolder; readonly heldTermEndedOn: string | null }
    >();
    for (const [id, row] of judges) {
      let heldTermEndedOn: string | null = null;
      if (kind === 'district') {
        const priorForSeat = row.seat ? input.priorDistrictNames?.get(row.seat) : undefined;
        const nameChanged = priorForSeat !== undefined && priorForSeat !== id;
        const matchesCertifiedWinner = officeWinners?.has(id) === true;
        const hold = kyDistrictHoldStatus(day, nowDay, {
          nameChanged,
          matchesCertifiedWinner,
        });
        if (hold.status === 'expired') continue;
        if (hold.status === 'held') heldTermEndedOn = hold.termEndedOn;
      }
      active.set(id, { row, heldTermEndedOn });
    }
    if (active.size === 0) continue;

    for (const id of active.keys()) {
      if (keys.has(id)) conflicts.add(id);
      keys.add(id);
    }
    batches.set(r.slug, { judges: active });
  }
  const out: RosterHolding[] = [];
  for (const [officeKey, { judges }] of batches) {
    if (input.blocked.has(officeKey) || [...judges.keys()].some((k) => conflicts.has(k))) continue;
    for (const { row, heldTermEndedOn } of judges.values()) {
      if (!row.name) continue;
      const proof = {
        source_url: row.source_url,
        quote: row.quote,
        confidence: 'medium' as const,
        checked_at: at,
      };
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
        ...(heldTermEndedOn !== null
          ? { termEndedOn: heldTermEndedOn, termEndedProof: proof }
          : {}),
        sinceProof: null,
        termEndProof: null,
        website: null,
        proof,
      });
    }
  }
  return out;
}
