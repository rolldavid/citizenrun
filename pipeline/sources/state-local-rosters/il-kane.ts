// The live, appointment-inclusive clerk directory is the only service evidence.
// It is undated. Accept only its own "Elected" entries when the same office and
// person are independently corroborated in the current two-year cycle (10 ILCS
// 5/7-8(b)). Never fill an empty roster seat with a candidate or election result.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

const directory = 'il-kane-precinct-committeepersons';
const url =
  'https://applications.kanecountyil.gov/ElectionWebsite/en-us/PartyInfo/PrecinctCommitteemen';
const results = 'https://electionresults.kanecountyil.gov/';
const primary = results + '2026-03-17/Contests/';
const precincts = results + '2026-11-03/Precincts/';
const page = 'Precinct Committeepersons';
export const KANE_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'IL',
  name: page,
  publisher: 'Kane County Clerk',
  url,
  hosts: [new URL(url).hostname, new URL(results).hostname],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www2.kanecountyil.gov/Pages/webPolicy.aspx',
    sentence: null,
    readOn: '2026-12-20',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'selection'],
  notes:
    'Require an active clerk listing, current-cycle corroboration and the November precinct code. Omit undated appointments, changed township label sets and all contact columns.',
};

// Reviewed township inventories with the full same code set in the 2020
// model and both 2026 lists. This does not assert identical boundary shapes.
const townships = new Map<string, readonly [string, number]>([
  ['BIG ROCK', ['BR', 2]],
  ['BURLINGTON', ['BU', 1]],
  ['DUNDEE', ['DU', 35]],
  ['KANEVILLE', ['KA', 1]],
  ['ST. CHARLES', ['SC', 34]],
  ['VIRGIL', ['VI', 2]],
]);
function location(label: string) {
  const [, place, number] = /^([A-Z .]+) (\d{1,2})$/u.exec(label.toUpperCase()) ?? [];
  if (!place || !number) return null;
  const name = place === 'SAINT CHARLES' ? 'ST. CHARLES' : place;
  const town = townships.get(name);
  if (!town || Number(number) < 1 || Number(number) > town[1]) return null;
  const digits = number.padStart(2, '0');
  return {
    seat: name + ' ' + (town[1] >= 10 ? digits : String(Number(number))),
    code: town[0] + '00' + digits,
    district: 'tiger:vtd:1708900' + town[0] + digits,
  };
}
const unit = (party: string) => 'Kane County ' + party + ' Party';
const role = 'Precinct Committeeperson, Precinct ';
const validParty = (p: string) => p === 'Democratic' || p === 'Republican';
const inPeriod = (day: string) => day >= '2026-12-20' && day < '2028-01-01';
export function kaneTitle(name: string, title: string, seat: string | null) {
  return seat && title === role + seat && location(seat)?.seat === seat ? name + ' ' + title : null;
}
export function kaneDistrict(row: DirectoryHolder) {
  const [header, party, label, full, status, ...extra] = row.quote.split(' … ');
  const loc = label && location(label);
  return loc &&
    header === page &&
    party &&
    validParty(party) &&
    row.unit_name === unit(party) &&
    row.seat === loc.seat &&
    row.office_title === role + loc.seat &&
    full &&
    full === row.name &&
    holderName(full)?.full === full &&
    status === 'Elected' &&
    !extra.length
    ? loc.district
    : null;
}
export function kaneUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'name' | 'kind' | 'source_key' | 'state'>[],
  today: string,
) {
  if (
    !inPeriod(today) ||
    !inPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86400000) ||
    row.unit_kind !== null ||
    row.source_url !== url ||
    row.directory !== directory ||
    row.term_start !== null ||
    row.term_end !== null ||
    !kaneDistrict(row)
  )
    return null;
  const key =
    'party:IL:17089:' + (row.unit_name === unit('Democratic') ? 'democratic' : 'republican');
  return units.filter(
    (u) =>
      u.kind === 'party' && u.source_key === key && u.name === row.unit_name && u.state === 'IL',
  ).length === 1
    ? key
    : null;
}

function agrees(holder: HolderName, printed: string) {
  const candidate = holderName(printed);
  if (
    !candidate ||
    !holder.first ||
    !holder.last ||
    !candidate.first ||
    !candidate.last ||
    nameKey(candidate.first, null) !== nameKey(holder.first, null) ||
    nameKey(null, candidate.last) !== nameKey(null, holder.last) ||
    candidate.suffix !== holder.suffix
  )
    return false;
  if (holder.nickname && candidate.nickname) {
    if (nameKey(holder.nickname, null) !== nameKey(candidate.nickname, null)) return false;
  }
  const a = nameKey(holder.middle, null)?.replaceAll(' ', '') ?? '',
    b = nameKey(candidate.middle, null)?.replaceAll(' ', '') ?? '';
  return !a || !b || a === b || ((a.length === 1 || b.length === 1) && a[0] === b[0]);
}

function cycle(primaryHtml: string, novemberHtml: string) {
  const $ = load(primaryHtml),
    nov = load(novemberHtml);
  if (
    words($('title').text()) !== '2026 General Primary Contest Results - Kane County, IL' ||
    words($('h1').text()) !== '2026 General Primary Results - Official Contest Results' ||
    words(nov('title').text()) !== '2026 General Election - Precincts Reporting - Kane County, IL'
  )
    return null;
  const ids = nov('table a')
    .toArray()
    .map((a) => words(nov(a).text()))
    .filter((s) => /^[A-Z]{2}\d{4}$/u.test(s));
  const codes = new Set(ids);
  if (ids.length !== 292 || codes.size !== 292) return null;
  for (const [prefix, count] of townships.values()) {
    if (ids.filter((id) => id.startsWith(prefix)).length !== count) return null;
    for (let n = 1; n <= count; n++)
      if (!codes.has(prefix + String(n).padStart(4, '0'))) return null;
  }
  const heads = $('h2')
    .toArray()
    .filter((h) => words($(h).text()).startsWith('FOR PRECINCT COMMITTEEPERSON, '));
  if (heads.length !== 584) return null;
  const eligible = new Map<string, string | null>();
  for (const h of heads) {
    const [, label, party] =
      /^FOR PRECINCT COMMITTEEPERSON, ([A-Za-z .]+ \d{1,2}) - (DEM|REP)$/u.exec(
        words($(h).text()),
      ) ?? [];
    if (!label || !party) return null;
    const loc = location(label);
    if (!loc) continue;
    const key = loc.code + party;
    if (!codes.has(loc.code) || eligible.has(key)) return null;
    const lines = $(h).parent().find('table.results tr').toArray();
    const suffix = ' (' + party + ')';
    let winner: { name: string; votes: number } | null = null;
    let tie = false;
    let valid = lines.length > 0;
    for (const tr of lines) {
      const cells = $(tr).children('td');
      const person = words(cells.eq(0).text());
      const votesText = words(cells.eq(1).text());
      if (cells.length !== 3 || !person || !/^\d+(?:,\d{3})*$/u.test(votesText)) {
        valid = false;
        break;
      }
      const votes = Number(votesText.replaceAll(',', ''));
      if (!winner || votes > winner.votes) {
        winner = { name: person, votes };
        tie = false;
      } else if (votes === winner.votes) {
        tie = true;
      }
    }
    eligible.set(
      key,
      valid && !tie && winner && winner.votes > 0 && winner.name.endsWith(suffix)
        ? winner.name.slice(0, -suffix.length)
        : null,
    );
  }
  return eligible.size === 150 ? eligible : null;
}

const invalid = { kind: 'format', url, directory } as const;
export function parseKane(
  rosterHtml: string,
  primaryHtml: string,
  novemberHtml: string,
  today: string,
): DirectoryRead {
  if (!inPeriod(today)) return invalid;
  const $ = load(rosterHtml);
  const table = $('table'),
    lines = table.find('tr').toArray(),
    head = lines.shift();
  if (
    words($('title').text()) !== page ||
    table.length !== 1 ||
    !head ||
    $(head)
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()))
      .join('|') !== 'Party|Precinct|Name|Address|Phone|Appointed' ||
    lines.length < 292 ||
    lines.length > 584
  )
    return invalid;
  const eligible = cycle(primaryHtml, novemberHtml);
  if (!eligible) return invalid;
  const seen = new Set<string>(),
    kept: DirectoryRow[] = [];
  for (const line of lines) {
    const cells = $(line).children('td');
    if (cells.length !== 6) return invalid;
    const [party, label, full, status] = [0, 1, 2, 5].map((i) => words(cells.eq(i).text()));
    if (
      !party ||
      !validParty(party) ||
      !label ||
      !full ||
      (status !== 'Elected' && status !== 'Appointed')
    )
      return invalid;
    const loc = location(label);
    if (!loc) continue;
    const key = loc.code + party.toUpperCase().slice(0, 3);
    if (seen.has(key)) return invalid;
    seen.add(key);
    const candidate = eligible.get(key),
      holder = holderName(full);
    if (
      status !== 'Elected' ||
      !candidate ||
      !holder ||
      holder.full !== full ||
      !agrees(holder, candidate)
    )
      continue;
    kept.push(
      directoryRow({
        directory,
        unit: { state: 'IL', kind: null, name: unit(party), county: 'Kane County' },
        officeTitle: role + loc.seat,
        seat: loc.seat,
        holder,
        party,
        selection: 'elected',
        sourceUrl: url,
        quote: [page, party, label, full, status].join(' … '),
        readOn: today,
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(kept);
  return rows.length
    ? {
        kind: 'ok',
        directory,
        rows,
        counts: countsOf(rows, 3, droppedContact, lines.length - kept.length),
        refused: [],
        failed: [],
        unreadLines: [],
      }
    : invalid;
}

export async function readKane(ctx: RunContext): Promise<DirectoryRead> {
  if (!inPeriod(ctx.today)) return invalid;
  const pages: string[] = [];
  for (const target of [url, primary, precincts]) {
    const chunks: Uint8Array[] = [];
    const result = await ctx.fetcher.stream(
      {
        url: target,
        state: 'IL',
        class: 'adapter',
        transientStream: true,
        maxBytes: 2000000,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const part of body) {
          if (!(part instanceof Uint8Array)) return 'abort';
          chunks.push(part);
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed') return readFailure(directory, failureOf(target, result));
    if (result.aborted || result.status !== 200 || result.finalUrl !== target)
      return { kind: 'fetch_error', directory, url: target };
    const html = new TextDecoder().decode(Buffer.concat(chunks));
    const $ = load(html);
    if (
      $('a')
        .toArray()
        .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
    )
      return { kind: 'refused', directory, url: target, status: 200 };
    pages.push(html);
  }
  const [roster, election, geography] = pages;
  return roster && election && geography
    ? parseKane(roster, election, geography, ctx.today)
    : invalid;
}
