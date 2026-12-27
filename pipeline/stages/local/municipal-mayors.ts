import { isRosterReadKept } from './roster-retention.ts';
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { weeklyRotation } from '../../sources/state-local-rosters/weekly.ts';
import { iowaDirectories } from '../../sources/state-local-rosters/ia.ts';
import {
  isIaLeague,
  leagueCouncilFact,
  leagueDays,
  leagueDay,
  leagueFact,
} from '../../sources/state-local-rosters/ia-league.ts';
import {
  mascCouncilFact,
  mascDay,
  mascDays,
  mascFact,
  isMasc,
} from '../../sources/state-local-rosters/sc-masc.ts';
import type { LeagueTarget } from '../../sources/state-local-rosters/municipal-profiles.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type State = 'SC' | 'IA';
export const isMunicipalMayor = (id: string) => isMasc(id) || isIaLeague(id);
export function leagueRotation(
  today: string,
  outcomes: Readonly<Record<string, string>> = {},
  state: State = 'IA',
  attempted: Readonly<Record<string, string>> = {},
  fallback?: string,
) {
  return state === 'IA'
    ? weeklyRotation(leagueDays, leagueDay(today), today, outcomes, attempted, fallback)
    : weeklyRotation(mascDays, mascDay(today), today, outcomes, attempted, fallback);
}
export function retainLeague(today: string, row: Pick<DirectoryHolder, 'read_on' | 'directory'>) {
  const day = isMasc(row.directory) ? mascDay : leagueDay;
  return (
    day(today) !== undefined &&
    isMunicipalMayor(row.directory) &&
    day(row.read_on) !== undefined &&
    row.read_on <= today &&
    isRosterReadKept(row.read_on, today)
  );
}

type Input = {
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
};
type Position = { unit: string; slug: string };
const covered = new Set<string>(
  iowaDirectories.filter((s) => s.kind === 'city').map((s) => s.fips),
);
// Require independent city, county, place and mayor evidence in the active
// edition. Keep every county with its own election directory out of the batch.
export function municipalMayorTargets(input: Input, state: State) {
  const units = new Map(
    input.units.filter((u) => u.state === state && u.census_active).map((u) => [u.source_key, u]),
  );
  const countyByCode = new Map<string, BJurisdiction | null>();
  const mayors: OfficeRefRow[] = [];
  const seen = new Set<string>(),
    ambiguous = new Set<string>();
  for (const ref of input.refs ?? []) {
    const u = units.get(ref.jurisdiction_key);
    if (!u || ref.jurisdiction_kind !== u.kind) continue;
    const code = ref.county_geoid;
    if (
      u.kind === 'county' &&
      code &&
      ref.origin === 's04-expand' &&
      ref.district_key === 'tiger:county:' + code &&
      u.name.endsWith(' County')
    ) {
      const prior = countyByCode.get(code);
      countyByCode.set(code, prior === undefined || prior === u ? u : null);
    }
    if (u.kind !== 'city' || ref.office_type_id !== 'mayor') continue;
    for (const key of [u.name, ref.district_key, u.source_key, ref.slug]) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
    mayors.push(ref);
  }
  const targets: (LeagueTarget & Position)[] = [];
  for (const r of mayors) {
    const unit = r.jurisdiction_key,
      city = units.get(unit),
      code = r.county_geoid,
      district = r.district_key;
    if (
      !city ||
      !code ||
      !/^\d{5}$/.test(code) ||
      !code.startsWith(state === 'SC' ? '45' : '19') ||
      (state === 'IA' && covered.has(code)) ||
      !(city.name.endsWith(' city') || (state === 'SC' && city.name.endsWith(' town'))) ||
      !/^tiger:place:\d{7}$/.test(district) ||
      !district.startsWith('tiger:place:' + code.slice(0, 2)) ||
      [city.name, district, unit, r.slug].some((k) => ambiguous.has(k)) ||
      r.origin !== 's04-expand' ||
      r.template_key !== 'mayor' ||
      r.seats !== 1 ||
      r.body_size !== (state === 'SC' ? null : 1) ||
      r.party !== null ||
      (state === 'IA' && r.partisan !== false)
    )
      continue;
    const county = countyByCode.get(code),
      o = input.records?.get(r.slug);
    if (
      !county ||
      !o ||
      o.placeholder ||
      o.district_key !== district ||
      o.title !== city.name + ' Mayor'
    )
      continue;
    targets.push({
      unit,
      slug: r.slug,
      place: district.slice(-7),
      city: city.name.slice(0, -5),
      county: state === 'SC' ? county.name : county.name.slice(0, -7),
      kind: city.name.endsWith(' city') ? 'city' : 'town',
    });
  }
  return targets.sort((a, b) => a.place.localeCompare(b.place));
}

type CouncilTarget = LeagueTarget & Position & { seats: number; placeholder: boolean };

export function municipalCouncilTargets(input: Input, state: State): CouncilTarget[] {
  const units = new Map(
    input.units.filter((u) => u.state === state && u.census_active).map((u) => [u.source_key, u]),
  );
  const countyByCode = new Map<string, BJurisdiction | null>();
  const councils: OfficeRefRow[] = [];
  const seen = new Set<string>(),
    ambiguous = new Set<string>();
  for (const ref of input.refs ?? []) {
    const u = units.get(ref.jurisdiction_key);
    if (!u || ref.jurisdiction_kind !== u.kind) continue;
    const code = ref.county_geoid;
    if (
      u.kind === 'county' &&
      code &&
      ref.origin === 's04-expand' &&
      ref.district_key === 'tiger:county:' + code &&
      u.name.endsWith(' County')
    ) {
      const prior = countyByCode.get(code);
      countyByCode.set(code, prior === undefined || prior === u ? u : null);
    }
    if (u.kind !== 'city' || ref.office_type_id !== 'city-council') continue;
    for (const key of [u.name, ref.district_key, u.source_key, ref.slug]) {
      if (seen.has(key)) ambiguous.add(key);
      seen.add(key);
    }
    councils.push(ref);
  }
  const targets: CouncilTarget[] = [];
  for (const r of councils) {
    const unit = r.jurisdiction_key,
      city = units.get(unit),
      code = r.county_geoid,
      district = r.district_key;
    if (
      !city ||
      !code ||
      !/^\d{5}$/.test(code) ||
      !code.startsWith(state === 'SC' ? '45' : '19') ||
      (state === 'IA' && covered.has(code)) ||
      !(city.name.endsWith(' city') || (state === 'SC' && city.name.endsWith(' town'))) ||
      !/^tiger:place:\d{7}$/.test(district) ||
      !district.startsWith('tiger:place:' + code.slice(0, 2)) ||
      [city.name, district, unit, r.slug].some((k) => ambiguous.has(k)) ||
      r.origin !== 's04-expand' ||
      r.party !== null ||
      r.stagger_group !== null
    )
      continue;
    const county = countyByCode.get(code),
      o = input.records?.get(r.slug);
    if (!county || !o || o.district_key !== district) continue;
    if (state === 'IA') {
      if (
        r.template_key !== 'city-council' ||
        r.partisan !== false ||
        r.seats < 1 ||
        o.placeholder ||
        o.title !== city.name + ' Council'
      )
        continue;
    } else {
      if (
        r.template_key !== 'city-council-placeholder' ||
        r.seats !== 1 ||
        !o.placeholder ||
        o.title !== city.name + ' Municipal Council'
      )
        continue;
    }
    targets.push({
      unit,
      slug: r.slug,
      seats: r.seats,
      placeholder: o.placeholder,
      place: district.slice(-7),
      city: city.name.slice(0, -5),
      county: state === 'SC' ? county.name : county.name.slice(0, -7),
      kind: city.name.endsWith(' city') ? 'city' : 'town',
    });
  }
  return targets.sort((a, b) => a.place.localeCompare(b.place));
}

export function municipalMayorSeats(
  input: Input & { rows: readonly DirectoryHolder[]; today: string },
) {
  const seats = new Map<DirectoryHolder, Position>();
  const state = input.rows.some((r) => isMasc(r.directory)) ? 'SC' : 'IA';
  const cities = new Map(municipalMayorTargets(input, state).map((t) => [t.city, t]));
  const councilCities = new Map(municipalCouncilTargets(input, state).map((t) => [t.city, t]));
  const rows = input.rows.filter((r) =>
    state === 'SC' ? isMasc(r.directory) : isIaLeague(r.directory),
  );
  const councilTitle = state === 'SC' ? 'Councilmember' : 'Council Member';
  const councilBody = state === 'SC' ? 'Municipal Council' : 'City Council';
  const mayorRows = rows.filter((r) => r.office_title !== councilTitle);
  const councilRows = rows.filter((r) => r.office_title === councilTitle);

  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const row of mayorRows)
    for (const key of [row.source_url, row.unit_name]) {
      if (seen.has(key)) duplicates.add(key);
      seen.add(key);
    }
  for (const r of mayorRows) {
    const target = cities.get(r.unit_name);
    if (
      !target ||
      duplicates.has(r.source_url) ||
      duplicates.has(r.unit_name) ||
      !retainLeague(input.today, r) ||
      !r.name
    )
      continue;
    const parts = r.quote.split(' … ');
    const proof =
      state === 'SC'
        ? mascFact(
            target,
            r.source_url,
            r.name,
            parts[4] ?? '',
            parts[6] ?? '',
            r.read_on,
            input.today,
            r.directory,
          )
        : leagueFact(target, r.source_url, r.name, r.read_on, parts[5] ?? '');
    const holder = proof?.holder;
    if (
      !proof ||
      !holder ||
      proof.directory !== r.directory ||
      r.quote !== proof.quote ||
      r.unit_kind !== target.kind ||
      r.office_title !== 'Mayor' ||
      holder.first !== r.first ||
      holder.middle !== r.middle ||
      holder.last !== r.last ||
      holder.suffix !== r.suffix ||
      r.body_name !== null ||
      r.seat !== null ||
      r.role !== null ||
      r.term_start !== null ||
      r.term_end !== null ||
      r.term_years !== null ||
      r.body_size !== null ||
      r.meeting_schedule !== null ||
      r.body_page !== null ||
      r.unit_site !== null ||
      r.council_term ||
      r.as_of ||
      r.roster_party ||
      r.saved_at
    )
      continue;
    seats.set(r, { unit: target.unit, slug: target.slug });
  }

  const councilGroups = new Map<string, { target: CouncilTarget; rows: DirectoryHolder[] }>();
  for (const r of councilRows) {
    const target = councilCities.get(r.unit_name);
    if (!target || !retainLeague(input.today, r) || !r.name) continue;
    const parts = r.quote.split(' … ');
    const proof =
      state === 'SC'
        ? mascCouncilFact(
            target,
            r.source_url,
            r.name,
            parts[4] ?? '',
            parts[6] ?? '',
            r.read_on,
            input.today,
            r.directory,
          )
        : leagueCouncilFact(target, r.source_url, r.name, parts[5] ?? '', r.read_on);
    const holder = proof?.holder;
    if (
      !proof ||
      !holder ||
      proof.directory !== r.directory ||
      r.quote !== proof.quote ||
      r.unit_kind !== target.kind ||
      r.office_title !== councilTitle ||
      r.body_name !== councilBody ||
      holder.first !== r.first ||
      holder.middle !== r.middle ||
      holder.last !== r.last ||
      holder.suffix !== r.suffix ||
      r.seat !== null ||
      r.role !== null ||
      r.term_start !== null ||
      r.term_end !== null ||
      r.term_years !== null ||
      r.body_size !== null ||
      r.meeting_schedule !== null ||
      r.body_page !== null ||
      r.unit_site !== null ||
      r.council_term ||
      r.as_of ||
      r.roster_party ||
      r.saved_at
    )
      continue;
    const group = councilGroups.get(target.slug) ?? { target, rows: [] };
    group.rows.push(r);
    councilGroups.set(target.slug, group);
  }

  for (const { target, rows: group } of councilGroups.values()) {
    const idCount = new Map<string, number>();
    const urlSet = new Set<string>();
    for (const r of group) {
      urlSet.add(r.source_url);
      const id = nameKey(r.first, r.last);
      if (id) idCount.set(id, (idCount.get(id) ?? 0) + 1);
    }
    if (urlSet.size !== 1) continue;
    const unique = group.filter((r) => {
      const id = nameKey(r.first, r.last);
      return id !== null && idCount.get(id) === 1;
    });
    if (!unique.length) continue;
    if (!target.placeholder && unique.length > target.seats) continue;
    for (const r of unique) {
      seats.set(r, { unit: target.unit, slug: target.slug });
    }
  }

  return seats;
}

const EMPTY_FALLBACK_DIRECTORIES: ReadonlySet<string> = new Set();

// Never let the association or a fallback county directory displace the city's own roster,
// a separate directory, an independently known holder or a recorded vacancy. When multiple
// fallback directories cover the same otherwise-uncovered office, keep only one fallback
// directory for that office so a second list with one extra name never wipes a board.
export function leagueFallback<
  T extends {
    kind: string;
    officeKey: string;
    directory?: string | null;
    proof: { source_url: string | null };
  },
>(
  holdings: readonly T[],
  current: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
  fallbackDirectories: ReadonlySet<string> = EMPTY_FALLBACK_DIRECTORIES,
) {
  const isFallback = (r: T) =>
    r.kind === 'directory' &&
    ((r.directory !== undefined && r.directory !== null && fallbackDirectories.has(r.directory)) ||
      r.proof.source_url?.startsWith('https://iowaleague.org/cities/') === true ||
      r.proof.source_url?.startsWith('https://www.masc.sc/municipality/') === true ||
      r.proof.source_url?.startsWith('https://www.gacities.com/gma-cities-districts/') === true);
  const blocked = new Set([
    ...current.filter((h) => h.until === null).map((h) => h.office_key),
    ...vacancies.map((v) => v.office_key),
    ...holdings.filter((h) => !isFallback(h)).map((h) => h.officeKey),
  ]);

  const fallbackSourceOf = (r: T) => r.directory ?? r.proof.source_url ?? '';

  // For each unblocked office with fallback holdings from multiple distinct fallback directories,
  // choose a single winning fallback directory (largest row count, deterministic tie-break by key).
  const countsByOffice = new Map<string, Map<string, number>>();
  for (const h of holdings) {
    if (!isFallback(h) || blocked.has(h.officeKey)) continue;
    const src = fallbackSourceOf(h);
    const bySource = countsByOffice.get(h.officeKey) ?? new Map<string, number>();
    bySource.set(src, (bySource.get(src) ?? 0) + 1);
    countsByOffice.set(h.officeKey, bySource);
  }

  const chosenFallback = new Map<string, string>();
  for (const [officeKey, bySource] of countsByOffice) {
    let bestSrc = '';
    let bestCount = -1;
    for (const [src, count] of bySource) {
      if (count > bestCount || (count === bestCount && src < bestSrc)) {
        bestSrc = src;
        bestCount = count;
      }
    }
    chosenFallback.set(officeKey, bestSrc);
  }

  return holdings.filter(
    (h) =>
      !isFallback(h) ||
      (!blocked.has(h.officeKey) && chosenFallback.get(h.officeKey) === fallbackSourceOf(h)),
  );
}
