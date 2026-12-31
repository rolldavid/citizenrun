import { isRosterReadKept, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import {
  waElectedSource,
  waElectedMember,
  waElectedPeriod,
  waElectedSources,
} from '../../sources/state-local-rosters/wa-elected.ts';
import { spokane } from '../../sources/state-local-rosters/wa-spokane.ts';
import { washingtonPrecinct } from '../../sources/wa-precincts.ts';
import { words } from '../../sources/state-local-rosters/types.ts';
import type { philadelphiaSeats } from './pa-committee.ts';
import type { DirectoryHolder } from './state.ts';
import type { BodyOffice } from './bodies.ts';

type Input = Parameters<typeof philadelphiaSeats>[0] & { offices: readonly BodyOffice[] };
type Seat = { slug: string; unit: string };
const normalizeSeat = (seat: string) => words(seat.replace(/[–—‒―−]/gu, '-'));
const key = (unit: string, seat: string) => unit + '|' + normalizeSeat(seat).toUpperCase();
const numericSeatKey = (unit: string, seat: string): string | null => {
  const cleaned = normalizeSeat(seat);
  if (!/^\d+$/u.test(cleaned)) return null;
  return unit + '|#' + cleaned.replace(/^0+(?=\d)/u, '');
};
const sources = new Map<string, (typeof waElectedSources)[number]>(
  waElectedSources.map((s) => [s.fips, s]),
);

// In these four counties the same printed name can have a different
// number in 2020 and 2026. Only the following 30 label/ID pairs agree
// across the 2020 VTD inventory and BOTH 2026 VoteWA precinct maps.
// Okanogan has no such pairs. Do not transfer other names across maps.
const renumbered = new Set(['Cowlitz', 'Lewis', 'Okanogan', 'San Juan']);
const unchanged = new Set([
  'tiger:vtd:53015000001|ALABAMA',
  'tiger:vtd:53015000002|AMMONS',
  'tiger:vtd:53015000003|ARKANSAS',
  'tiger:vtd:53015000004|BAKERS',
  'tiger:vtd:53015000005|BALTIMORE',
  'tiger:vtd:53015000006|BEACON',
  'tiger:vtd:53041000001|ADNA',
  'tiger:vtd:53041000002|AGATE',
  'tiger:vtd:53041000003|ALPHA',
  'tiger:vtd:53041000004|BERWICK',
  'tiger:vtd:53041000005|BIG BOTTOM',
  'tiger:vtd:53041000006|BOISTFORT',
  'tiger:vtd:53041000007|CINEBAR',
  'tiger:vtd:53041000008|CLAQUATO',
  'tiger:vtd:53041000009|COWLITZ',
  'tiger:vtd:53041000300|MORTON',
  'tiger:vtd:53041000400|MOSSYROCK',
  'tiger:vtd:53041000600|PE ELL',
  'tiger:vtd:53041000700|TOLEDO',
  'tiger:vtd:53041000800|VADER',
  'tiger:vtd:53055000013|SAN JUAN CENTRAL',
  'tiger:vtd:53055000014|SAN JUAN WEST',
  'tiger:vtd:53055000015|SAN JUAN NORTH',
  'tiger:vtd:53055000016|SAN JUAN EAST',
  'tiger:vtd:53055000017|TURN POINT',
  'tiger:vtd:53055000022|ORCAS WEST',
  'tiger:vtd:53055000023|ORCAS CENTRAL',
  'tiger:vtd:53055000031|LOPEZ NORTH',
  'tiger:vtd:53055000032|LOPEZ SOUTH',
  'tiger:vtd:53055000041|SHAW',
]);

// These ballot labels include a separately printed number. Match both
// the complete printed precinct name and its six-digit Census VTD code.
// Numeric-only seats still need a numeric office title for the same code.
function ballotKey(county: string, unit: string, seat: string) {
  const name = seat.toUpperCase();
  if (county === 'Franklin' || county === 'Douglas' || county === 'Yakima') {
    const m = (county === 'Yakima' ? /^(\d{1,6})$/u : /^(?:PRECINCT|PCT) (\d{1,6})$/u).exec(name);
    if (m?.[1]) return key(unit, '|' + m[1].padStart(6, '0'));
  }
  if (
    county === 'Clallam' ||
    county === 'Grant' ||
    county === 'Grays Harbor' ||
    county === 'Walla Walla'
  ) {
    const m = /^(.+?) (?:- )?(\d{1,6})$/u.exec(name);
    if (m?.[1] && m[2]) return key(unit, m[1] + '|' + m[2].padStart(6, '0'));
  }
  if (county === 'Wahkiakum') {
    const m = /^(\d{1,6}) - (.+)$/u.exec(name);
    if (m?.[1] && m[2]) return key(unit, m[2] + '|' + m[1].padStart(6, '0'));
  }
  return null;
}

// No 2020 precinct inventory in these counties. Do not fetch the
// election report against county stand-ins or a retired map.
const mappedOnly = new Set(['53033', '53061', '53073']);
export function waInactiveReports(refs: NonNullable<Input['refs']>) {
  const inactive = new Set(mappedOnly);
  for (const ref of refs) {
    if (
      ref.office_type_id !== 'party-precinct-committee' ||
      !ref.county_geoid ||
      !inactive.has(ref.county_geoid)
    )
      continue;
    if (
      washingtonPrecinct(ref.district_key)?.county === ref.county_geoid &&
      ref.ramp === 'precinct' &&
      ref.seats === 1
    )
      inactive.delete(ref.county_geoid);
  }
  return new Set(waElectedSources.filter((s) => inactive.has(s.fips)).map((s) => s.key));
}

// Clark, Clallam, and Kitsap direct rosters separately attest a three-digit
// precinct number and a title. Only these readers may test that number
// against Washington's official code (never a generic VTD cast).
export function waRosterDistrict(
  county: string,
  attest: string | null | undefined,
  record: { district_key?: string | null; partisan?: boolean | null } | undefined,
) {
  if (
    (county !== '53009' && county !== '53011' && county !== '53035') ||
    !record?.partisan ||
    !record.district_key ||
    !attest?.startsWith('tiger:vtd:' + county + '000')
  )
    return false;
  const id = attest.slice(-3);
  const validId =
    county === '53035' ? /^\d{3}$/u.test(id) && id !== '000' : /^[1-9]\d{2}$/u.test(id);
  if (!validId || attest !== 'tiger:vtd:' + county + '000' + id) return false;
  const mapped = washingtonPrecinct(record.district_key);
  return mapped?.county === county && mapped.code.slice(2) === id.padStart(8, '0');
}

// Hold duplicated labels and codes even if one geography was dropped in
// expansion. New/relabelled precincts between the August and November
// maps cannot prove the August seat. Yakima's numeric zero padding alone
// never authorizes a name change.
const disputed = new Set([
  'SN13918906',
  'SN21018906',
  'SN23828903',
  'SN24421800',
  'SN83918904',
  'SN83958904',
  'SP00006065',
  'SP00007303',
  'WM00000239',
  'LI00000015',
  'LI00000029',
  'LI00000030',
]);
function officialSeat(county: string, code: string, seat: string) {
  if (disputed.has(code) || /^LE0000021[0-5]$/u.test(code)) return false;
  if (
    county === 'Snohomish' &&
    /^(?:EVERETT 96|EVERETT WATERSHED|MARYSVILLE WELL SITE)$/iu.test(seat)
  )
    return false;
  // The full published label is required even where a number is also
  // printed. Check the latter against the state identifier independently.
  let number: string | undefined;
  if (/^\d+$/u.test(seat)) number = seat;
  else if (county === 'Pierce') number = /^(\d{2}-\d{3})$/u.exec(seat)?.[1]?.replace('-', '');
  else if (county === 'King' && /\d/u.test(seat)) number = / \d{2}-(\d{4})$/u.exec(seat)?.[1];
  else if (county === 'Kitsap' || county === 'Wahkiakum') number = /^(\d+) /u.exec(seat)?.[1];
  else if (
    [
      'Clallam',
      'Grant',
      'Grays Harbor',
      'Walla Walla',
      'Whitman',
      'Jefferson',
      'Franklin',
      'Douglas',
    ].includes(county)
  )
    number = / (\d+)$/u.exec(seat)?.[1];
  else return true;
  return !!number && number.padStart(8, '0') === code.slice(2);
}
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
    numericTargets = new Map<string, Seat | null>(),
    districts = new Map<string, number>();
  for (const ref of input.refs) {
    if (ref.office_type_id !== 'party-precinct-committee' || !ref.county_geoid) continue;
    const source = sources.get(ref.county_geoid),
      party = ref.party;
    if (!source || (party !== 'republican' && party !== 'democratic')) continue;
    if (!source.parties.includes(party)) continue;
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
    const seat = normalizeSeat(record.title.slice(prefix.length));
    const gis = washingtonPrecinct(ref.district_key);
    const label = key(unit, seat);
    const numKey = numericSeatKey(unit, seat);
    const code = ref.district_key.slice(('tiger:vtd:' + source.fips).length);
    const numeric = /^(?:\d{1,6}|\d{2}-\d{3})$/u.test(seat);
    const alternate = key(unit, (/^\d+$/u.test(seat) ? '' : seat) + '|' + code);
    const matches = gis
      ? gis.county === source.fips && officialSeat(source.county, gis.code, seat)
      : !mappedOnly.has(source.fips) &&
        ref.district_key.startsWith('tiger:vtd:' + source.fips) &&
        /^\d{6}$/u.test(code) &&
        (!numeric || seat.replace('-', '').padStart(6, '0') === code) &&
        (!renumbered.has(source.county) || unchanged.has(ref.district_key + '|' + seat)) &&
        !(source.county === 'Lincoln' && ['000015', '000029', '000030'].includes(code));
    if (
      !matches ||
      !office ||
      office.jurisdictionKey !== unit ||
      office.officeTypeId !== ref.office_type_id ||
      office.seats !== 1 ||
      !seat ||
      record.placeholder ||
      !record.partisan ||
      record.district_key !== ref.district_key ||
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
    ) {
      targets.set(label, null);
      if (gis && numKey !== null) numericTargets.set(numKey, null);
      if (!gis) targets.set(alternate, null);
    } else {
      const target = { unit, slug: ref.slug };
      targets.set(label, target);
      if (gis && numKey !== null) {
        numericTargets.set(numKey, numericTargets.has(numKey) ? null : target);
      }
      if (!gis) targets.set(alternate, targets.has(alternate) ? null : target);
    }
  }
  const resolve = (r: DirectoryHolder) => {
    const s = waElectedSource(r.directory);
    if (!s || !r.seat || !r.roster_party) return null;
    const unit = 'party:WA:' + s.fips + ':' + r.roster_party;
    const direct = key(unit, r.seat);
    const alternate = ballotKey(s.county, unit, r.seat);
    if (alternate && targets.has(alternate)) {
      const target = targets.get(alternate);
      if (!target || (targets.has(direct) && target !== targets.get(direct))) return null;
      return target;
    }
    if (targets.has(direct)) return targets.get(direct);
    const numKey = numericSeatKey(unit, r.seat);
    if (numKey !== null && numericTargets.has(numKey)) {
      return numericTargets.get(numKey);
    }
    return undefined;
  };
  const ambiguous = new Set<string>(),
    seen = new Set<string>();
  for (const r of input.rows) {
    if (!waElectedSource(r.directory) || !r.seat || !r.roster_party) continue;
    const id = nameKey(r.first, r.last);
    const target = resolve(r);
    for (const k of [
      ...(target ? ['office|' + target.slug] : []),
      key(r.directory + '|' + r.roster_party, r.seat),
      ...(id ? [r.directory + '|' + id] : []),
    ]) {
      if (seen.has(k)) ambiguous.add(k);
      seen.add(k);
    }
  }
  const directoryRead = {
    read_at: input.checkedAt,
    payload: {
      outcomes: input.outcomes ?? {},
      ...(input.attemptedAt === undefined ? {} : { attempted_at: input.attemptedAt }),
      ...(input.retainedChecks === undefined ? {} : { retained_checks: input.retainedChecks }),
    },
  };
  for (const r of input.rows) {
    const s = waElectedSource(r.directory),
      p = r.roster_party;
    if (
      !s ||
      (p !== 'democratic' && p !== 'republican') ||
      !r.seat ||
      !r.name ||
      r.source_url !== s.url ||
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
    const resolved = resolveDirectoryCheckOnDay(directoryRead, r.directory, input.today);
    if (resolved === null) continue;
    const { day } = resolved;
    if (day !== r.read_on || !isRosterReadKept(day, input.today)) continue;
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
    const target = resolve(r);
    if (!target || ambiguous.has('office|' + target.slug)) continue;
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
  T extends {
    officeKey: string;
    name: string;
    seatLabel: string | null;
    rosterParty?: string;
    proof: { source_url: string | null };
  },
>(
  holdings: readonly T[],
  current: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
) {
  // The saved county report lists election outcomes too. It is a
  // fallback, not a second source of incumbency. Withhold both versions
  // if the full name, party or seat differs on a shared office.
  const saved = (h: T) => h.proof.source_url === spokane.url;
  const live = (h: T) => reports.has(h.proof.source_url ?? '');
  const election = (h: T) => saved(h) || live(h);
  const blocked = new Set([
    ...current.filter((h) => h.until === null).map((h) => h.office_key),
    ...vacancies.map((v) => v.office_key),
    ...holdings.filter((h) => !election(h)).map((h) => h.officeKey),
  ]);
  const preferred = new Map<string, T>();
  for (const h of holdings) {
    if (!election(h)) continue;
    const prior = preferred.get(h.officeKey);
    if (
      prior &&
      (saved(h) === saved(prior) ||
        !h.rosterParty ||
        !h.seatLabel ||
        prior.name !== h.name ||
        prior.rosterParty !== h.rosterParty ||
        prior.seatLabel !== h.seatLabel)
    ) {
      blocked.add(h.officeKey);
      continue;
    }
    if (!prior || live(h)) preferred.set(h.officeKey, h);
  }
  return holdings.filter(
    (h) => !election(h) || (!blocked.has(h.officeKey) && preferred.get(h.officeKey) === h),
  );
}
