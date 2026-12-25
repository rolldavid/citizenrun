import { isRosterReadKept } from './roster-retention.ts';
import type { BOffice, BJurisdiction } from '@citizenrun/shared';
import { MANHATTAN, manhattanPositions } from '../../sources/ny-manhattan.ts';
import { cityEd, cityEdName, NYC_ED } from '../../sources/nyc-precincts.ts';
import type { ManhattanRead } from '../../sources/state-local-rosters/ny-manhattan-review.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { RosterRead } from './state.ts';

const unit = 'party:NY:36061:democratic';
const partyName = 'New York County Democratic Party';
type Office = Pick<
  BOffice,
  | 'title'
  | 'partisan'
  | 'district_key'
  | 'placeholder'
  | 'seats'
  | 'office_type_id'
  | 'jurisdiction_key'
  | 'field_meta'
>;

export function manhattanSeats(input: {
  stored: RosterRead<ManhattanRead>;
  today: string;
  now: Date;
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, Office>;
  duplicates: ReadonlySet<string>;
}): RosterHolding[] {
  const { stored, today, now } = input;
  const eligible = input.units.filter((u) => u.source_key === unit);
  if (
    stored.payload.kind !== 'ok' ||
    stored.source !== 'ny_manhattan_democrats' ||
    stored.state !== 'NY' ||
    today !== now.toISOString().slice(0, 10) ||
    stored.read_on !== stored.read_at.slice(0, 10) ||
    stored.read_at < MANHATTAN.checkedAt ||
    stored.read_at > now.toISOString() ||
    !isRosterReadKept(stored.read_on, today) ||
    today >= MANHATTAN.reviewBy ||
    eligible.length !== 1 ||
    eligible[0]?.state !== 'NY' ||
    eligible[0].kind !== 'party' ||
    eligible[0].name !== partyName
  )
    return [];
  const targets = new Map<string, string>();
  const collisions = new Set<string>();
  for (const ref of input.refs) {
    if (ref.jurisdiction_key !== unit || !ref.district_key) continue;
    const id = cityEd(ref.district_key);
    if (!id || id.county !== MANHATTAN.county) continue;
    if (collisions.has(id.code)) {
      targets.delete(id.code);
      continue;
    }
    collisions.add(id.code);
    const count = manhattanPositions(id.code);
    if (
      !count ||
      input.duplicates.has(ref.slug) ||
      ref.origin !== 's04-expand' ||
      ref.ramp !== 'precinct' ||
      ref.office_type_id !== 'party-precinct-committee' ||
      ref.template_key !== 'county-committee-member' ||
      ref.seats !== count ||
      ref.template_seats !== count ||
      ref.party !== 'democratic' ||
      ref.partisan !== true ||
      ref.party_selection !== 'primary_ballot' ||
      ref.county_geoid !== MANHATTAN.county ||
      ref.jurisdiction_kind !== 'party' ||
      ref.schedule !== 'ny_party_county_committee' ||
      ref.track_set !== 'ny_party_county_committee' ||
      ref.identity !== unit + '|county-committee-member|' + ref.district_key
    )
      continue;
    const record = input.records.get(ref.slug);
    const meta = record?.field_meta.seats;
    if (
      !record ||
      record.district_key !== ref.district_key ||
      record.jurisdiction_key !== unit ||
      record.office_type_id !== ref.office_type_id ||
      record.placeholder ||
      !record.partisan ||
      record.seats !== count ||
      record.title !== partyName + ' County Committee Member, Precinct ' + cityEdName(id.code) ||
      meta?.source_url !== MANHATTAN.published ||
      meta.checked_at !== MANHATTAN.checkedAt
    )
      continue;
    targets.set(id.code, ref.slug);
  }
  const result: RosterHolding[] = [];
  for (const { code, full } of stored.payload.members) {
    const officeKey = targets.get(code);
    if (!officeKey) continue;
    const person = holderName(full);
    if (!person?.first || person.full !== full) continue;
    const ad = code.slice(0, 2),
      ed = code.slice(2);
    result.push({
      kind: 'directory',
      officeKey,
      name: full,
      first: person.first,
      middle: person.middle,
      last: person.last,
      suffix: person.suffix,
      rosterParty: 'democratic',
      // This is the district for a multi-member office, never a named or numbered seat.
      seatLabel: null,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: MANHATTAN.published,
        checked_at: stored.read_at,
        confidence: 'medium',
        quote: [String(Number(ed)), ad, full].join(' … '),
        rule_citation:
          'Manhattan Democratic County Committee, AD ' +
          ad +
          ', ED ' +
          ed +
          ', district map ' +
          NYC_ED.edition,
      },
    });
  }
  return result;
}
