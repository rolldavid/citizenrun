import { nameKey, type BOffice } from '@citizenrun/shared';
import {
  PA_PLEAS,
  paPleasMember,
  paPleasPeriod,
} from '../../sources/state-local-rosters/pa-common-pleas.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

// Seven judicial districts cover two counties. The statewide office uses
// the district's name and boundary, even if a judge appears under both.
const shared = new Map([
  ['17', 'Seventeenth'],
  ['26', 'Twenty-sixth'],
  ['37', 'Thirty-seventh'],
  ['39', 'Thirty-ninth'],
  ['41', 'Forty-first'],
  ['44', 'Forty-fourth'],
  ['59', 'Fifty-ninth'],
]);
function checked(row: DirectoryHolder, day: string) {
  const heading = (row.role ? row.role + ' ' : '') + 'Honorable ' + (row.name ?? '');
  const fact = paPleasMember(row.unit_name, row.seat ?? '', heading, day),
    p = fact?.holder;
  if (
    !p ||
    row.source_url !== fact.sourceUrl ||
    row.unit_kind !== fact.unit.kind ||
    row.office_title !== fact.officeTitle ||
    row.role !== fact.role ||
    row.quote !== fact.quote ||
    row.name !== p.full ||
    row.first !== p.first ||
    row.last !== p.last ||
    row.middle !== p.middle ||
    row.suffix !== p.suffix ||
    row.read_on !== day ||
    row.term_start ||
    row.term_end ||
    row.roster_party ||
    row.term_years ||
    row.as_of ||
    row.saved_at ||
    row.council_term ||
    row.body_name ||
    row.body_size ||
    row.unit_site ||
    row.body_page ||
    row.meeting_schedule
  )
    return null;
  return p;
}

export function paPleasSeats(input: {
  read: RosterRead<StoredDirectories>;
  now: Date;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, now } = input,
    { payload } = read,
    { key } = PA_PLEAS;
  const at = payload.attempted_at?.[key] ?? read.read_at,
    day = at.slice(0, 10);
  if (
    read.state !== 'PA' ||
    read.source !== 'directories' ||
    payload.outcomes[key] !== 'ok' ||
    payload.retained_checks?.[key] !== undefined ||
    !paPleasPeriod(now.toISOString().slice(0, 10)) ||
    !paPleasPeriod(day) ||
    !Number.isFinite(Date.parse(read.read_at)) ||
    !Number.isFinite(Date.parse(at)) ||
    Date.parse(read.read_at) > now.getTime() ||
    Date.parse(at) > Date.parse(read.read_at) ||
    now.getTime() - Date.parse(at) > 7 * 86400000
  )
    return [];
  const groups = new Map<string, DirectoryHolder[]>();
  const names = new Map<string, string | null>();
  for (const row of payload.rows) {
    if (row.directory !== key || !row.seat) continue;
    const group = groups.get(row.seat) ?? [];
    group.push(row);
    groups.set(row.seat, group);
    const id = nameKey(row.first, row.last);
    if (id) names.set(id, names.has(id) && names.get(id) !== row.seat ? null : row.seat);
  }
  const out: RosterHolding[] = [];
  for (const [district, rows] of groups) {
    const id = String(Number(district));
    const districtKey = 'county_union:PA:court-district-' + id;
    // Philadelphia's Municipal Court uses the same trial-judge type
    // and boundary. Only a Common Pleas template can receive this evidence.
    const candidates = input.refs.filter(
      (r) =>
        r.district_key === districtKey &&
        r.office_type_id === 'trial-judge' &&
        r.template_key === 'common-pleas-court-' + id,
    );
    const [r] = candidates,
      first = rows[0];
    if (
      !first ||
      !r ||
      candidates.length !== 1 ||
      input.blocked.has(r.slug) ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_key !== 'state:PA' ||
      r.jurisdiction_kind !== 'state' ||
      r.party !== null ||
      r.stagger_group !== null ||
      r.schedule !== 'pa_court_judicial' ||
      r.track_set !== 'pa_court_cross_file' ||
      r.term_years !== 10 ||
      r.seats !== r.body_size ||
      r.seats < 1 ||
      (r.template_seats !== null && r.template_seats !== r.seats)
    )
      continue;
    const ordinal = shared.get(district);
    const title =
      'Judge of the Court of Common Pleas of ' +
      (ordinal ? 'the ' + ordinal + ' Judicial District' : first.unit_name + ' County');
    const o = input.records.get(r.slug);
    if (
      !o ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.office_type_id !== r.office_type_id ||
      o.district_key !== districtKey ||
      o.jurisdiction_key !== r.jurisdiction_key ||
      o.title !== title ||
      o.placeholder ||
      o.term_years !== 10 ||
      o.seats !== r.seats ||
      o.body_size !== r.body_size
    )
      continue;
    const judges = new Map<string, DirectoryHolder>();
    const duplicates = new Set<string>();
    let valid = true;
    for (const row of rows) {
      const p = checked(row, day);
      const person = p && nameKey(p.first, p.last);
      if (!person || names.get(person) !== district) {
        valid = false;
        break;
      }
      const previous = judges.get(person);
      if (!previous) {
        judges.set(person, row);
        continue;
      }
      if (
        !ordinal ||
        duplicates.has(person) ||
        previous.unit_name === row.unit_name ||
        previous.name !== row.name ||
        previous.role !== row.role
      ) {
        valid = false;
        break;
      }
      duplicates.add(person);
    }
    if (!valid || judges.size > r.seats) continue;
    for (const row of judges.values()) {
      if (!row.name) continue;
      out.push({
        kind: 'directory',
        officeKey: r.slug,
        name: row.name,
        first: row.first,
        last: row.last,
        middle: row.middle,
        suffix: row.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: { source_url: PA_PLEAS.url, quote: row.quote, confidence: 'medium', checked_at: at },
      });
    }
  }
  return out;
}
