// The City Board publishes district-wide recaps and, for crossover districts,
// partial county files. Only the reviewed district-wide file can place a result.
import { parse } from 'csv-parse/sync';
import type { ParseContext } from '../../filings/types.ts';
import type { ResolvedResultContest } from './contest.ts';
import { downloadExport, listStoredExports } from './store.ts';
import { ResultsFormatError, ResultsFetchError } from './types.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const id = 'ny-nyc-boe-results';
const date = '2025-11-04';
const folder =
  'https://vote.nyc/sites/default/files/pdf/election_results/2025/20251104General%20Election/';
const counties = ['New York', 'Bronx', 'Kings', 'Queens', 'Richmond'];
const crossing = new Map([
  [8, ['New York', 'Bronx']],
  [22, ['Bronx', 'Queens']],
  [34, ['Kings', 'Queens']],
  [50, ['Kings', 'Richmond']],
]);
const modes = ['Public Counter', 'Manually Counted Emergency', 'Absentee / Military', 'Affidavit'];
const cert = 'We certify this statement to be correct';
const statement = 'General Election 2025 - 11/04/2025';
type Scope = {
  url: string;
  office: string;
  area: string;
  county: string | null;
  subtotals: readonly string[] | null;
  title: string;
  district: string;
  type: string;
};
function ordinal(n: number) {
  const ending = n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return String(n) + ending;
}

function reports(): Scope[] {
  const rows: Scope[] = [];
  function add(
    code: number,
    number: number,
    county: string | null,
    office: string,
    area: string,
    title: string,
    district: string,
    type: string,
    subtotals: readonly string[] | null,
  ) {
    const prefix =
      String(county ? counties.indexOf(county) + 1 : 0).padStart(3, '0') +
      String(code).padStart(3, '0') +
      String(number).padStart(5, '0');
    const name = county ?? (area === 'Citywide' ? 'Citywide' : 'Crossover');
    const url =
      folder + encodeURIComponent(prefix + name + ' ' + office + ' ' + area + ' Recap.csv');
    rows.push({ url, office, area, county, subtotals, title, district, type });
  }
  for (const [code, name, title, type] of [
    [1, 'Mayor', 'Mayor', 'mayor'],
    [2, 'Public Advocate', 'Public Advocate', 'city-officer'],
    [3, 'City Comptroller', 'Comptroller', 'city-officer'],
  ] as const)
    add(
      code,
      0,
      null,
      name,
      'Citywide',
      'New York city ' + title,
      'tiger:place:3651000',
      type,
      counties,
    );
  for (const [i, county] of counties.entries()) {
    const district = 'county_union:NY:nyc-borough-' + county.toLowerCase().replace(' ', '-');
    add(
      9,
      10 + i,
      county,
      'Borough President',
      county,
      county + ' Borough President',
      district,
      'county-executive',
      null,
    );
    if (county === 'New York' || county === 'Kings')
      add(
        8,
        10 + i,
        county,
        'District Attorney',
        county,
        county + ' County District Attorney',
        district,
        'district-attorney',
        null,
      );
  }
  for (let n = 1; n <= 51; n++) {
    const parts = crossing.get(n);
    const county = parts
      ? null
      : n <= 10
        ? 'New York'
        : n <= 18
          ? 'Bronx'
          : n <= 32
            ? 'Queens'
            : n <= 48
              ? 'Kings'
              : 'Richmond';
    add(
      11,
      n,
      county,
      'Member of the City Council',
      ordinal(n) + ' Council District',
      'New York city Council Member, District ' + String(n),
      'ward:3651000:district-' + String(n),
      'city-council',
      parts ?? null,
    );
  }
  return rows;
}
export const nycRecaps = reports();
const byUrl = new Map(nycRecaps.map((s) => [s.url, s]));
function header(s: Scope) {
  return (
    'Statement and Return Report for Certification ' +
    statement +
    ' ' +
    (s.county ? s.county + ' County' : 'Crossover') +
    ' - All Parties and Independent Bodies ' +
    s.office +
    ' ' +
    s.area +
    ' Vote for 1'
  );
}
function bad(): never {
  throw new ResultsFormatError(id, 'Unverified city canvass');
}
function value(s: string | undefined) {
  if (!s || !/^(?:0|[1-9]\d{0,2}(?:,\d{3})*)$/u.test(s)) bad();
  const n = Number(s.replaceAll(',', ''));
  if (!Number.isSafeInteger(n)) bad();
  return n;
}
function addTo(out: Map<string, number>, key: string, n: number) {
  out.set(key, (out.get(key) ?? 0) + n);
}
type Rows = readonly (readonly string[])[];
// Four ballot modes, then ballot lines. The board also reports subdivisions with no votes.
function subtotal(rows: Rows) {
  const first = rows[0];
  if (
    !first ||
    rows.length < 4 ||
    first[6] !== 'Total Ballots' ||
    first[10] !== 'Total Applicable Ballots' ||
    first[8] !== 'Less - Inapplicable Federal/Special Presidential Ballots'
  )
    bad();
  const ballots = modes.reduce((sum, kind, i) => {
    const row = rows[i];
    if (row?.[4] !== kind) bad();
    return sum + value(row[5]);
  }, 0);
  const eligible = value(first[11]);
  if (ballots !== value(first[7]) || ballots - value(first[9]) !== eligible) bad();
  if (
    (first[14] !== 'Unrecorded' && (first[14] !== '' || first[15] !== '')) ||
    rows.some((row) => row[14] !== first[14] || row[15] !== first[15])
  )
    bad();
  const missing = first[14] === 'Unrecorded' ? value(first[15]) : 0;
  const totals = new Map<string, number>();
  let votes = 0;
  for (const row of rows.slice(4)) {
    const name = row[4];
    if (!name || row[12] !== 'Total Votes' || value(row[13]) !== eligible - missing) bad();
    const n = value(row[5]);
    if (name.endsWith(' (Write-In)')) addTo(totals, 'write-in', n);
    else {
      if (totals.has(name) || !/^.{1,200} \([^()]+\)$/u.test(name)) bad();
      totals.set(name, n);
    }
    votes += n;
  }
  if (votes + missing !== eligible) bad();
  return { totals, ballots, eligible, missing };
}

function candidateTally(s: Scope, votes: Map<string, number>): ContestTally {
  const byName = new Map<string, { votes: number; lines: Set<string> }>();
  const writeInTotal = votes.get('write-in') ?? 0;
  for (const [line, n] of votes) {
    if (line === 'write-in') continue;
    const split = line.lastIndexOf(' (');
    const name = line.slice(0, split).trimEnd(),
      party = line.slice(split + 2, -1);
    if (!name.trim() || !party.trim() || name !== name.trim()) bad();
    const c = byName.get(name) ?? { votes: 0, lines: new Set<string>() };
    c.votes += n;
    c.lines.add(party);
    byName.set(name, c);
  }
  // Fusion voting: sum the exact printed name across lines. Multiple
  // endorsements do not establish a single personal party affiliation.
  const candidates = [...byName].map(([name, c]) => ({
    name,
    votes: c.votes,
    writeIn: false,
    partyText: c.lines.size === 1 ? ([...c.lines][0] ?? null) : null,
  }));
  const top = candidates.map((c) => c.votes).sort((a, b) => b - a);
  // Do not publish a winner or margin if omitted write-in identities could alter it.
  if (!top.length || writeInTotal >= (top[1] ?? top[0] ?? 0) || top[0] === top[1]) bad();
  return {
    contestName: s.office,
    jurisdictionText: 'New York city',
    districtText: s.area,
    partyText: null,
    electionLabel: statement,
    magnitude: 1,
    candidates,
    writeInTotal,
  };
}

export function readNycRecap(raw: Uint8Array, day: string, url?: string): ContestTally {
  if (day !== date) bad();
  let rows: string[][];
  try {
    rows = parse(Buffer.from(raw), {
      bom: true,
      skip_empty_lines: true,
      max_record_size: 6000,
    });
  } catch {
    bad();
  }
  const heading = rows[0]?.[2]?.replace(/\s+/gu, ' ').trim();
  const s =
    url === undefined ? nycRecaps.find((scope) => header(scope) === heading) : byUrl.get(url);
  if (!s || heading !== header(s)) bad();
  const total =
    'Total for ' + s.office + ' (' + s.area + ')' + (s.county ? ' - ' + s.county + ' County' : '');
  const groups = new Map<string, string[][]>();
  let last = '';
  for (const row of rows) {
    const scope = row[3];
    if (
      !scope ||
      row.length !== (s.county ? 26 : 23) ||
      row[2]?.replace(/\s+/gu, ' ').trim() !== heading ||
      !row[s.county ? 18 : 17]?.startsWith(cert + ',') ||
      !row[s.county ? 18 : 17]?.endsWith('December 2, 2025.')
    )
      bad();
    if (last !== scope) {
      if (groups.has(scope) || last === total) bad();
      groups.set(scope, []);
      last = scope;
    }
    groups.get(scope)?.push(row);
  }
  if (last !== total || groups.size < 2) bad();
  const result = subtotal(groups.get(total) ?? []);
  groups.delete(total);
  const sum = new Map<string, number>();
  if (
    s.subtotals &&
    (s.subtotals.length !== groups.size || s.subtotals.some((c) => !groups.has(c + ' County')))
  )
    bad();
  let ballots = 0,
    missing = 0,
    eligible = 0;
  for (const [area, lines] of groups) {
    if (!s.subtotals && !/^Assembly District [1-9]\d{0,2}$/u.test(area)) bad();
    const part = subtotal(lines);
    ballots += part.ballots;
    missing += part.missing;
    eligible += part.eligible;
    for (const [line, n] of part.totals) addTo(sum, line, n);
  }
  if (ballots !== result.ballots || missing !== result.missing || eligible !== result.eligible)
    bad();
  for (const line of new Set([...sum.keys(), ...result.totals.keys()]))
    if ((sum.get(line) ?? 0) !== (result.totals.get(line) ?? 0)) bad();
  return candidateTally(s, result.totals);
}

export function resolveNycRecap(
  tally: ContestTally,
  day: string,
  url: string,
  ctx: ParseContext,
): ResolvedResultContest | null {
  const s = byUrl.get(url);
  if (
    !s ||
    day !== date ||
    ctx.state !== 'NY' ||
    tally.contestName !== s.office ||
    tally.districtText !== s.area ||
    tally.jurisdictionText !== 'New York city' ||
    tally.magnitude !== 1 ||
    tally.electionLabel !== statement ||
    tally.partyText !== null
  )
    return null;
  const found = ctx.offices.filter(
    (o) =>
      o.jurisdictionKey === 'census:194805' &&
      o.districtKey === s.district &&
      o.officeTypeId === s.type &&
      o.title === s.title,
  );
  const office = found[0];
  if (found.length !== 1 || !office || office.placeholder || office.seats !== 1) return null;
  const elections = ctx.elections.filter((e) => e.officeSlug === office.slug && e.date === date);
  const election = elections[0];
  if (
    elections.length > 1 ||
    (election && (election.kind !== 'general' || election.party !== null))
  )
    return null;
  return {
    officeSlug: office.slug,
    kind: 'general',
    party: null,
    electionKey: election?.key ?? null,
  };
}

export const nycSource: StateResultsSource = {
  id,
  state: 'NY',
  status: 'export',
  severalPerDate: true,
  resolver: 'inventory',
  certifiedLabel: cert,
  parserVersion: 1,
  listDates: () => Promise.resolve([date]),
  expectedExportUrls: (day) => (day === date ? nycRecaps.map((s) => s.url) : []),
  async fetchDate(ctx, day) {
    if (day !== date || ctx.today <= '2025-12-02') return null;
    const existing = new Map((await listStoredExports(ctx, nycSource)).map((e) => [e.url, e]));
    let first = null;
    let incomplete = false;
    for (const s of nycRecaps) {
      const previous = existing.get(s.url) ?? null;
      if (previous !== null) {
        first ??= previous;
        continue;
      }
      const stored = await downloadExport(ctx, nycSource, {
        date,
        url: s.url,
        fileName: s.url.slice(folder.length, folder.length + 11) + '.csv',
        previous,
      });
      if (stored === null) incomplete = true;
      first ??= stored;
    }
    if (incomplete) throw new ResultsFetchError(id, 'missing reviewed contest');
    return first;
  },
  parse: (raw, day) => Promise.resolve().then(() => [readNycRecap(raw, day)]),
  parseStored: (stored, raw) =>
    Promise.resolve().then(() => [readNycRecap(raw, stored.date, stored.url)]),
};
