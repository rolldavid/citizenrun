// A filing or a return names a precinct within one county and party. A voted-on
// district name is not a GEOID suffix. Do not infer that its map is unchanged.
import { TX_26P, texasKey, texasPrecinct, texasTitle } from '../sources/tx-precincts.ts';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { normaliseOfficeText as fold } from './filing-key.ts';
import type { ContestElection, ContestOffice, ParseContext } from './types.ts';

const officeType = 'party-precinct-committee';
const parties = {
  ID: ['constitution', 'democratic', 'libertarian', 'republican'],
  TX: ['democratic', 'republican'],
};

function label(text: string, state: string) {
  // Retain punctuation, word order and every nonnumeric character. A collision
  // (e.g. both 02 and 2) must be resolved by the publisher, never by order.
  const token = fold(text);
  // Texas publishes fixed-width VTD codes. Index every competing spelling
  // together, then require the complete NAME20 and code together below.
  if (state === 'TX' && /^0*[1-9][a-z0-9]*[a-z]$/u.test(token)) return token.replace(/^0+/u, '');
  return token.replace(/^0+(?=\d+$)/u, '');
}

type Contest = {
  state: 'ID' | 'TX';
  county: string;
  party: string;
  precinct: string | null;
  date: string;
  kind: ElectionKind;
};

// Contexts are immutable snapshots. Duplicate keys remain unusable even
// when one row looks complete. Do not rescan a state's calendar per filing.
function unique<T>(rows: readonly T[], key: (row: T) => string) {
  const index = new Map<string, T | null>();
  for (const row of rows) {
    const k = key(row);
    index.set(k, index.has(k) ? null : row);
  }
  return index;
}
function indexOf(parse: ParseContext) {
  const byUnit = new Map<string, ContestOffice[]>();
  for (const office of parse.offices) {
    if (office.officeTypeId !== officeType) continue;
    const group = byUnit.get(office.jurisdictionKey) ?? [];
    group.push(office);
    byUnit.set(office.jurisdictionKey, group);
  }
  const vtd = parse.districts.filter((d) => d.key.startsWith('tiger:vtd:'));
  return {
    counties: unique(
      parse.jurisdictions.filter((u) => u.kind === 'county'),
      (u) => fold(u.name),
    ),
    areas: unique(
      parse.districts.filter((d) => d.key.startsWith('tiger:county:')),
      (d) => d.jurisdictionKey,
    ),
    units: unique(parse.jurisdictions, (u) => u.key),
    districts: unique(parse.districts, (d) => d.key),
    texasLabels: unique(
      parse.districts.filter((d) => d.key.startsWith(TX_26P.prefix)),
      (d) => d.key.slice(0, TX_26P.prefix.length + 5) + '|' + d.name,
    ),
    labelled: unique(
      vtd,
      (d) =>
        d.key.slice(0, 15) +
        '|' +
        label(/^Precinct (.+) \(2020 map\)$/u.exec(d.name)?.[1] ?? '', parse.state),
    ),
    byUnit,
    slugs: unique(parse.offices, (o) => o.slug),
    calendar: unique(parse.elections, (e) => e.officeSlug + '|' + e.date),
    elections: unique(parse.elections, (e) => e.key),
  };
}
const indexes = new WeakMap<ParseContext, ReturnType<typeof indexOf>>();

// Undefined means the prior county-only form is still active. A null result
// must never fall through to a county fallback, even in a one-precinct county.
export function precinctContest(
  parse: ParseContext,
  input: Contest,
): ContestElection | null | undefined {
  const { state, county, party, precinct, date, kind } = input;
  if (parse.state !== state || !parties[state].includes(party)) return null;
  let index = indexes.get(parse);
  if (!index) {
    index = indexOf(parse);
    indexes.set(parse, index);
  }
  const u = index.counties.get(fold(county));
  if (!u || index.units.get(u.key) !== u) return null;
  const area = index.areas.get(u.key),
    fips = area?.key.slice('tiger:county:'.length);
  if (
    !area ||
    !fips ||
    !(state === 'ID' ? /^16\d{3}$/u : /^48\d{3}$/u).test(fips) ||
    area.name !== u.name ||
    index.districts.get(area.key) !== area
  )
    return null;
  const unit = 'party:' + state + ':' + fips + ':' + party;
  const offices = index.byUnit.get(unit) ?? [];
  const legacy = 'county_approx:' + unit;
  if (offices.length === 1 && offices[0]?.districtKey === legacy) return undefined;
  const texas = state === 'TX' && offices.some((o) => o.districtKey.startsWith(TX_26P.prefix));
  const prefix = 'tiger:vtd:' + fips;
  if (
    !precinct ||
    !label(precinct, state) ||
    label(precinct, state) === '0' ||
    !offices.length ||
    offices.some((o) =>
      texas
        ? texasPrecinct(o.districtKey)?.county !== fips
        : !o.districtKey.startsWith(prefix) ||
          !/^[0-9A-Za-z./-]{6}$/u.test(o.districtKey.slice(prefix.length)),
    ) ||
    (kind !== 'primary' && !(state === 'TX' && kind === 'primary_runoff'))
  )
    return null;
  const authority = index.units.get(unit);
  const name = u.name + ' ' + party.charAt(0).toUpperCase() + party.slice(1) + ' Party';
  if (authority?.kind !== 'party' || authority.name !== name) return null;
  let district;
  let texasCode: string | null = null;
  if (texas) {
    if (date !== (kind === 'primary' ? '2026-03-03' : '2026-05-26')) return null;
    const upper = precinct.toUpperCase();
    const hyph = /^0*([1-9]\d?)-([0-9A-Z])$/u.exec(upper);
    if (hyph?.[1] && hyph[2]) {
      texasCode = hyph[1].padStart(2, '0') + '-' + hyph[2];
    } else if (/^\d{1,4}$/u.test(upper)) {
      texasCode = upper.padStart(4, '0');
    } else if (
      /^0*[1-9A-Z][0-9A-Z]{0,3}$/u.test(upper) &&
      /[A-Z]/u.test(upper) &&
      /[0-9]/u.test(upper.replace(/^0+/u, ''))
    ) {
      const stripped = upper.replace(/^0+/u, '');
      texasCode = stripped.length <= 4 ? stripped.padStart(4, '0') : null;
    }
    const key = texasCode ? texasKey(fips, texasCode) : null;
    if (!key || !texasCode) return null;
    district = index.districts.get(key);
    if (
      district?.name !== texasTitle(texasCode) ||
      index.texasLabels.get(TX_26P.prefix + fips + '|' + district.name) !== district
    )
      return null;
  } else district = index.labelled.get(prefix + '|' + label(precinct, state));
  if (
    !district ||
    district.jurisdictionKey !== 'state:' + state ||
    index.districts.get(district.key) !== district
  )
    return null;
  if (!texas && state === 'TX' && /[a-z]/iu.test(precinct)) {
    if (/^0/u.test(precinct)) return null;
    const code = precinct.toUpperCase().padStart(6, '0');
    if (district.key !== prefix + code || district.name !== 'Precinct ' + code + ' (2020 map)')
      return null;
  }
  const matches = offices.filter((o) => o.districtKey === district.key);
  const office = matches[0];
  const title =
    name +
    (state === 'ID' ? ' Precinct Committeeman, ' : ' Precinct Chair, ') +
    (texas && texasCode ? 'Precinct ' + texasCode : district.name.replace(/ \(2020 map\)$/u, ''));
  if (
    matches.length !== 1 ||
    !office?.slug ||
    office.title !== title ||
    office.placeholder ||
    office.seats !== 1 ||
    index.slugs.get(office.slug) !== office
  )
    return null;
  const election = index.calendar.get(office.slug + '|' + date);
  return election?.key &&
    election.kind === kind &&
    election.party === party &&
    index.elections.get(election.key) === election
    ? election
    : null;
}

export function filingPrecinct(
  row: AllowedFilingRow,
  parse: ParseContext,
  state: 'ID' | 'TX',
  kind: ElectionKind,
) {
  if (!row.party || !row.jurisdiction_text) return null;
  const county = fold(row.jurisdiction_text).replace(/ county$/u, '');
  const text = fold(row.office_text);
  let precinct: string | null = null;
  if (state === 'ID') {
    const m = /^precinct committeemen, ([a-z][a-z .'-]*?) - ([^,()]+)(?: \(([a-z]+)\))?$/u.exec(
      text,
    );
    if (
      m?.[1] === county &&
      m[2] &&
      (!m[3] || m[3] === row.party) &&
      row.district_text &&
      fold(row.district_text) === county + ' - ' + m[2]
    )
      precinct = m[2];
  } else {
    const m =
      /^([a-z][a-z .'-]*?) - precinct chair for pchr_([a-z0-9][a-z0-9 .-]{0,5})_(dem|rep)$/u.exec(
        text,
      );
    if (
      text.includes('pchr_') &&
      (!m || m[1] !== county || m[3] !== row.party.slice(0, 3) || row.district_text !== null)
    )
      return null;
    if (
      m?.[2] &&
      /^(?:\d{1,6}|[0-9a-z]{1,4}|[0-9]{1,2}-[0-9a-z])$/u.test(m[2]) &&
      !/^0+$/u.test(m[2])
    )
      precinct = m[2];
  }
  const result = precinctContest(parse, {
    state,
    county: county + ' county',
    party: row.party,
    precinct,
    date: row.election_date,
    kind,
  });
  return result === undefined ? undefined : (result?.officeSlug ?? null);
}
