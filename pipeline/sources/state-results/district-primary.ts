// Reviewed statewide primary exports on post-2021 maps. The party is a property
// of this ballot. A party nomination proves neither election nor service.
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest, ResultContestSource } from './contest.ts';
import type { ContestTally } from './types.ts';
import { singleSeatVotes } from './whole-place.ts';

type State = 'CO' | 'RI' | 'CT';
type Layer = 'cd' | 'sldu' | 'sldl';
const archives = {
  CO: {
    source: 'co-sos-results',
    fips: '08',
    days: ['2022-06-28', '2024-06-25'],
    parties: ['Democratic Party', 'Republican Party'],
    cd: 8,
    sldl: 65,
    sldu: 35,
  },
  RI: {
    source: 'ri-boe-results',
    fips: '44',
    days: ['2022-09-13', '2024-09-10', '2026-09-08'],
    parties: ['DEM', 'REP'],
    cd: 2,
    sldl: 75,
    sldu: 38,
  },
  CT: {
    source: 'ct-sots-results',
    fips: '09',
    days: ['2022-08-09', '2024-08-13', '2026-08-11'],
    parties: ['Democratic', 'Republican'],
    cd: 5,
    sldl: 151,
    sldu: 36,
  },
};
// The two staggered sets on Colorado's 2022 and 2024 primary ballots.
const coSenate2022 = new Set([1, 3, 4, 7, 8, 9, 11, 15, 20, 22, 24, 25, 27, 30, 32, 34, 35]);
function seat(
  state: State,
  t: ContestTally,
  day: string,
  url: string,
): { layer: Layer; number: number } | null {
  if (state === 'CO') {
    const site = day === '2022-06-28' ? '113964' : '121727';
    if (
      t.electionLabel !== day.slice(0, 4) + ' Primary' ||
      t.magnitude !== 1 ||
      t.districtText !== null ||
      /^https:\/\/results\.enr\.clarityelections\.com\/CO\/(\d+)\/\d{1,12}\/reports\/detailxml\.zip$/u.exec(
        url,
      )?.[1] !== site
    )
      return null;
    const m =
      /^(State Senator|State Representative|Representative to the (118|119)th United States Congress) - District ([1-9]\d?) - (Democratic Party|Republican Party)$/u.exec(
        t.contestName,
      );
    if (!m || m[4] !== t.partyText || (m[2] && m[2] !== (day === '2022-06-28' ? '118' : '119')))
      return null;
    const number = Number(m[3]);
    if (m[1] === 'State Senator' && coSenate2022.has(number) !== (day === '2022-06-28'))
      return null;
    return { layer: m[2] ? 'cd' : m[1] === 'State Senator' ? 'sldu' : 'sldl', number };
  }
  if (state === 'RI') {
    const m =
      /^(Senator in General Assembly|Representative in General Assembly|Representative in Congress) District ([1-9]\d?)$/u.exec(
        t.contestName,
      );
    if (
      !m?.[2] ||
      t.electionLabel !== 'Statewide Primary' ||
      t.magnitude !== 1 ||
      t.districtText !== 'District ' + m[2]
    )
      return null;
    return {
      layer:
        m[1] === 'Representative in Congress'
          ? 'cd'
          : m[1] === 'Senator in General Assembly'
            ? 'sldu'
            : 'sldl',
      number: Number(m[2]),
    };
  }
  if (
    t.electionLabel !== 'Primary' ||
    t.magnitude !== null ||
    !t.districtText ||
    !/^[1-9]\d{0,2}$/u.test(t.districtText)
  )
    return null;
  const layer =
    t.contestName === 'Representative in Congress'
      ? 'cd'
      : t.contestName === 'State Senator'
        ? 'sldu'
        : t.contestName === 'State Representative'
          ? 'sldl'
          : null;
  return layer ? { layer, number: Number(t.districtText) } : null;
}

// Local and statewide primary contests continue through their regular maps.
export function districtPrimary(
  state: State,
  t: ContestTally,
  day: string,
  url: string,
  parse: ParseContext,
  source: ResultContestSource,
): ResolvedResultContest | null | undefined {
  if (
    !t.electionLabel?.endsWith('Primary') ||
    !/^(State Representative|State Senator|Representative in Congress|Representative in General Assembly|Senator in General Assembly|Representative to the)\b/u.test(
      t.contestName,
    )
  )
    return undefined;
  const archive = archives[state];
  if (
    source.id !== archive.source ||
    source.resolver !== 'inventory' ||
    source.severalPerDate === true ||
    parse.state !== state ||
    !parse.today ||
    day > parse.today ||
    !archive.days.includes(day) ||
    !singleSeatVotes(t) ||
    t.candidates.some((c) => c.writeIn || c.partyText !== (state === 'CO' ? null : t.partyText))
  )
    return null;
  const party =
    t.partyText === archive.parties[0]
      ? 'democratic'
      : t.partyText === archive.parties[1]
        ? 'republican'
        : null;
  const office = seat(state, t, day, url);
  if (!party || !office || office.number > archive[office.layer]) return null;
  // A single reporting town/county is not the district. Check only that it
  // is a recognized reporting unit of the statewide file.
  if (t.jurisdictionText !== null) {
    const place = t.jurisdictionText;
    // Colorado reports by county. Denver has a county layer but no separate county government.
    const matches =
      state === 'CO'
        ? parse.districts.filter(
            (d) => /^tiger:county:08\d{3}$/u.test(d.key) && d.name === place + ' County',
          )
        : parse.jurisdictions.filter(
            (j) =>
              (j.kind === 'city' && j.name === place + ' city') ||
              (j.kind === 'township' && j.name === place + ' town'),
          );
    if (matches.length !== 1) return null;
  }
  const { layer, number } = office;
  const district =
    'tiger:' + layer + ':' + archive.fips + String(number).padStart(layer === 'cd' ? 2 : 3, '0');
  const name =
    (layer === 'cd' ? 'Congressional' : layer === 'sldu' ? 'State Senate' : 'State House') +
    ' District ' +
    String(number);
  const areas = parse.districts.filter((d) => d.key === district);
  if (
    areas.length !== 1 ||
    areas[0]?.name !== name ||
    areas[0].jurisdictionKey !== 'state:' + state
  )
    return null;
  const type = layer === 'cd' ? 'us-house' : layer === 'sldu' ? 'state-senate' : 'state-house';
  const title =
    (layer === 'cd'
      ? 'U.S. Representative, Congressional'
      : (state === 'CO' ? 'Colorado ' : '') +
        (layer === 'sldu' ? 'State Senator,' : 'State Representative,')) +
    ' District ' +
    String(number);
  const choices = parse.offices.filter(
    (o) => o.officeTypeId === type && o.districtKey === district,
  );
  const [only] = choices;
  if (
    choices.length !== 1 ||
    !only?.slug ||
    only.placeholder ||
    only.seats !== 1 ||
    only.title !== title ||
    only.jurisdictionKey !== 'state:' + state ||
    parse.offices.filter((o) => o.slug === only.slug).length !== 1
  )
    return null;
  const calendar = parse.elections.filter((e) => e.officeSlug === only.slug && e.date === day);
  const same = calendar.filter((e) => e.party === party);
  if (
    calendar.length &&
    (same.length !== 1 || !same[0]?.key || calendar.some((e) => e.kind !== 'primary' || !e.party))
  )
    return null;
  return { officeSlug: only.slug, kind: 'primary', party, electionKey: same[0]?.key ?? null };
}
