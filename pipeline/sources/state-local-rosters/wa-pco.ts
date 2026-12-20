// Current party roster, not VoteWA's election schedule. Require both the
// precinct number and its name. A seat match says nothing about boundary history.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const directory = 'wa-clallam-democratic-pcos';
const url = 'https://www.clallamdems.org/current-pcos.html';
const heading = '2026-2028 Precinct Committee Officers';
const page = 'Current PCOs - Clallam County Democrats';
const unit = 'Clallam County Democratic Party';
const unitKey = 'party:WA:53009:democratic';
const role = 'Precinct Committee Officer, Precinct ';

export const CLALLAM_PCOS: DirectorySource = {
  key: directory,
  state: 'WA',
  name: heading,
  publisher: 'Clallam County Democrats',
  url,
  hosts: ['www.clallamdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-20' },
  fields: ['holder', 'officeTitle', 'seat', 'party'],
  notes:
    'Current officers for the published term. Require unique precinct name and number on a single seat. Do not infer election, appointment or individual service dates.',
};

// RCW 29A.80.051. Restrict this edition to the two-year office term. An
// appointment within that term does not establish service from December 1.
export function inClallamTerm(day: string) {
  return day >= '2026-12-01' && day < '2028-12-01';
}

function precinct(label: string) {
  const [, name, id] = /^([A-Z][A-Z '.-]+) \/ ([1-4]\d{2})$/u.exec(label) ?? [];
  if (!name || !id) return null;
  const seat = /^(?:PORT ANGELES|SEQUIM|FORKS)$/u.test(name) ? name + ' ' + id : name;
  return { seat, district: 'tiger:vtd:53009000' + id };
}

export function clallamTitle(name: string, title: string, seat: string | null) {
  return name === unit && seat && title === role + seat ? name + ' ' + title : null;
}

const unavailable =
  /\b(?:vacant|vacancy|appointed|acting|elect|resigned|captain|unfilled|open|unknown|pending|removed|interim)\b/iu;
export function clallamDistrict(row: DirectoryHolder) {
  const [title, term, label, member, ...extra] = row.quote.split(' … ');
  const location = label && precinct(label);
  if (
    !location ||
    title !== page ||
    term !== heading ||
    !member ||
    member !== row.name ||
    unavailable.test(member) ||
    holderName(member)?.full !== member ||
    extra.length ||
    row.seat !== location.seat ||
    row.office_title !== role + location.seat
  )
    return null;
  return location.district;
}

export function clallamUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
) {
  if (
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.name ||
    !inClallamTerm(today) ||
    !inClallamTerm(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86400000) ||
    !clallamDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) => u.source_key === unitKey && u.kind === 'party' && u.state === 'WA' && u.name === unit,
  );
  return found.length === 1 ? unitKey : null;
}

const text = (s: string) => words(s.replaceAll('\u200b', ''));
const invalid = { kind: 'format', directory, url } as const;
export function parseClallam(html: string, today: string): DirectoryRead {
  const $ = load(html);
  if (
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|use policy|conditions)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };
  const heads = $('h2')
    .toArray()
    .filter((h) => /Precinct Committee Officers/iu.test(text($(h).text())));
  if (
    !inClallamTerm(today) ||
    text($('title').text()) !== page ||
    heads.length !== 1 ||
    !heads[0] ||
    text($(heads[0]).text()) !== heading
  )
    return invalid;
  const tables = $('table')
    .toArray()
    .filter(
      (t) => text($(t).find('tr').first().children().first().text()) === 'Precinct Name / Number',
    );
  const table = tables[0];
  if (tables.length !== 1 || !table) return invalid;
  const lines = $(table)
    .find('tr')
    .toArray()
    .map((tr) =>
      $(tr)
        .children('td,th')
        .toArray()
        .map((cell) => text($(cell).text())),
    );
  if (
    lines.shift()?.join('|') !== 'Precinct Name / Number|Precinct Committee Officer' ||
    lines.length !== 67
  )
    return invalid;
  const entries = [];
  const seen = new Set<string>(),
    repeated = new Set<string>();
  for (const line of lines) {
    const [label, full] = line;
    if (line.length !== 2 || !label || !full) return invalid;
    const location = precinct(label);
    if (!location) return invalid;
    for (const key of [
      location.seat,
      location.district,
      ...(full === 'Vacant' ? [] : [full.toLowerCase()]),
    ]) {
      if (seen.has(key)) repeated.add(key);
      seen.add(key);
    }
    entries.push({ ...location, label, full });
  }
  const kept: DirectoryRow[] = [];
  let unread = 0;
  for (const { district, seat, label, full } of entries) {
    if (full === 'Vacant') continue;
    const holder = holderName(full);
    if (
      !holder ||
      holder.full !== full ||
      repeated.has(district) ||
      repeated.has(seat) ||
      repeated.has(full.toLowerCase()) ||
      unavailable.test(full)
    ) {
      unread++;
      continue;
    }
    kept.push(
      directoryRow({
        directory,
        unit: { state: 'WA', kind: null, name: unit, county: 'Clallam County' },
        party: 'Democratic',
        officeTitle: role + seat,
        seat,
        holder,
        sourceUrl: url,
        quote: [page, heading, label, full].join(' … '),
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
        counts: countsOf(rows, 1, droppedContact, unread),
        refused: [],
        failed: [],
        unreadLines: [],
      }
    : invalid;
}

export async function readClallam(ctx: RunContext): Promise<DirectoryRead> {
  if (!inClallamTerm(ctx.today)) return invalid;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'WA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 800000,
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
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseClallam(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
