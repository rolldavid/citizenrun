// Macon County Democratic Central Committee publishes its current precinct
// committeeperson roster in structured HTML cards with no personal contact fields.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { MACON_PRECINCTS } from './il-party-batch2-maps.ts';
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

export const SOURCE_IDS = ['il-macon-democratic-committeepersons'] as const;

const directory = 'il-macon-democratic-committeepersons';
const url = 'https://maconcountydemocrats.com/about/committeepersons/';
const expectedTitle = 'Committeepersons – Macon County Democratic Central Committee';
const unit = 'Macon County Democratic Party';
const unitKey = 'party:IL:17115:democratic';
const role = 'Precinct Committeeperson, Precinct ';

export const MACON_DEMOCRATIC_PCS: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Committeepersons',
  publisher: 'Macon County Democratic Central Committee',
  url,
  hosts: ['maconcountydemocrats.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Democratic precinct committeeperson directory for Macon County, Illinois. Maps precinct headings to reviewed 2020 voting districts and skips vacant entries; zero contact fields present.',
};

const bySeat = new Map([...MACON_PRECINCTS.values()].map((p) => [p.seat, p.district]));
const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|chair|tbd|none|test)\b/iu;

export function maconPeriod(day: string): boolean {
  return day >= '2026-04-07' && day < '2028-04-07' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function maconTitle(unitName: string, title: string, seat: string | null): string | null {
  return unitName === unit && seat && bySeat.has(seat) && title === role + seat
    ? unitName + ' ' + title
    : null;
}

export function maconDistrict(row: DirectoryHolder): string | null {
  if (row.unit_name !== unit || !row.seat || row.office_title !== role + row.seat || !row.name) {
    return null;
  }
  const [heading, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || heading !== expectedTitle || !rawLabel || !printed || printed !== row.name) {
    return null;
  }
  const target = MACON_PRECINCTS.get(rawLabel.toUpperCase());
  if (!target || target.seat !== row.seat) return null;
  if (unavailable.test(printed) || !holderName(printed)) return null;
  return target.district;
}

export function maconUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.roster_party !== 'democratic' ||
    row.term_start !== null ||
    row.term_end !== null ||
    !maconPeriod(today) ||
    !maconPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !maconDistrict(row)
  ) {
    return null;
  }
  const found = units.filter(
    (u) => u.source_key === unitKey && u.kind === 'party' && u.state === 'IL' && u.name === unit,
  );
  return found.length === 1 ? unitKey : null;
}

export function parseMaconDemocraticPcs(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!maconPeriod(today)) return invalid;
  const $ = load(html);
  if (
    $('a[href]')
      .toArray()
      .some((a) =>
        /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
          $(a).text() + ' ' + ($(a).attr('href') ?? ''),
        ),
      )
  ) {
    return { kind: 'refused', directory, url, status: 200 };
  }
  if (words($('title').first().text()) !== expectedTitle) return invalid;

  const cards = $('.ofi-entry').toArray();
  if (cards.length < 20 || cards.length > 90) return invalid;

  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const entries: {
    readonly row: DirectoryRow;
    readonly personId: string;
    readonly seat: string;
  }[] = [];
  let unread = 0;

  for (const card of cards) {
    const rawName = words($(card).find('.ofi-name').first().text());
    const rawLabel = words($(card).find('.ofi-title').first().text());
    if (!rawLabel) return invalid;
    const target = MACON_PRECINCTS.get(rawLabel.toUpperCase());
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
        unit: { state: 'IL', kind: null, name: unit, county: 'Macon County' },
        holder,
        seat: target.seat,
        officeTitle: role + target.seat,
        party: 'democratic',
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

export async function readMaconDemocraticPcs(ctx: RunContext): Promise<DirectoryRead> {
  if (!maconPeriod(ctx.today)) return { kind: 'not_found', directory, url };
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
  return parseMaconDemocraticPcs(Buffer.concat(parts).toString('utf8'), ctx.today);
}
