// The current directory is the observation. An independently certified
// result corroborates a name. A vacancy, absence or mismatch never falls
// back to election evidence alone in these register areas.
import {
  nameKey,
  type BElection,
  type BOffice,
  type BJurisdiction,
  type BResult,
} from '@citizenrun/shared';
import { idahoRegister, idahoReview, idahoWinners } from '../../sources/id-precincts.ts';
import { idPartyFact, idRegister } from '../../sources/state-local-rosters/id-party.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RosterRead, StoredDirectories } from './state.ts';

const same = (name: string) => name.toLowerCase().replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
export function idPartySeats(input: {
  today: string;
  read: RosterRead<StoredDirectories>;
  refs: readonly OfficeRefRow[];
  offices: readonly BOffice[];
  units: readonly BJurisdiction[];
  elections: readonly BElection[];
  results: readonly BResult[];
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, today } = input;
  if (
    read.source !== 'directories' ||
    read.state !== 'ID' ||
    read.read_at.slice(0, 10) > today ||
    !idahoReview(today)
  )
    return [];
  const out: RosterHolding[] = [],
    { payload } = read;
  const counts = new Map<string, number>();
  for (const row of payload.rows) {
    if (!idRegister(row.directory)) continue;
    const id = nameKey(row.first, row.last);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  for (const [slug, { district, result, name }] of idahoWinners(input)) {
    const s = idRegister(idahoRegister(district) ?? '');
    if (!s || payload.outcomes[s.key] !== 'ok' || payload.retained_checks?.[s.key] !== undefined)
      continue;
    const at = payload.attempted_at?.[s.key] ?? read.read_at,
      day = at.slice(0, 10);
    if (
      !idahoReview(day) ||
      day > today ||
      !(Date.parse(at) <= Date.parse(read.read_at)) ||
      !(Date.parse(today) - Date.parse(day) <= 7 * 86400000)
    )
      continue;
    const refs = input.refs.filter((o) => o.slug === slug),
      [r] = refs;
    const fips = district.sourceId.slice(0, 5),
      unit = 'party:ID:' + fips + ':' + s.party;
    const units = input.units.filter(
        (u) => u.source_key === unit || (u.kind === 'party' && u.name === s.unit),
      ),
      [u] = units;
    const o = input.offices.find((v) => v.slug === slug);
    if (
      !o ||
      !r ||
      refs.length !== 1 ||
      !u ||
      units.length !== 1 ||
      u.name !== s.unit ||
      u.kind !== 'party' ||
      u.source_key !== unit ||
      u.state !== 'ID' ||
      u.census_active === false ||
      r.jurisdiction_key !== unit ||
      r.jurisdiction_kind !== 'party' ||
      r.county_geoid !== fips ||
      r.district_key !== o.district_key ||
      r.identity !== unit + '|precinct-committeeman|' + o.district_key ||
      r.office_type_id !== o.office_type_id ||
      r.template_key !== 'precinct-committeeman' ||
      r.ramp !== 'precinct' ||
      r.party !== s.party ||
      r.party_selection !== 'primary_ballot' ||
      r.partisan !== true ||
      r.schedule !== 'id_party_primary' ||
      r.track_set !== 'id_party_precinct_committee' ||
      r.seats !== 1 ||
      r.template_seats !== 1 ||
      r.term_years !== 2
    )
      continue;
    const rows = payload.rows.filter((v) => v.directory === s.key && v.seat === district.label),
      [row] = rows;
    if (rows.length !== 1 || !row?.name || !row.seat || same(row.name) !== same(name)) continue;
    const fact = idPartyFact(s, row.seat, row.name, day),
      p = fact?.holder,
      id = nameKey(row.first, row.last);
    if (
      !fact ||
      !p ||
      !id ||
      counts.get(id) !== 1 ||
      row.unit_name !== s.unit ||
      row.unit_kind !== null ||
      row.read_on !== day ||
      row.source_url !== s.url ||
      row.roster_party !== s.party ||
      row.office_title !== fact.officeTitle ||
      row.quote !== fact.quote ||
      row.first !== p.first ||
      row.last !== p.last ||
      row.middle !== p.middle ||
      row.suffix !== p.suffix ||
      row.saved_at ||
      row.as_of ||
      row.term_start ||
      row.term_end ||
      row.term_years ||
      row.council_term ||
      row.role ||
      row.body_name ||
      row.body_size ||
      row.unit_site ||
      row.body_page ||
      row.meeting_schedule ||
      !result.source_url
    )
      continue;
    out.push({
      kind: 'directory',
      officeKey: slug,
      name: p.full,
      first: p.first,
      last: p.last,
      middle: p.middle,
      suffix: p.suffix,
      rosterParty: s.party,
      seatLabel: row.seat,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: s.url,
        quote: fact.quote,
        checked_at: at,
        confidence: 'medium',
        rule_citation: 'Idaho Code §§ 34-624, 34-502. State precinct ID ' + district.sourceId + '.',
        second_source_url: result.source_url,
      },
    });
  }
  return out;
}
