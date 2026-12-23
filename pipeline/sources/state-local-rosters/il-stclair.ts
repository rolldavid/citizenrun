// St. Clair County Democratic Central Committee publishes the current Democratic
// precinct committeeperson roster across 21 townships whose precinct ranges match
// the 2020 voting district inventory 1-to-1. Zero contact columns are published.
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
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const directory = 'il-stclair-democratic-committeepersons';
export const SOURCE_IDS = ['il-stclair-democratic-committeepersons'] as const;
const url = 'https://www.stclaircountydems.com/precinct-committeepeople.html';
const pageTitle = 'Precinct Committeepeople - St. Clair County, IL Democrats';
const unit = 'St. Clair County Democratic Party';
const unitKey = 'party:IL:17163:democratic';
const role = 'Precinct Committeeperson, Precinct ';

export const ST_CLAIR_DEMOCRATIC_PCS: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Precinct Committeepeople',
  publisher: 'St. Clair County Democratic Central Committee',
  url,
  hosts: ['www.stclaircountydems.com'],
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
    'Current Democratic precinct committeeperson roster published by the St. Clair County Democratic Central Committee. Keep only the 21 townships matching the 2020 voting district inventory 1-to-1; East St. Louis Election Board precincts are withheld.',
};

type TownshipInfo = { readonly seatName: string; readonly code: string; readonly count: number };

// Complete 21-township county register matching the 2020 VTD inventory 1-to-1
// (190 precincts total; East St. Louis is excluded).
const reviewedTownships = new Map<string, TownshipInfo>([
  ['belleville', { seatName: 'Belleville', code: 'B', count: 35 }],
  ['canteen', { seatName: 'Canteen', code: 'CN', count: 9 }],
  ['caseyville', { seatName: 'Caseyville', code: 'CS', count: 26 }],
  ['centreville', { seatName: 'Centreville', code: 'CT', count: 21 }],
  ['engelmann', { seatName: 'Engelmann', code: 'E', count: 1 }],
  ['fayetteville', { seatName: 'Fayetteville', code: 'FY', count: 2 }],
  ['freeburg', { seatName: 'Freeburg', code: 'FR', count: 3 }],
  ['lebanon', { seatName: 'Lebanon', code: 'LB', count: 3 }],
  ['lenzburg', { seatName: 'Lenzburg', code: 'LZ', count: 1 }],
  ['marissa', { seatName: 'Marissa', code: 'MR', count: 2 }],
  ['mascoutah', { seatName: 'Mascoutah', code: 'MS', count: 4 }],
  ['millstadt', { seatName: 'Millstadt', code: 'ML', count: 5 }],
  ['new athens', { seatName: 'New Athens', code: 'NA', count: 2 }],
  ["o'fallon", { seatName: 'Ofallon', code: 'OF', count: 18 }],
  ['ofallon', { seatName: 'Ofallon', code: 'OF', count: 18 }],
  ['prairie du long', { seatName: 'Prairie Du Long', code: 'PD', count: 2 }],
  ['shiloh valley', { seatName: 'Shiloh Valley', code: 'SV', count: 5 }],
  ['smithton', { seatName: 'Smithton', code: 'SM', count: 3 }],
  ['st clair', { seatName: 'St Clair', code: 'SC', count: 31 }],
  ['st. clair', { seatName: 'St Clair', code: 'SC', count: 31 }],
  ['stites', { seatName: 'Stites', code: 'ST', count: 1 }],
  ['stookey', { seatName: 'Stookey', code: 'SK', count: 10 }],
  ['sugar loaf', { seatName: 'Sugar Loaf', code: 'SL', count: 6 }],
  ['sugarloaf', { seatName: 'Sugar Loaf', code: 'SL', count: 6 }],
]);

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|tbd|none)\b/iu;

function cleanText(raw: string): string {
  return words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''))
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"');
}

function locatePrecinct(label: string) {
  const cleaned = cleanText(label);
  const m = /^([A-Za-z .']+?) (\d{1,2})$/u.exec(cleaned);
  if (!m?.[1] || !m[2]) return null;
  const info = reviewedTownships.get(m[1].toLowerCase());
  const num = Number(m[2]);
  if (!info || !Number.isInteger(num) || num < 1 || num > info.count) return null;
  const seat = `${info.seatName} ${String(num)}`;
  const district = `tiger:vtd:17163${(info.code + String(num)).padStart(6, '0')}`;
  return { seat, district };
}

export function stClairPeriod(day: string): boolean {
  return day >= '2026-04-07' && day < '2028-04-10' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function stClairTitle(unitName: string, title: string, seat: string | null): string | null {
  return unitName === unit && seat && title === role + seat && locatePrecinct(seat)?.seat === seat
    ? unitName + ' ' + title
    : null;
}

export function stClairDistrict(row: DirectoryHolder): string | null {
  if (row.unit_name !== unit || !row.seat || row.office_title !== role + row.seat || !row.name)
    return null;
  const [heading, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (rest.length || heading !== pageTitle || !rawLabel || !printed || printed !== row.name)
    return null;
  if (unavailable.test(printed)) return null;
  const parsed = holderName(printed);
  if (!parsed || parsed.full !== printed || hasUnsafeComma(printed, parsed)) return null;
  const loc = locatePrecinct(rawLabel);
  return loc?.seat === row.seat ? loc.district : null;
}

export function stClairUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.unit_name !== unit ||
    row.term_start !== null ||
    row.term_end !== null ||
    !stClairPeriod(today) ||
    !stClairPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !stClairDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) => u.source_key === unitKey && u.kind === 'party' && u.state === 'IL' && u.name === unit,
  );
  return found.length === 1 ? unitKey : null;
}

export function parseStClairCommittee(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!stClairPeriod(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return invalid;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };

  const seenSeats = new Set<string>();
  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const el of $('div.paragraph').toArray()) {
    const rawHtml = $(el).html() ?? '';
    const textWithBreaks = rawHtml.replace(/<br\s*\/?>/giu, '\n');
    const lines = load(`<div>${textWithBreaks}</div>`)('div')
      .text()
      .split('\n')
      .map(cleanText)
      .filter(Boolean);

    for (let i = 0; i < lines.length; i++) {
      const label = lines[i] ?? '';
      const loc = locatePrecinct(label);
      if (!loc) continue;
      if (seenSeats.has(loc.seat)) return invalid;
      seenSeats.add(loc.seat);

      const nextLine = lines[i + 1] ?? '';
      if (!nextLine || locatePrecinct(nextLine)) {
        unread++;
        continue;
      }
      i++;
      if (unavailable.test(nextLine)) {
        unread++;
        continue;
      }
      const holder = holderName(nextLine);
      const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
      if (!holder || holder.full !== nextLine || hasUnsafeComma(nextLine, holder) || !id) {
        unread++;
        continue;
      }

      entries.push({
        id,
        row: directoryRow({
          directory,
          unit: { state: 'IL', kind: null, name: unit, county: 'St. Clair County' },
          holder,
          seat: loc.seat,
          officeTitle: role + loc.seat,
          party: 'democratic',
          readOn: today,
          sourceUrl: url,
          quote: [pageTitle, label, holder.full].join(' … '),
        }),
      });
    }
  }

  if (seenSeats.size < 150) return invalid;

  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  const candidates: DirectoryRow[] = [];
  for (const entry of entries) {
    if (counts.get(entry.id) === 1) candidates.push(entry.row);
    else unread++;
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

export async function readStClairCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!stClairPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const maxBytes = 1_500_000;
  const chunks: Uint8Array[] = [];
  let total = 0;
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
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseStClairCommittee(Buffer.concat(chunks).toString('utf8'), ctx.today);
}
