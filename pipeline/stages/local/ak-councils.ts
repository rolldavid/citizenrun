import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import {
  AK_COUNCILS,
  akCouncilFact,
  akCouncilPeriod,
  akCouncilTerms,
} from '../../sources/state-local-rosters/ak-councils.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

function proof(row: DirectoryHolder, day: string) {
  const fact = akCouncilFact(row.unit_name, row.name ?? '', row.term_end ?? '', day);
  const p = fact?.holder;
  return (
    fact &&
    p &&
    row.office_title === fact.officeTitle &&
    row.unit_kind === 'city' &&
    row.name === p.full &&
    row.first === p.first &&
    row.middle === p.middle &&
    row.last === p.last &&
    row.suffix === p.suffix &&
    row.quote === fact.quote &&
    row.source_url === fact.sourceUrl &&
    row.as_of === fact.asOf &&
    row.read_on === day &&
    !row.term_start &&
    !row.term_years &&
    !row.saved_at &&
    !row.roster_party &&
    !row.body_name &&
    !row.body_page &&
    !row.body_size &&
    !row.seat &&
    !row.council_term &&
    !row.unit_site &&
    !row.meeting_schedule &&
    !row.role
  );
}

// AS 29.20.130. Only the general-law councils modeled as one citywide
// office. A second-class city's mayor is not a separate seventh assignment.
function exact(r: OfficeRefRow, o: BOffice | undefined, unit: BJurisdiction) {
  const seats =
    r.template_key === 'first-class-city-council'
      ? 6
      : r.template_key === 'second-class-city-council-a-k' ||
          r.template_key === 'second-class-city-council-l-z'
        ? 7
        : 0;
  return (
    o &&
    seats &&
    unit.census_active &&
    unit.census_id &&
    unit.source_key === 'census:' + unit.census_id &&
    o.slug === r.slug &&
    o.source_key === r.slug &&
    !o.placeholder &&
    o.title === unit.name + ' City Council' &&
    o.office_type_id === 'city-council' &&
    r.office_type_id === o.office_type_id &&
    r.origin === 's04-expand' &&
    r.jurisdiction_kind === 'city' &&
    r.jurisdiction_key === unit.source_key &&
    o.jurisdiction_key === r.jurisdiction_key &&
    /^tiger:place:02\d{5}$/.test(r.district_key) &&
    r.district_key === o.district_key &&
    r.party === null &&
    (r.partisan === null || r.partisan === false) &&
    o.partisan === r.partisan &&
    r.seats === seats &&
    r.body_size === seats &&
    r.template_seats === seats &&
    o.seats === seats &&
    o.body_size === seats &&
    r.schedule === 'ak_muni_regular' &&
    r.track_set === 'ak_muni_local' &&
    r.term_years === 3 &&
    o.term_years === 3 &&
    r.stagger_group === null
  );
}

export function akCouncilSeats(input: {
  read: RosterRead<StoredDirectories>;
  now: Date;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    key = AK_COUNCILS.key;
  const at = payload.attempted_at?.[key] ?? read.read_at,
    day = at.slice(0, 10);
  if (
    read.state !== 'AK' ||
    read.source !== 'directories' ||
    payload.outcomes[key] !== 'ok' ||
    payload.retained_checks?.[key] !== undefined ||
    !akCouncilPeriod(day) ||
    !akCouncilPeriod(now.toISOString().slice(0, 10)) ||
    !(Date.parse(at) <= Date.parse(read.read_at)) ||
    Date.parse(read.read_at) > now.getTime() ||
    now.getTime() - Date.parse(at) > 7 * 86400000
  )
    return [];
  const unitKey = (name: string) =>
    name
      .toLowerCase()
      .replace(/[’']/gu, '')
      .replace(/\bst\.?\s+/gu, 'saint ')
      .replace(/\bmt\.?\s+/gu, 'mount ')
      .replace(/[-.]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  const units = input.units.filter((u) => u.state === 'AK' && u.kind === 'city');
  const offices = input.refs.filter((r) => r.office_type_id === 'city-council');
  const groups = new Map<string, DirectoryHolder[]>();
  const identities = new Set<string>();
  for (const row of payload.rows) {
    if (row.directory !== key) continue;
    const id = nameKey(row.first, row.last);
    if (!proof(row, day) || !id || identities.has(id)) return [];
    identities.add(id);
    const city = unitKey(row.unit_name + ' city');
    const rs = groups.get(city) ?? [];
    rs.push(row);
    groups.set(city, rs);
  }
  const out: RosterHolding[] = [];
  for (const [name, rows] of groups) {
    if (!akCouncilTerms(rows.map((r) => r.term_end ?? ''))) continue;
    const matches = units.filter((u) => unitKey(u.name) === name),
      unit = matches[0];
    if (
      !unit ||
      matches.length !== 1 ||
      units.filter((u) => u.source_key === unit.source_key).length !== 1
    )
      continue;
    const candidates = offices.filter((r) => r.jurisdiction_key === unit.source_key),
      r = candidates[0];
    if (
      !r ||
      candidates.length !== 1 ||
      rows.length !== r.seats ||
      input.blocked.has(r.slug) ||
      offices.filter((x) => x.district_key === r.district_key || x.slug === r.slug).length !== 1 ||
      !exact(r, input.records.get(r.slug), unit)
    )
      continue;
    for (const row of rows) {
      if (!row.name) return [];
      out.push({
        kind: 'directory',
        officeKey: r.slug,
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
