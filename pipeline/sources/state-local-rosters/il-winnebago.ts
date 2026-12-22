// Winnebago County Republican Central Committee publishes its current county
// precinct committeepersons table with zero personal contact fields.
// Terms of Use expressly permit sharing public content for noncommercial civic use with credit.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { WINNEBAGO_COUNTY_PRECINCTS } from './il-party-batch2-maps.ts';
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

export const SOURCE_IDS = ['il-winnebago-republican-committeepersons'] as const;

const directory = 'il-winnebago-republican-committeepersons';
const url = 'https://winnebagogop.com/precinct-committeepersons/';
const expectedTitle = 'Precinct Committeepersons – Winnebago County GOP';
const unit = 'Winnebago County Republican Party';
const unitKey = 'party:IL:17201:republican';
const role = 'Precinct Committeeperson, Precinct ';

export const WINNEBAGO_REPUBLICAN_PCS: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Precinct Committeepersons',
  publisher: 'Winnebago County Republican Central Committee',
  url,
  hosts: ['winnebagogop.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://winnebagogop.com/terms-of-use/',
    sentence: 'You may share our public content for personal, noncommercial civic use with credit.',
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Republican county precinct committeeperson table for Winnebago County, Illinois. Matches county township precincts 1-to-1 against reviewed 2020 VTDs; omits City of Rockford ward table where numbering differs.',
};

const bySeat = new Map([...WINNEBAGO_COUNTY_PRECINCTS.values()].map((p) => [p.seat, p.district]));
const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|chair|tbd|none|test)\b/iu;

export function winnebagoPeriod(day: string): boolean {
  return day >= '2026-04-07' && day < '2028-04-07' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function winnebagoTitle(
  unitName: string,
  title: string,
  seat: string | null,
): string | null {
  return unitName === unit && seat && bySeat.has(seat) && title === role + seat
    ? unitName + ' ' + title
    : null;
}

export function winnebagoDistrict(row: DirectoryHolder): string | null {
  if (row.unit_name !== unit || !row.seat || row.office_title !== role + row.seat || !row.name) {
    return null;
  }
  const [heading, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || heading !== expectedTitle || !rawLabel || !printed || printed !== row.name) {
    return null;
  }
  const target = WINNEBAGO_COUNTY_PRECINCTS.get(rawLabel.toUpperCase());
  if (!target || target.seat !== row.seat) return null;
  if (unavailable.test(printed) || !holderName(printed)) return null;
  return target.district;
}

export function winnebagoUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.roster_party !== 'republican' ||
    row.term_start !== null ||
    row.term_end !== null ||
    !winnebagoPeriod(today) ||
    !winnebagoPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !winnebagoDistrict(row)
  ) {
    return null;
  }
  const found = units.filter(
    (u) => u.source_key === unitKey && u.kind === 'party' && u.state === 'IL' && u.name === unit,
  );
  return found.length === 1 ? unitKey : null;
}

export function parseWinnebagoRepublicanPcs(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!winnebagoPeriod(today)) return invalid;
  const $ = load(html);
  if (words($('title').first().text()) !== expectedTitle) return invalid;

  const tables = $('table').toArray();
  if (tables.length < 1 || tables.length > 2) return invalid;

  const countyTable = tables[0];
  if (!countyTable) return invalid;
  const trs = $(countyTable).find('tr').toArray();
  if (trs.length < 20 || trs.length > 170) return invalid;

  const header = $(trs[0])
    .children('th,td')
    .toArray()
    .map((c) => words($(c).text()));
  if (header.join('|') !== 'Precinct|Republican committeeperson') return invalid;

  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const entries: {
    readonly row: DirectoryRow;
    readonly personId: string;
    readonly seat: string;
  }[] = [];
  let unread = 0;

  for (const tr of trs.slice(1)) {
    const cells = $(tr).children('td');
    if (cells.length !== 2) return invalid;
    const rawLabel = words(cells.eq(0).text());
    const rawName = words(cells.eq(1).text());
    if (!rawLabel) return invalid;

    const target = WINNEBAGO_COUNTY_PRECINCTS.get(rawLabel.toUpperCase());
    if (!target) {
      unread++;
      continue;
    }
    if (seenSeats.has(target.seat)) duplicateSeats.add(target.seat);
    seenSeats.add(target.seat);

    if (!rawName || unavailable.test(rawName)) {
      unread++;
      continue;
    }
    const holder = holderName(rawName);
    const personId = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || holder.full !== rawName || !personId) {
      unread++;
      continue;
    }
    entries.push({
      personId,
      seat: target.seat,
      row: directoryRow({
        directory,
        unit: { state: 'IL', kind: null, name: unit, county: 'Winnebago County' },
        holder,
        seat: target.seat,
        officeTitle: role + target.seat,
        party: 'republican',
        sourceUrl: url,
        quote: [expectedTitle, rawLabel, rawName].join(' … '),
        readOn: today,
      }),
    });
  }

  const personCounts = new Map<string, number>();
  for (const e of entries) personCounts.set(e.personId, (personCounts.get(e.personId) ?? 0) + 1);
  const candidates: DirectoryRow[] = [];
  for (const e of entries) {
    if (!duplicateSeats.has(e.seat) && personCounts.get(e.personId) === 1) {
      candidates.push(e.row);
    } else {
      unread++;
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

export async function readWinnebagoRepublicanPcs(ctx: RunContext): Promise<DirectoryRead> {
  if (!winnebagoPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'IL',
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
  if (r.aborted || r.status !== 200 || r.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return parseWinnebagoRepublicanPcs(Buffer.concat(parts).toString('utf8'), ctx.today);
}
