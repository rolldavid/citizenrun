import { nameKey, type BOffice, type BJurisdiction } from '@citizenrun/shared';
import { aimFact, aimPeriod, IN_AIM } from '../../sources/state-local-rosters/in-aim.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

type Input = {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  units: readonly BJurisdiction[];
  blocked: ReadonlySet<string>;
};

function proof(row: DirectoryHolder, day: string) {
  // The stored projection keeps the directory's county and class in its quote.
  const [, county = '', category = '', official = ''] = row.quote.split(' … ');
  const title = row.office_title ?? '';
  const fact = aimFact(
    row.unit_name,
    county,
    category,
    title,
    official.slice(title.length + 2),
    day,
  );
  if (!fact?.holder || !row.unit_kind) return null;
  const p = fact.holder;
  if (
    row.unit_kind !== fact.unit.kind ||
    row.source_url !== fact.sourceUrl ||
    row.quote !== fact.quote ||
    row.read_on !== day ||
    row.name !== p.full ||
    row.first !== p.first ||
    row.middle !== p.middle ||
    row.last !== p.last ||
    row.suffix !== p.suffix ||
    row.term_start ||
    row.term_end ||
    row.term_years ||
    row.as_of ||
    row.saved_at ||
    row.roster_party ||
    row.body_name ||
    row.body_page ||
    row.body_size ||
    row.seat ||
    row.council_term ||
    row.unit_site ||
    row.meeting_schedule ||
    row.role
  )
    return null;
  const template =
    category === 'Town' ? 'town-clerk-treasurer' : title === 'Mayor' ? 'city-mayor' : 'city-clerk';
  return {
    name: p.full,
    identity: nameKey(p.first, p.last),
    unitName: row.unit_name + ' ' + row.unit_kind,
    county: county + ' County',
    template,
  };
}

function exact(r: OfficeRefRow, o: BOffice | undefined, unit: string) {
  const town = r.template_key === 'town-clerk-treasurer',
    mayor = r.template_key === 'city-mayor';
  const title = town ? 'Clerk-Treasurer' : mayor ? 'Mayor' : 'Clerk or Clerk-Treasurer';
  return (
    o &&
    !o.placeholder &&
    o.slug === r.slug &&
    o.source_key === r.slug &&
    o.title === unit + ' ' + title &&
    r.origin === 's04-expand' &&
    r.jurisdiction_kind === 'city' &&
    r.jurisdiction_key === o.jurisdiction_key &&
    r.district_key === o.district_key &&
    /^tiger:place:18\d{5}$/.test(r.district_key) &&
    r.office_type_id === (mayor ? 'mayor' : 'city-officer') &&
    o.office_type_id === r.office_type_id &&
    r.partisan &&
    o.partisan &&
    r.party === null &&
    r.stagger_group === null &&
    r.seats === 1 &&
    r.template_seats === 1 &&
    o.seats === 1 &&
    r.body_size === null &&
    o.body_size === null &&
    r.term_years === null &&
    o.term_years === null &&
    r.schedule === (town ? 'in_muni_town' : 'in_muni_municipal') &&
    r.track_set === (town ? 'in_muni_town_partisan' : 'in_muni_partisan')
  );
}

export function aimSeats(input: Input): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    key = IN_AIM.key;
  const at = payload.attempted_at?.[key] ?? read.read_at,
    day = at.slice(0, 10);
  if (
    read.state !== 'IN' ||
    read.source !== 'directories' ||
    payload.outcomes[key] !== 'ok' ||
    payload.retained_checks?.[key] !== undefined ||
    !aimPeriod(day) ||
    !aimPeriod(now.toISOString().slice(0, 10)) ||
    !(Date.parse(at) <= Date.parse(read.read_at)) ||
    Date.parse(read.read_at) > now.getTime() ||
    now.getTime() - Date.parse(at) > 7 * 86400000
  )
    return [];
  const units = new Map<string, BJurisdiction>();
  for (const u of input.units) {
    if (u.state !== 'IN' || !u.census_active || !(u.kind === 'county' || u.kind === 'city'))
      continue;
    if (units.has(u.source_key)) return [];
    units.set(u.source_key, u);
  }
  const counties = new Map<string, string>(),
    codes = new Map<string, string>();
  for (const r of input.refs) {
    const county = units.get(r.jurisdiction_key),
      code = r.county_geoid;
    if (
      county?.kind !== 'county' ||
      r.jurisdiction_kind !== 'county' ||
      !code ||
      !/^18\d{3}$/.test(code) ||
      r.district_key !== 'tiger:county:' + code
    )
      continue;
    if (
      (counties.has(code) && counties.get(code) !== county.name) ||
      (codes.has(county.name) && codes.get(county.name) !== code)
    )
      return [];
    counties.set(code, county.name);
    codes.set(county.name, code);
  }
  const unitKey = (name: string) =>
    name
      .toLowerCase()
      .replace(/[’']/gu, '')
      .replace(/\bst\.?\s+/gu, 'saint ')
      .replace(/\bmt\.?\s+/gu, 'mount ')
      .replace(/[-.]/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  const targets = new Map<string, { ref: OfficeRefRow; unitName: string } | null>();
  for (const r of input.refs) {
    const u = units.get(r.jurisdiction_key),
      county = r.county_geoid && counties.get(r.county_geoid);
    if (!u || u.kind !== 'city' || !county || !r.template_key) continue;
    const id = [unitKey(u.name), unitKey(county), r.template_key].join('|');
    targets.set(id, targets.has(id) ? null : { ref: r, unitName: u.name });
  }
  const out: RosterHolding[] = [],
    seen = new Set<string>(),
    ids = new Set<string>();
  for (const row of payload.rows) {
    if (row.directory !== key) continue;
    const fact = proof(row, day);
    if (!fact?.identity || ids.has(fact.identity)) return [];
    ids.add(fact.identity);
    const id = [unitKey(fact.unitName), unitKey(fact.county), fact.template].join('|');
    if (seen.has(id)) return [];
    seen.add(id);
    const target = targets.get(id);
    if (
      !target ||
      input.blocked.has(target.ref.slug) ||
      !exact(target.ref, input.records.get(target.ref.slug), target.unitName)
    )
      continue;
    out.push({
      kind: 'directory',
      officeKey: target.ref.slug,
      name: fact.name,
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
      proof: { source_url: row.source_url, quote: row.quote, confidence: 'medium', checked_at: at },
    });
  }
  return out;
}
