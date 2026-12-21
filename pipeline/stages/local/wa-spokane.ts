import { nameKey } from '@citizenrun/shared';
import type { BOffice, BJurisdiction } from '@citizenrun/shared';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import {
  spokane,
  currentSpokane,
  SpokaneLineSchema,
} from '../../sources/state-local-rosters/wa-spokane.ts';
import type { SpokaneReport } from '../../sources/state-local-rosters/wa-spokane.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';

// RCW 29A.52.171(1) deems a sole filer elected. The county lists that
// status separately from contested winners and states the term in its
// header. It does not establish individual service start or end dates.
export function spokaneSeats(input: {
  report: SpokaneReport;
  units: readonly Pick<BJurisdiction, 'source_key' | 'kind' | 'state' | 'name'>[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<
    string,
    Pick<
      BOffice,
      | 'title'
      | 'partisan'
      | 'seats'
      | 'placeholder'
      | 'district_key'
      | 'jurisdiction_key'
      | 'office_type_id'
    >
  >;
  duplicates: ReadonlySet<string>;
  today: string;
  now: Date;
}): RosterHolding[] {
  const { report } = input;
  if (!currentSpokane(report.captured_at, input.today, input.now)) return [];
  const targets = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    if (
      !ref.jurisdiction_key.startsWith('party:WA:53063:') ||
      ref.office_type_id !== 'party-precinct-committee'
    )
      continue;
    const key = ref.jurisdiction_key + '|' + ref.district_key;
    targets.set(key, targets.has(key) ? null : ref);
  }
  // Choose one map for the entire county. Never look for missing 2026
  // offices on the 2020 layer or use a differently numbered precinct.
  const current = input.refs.some((r) => r.district_key.startsWith('precinct:WA:53063:'));
  const names = new Set<string>(),
    seen = new Set<string>(),
    out: RosterHolding[] = [];
  for (const line of report.rows) {
    const row = SpokaneLineSchema.safeParse(line);
    if (!row.success) return [];
    const [seat, title, full, status] = row.data;
    const party = title === 'Precinct Committee Officer - Democratic' ? 'democratic' : 'republican';
    const member = holderName(full);
    const key = member && nameKey(member.first, member.last);
    if (!member || !key || member.full !== full || names.has(key)) return [];
    names.add(key);
    const unit = 'party:WA:53063:' + party;
    const name =
      'Spokane County ' + (party === 'democratic' ? 'Democratic' : 'Republican') + ' Party';
    const units = input.units.filter((u) => u.source_key === unit);
    const district = current ? 'precinct:WA:53063:SP0000' + seat : 'tiger:vtd:5306300' + seat;
    const target = unit + '|' + district;
    if (seen.has(target)) return [];
    seen.add(target);
    const ref = targets.get(target);
    if (
      units.length !== 1 ||
      units[0]?.state !== 'WA' ||
      units[0].kind !== 'party' ||
      units[0].name !== name ||
      !ref ||
      input.duplicates.has(ref.slug) ||
      ref.origin !== 's04-expand' ||
      ref.ramp !== 'precinct' ||
      ref.seats !== 1 ||
      ref.template_seats !== 1 ||
      ref.template_key !== 'precinct-committee-officer' ||
      ref.partisan !== true ||
      ref.party !== party ||
      ref.party_selection !== 'primary_ballot' ||
      ref.county_geoid !== '53063' ||
      ref.jurisdiction_kind !== 'party' ||
      ref.schedule !== 'wa_state_primary' ||
      ref.track_set !== 'wa_filing_week' ||
      ref.identity !== unit + '|precinct-committee-officer|' + district
    )
      continue;
    const record = input.records.get(ref.slug);
    if (
      !record ||
      record.title !== name + ' Precinct Committee Officer, Precinct ' + seat ||
      record.district_key !== district ||
      record.placeholder ||
      !record.partisan ||
      record.seats !== 1 ||
      record.office_type_id !== ref.office_type_id ||
      record.jurisdiction_key !== unit
    )
      continue;
    out.push({
      kind: 'directory',
      officeKey: ref.slug,
      name: full,
      first: member.first,
      last: member.last,
      middle: member.middle,
      suffix: member.suffix,
      rosterParty: party,
      seatLabel: seat,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: spokane.url,
        confidence: 'medium',
        checked_at: report.captured_at,
        quote: [spokane.title, seat, title, full, status].join(' … '),
        rule_citation: 'RCW 29A.52.171(1), 29A.80.051',
      },
    });
  }
  return out;
}
