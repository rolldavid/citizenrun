// Nez Perce County Elections publishes the current Democratic and Republican
// precinct committeeman rosters on a single official page with update stamps.
import { nameKey } from '@citizenrun/shared';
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

const directory = 'id-nez-perce-committee';
const url = 'https://nezpercecountyelections.gov/precinct-committeeman-list/';
const pageTitle = 'Precinct Committeeman | Nez Perce County Elections';
const role = 'Precinct Committeeman, Precinct ';

export const NEZ_PERCE_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'ID',
  name: 'Precinct Committeeman',
  publisher: 'Nez Perce County Elections',
  url,
  hosts: ['nezpercecountyelections.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'asOf'],
  notes:
    'Current Democratic and Republican precinct committeeman rosters published by the county elections office. Skip the executive chairman summary line and vacant seats. Require an exact 32-precinct county set.',
};

type PartyKey = 'democratic' | 'republican';
const partyConfigs: readonly {
  readonly key: PartyKey;
  readonly heading: string;
  readonly unit: string;
  readonly unitKey: string;
}[] = [
  {
    key: 'democratic',
    heading: 'Democratic Committeeman',
    unit: 'Nez Perce County Democratic Party',
    unitKey: 'party:ID:16069:democratic',
  },
  {
    key: 'republican',
    heading: 'Republican Committeeman',
    unit: 'Nez Perce County Republican Party',
    unitKey: 'party:ID:16069:republican',
  },
];

// Complete 32-precinct county register matching the 2020 voting district inventory.
const precincts = new Map<string, { readonly seat: string; readonly district: string }>([
  ['Lewiston - 1', { seat: 'LEWISTON #1', district: 'tiger:vtd:16069696001' }],
  ['Lewiston - 2', { seat: 'LEWISTON #2', district: 'tiger:vtd:16069696002' }],
  ['Lewiston - 3', { seat: 'LEWISTON #3', district: 'tiger:vtd:16069696003' }],
  ['Lewiston - 4', { seat: 'LEWISTON #4', district: 'tiger:vtd:16069696004' }],
  ['Lewiston - 5', { seat: 'LEWISTON #5', district: 'tiger:vtd:16069696005' }],
  ['Lewiston - 6', { seat: 'LEWISTON #6', district: 'tiger:vtd:16069696006' }],
  ['Lewiston - 7', { seat: 'LEWISTON #7', district: 'tiger:vtd:16069696007' }],
  ['Lewiston - 8', { seat: 'LEWISTON #8', district: 'tiger:vtd:16069696008' }],
  ['Lewiston - 9', { seat: 'LEWISTON #9', district: 'tiger:vtd:16069696009' }],
  ['Lewiston - 10', { seat: 'LEWISTON #10', district: 'tiger:vtd:16069696010' }],
  ['Lewiston - 11', { seat: 'LEWISTON #11', district: 'tiger:vtd:16069696011' }],
  ['Lewiston - 12', { seat: 'LEWISTON #12', district: 'tiger:vtd:16069696012' }],
  ['Lewiston - 13', { seat: 'LEWISTON #13', district: 'tiger:vtd:16069696013' }],
  ['Lewiston - 14', { seat: 'LEWISTON #14', district: 'tiger:vtd:16069696014' }],
  ['Lewiston - 15', { seat: 'LEWISTON #15', district: 'tiger:vtd:16069696015' }],
  ['Lewiston - 16', { seat: 'LEWISTON #16', district: 'tiger:vtd:16069696016' }],
  ['Lewiston - 17', { seat: 'LEWISTON #17', district: 'tiger:vtd:16069696017' }],
  ['Lewiston - 18', { seat: 'LEWISTON #18', district: 'tiger:vtd:16069696018' }],
  ['Lewiston - 19', { seat: 'LEWISTON #19', district: 'tiger:vtd:16069696019' }],
  ['Lewiston - 20', { seat: 'LEWISTON #20', district: 'tiger:vtd:16069696020' }],
  ['Lewiston - 21', { seat: 'LEWISTON #21', district: 'tiger:vtd:16069696021' }],
  ['Lewiston - 22', { seat: 'LEWISTON #22', district: 'tiger:vtd:16069696022' }],
  ['Rimrock - 23', { seat: 'RIMROCK', district: 'tiger:vtd:16069696023' }],
  ['Foothills - 24', { seat: 'FOOTHILLS', district: 'tiger:vtd:16069696024' }],
  ['Tammany - 25', { seat: 'TAMMANY', district: 'tiger:vtd:16069696025' }],
  ['Lapwai - 26', { seat: 'LAPWAI', district: 'tiger:vtd:16069696026' }],
  ['Leland - 27', { seat: 'LELAND', district: 'tiger:vtd:16069696027' }],
  ['Lenore - 28', { seat: 'LENORE', district: 'tiger:vtd:16069696028' }],
  ['Peck - 29', { seat: 'PECK', district: 'tiger:vtd:16069696029' }],
  ['Gifford - 30', { seat: 'GIFFORD', district: 'tiger:vtd:16069696030' }],
  ['Culdesac - 31', { seat: 'CULDESAC', district: 'tiger:vtd:16069696031' }],
  ['Webb - 32', { seat: 'WEBB', district: 'tiger:vtd:16069696032' }],
]);

const bySeat = new Map([...precincts.values()].map((p) => [p.seat, p.district]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|chairman|chair|tbd|none)\b/iu;

function normalizeLabel(raw: string): string {
  return words(raw.replace(/[–—\u2011]/gu, '-'));
}

function parseStamp(text: string): string | null {
  const m = /\bUpdated\s+(\d{1,2})\/(\d{1,2})\/(202[6-8])\b/iu.exec(text);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const parsed = new Date(iso);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso
    ? iso
    : null;
}

function normalizeName(raw: string): string {
  return words(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/,\s*JR\.?$/u, ', Jr.')
    .replace(/,\s*SR\.?$/u, ', Sr.');
}

export function nezPercePeriod(day: string): boolean {
  return day >= '2026-05-27' && day < '2028-05-27' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function nezPerceTitle(unit: string, title: string, seat: string | null): string | null {
  const config = partyConfigs.find((c) => c.unit === unit);
  return config && seat && bySeat.has(seat) && title === role + seat ? unit + ' ' + title : null;
}

export function nezPerceDistrict(row: DirectoryHolder): string | null {
  const config = partyConfigs.find((c) => c.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [heading, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || heading !== config.heading || !rawLabel || !printed) return null;
  const target = precincts.get(normalizeLabel(rawLabel));
  if (!target || target.seat !== row.seat) return null;
  const cleaned = normalizeName(printed);
  if (cleaned !== row.name || unavailable.test(cleaned) || !holderName(cleaned)) return null;
  return target.district;
}

export function nezPerceUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const config = partyConfigs.find((c) => c.unit === row.unit_name);
  if (
    !config ||
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.as_of ||
    row.as_of < '2026-05-19' ||
    row.as_of > row.read_on ||
    !nezPercePeriod(today) ||
    !nezPercePeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !nezPerceDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) =>
      u.source_key === config.unitKey &&
      u.kind === 'party' &&
      u.state === 'ID' &&
      u.name === config.unit,
  );
  return found.length === 1 ? config.unitKey : null;
}

export function parseNezPerceCommittee(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!nezPercePeriod(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return invalid;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };

  const candidates: DirectoryRow[] = [];
  let unread = 0;

  for (const config of partyConfigs) {
    const headings = $('h1').filter((_, el) => words($(el).text()) === config.heading);
    if (headings.length !== 1) return invalid;
    const column = headings.first().closest('.et_pb_column');
    const tables = column.find('table');
    if (tables.length !== 1) return invalid;

    const stamp = parseStamp(words(column.text()));
    if (!stamp || stamp < '2026-05-19' || stamp > today) return invalid;

    const seen = new Set<string>();
    const partyRows: { readonly row: DirectoryRow; readonly id: string }[] = [];
    for (const tr of tables.first().find('tr').toArray()) {
      const cells = $(tr).children('td,th');
      if (cells.length !== 2) return invalid;
      const rawLabel = words(cells.eq(0).text());
      const rawName = words(cells.eq(1).text());
      if (/^NPC Executive Chairman$/iu.test(rawLabel)) continue;

      const label = normalizeLabel(rawLabel);
      const target = precincts.get(label);
      if (!target || seen.has(target.seat)) return invalid;
      seen.add(target.seat);

      const cleaned = normalizeName(rawName);
      const holder = !unavailable.test(cleaned) ? holderName(cleaned) : null;
      const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
      if (!holder || !id) {
        unread++;
        continue;
      }
      partyRows.push({
        id,
        row: directoryRow({
          directory,
          unit: { state: 'ID', kind: null, name: config.unit, county: 'Nez Perce County' },
          holder: { ...holder, full: cleaned },
          seat: target.seat,
          officeTitle: role + target.seat,
          party: config.key,
          readOn: today,
          asOf: stamp,
          sourceUrl: url,
          quote: [config.heading, rawLabel, rawName].join(' … '),
        }),
      });
    }
    if (seen.size !== precincts.size) return invalid;

    const nameCounts = new Map<string, number>();
    for (const entry of partyRows) {
      nameCounts.set(entry.id, (nameCounts.get(entry.id) ?? 0) + 1);
    }
    for (const entry of partyRows) {
      if (nameCounts.get(entry.id) === 1) candidates.push(entry.row);
      else unread++;
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readNezPerceCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!nezPercePeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const maxBytes = 1_500_000;
  const parts: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'ID',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseNezPerceCommittee(Buffer.concat(parts).toString('utf8'), ctx.today);
}
