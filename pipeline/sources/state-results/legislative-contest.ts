// A source must independently identify a general election. This checks its calendar,
// but never makes a certification decision or creates an election key.
import { novemberElectionDay } from '@citizenrun/rules';
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest, ResultContestSource } from './contest.ts';
import type { ContestTally, ResultsState } from './types.ts';

export function bindGeneral(
  officeSlug: string,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  const year = Number(electionDate.slice(0, 4));
  if (
    !/^20\d{2}-11-\d{2}$/u.test(electionDate) ||
    year < 2018 ||
    year % 2 !== 0 ||
    electionDate > parse.today ||
    electionDate !== novemberElectionDay(year)
  )
    return null;
  const offices = parse.offices.filter((o) => o.slug === officeSlug);
  if (!officeSlug || offices.length !== 1 || offices[0]?.placeholder !== false) return null;
  const elections = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate,
  );
  const [election] = elections;
  if (
    elections.length > 1 ||
    (election && (election.kind !== 'general' || election.party !== null || !election.key))
  )
    return null;
  return { officeSlug, kind: 'general', party: null, electionKey: election?.key ?? null };
}

type Chamber = 'state-house' | 'state-senate';
type Seat = { chamber: Chamber; district: string; label: string; seats: number };

// W.S. 28-2-117(b) and 29 Del. C. § 806. The Wyoming 2026 export also names
// Senate District 6, which has no regular election that year. Never infer a special.
const DE_GROUP_A = new Set([1, 5, 7, 8, 9, 12, 13, 14, 15, 19, 20]);

function numbered(state: 'WY' | 'DE', tally: ContestTally, year: number): Seat | null {
  if (
    tally.jurisdictionText !== null ||
    tally.districtText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1)
  )
    return null;
  const match = (
    state === 'WY'
      ? /^(House|Senate) District ([1-9]\d?)$/u
      : /^State (Representative|Senator) District ([1-9]\d?)$/u
  ).exec(tally.contestName);
  if (!match) return null;
  const upper = match[1] === 'Senate' || match[1] === 'Senator';
  const number = Number(match[2]);
  if (state === 'WY') {
    if (number > (upper ? 31 : 62)) return null;
    if (upper && (number % 2 === 1) !== (year % 4 === 2)) return null;
  } else {
    if (number > (upper ? 21 : 41)) return null;
    if (upper && year !== 2022 && DE_GROUP_A.has(number) !== (year === 2026)) return null;
  }
  const fips = state === 'WY' ? '56' : '10';
  return {
    chamber: upper ? 'state-senate' : 'state-house',
    district: 'tiger:' + (upper ? 'sldu:' : 'sldl:') + fips + String(number).padStart(3, '0'),
    label: String(number),
    seats: 1,
  };
}

function foldVtDistrict(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/-/gu, ' ')
    .replace(/\b(north|south)\s+(east|west)\b/gu, '$1$2')
    .replace(/\s+/gu, ' ');
}

// The Vermont archive reports the district by name, and sometimes a sole
// reporting town. Only districtText names the seat.
function vermont(tally: ContestTally, parse: ParseContext): Seat | null {
  if (!tally.districtText || !tally.magnitude) return null;
  const upper = tally.contestName === 'State Senate';
  const prefix = upper ? 'tiger:sldu:50' : 'tiger:sldl:50';
  const suffix = upper ? ' Senatorial District' : ' State House District';
  const wanted = foldVtDistrict(tally.districtText);
  const matches = parse.districts.filter((d) => {
    if (d.jurisdictionKey !== 'state:VT' || !d.key.startsWith(prefix) || !d.name.endsWith(suffix))
      return false;
    return foldVtDistrict(d.name.slice(0, -suffix.length)) === wanted;
  });
  const [district] = matches;
  if (
    !district ||
    matches.length !== 1 ||
    parse.districts.filter((d) => d.key === district.key).length !== 1
  )
    return null;
  return {
    chamber: upper ? 'state-senate' : 'state-house',
    district: district.key,
    label: district.key.slice(prefix.length),
    seats: tally.magnitude,
  };
}

// Only the measured primary ballots. The party belongs to the contest heading,
// never to the candidates. An older ballot can predate the election window.
const PRIMARIES = new Map([
  ['2022-08-16', 'WY'],
  ['2024-08-20', 'WY'],
  ['2026-08-18', 'WY'],
  ['2022-09-13', 'DE'],
  ['2024-09-10', 'DE'],
  ['2026-09-15', 'DE'],
  ['2022-08-09', 'VT'],
  ['2024-08-13', 'VT'],
  ['2026-08-11', 'VT'],
]);

const VT_PRIMARY_PARTIES: Readonly<Record<string, string>> = {
  Democratic: 'democratic',
  Republican: 'republican',
  Progressive: 'progressive',
  Libertarian: 'libertarian',
};

/** Undefined delegates unrelated offices to the existing inventory. Null refuses a legislative match. */
export function resolveLegislativeContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  source?: ResultContestSource,
): ResolvedResultContest | null | undefined {
  if (state !== 'DE' && state !== 'WY' && state !== 'VT') return undefined;
  if (
    state === 'VT'
      ? !['State Representative', 'State Senate'].includes(tally.contestName)
      : state === 'WY'
        ? !/^(?:House|Senate) District\b/u.test(tally.contestName)
        : !/^State (?:Representative|Senator) District\b/u.test(tally.contestName)
  )
    return undefined;
  if (
    parse.state !== state ||
    source?.id !== state.toLowerCase() + '-sos-results' ||
    source.resolver !== 'inventory' ||
    source.severalPerDate === true ||
    !tally.candidates.some((c) => !c.writeIn) ||
    electionDate > parse.today ||
    !/^(?:2022|2024|2026)-\d{2}-\d{2}$/u.test(electionDate)
  )
    return null;
  const year = Number(electionDate.slice(0, 4));
  const seat = state === 'VT' ? vermont(tally, parse) : numbered(state, tally, year);
  if (!seat) return null;
  const offices = parse.offices.filter(
    (o) => o.officeTypeId === seat.chamber && o.districtKey === seat.district,
  );
  const [office] = offices;
  const title = seat.chamber === 'state-house' ? 'State Representative' : 'State Senator';
  if (
    !office ||
    offices.length !== 1 ||
    office.jurisdictionKey !== 'state:' + state ||
    office.placeholder ||
    office.seats !== seat.seats ||
    office.title !== title + ', District ' + seat.label
  )
    return null;
  const label = state === 'DE' ? String(year) + ' General Election' : 'General Election';
  if (tally.electionLabel === label && tally.partyText === null)
    return bindGeneral(office.slug, electionDate, parse);
  if (
    PRIMARIES.get(electionDate) !== state ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  const primaryLabel =
    state === 'WY' || state === 'VT'
      ? 'Primary Election'
      : year === 2022
        ? '2022 State Primary Election'
        : String(year) + ' Primary Election';
  const suffix = state === 'DE' ? ' Party' : '';
  const party =
    state === 'VT'
      ? tally.partyText !== null
        ? (VT_PRIMARY_PARTIES[tally.partyText] ?? null)
        : null
      : tally.partyText === 'Republican' + suffix
        ? 'republican'
        : tally.partyText === 'Democratic' + suffix
          ? 'democratic'
          : null;
  if (!party || tally.electionLabel !== primaryLabel) return null;
  const calendar = parse.elections.filter(
    (e) => e.officeSlug === office.slug && e.date === electionDate,
  );
  const matches = calendar.filter((e) => e.kind === 'primary' && e.party === party);
  if (
    calendar.length &&
    (matches.length !== 1 || !matches[0]?.key || calendar.some((e) => e.kind !== 'primary'))
  )
    return null;
  return { officeSlug: office.slug, kind: 'primary', party, electionKey: matches[0]?.key ?? null };
}
