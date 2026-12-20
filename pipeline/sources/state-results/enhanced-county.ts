// A county site's totals are sufficient only for a contest wholly within that county.
// Bind the reporting site and calendar before interpreting even an unqualified "Clerk".
import type { ParseContext } from '../../filings/types.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import type { ContestTally, ResultsState } from './types.ts';

const ballots = {
  ID: [
    {
      date: '2026-05-19',
      label: 'Primary Election - May 19, 2026',
      id: 'may2026',
      kind: 'primary',
    },
    {
      date: '2026-11-03',
      label: 'General Election - November 3, 2026',
      id: 'nov2026',
      kind: 'general',
    },
  ],
  WA: [
    { date: '2026-08-04', label: '2026 Primary', id: '20260804', kind: 'primary' },
    { date: '2026-11-03', label: '2026 General', id: '20261103', kind: 'general' },
  ],
} as const;

const types = new Map([
  ['Assessor', 'county-assessor'],
  ['Treasurer', 'county-treasurer'],
  ['Coroner', 'county-row-other'],
  ['Clerk of the District Court', 'county-clerk'],
  ['Clerk', 'county-clerk'],
  ['Sheriff', 'sheriff'],
  ['Auditor', 'county-row-other'],
  ['Prosecuting Attorney', 'district-attorney'],
]);

// Idaho's own contest map also names the county clerk as Clerk of the District Court.
// The primary export carries both a party suffix and a separate party column.
const idTitle =
  /^(County (?:Assessor|Coroner|Treasurer|Clerk)|Clerk of the District Court)(?: *- *(Republican|REP|Democratic|Libertarian))?$/u;
const waTitle =
  /^(?:County )?(Assessor|Treasurer|Coroner|Clerk|Sheriff|Auditor|Prosecuting Attorney)$/u;

export function resolveEnhancedCounty(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource | undefined,
  inventory: InventoryResolveContext | null,
): ResolvedResultContest | null | undefined {
  if (source?.id !== 'enhanced-voting' || (state !== 'ID' && state !== 'WA')) return undefined;
  const county = tally.jurisdictionText;
  const full = county ? county + ' ' : '';
  const prefixed = state === 'WA' && full !== '' && tally.contestName.startsWith(full);
  const text = prefixed ? tally.contestName.slice(full.length) : tally.contestName;
  if (prefixed && text.startsWith('County ')) return null;
  const match = (state === 'ID' ? idTitle : waTitle).exec(text);
  if (!match?.[1]) return undefined;
  const ballot = ballots[state].find(
    (b) => b.date === electionDate && b.label === tally.electionLabel,
  );
  if (
    !ballot ||
    electionDate > parse.today ||
    parse.state !== state ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    !inventory ||
    !county ||
    !/^[A-Za-z]+(?: [A-Za-z]+)* County$/u.test(county) ||
    tally.districtText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1)
  )
    return null;
  const host = state === 'ID' ? 'results.voteidaho.gov' : 'results.votewa.gov';
  const client = county.toLowerCase().replaceAll(' ', '-') + '-' + state.toLowerCase();
  if (sourceUrl !== `https://${host}/results/public/api/elections/${client}/${ballot.id}/data`)
    return null;
  let party: string | null = null;
  if (state === 'ID' && ballot.kind === 'primary') {
    const suffix = match[2] === 'REP' ? 'Republican' : match[2];
    if (!suffix || tally.partyText !== suffix) return null;
    party = suffix.toLowerCase();
  } else if (
    match[2] ||
    (tally.partyText !== null && !(state === 'ID' && tally.partyText === 'Nonpartisan'))
  ) {
    return null;
  }
  const counties = inventory.units.filter(
    (u) => u.kind === 'county' && u.name === county && u.active,
  );
  const [unit] = counties;
  const fips = unit?.countyGeoids[0];
  if (
    !unit ||
    !/^census:\d{6}$/u.test(unit.key) ||
    counties.length !== 1 ||
    unit.countyGeoids.length !== 1 ||
    !fips ||
    !(state === 'ID' ? /^16\d{3}$/u : /^53\d{3}$/u).test(fips)
  )
    return null;
  const jurisdictions = parse.jurisdictions.filter((u) => u.key === unit.key);
  if (
    jurisdictions.length !== 1 ||
    jurisdictions[0]?.kind !== 'county' ||
    jurisdictions[0].name !== county
  )
    return null;
  const districtKey = 'tiger:county:' + fips;
  const districts = parse.districts.filter((d) => d.key === districtKey);
  if (
    districts.length !== 1 ||
    districts[0]?.jurisdictionKey !== unit.key ||
    districts[0].name !== county
  )
    return null;
  const title =
    match[1] === 'County Clerk' ? 'Clerk of the District Court' : match[1].replace(/^County /u, '');
  const type = types.get(title);
  const offices = parse.offices.filter(
    (o) => o.jurisdictionKey === unit.key && o.officeTypeId === type && o.title === full + title,
  );
  const [office] = offices;
  if (
    !office ||
    offices.length !== 1 ||
    !office.slug ||
    office.placeholder ||
    office.seats !== 1 ||
    office.districtKey !== districtKey ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  const calendar = parse.elections.filter(
    (e) => e.officeSlug === office.slug && e.date === electionDate,
  );
  if (
    calendar.some((e) => e.kind !== ballot.kind || (party !== null && e.party === null)) ||
    (party === null && calendar.length !== 1)
  )
    return null;
  const matches = calendar.filter((e) => e.party === party);
  const electionKey = matches[0]?.key;
  if (matches.length !== 1 || !electionKey) return null;
  return { officeSlug: office.slug, kind: ballot.kind, party, electionKey };
}
