// Bingham County Elections publishes the current Republican and Democratic
// precinct committeeman rosters side by side on a single official page.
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

const directory = 'id-bingham-committee';
const url = 'https://www.binghamid.gov/PrecinctCommitteeman';
const pageTitle = 'Bingham County Idaho - Current Precinct Committeeman';
const role = 'Precinct Committeeman, Precinct ';

export const BINGHAM_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'ID',
  name: 'Current Precinct Committeeman',
  publisher: 'Bingham County Elections',
  url,
  hosts: ['www.binghamid.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Republican and Democratic precinct committeeman table published by Bingham County Elections. Require all 28 precincts in both columns and skip vacant entries.',
};

type PartyKey = 'republican' | 'democratic';
const parties: Readonly<
  Record<PartyKey, { readonly header: string; readonly unit: string; readonly unitKey: string }>
> = {
  republican: {
    header: 'Republican Precinct Committeeman',
    unit: 'Bingham County Republican Party',
    unitKey: 'party:ID:16011:republican',
  },
  democratic: {
    header: 'Democratic Precinct Committeeman',
    unit: 'Bingham County Democratic Party',
    unitKey: 'party:ID:16011:democratic',
  },
};

// Complete 28-precinct county register matching the 2020 voting district inventory.
const precincts = new Map<string, { readonly seat: string; readonly district: string }>([
  ['Blackfoot 1', { seat: 'Blackfoot 1', district: 'tiger:vtd:16011113101' }],
  ['Blackfoot 2', { seat: 'Blackfoot 2', district: 'tiger:vtd:16011113102' }],
  ['Blackfoot 3', { seat: 'Blackfoot 3', district: 'tiger:vtd:16011113103' }],
  ['Blackfoot 4', { seat: 'Blackfoot 4', district: 'tiger:vtd:16011113104' }],
  ['Blackfoot 5', { seat: 'Blackfoot 5', district: 'tiger:vtd:16011113105' }],
  ['Blackfoot 6', { seat: 'Blackfoot 6', district: 'tiger:vtd:16011113106' }],
  ['Firth 7', { seat: 'Firth 7', district: 'tiger:vtd:16011113107' }],
  ['Firth 8', { seat: 'Firth 8', district: 'tiger:vtd:16011113108' }],
  ['Groveland 9', { seat: 'Groveland 9', district: 'tiger:vtd:16011113109' }],
  ['Jameston 10', { seat: 'Jameston 10', district: 'tiger:vtd:16011113110' }],
  ['Moreland 11', { seat: 'Moreland 11', district: 'tiger:vtd:16011113111' }],
  ['Rockford 12', { seat: 'Rockford 12', district: 'tiger:vtd:16011113112' }],
  ['Shelley 13', { seat: 'Shelley 13', district: 'tiger:vtd:16011113113' }],
  ['Shelley 14', { seat: 'Shelley 14', district: 'tiger:vtd:16011113114' }],
  ['Aberdeen 15', { seat: 'Aberdeen 15', district: 'tiger:vtd:16011113115' }],
  [
    'Springfield/Sterling 16',
    { seat: 'Springfield-Sterling 16', district: 'tiger:vtd:16011113116' },
  ],
  ['Riverside 17', { seat: 'Riverside 17', district: 'tiger:vtd:16011113117' }],
  ['Pingree 18', { seat: 'Pingree 18', district: 'tiger:vtd:16011113118' }],
  ['Wapello 19', { seat: 'Wapello 19', district: 'tiger:vtd:16011113119' }],
  ['Fort Hall 20', { seat: 'Fort Hall 20', district: 'tiger:vtd:16011113120' }],
  ['Shelley 21', { seat: 'Shelley West 21', district: 'tiger:vtd:16011113121' }],
  ['Groveland 22', { seat: 'Groveland 22', district: 'tiger:vtd:16011113122' }],
  ['Blackfoot 23', { seat: 'Blackfoot 23', district: 'tiger:vtd:16011113123' }],
  ['Riverside 24', { seat: 'Riverside 24', district: 'tiger:vtd:16011113124' }],
  ['Moreland 25', { seat: 'Moreland 25', district: 'tiger:vtd:16011113125' }],
  ['Atomic City 26', { seat: 'Atomic City 26', district: 'tiger:vtd:16011113126' }],
  ['Bonneville 27', { seat: 'Bonneville 27', district: 'tiger:vtd:16011113127' }],
  ["Morgan's Pasture 28", { seat: "Morgan's Pasture 28", district: 'tiger:vtd:16011113128' }],
]);

const bySeat = new Map([...precincts.values()].map((p) => [p.seat, p.district]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|tbd|none)\b/iu;

function normalizeLabel(raw: string): string {
  return words(raw).replace(/[‘’]/gu, "'");
}

function normalizeName(raw: string): string {
  return words(raw).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
}

export function binghamPeriod(day: string): boolean {
  return day >= '2026-05-27' && day < '2028-05-27' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function binghamTitle(unit: string, title: string, seat: string | null): string | null {
  const match = Object.values(parties).find((p) => p.unit === unit);
  return match && seat && bySeat.has(seat) && title === role + seat ? unit + ' ' + title : null;
}

export function binghamDistrict(row: DirectoryHolder): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [header, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || header !== config.header || !rawLabel || !printed) return null;
  const target = precincts.get(normalizeLabel(rawLabel));
  if (!target || target.seat !== row.seat) return null;
  const cleaned = normalizeName(printed);
  if (cleaned !== row.name || unavailable.test(cleaned) || !holderName(cleaned)) return null;
  return target.district;
}

export function binghamUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (
    !config ||
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    !binghamPeriod(today) ||
    !binghamPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !binghamDistrict(row)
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

export function parseBinghamCommittee(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!binghamPeriod(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return invalid;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };

  const tables = $('table').filter((_, el) => {
    const first = $(el)
      .find('tr')
      .first()
      .children('td,th')
      .toArray()
      .map((c) => words($(c).text()))
      .filter(Boolean);
    return (
      first.length === 2 &&
      first[0] === parties.republican.header &&
      first[1] === parties.democratic.header
    );
  });
  if (tables.length !== 1) return invalid;

  const trs = tables.first().find('tr').toArray().slice(1);
  if (trs.length !== precincts.size) return invalid;

  const seenRep = new Set<string>();
  const seenDem = new Set<string>();
  const repEntries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  const demEntries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const tr of trs) {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length !== 5) return invalid;
    const [repLabel = '', repName = '', , demLabel = '', demName = ''] = cells;
    const pairs: readonly [PartyKey, string, string, Set<string>, typeof repEntries][] = [
      ['republican', repLabel, repName, seenRep, repEntries],
      ['democratic', demLabel, demName, seenDem, demEntries],
    ];
    for (const [partyKey, rawLabel, rawName, seen, bucket] of pairs) {
      const target = precincts.get(normalizeLabel(rawLabel));
      if (!target || seen.has(target.seat)) return invalid;
      seen.add(target.seat);

      const cleaned = normalizeName(rawName);
      const holder = !unavailable.test(cleaned) ? holderName(cleaned) : null;
      const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
      if (!holder || !id) {
        unread++;
        continue;
      }
      const config = parties[partyKey];
      bucket.push({
        id,
        row: directoryRow({
          directory,
          unit: { state: 'ID', kind: null, name: config.unit, county: 'Bingham County' },
          holder: { ...holder, full: cleaned },
          seat: target.seat,
          officeTitle: role + target.seat,
          party: partyKey,
          readOn: today,
          sourceUrl: url,
          quote: [config.header, rawLabel, rawName].join(' … '),
        }),
      });
    }
  }
  if (seenRep.size !== precincts.size || seenDem.size !== precincts.size) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const bucket of [repEntries, demEntries]) {
    const counts = new Map<string, number>();
    for (const entry of bucket) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
    for (const entry of bucket) {
      if (counts.get(entry.id) === 1) candidates.push(entry.row);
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

export async function readBinghamCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!binghamPeriod(ctx.today)) return { kind: 'not_found', directory, url };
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
  return parseBinghamCommittee(Buffer.concat(parts).toString('utf8'), ctx.today);
}
