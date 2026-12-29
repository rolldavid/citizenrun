import { nameKey, type BJurisdiction, type BOffice, type BResult } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import {
  kyAllCounties,
  kyAllCountyFips,
  kyCourtFact,
  kyCourtPeriod,
  kyDistrictHoldStatus,
  kyMasterFact,
  kyPages,
  kyPosition,
  KY_COURTS,
  KY_DISTRICT_NEW_TERM_START,
  type KyCountyEntry,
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

type Scope =
  | {
      readonly kind: 'clerk';
      readonly county: KyCountyEntry;
      readonly legacyPage: KyPage | null;
    }
  | {
      readonly kind: 'circuit' | 'district';
      readonly area: string;
      readonly legacyPages: KyPage[] | null;
    };

const CONSOLIDATED_CLERKS: Readonly<
  Record<string, { readonly fips: string; readonly unitName: string; readonly title: string }>
> = Object.freeze({
  'fayette-circuit-court-clerk': {
    fips: '21067',
    unitName: 'Lexington-Fayette urban county',
    title: 'Fayette County Circuit Court Clerk',
  },
  'jefferson-circuit-court-clerk': {
    fips: '21111',
    unitName: 'Louisville/Jefferson County metro government',
    title: 'Jefferson County Circuit Court Clerk',
  },
});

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

  const consolidated = r.template_key !== null ? CONSOLIDATED_CLERKS[r.template_key] : undefined;
  if (consolidated !== undefined) {
    const county = kyAllCounties.find((c) => c.fips === consolidated.fips);
    const u = input.units.filter((unit) => unit.source_key === r.jurisdiction_key);
    if (
      !county ||
      r.jurisdiction_kind !== 'city' ||
      r.office_type_id !== 'county-row-other' ||
      r.seats !== 1 ||
      r.schedule !== 'ky_county_partisan' ||
      r.track_set !== 'ky_county_partisan' ||
      r.partisan !== true ||
      r.term_years !== 6 ||
      o.title !== consolidated.title ||
      u.length !== 1 ||
      u[0]?.name !== consolidated.unitName ||
      u[0].state !== 'KY' ||
      !u[0].census_active ||
      u[0].kind !== 'city'
    )
      return null;
    return { kind: 'clerk', county, legacyPage: null };
  }

  if (r.template_key === 'circuit-court-clerk') {
    const county = kyAllCounties.find((c) => c.fips === r.county_geoid);
    const legacyPage = kyPages.find((q) => q.fips === r.county_geoid) ?? null;
    const u = input.units.filter((unit) => unit.source_key === r.jurisdiction_key);
    if (
      !county ||
      county.fips === '21067' ||
      county.fips === '21111' ||
      r.jurisdiction_kind !== 'county' ||
      r.office_type_id !== 'county-row-other' ||
      r.seats !== 1 ||
      r.schedule !== 'ky_county_partisan' ||
      r.track_set !== 'ky_county_partisan' ||
      r.partisan !== true ||
      r.district_key !== 'tiger:county:' + county.fips ||
      r.term_years !== 6 ||
      o.title.toLowerCase() !== (county.county + ' Circuit Court Clerk').toLowerCase() ||
      u.length !== 1 ||
      u[0]?.name.toLowerCase() !== county.county.toLowerCase() ||
      u[0].state !== 'KY' ||
      !u[0].census_active ||
      u[0].kind !== 'county'
    )
      return null;
    return { kind: 'clerk', county, legacyPage };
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
    !a.counties.every((fips) => kyAllCountyFips.has(fips)) ||
    r.district_key !== 'county_union:KY:' + id ||
    o.title !== (circuit ? 'Circuit Judge, ' : 'District Judge, ') + a.name ||
    r.schedule !== (circuit ? 'ky_court_circuit' : 'ky_court_district') ||
    r.term_years !== (circuit ? 8 : 4)
  )
    return null;
  const legacyPages = kyPages.filter((p) => a.counties.includes(p.fips));
  return {
    kind: circuit ? 'circuit' : 'district',
    area: id,
    legacyPages: legacyPages.length === a.counties.length ? legacyPages : null,
  };
}

function verifyCommonFields(row: DirectoryHolder, day: string): boolean {
  return (
    row.read_on === day &&
    !row.saved_at &&
    !row.term_start &&
    !row.term_end &&
    !row.term_years &&
    !row.role &&
    !row.roster_party &&
    !row.council_term &&
    !row.body_size &&
    !row.unit_site &&
    !row.body_page &&
    !row.meeting_schedule
  );
}

function verifyLegacy(page: KyPage, row: DirectoryHolder, day: string): string | null {
  if (!verifyCommonFields(row, day) || row.as_of) return null;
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
    row.suffix !== p.suffix
  )
    return null;
  return nameKey(p.first, p.last);
}

function verifyMaster(
  row: DirectoryHolder,
  day: string,
  county: KyCountyEntry | null,
): string | null {
  if (!verifyCommonFields(row, day) || !row.as_of) return null;
  const fact = kyMasterFact({
    full: row.name ?? '',
    title: row.office_title ?? '',
    court: row.body_name ?? '',
    place: row.seat ?? 'Circuit Court Clerk',
    county,
    modifiedDate: row.as_of,
    day,
    sourceUrl: row.source_url,
  });
  if (!fact?.holder) return null;
  const p = fact.holder;
  if (
    row.body_name !== fact.bodyName ||
    row.seat !== fact.seat ||
    row.unit_kind !== fact.unit.kind ||
    row.unit_name !== fact.unit.name ||
    row.source_url !== fact.sourceUrl ||
    row.office_title !== fact.officeTitle ||
    row.as_of !== (fact.asOf ?? undefined) ||
    row.quote !== fact.quote ||
    row.first !== p.first ||
    row.middle !== p.middle ||
    row.last !== p.last ||
    row.suffix !== p.suffix
  )
    return null;
  return nameKey(p.first, p.last);
}

function isMasterListRow(row: DirectoryHolder): boolean {
  return row.as_of !== undefined && row.as_of !== '';
}

/**
 * Places a bench or circuit clerk from the single-request Judges Master List.
 * Allows vacancies (`1 <= named <= seats`) while holding the bench on excess names (`> seats`),
 * duplicate judges, or duplicate `(court, division)` pairs. Circuit Court and Family Court
 * divisions are tracked separately so multi-court circuits such as the 30th Judicial Circuit
 * (13 Circuit + 10 Family divisions = 23 seats) and the 15th Judicial Circuit (unnumbered Circuit
 * + Family Division 2 = 2 seats) place cleanly.
 */
function groupedMaster(
  s: Scope,
  rows: readonly DirectoryHolder[],
  day: string,
  seats: number,
): Map<string, DirectoryHolder> | null {
  if (s.kind === 'clerk') {
    const candidates = rows.filter(
      (r) =>
        isMasterListRow(r) &&
        r.office_title === 'Circuit Court Clerk' &&
        r.unit_name.toLowerCase() === s.county.county.toLowerCase(),
    );
    if (candidates.length !== 1) return null;
    const row = candidates[0];
    if (!row) return null;
    const id = verifyMaster(row, day, s.county);
    if (!id) return null;
    return new Map([[id, row]]);
  }

  const candidates = rows.filter(
    (r) => isMasterListRow(r) && kyPosition(r.seat ?? '')?.area === s.area,
  );
  if (candidates.length === 0 || candidates.length > seats) return null;

  const observed = new Map<string, DirectoryHolder>();
  const divisionKeys = new Set<string>();
  for (const row of candidates) {
    const id = verifyMaster(row, day, null);
    if (!id || observed.has(id)) return null;
    const div = row.seat ? kyPosition(row.seat)?.division : null;
    const divKey = `${row.body_name ?? ''}|${String(div ?? 0)}`;
    if (divisionKeys.has(divKey)) return null;
    divisionKeys.add(divKey);
    observed.set(id, row);
  }
  return observed.size >= 1 && observed.size <= seats ? observed : null;
}

// Legacy multi-county county-page agreement (used only when replaying stored county-page reads).
function groupedLegacy(
  s: Scope,
  rows: readonly DirectoryHolder[],
  day: string,
  seats: number,
): Map<string, DirectoryHolder> | null {
  const pages = s.kind === 'clerk' ? (s.legacyPage ? [s.legacyPage] : null) : s.legacyPages;
  if (!pages || pages.length === 0) return null;
  const observed = new Map<string, DirectoryHolder>();
  for (const [i, p] of pages.entries()) {
    const candidates = rows.filter(
      (r) =>
        !isMasterListRow(r) &&
        (r.unit_name === p.county || r.source_url === p.url) &&
        (s.kind === 'clerk'
          ? r.office_title === 'Circuit Court Clerk'
          : kyPosition(r.seat ?? '')?.area === s.area),
    );
    if (candidates.length !== seats) return null;
    const seen = new Set<string>(),
      divisions = new Set<number>();
    for (const row of candidates) {
      const id = verifyLegacy(p, row, day);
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
  const hasMasterRows = rows.some(isMasterListRow);
  const refs = input.refs.filter(
    (r) =>
      r.office_type_id === 'trial-judge' ||
      r.template_key === 'circuit-court-clerk' ||
      r.template_key === 'fayette-circuit-court-clerk' ||
      r.template_key === 'jefferson-circuit-court-clerk',
  );

  const certifiedNovWinnersByOffice = new Map<string, Set<string>>();
  const certifiedNovLosersByOffice = new Map<string, Set<string>>();
  for (const r of input.results ?? []) {
    if (!r.certified || r.kind !== 'general' || !r.candidates) continue;
    if (!/^2026-11-\d{2}$/u.test(r.election_date)) continue;
    for (const c of r.candidates) {
      if (!c.name) continue;
      const parsed = holderName(words(c.name));
      const keyName = parsed?.first && parsed.last ? nameKey(parsed.first, parsed.last) : null;
      if (!keyName) continue;
      const targetMap = c.winner ? certifiedNovWinnersByOffice : certifiedNovLosersByOffice;
      const set = targetMap.get(r.office_key) ?? new Set<string>();
      set.add(keyName);
      targetMap.set(r.office_key, set);
    }
  }

  const batches = new Map<
    string,
    {
      readonly isClerk: boolean;
      readonly judges: Map<
        string,
        { readonly row: DirectoryHolder; readonly heldTermEndedOn: string | null }
      >;
    }
  >();
  // Track judge and clerk name keys separately so a clerk in one county sharing a name with a
  // judge in another circuit never invalidates either office.
  const judgeKeys = new Set<string>(),
    judgeConflicts = new Set<string>();
  const clerkKeys = new Set<string>(),
    clerkConflicts = new Set<string>();

  for (const r of refs) {
    const s = scope(r, input);
    if (
      !s ||
      refs.filter((q) => q.district_key === r.district_key || q.slug === r.slug).length !== 1
    )
      continue;
    const kind: KyCourtKind = s.kind;
    if (!kyCourtPeriod(day, kind) || !kyCourtPeriod(nowDay, kind)) continue;
    const judges = hasMasterRows
      ? groupedMaster(s, rows, day, r.seats)
      : groupedLegacy(s, rows, day, r.seats);
    if (!judges) continue;

    const officeWinners = certifiedNovWinnersByOffice.get(r.slug);
    const officeLosers = certifiedNovLosersByOffice.get(r.slug);
    const active = new Map<
      string,
      { readonly row: DirectoryHolder; readonly heldTermEndedOn: string | null }
    >();
    for (const [id, row] of judges) {
      let heldTermEndedOn: string | null = null;
      if (kind === 'district') {
        const modifiedOn = row.as_of ?? null;
        const editedAfterHandover =
          modifiedOn !== null && modifiedOn >= KY_DISTRICT_NEW_TERM_START && modifiedOn <= nowDay;
        const priorForSeat = row.seat ? input.priorDistrictNames?.get(row.seat) : undefined;
        const nameChanged = priorForSeat !== undefined && priorForSeat !== id;
        const matchesCertifiedWinner = officeWinners?.has(id) === true;
        // On or after January 4, 2027, an unedited master-list row whose incumbent explicitly lost
        // in the certified November 2026 general election is excluded so the certified winner takes
        // precedence and no defeated incumbent is seated from a stale row.
        if (
          nowDay >= KY_DISTRICT_NEW_TERM_START &&
          isMasterListRow(row) &&
          !editedAfterHandover &&
          !matchesCertifiedWinner &&
          officeLosers?.has(id) === true
        ) {
          continue;
        }
        const hold = kyDistrictHoldStatus(day, nowDay, {
          modifiedOn,
          nameChanged,
          matchesCertifiedWinner,
        });
        if (hold.status === 'expired') continue;
        if (hold.status === 'held') heldTermEndedOn = hold.termEndedOn;
      }
      active.set(id, { row, heldTermEndedOn });
    }
    if (active.size === 0) continue;

    const seenKeys = kind === 'clerk' ? clerkKeys : judgeKeys;
    const seenConflicts = kind === 'clerk' ? clerkConflicts : judgeConflicts;
    for (const id of active.keys()) {
      if (seenKeys.has(id)) seenConflicts.add(id);
      seenKeys.add(id);
    }
    batches.set(r.slug, { isClerk: kind === 'clerk', judges: active });
  }

  const out: RosterHolding[] = [];
  for (const [officeKey, { isClerk, judges }] of batches) {
    const seenConflicts = isClerk ? clerkConflicts : judgeConflicts;
    if (input.blocked.has(officeKey) || [...judges.keys()].some((k) => seenConflicts.has(k))) {
      continue;
    }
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
