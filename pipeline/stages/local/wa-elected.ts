import { nameKey } from '@citizenrun/shared';
import {
  waElectedSource,
  waElectedMember,
  waElectedPeriod,
  waElectedSources,
} from '../../sources/state-local-rosters/wa-elected.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';
import type { BodyOffice } from './bodies.ts';

type Input = Parameters<typeof philadelphiaSeats>[0] & { offices: readonly BodyOffice[] };
type Seat = { slug: string; unit: string };
const key = (unit: string, seat: string) => unit + '|' + seat.toUpperCase();
const sources = new Map<string, (typeof waElectedSources)[number]>(
  waElectedSources.map((s) => [s.fips, s]),
);

// Only match a current precinct office, never an approximate county seat.
// Preserve punctuation in the labels. For numeric and district-precinct
// labels require an independent match against the Census VTD identifier.
export function waElectedSeats(input: Input) {
  const placed = new Map<DirectoryHolder, Seat>();
  if (!input.refs || !input.records || !waElectedPeriod(input.today)) return placed;
  const offices = new Map<string, BodyOffice | null>();
  for (const office of input.offices)
    offices.set(office.slug, offices.has(office.slug) ? null : office);
  const targets = new Map<string, Seat | null>(),
    districts = new Map<string, number>();
  for (const ref of input.refs) {
    if (ref.office_type_id !== 'party-precinct-committee' || !ref.county_geoid) continue;
    const source = sources.get(ref.county_geoid),
      party = ref.party;
    if (!source || (party !== 'republican' && party !== 'democratic')) continue;
    const unit = 'party:WA:' + source.fips + ':' + party;
    if (unit !== ref.jurisdiction_key) continue;
    const name =
      source.county +
      ' County ' +
      (party === 'democratic' ? 'Democratic' : 'Republican') +
      ' Party';
    const prefix = name + ' Precinct Committee Officer, Precinct ';
    const record = input.records.get(ref.slug),
      office = offices.get(ref.slug);
    const d = unit + '|' + ref.district_key;
    districts.set(d, (districts.get(d) ?? 0) + 1);
    if (!record?.title.startsWith(prefix)) continue;
    const seat = record.title.slice(prefix.length);
    const label = key(unit, seat);
    const code = ref.district_key.slice(('tiger:vtd:' + source.fips).length);
    const numeric = /^(?:\d{1,6}|\d{2}-\d{3})$/u.test(seat);
    if (
      !office ||
      office.jurisdictionKey !== unit ||
      office.officeTypeId !== ref.office_type_id ||
      office.seats !== 1 ||
      !seat ||
      record.placeholder ||
      !record.partisan ||
      record.district_key !== ref.district_key ||
      !ref.district_key.startsWith('tiger:vtd:' + source.fips) ||
      !/^\d{6}$/u.test(code) ||
      (numeric && seat.replace('-', '').padStart(6, '0') !== code) ||
      ref.origin !== 's04-expand' ||
      ref.ramp !== 'precinct' ||
      ref.jurisdiction_kind !== 'party' ||
      ref.seats !== 1 ||
      ref.template_seats !== 1 ||
      ref.template_key !== 'precinct-committee-officer' ||
      ref.partisan !== true ||
      ref.party_selection !== 'primary_ballot' ||
      ref.schedule !== 'wa_state_primary' ||
      ref.track_set !== 'wa_filing_week' ||
      ref.identity !== unit + '|precinct-committee-officer|' + ref.district_key ||
      targets.has(label)
    )
      targets.set(label, null);
    else targets.set(label, { unit, slug: ref.slug });
  }
  const ambiguous = new Set<string>(),
    seen = new Set<string>();
  for (const r of input.rows) {
    if (!waElectedSource(r.directory) || !r.seat || !r.roster_party) continue;
    const id = nameKey(r.first, r.last);
    for (const k of [
      key(r.directory + '|' + r.roster_party, r.seat),
      ...(id ? [r.directory + '|' + id] : []),
    ]) {
      if (seen.has(k)) ambiguous.add(k);
      seen.add(k);
    }
  }
  for (const r of input.rows) {
    const s = waElectedSource(r.directory),
      p = r.roster_party;
    if (
      !s ||
      !p ||
      !r.seat ||
      !r.name ||
      r.source_url !== s.url ||
      input.outcomes?.[r.directory] !== 'ok' ||
      r.saved_at ||
      r.unit_kind !== null ||
      r.unit_site ||
      r.role ||
      r.council_term ||
      r.body_page ||
      r.body_name ||
      r.meeting_schedule ||
      r.term_start ||
      r.term_end ||
      r.term_years ||
      r.body_size
    )
      continue;
    const at = input.attemptedAt?.[r.directory] ?? input.checkedAt;
    const day = at.slice(0, 10);
    if (
      day !== r.read_on ||
      day > input.today ||
      !(Date.parse(at) <= Date.parse(input.checkedAt)) ||
      !(Date.parse(input.today) - Date.parse(day) <= 7 * 86400000)
    )
      continue;
    const proof = waElectedMember(s, p, r.seat, r.name, day);
    const id = nameKey(r.first, r.last);
    if (
      !proof?.holder ||
      !id ||
      proof.unit.name !== r.unit_name ||
      r.quote !== proof.quote ||
      r.office_title !== proof.officeTitle ||
      r.as_of !== proof.asOf ||
      r.first !== proof.holder.first ||
      r.last !== proof.holder.last ||
      r.middle !== proof.holder.middle ||
      r.suffix !== proof.holder.suffix ||
      ambiguous.has(key(r.directory + '|' + p, r.seat)) ||
      ambiguous.has(r.directory + '|' + id)
    )
      continue;
    const unit = 'party:WA:' + s.fips + ':' + p;
    const target = targets.get(key(unit, r.seat));
    if (!target) continue;
    const district = input.records.get(target.slug)?.district_key;
    const units = input.units.filter((u) => u.source_key === unit);
    if (
      !district ||
      districts.get(unit + '|' + district) !== 1 ||
      units.length !== 1 ||
      units[0]?.name !== proof.unit.name ||
      units[0].state !== 'WA' ||
      units[0].kind !== 'party'
    )
      continue;
    placed.set(r, target);
  }
  return placed;
}

// A winner report cannot displace any current holder, newer roster or vacancy.
const reports = new Set(waElectedSources.map((s) => s.url));
export function waElectionFallback<
  T extends { officeKey: string; proof: { source_url: string | null } },
>(
  holdings: readonly T[],
  current: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
) {
  const election = (h: T) => reports.has(h.proof.source_url ?? '');
  const blocked = new Set([
    ...current.filter((h) => h.until === null).map((h) => h.office_key),
    ...vacancies.map((v) => v.office_key),
    ...holdings.filter((h) => !election(h)).map((h) => h.officeKey),
  ]);
  return holdings.filter((h) => !election(h) || !blocked.has(h.officeKey));
}
