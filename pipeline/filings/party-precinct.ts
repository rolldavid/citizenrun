// A filing or a return names a precinct within one county and party. A voted-on
// district name is not a GEOID suffix. Do not infer that its map is unchanged.
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { normaliseOfficeText as fold } from './filing-key.ts';
import type { ContestElection, ParseContext } from './types.ts';

const officeType = 'party-precinct-committee';
const parties = {
  ID: ['constitution', 'democratic', 'libertarian', 'republican'],
  TX: ['democratic', 'republican'],
};

function label(text: string) {
  // Retain punctuation, word order and every nonnumeric character. A collision
  // (e.g. both 02 and 2) must be resolved by the publisher, never by order.
  return fold(text).replace(/^0+(?=\d+$)/u, '');
}

type Contest = {
  state: 'ID' | 'TX';
  county: string;
  party: string;
  precinct: string | null;
  date: string;
  kind: ElectionKind;
};

// Undefined means the prior county-only form is still active. A null result
// must never fall through to a county fallback, even in a one-precinct county.
export function precinctContest(
  parse: ParseContext,
  input: Contest,
): ContestElection | null | undefined {
  const { state, county, party, precinct, date, kind } = input;
  if (parse.state !== state || !parties[state].includes(party)) return null;
  const counties = parse.jurisdictions.filter(
    (u) => u.kind === 'county' && fold(u.name) === fold(county),
  );
  const u = counties[0];
  if (!u || counties.length !== 1) return null;
  const areas = parse.districts.filter(
    (d) => d.jurisdictionKey === u.key && d.key.startsWith('tiger:county:'),
  );
  const area = areas[0],
    fips = area?.key.slice('tiger:county:'.length);
  if (
    !area ||
    areas.length !== 1 ||
    !fips ||
    !(state === 'ID' ? /^16\d{3}$/u : /^48\d{3}$/u).test(fips) ||
    area.name !== u.name ||
    parse.districts.filter((d) => d.key === area.key).length !== 1
  )
    return null;
  const unit = 'party:' + state + ':' + fips + ':' + party;
  const offices = parse.offices.filter(
    (o) => o.jurisdictionKey === unit && o.officeTypeId === officeType,
  );
  const legacy = 'county_approx:' + unit;
  if (offices.length === 1 && offices[0]?.districtKey === legacy) return undefined;
  const prefix = 'tiger:vtd:' + fips;
  if (
    !precinct ||
    !label(precinct) ||
    label(precinct) === '0' ||
    !offices.length ||
    offices.some(
      (o) =>
        !o.districtKey.startsWith(prefix) ||
        !/^[0-9A-Za-z./-]{6}$/u.test(o.districtKey.slice(prefix.length)),
    ) ||
    (kind !== 'primary' && !(state === 'TX' && kind === 'primary_runoff'))
  )
    return null;
  const units = parse.jurisdictions.filter((j) => j.key === unit);
  const name = u.name + ' ' + party.charAt(0).toUpperCase() + party.slice(1) + ' Party';
  if (units.length !== 1 || units[0]?.kind !== 'party' || units[0].name !== name) return null;
  const wanted = label(precinct);
  const districts = parse.districts.filter(
    (d) =>
      d.key.startsWith(prefix) &&
      label(/^Precinct (.+) \(2020 map\)$/u.exec(d.name)?.[1] ?? '') === wanted,
  );
  const district = districts[0];
  if (
    !district ||
    districts.length !== 1 ||
    district.jurisdictionKey !== 'state:' + state ||
    parse.districts.filter((d) => d.key === district.key).length !== 1
  )
    return null;
  const matches = offices.filter((o) => o.districtKey === district.key);
  const office = matches[0];
  const title =
    name +
    (state === 'ID' ? ' Precinct Committeeman, ' : ' Precinct Chair, ') +
    district.name.replace(/ \(2020 map\)$/u, '');
  if (
    matches.length !== 1 ||
    !office?.slug ||
    office.title !== title ||
    office.placeholder ||
    office.seats !== 1 ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  const calendar = parse.elections.filter((e) => e.officeSlug === office.slug && e.date === date);
  const election = calendar[0];
  return calendar.length === 1 &&
    election?.key &&
    election.kind === kind &&
    election.party === party &&
    parse.elections.filter((e) => e.key === election.key).length === 1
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
    const m = /^([a-z][a-z .'-]*?) - precinct chair for pchr_(\d{1,6})_(dem|rep)$/u.exec(text);
    if (
      m?.[1] === county &&
      m[2] &&
      Number(m[2]) > 0 &&
      m[3] === row.party.slice(0, 3) &&
      row.district_text === null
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
