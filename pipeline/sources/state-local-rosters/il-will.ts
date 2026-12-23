// Will County Clerk publishes the official current precinct committeeperson roster
// PDF for both parties via Clarity Elections. Keep only the 21 townships whose
// precinct ranges match the 2020 voting district inventory 1-to-1 and read only
// precinct number, party, holder name, and appointment marker on the name baseline,
// never reading street addresses or chair contact headers.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const directory = 'il-will-precinct-committeepersons';
export const SOURCE_IDS = ['il-will-precinct-committeepersons'] as const;
const url =
  'https://assets01.aws.connect.clarityelections.com/Assets/Connect/RootPublish/will-il.connect.clarityelections.com/PRECINCTCOMMITTEEPERSONS.pdf';
const documentHeading = 'Official Precinct Committeepersons';
const termBanner = 'Term: April 7, 2026 - April 10, 2028';
const role = 'Precinct Committeeperson, Precinct ';

export const WILL_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'IL',
  name: 'Official Precinct Committeepersons (Term 2026-2028)',
  publisher: 'Will County Clerk',
  url,
  hosts: [new URL(url).hostname],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.willcountyclerk.gov/disclaimer/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'selection', 'asOf'],
  notes:
    'Official Will County Clerk Democratic and Republican precinct committeeperson PDF for the 2026-2028 term. Keep only the 21 townships whose precinct counts match the 2020 voting district inventory 1-to-1 and omit all address and party-chair contact lines.',
};

type PartyKey = 'democratic' | 'republican';
const parties: Readonly<
  Record<PartyKey, { readonly code: 'D' | 'R'; readonly unit: string; readonly unitKey: string }>
> = {
  democratic: {
    code: 'D',
    unit: 'Will County Democratic Party',
    unitKey: 'party:IL:17197:democratic',
  },
  republican: {
    code: 'R',
    unit: 'Will County Republican Party',
    unitKey: 'party:IL:17197:republican',
  },
};

// The 21 Will County townships whose current precinct counts match the 2020 VTD
// inventory 1-to-1. Homer (19 vs 18), Manhattan (5 vs 4), and Wheatland (38 vs 34)
// added precincts after 2020 and are intentionally withheld.
const reviewedTownships = new Map<string, readonly [string, number]>([
  ['CHANNAHON', ['CH', 5]],
  ['CRETE', ['CR', 12]],
  ['CUSTER', ['CU', 1]],
  ['DUPAGE', ['DU', 37]],
  ['FLORENCE', ['FL', 1]],
  ['FRANKFORT', ['FR', 28]],
  ['GREEN GARDEN', ['GG', 2]],
  ['JACKSON', ['JA', 2]],
  ['JOLIET', ['JO', 37]],
  ['LOCKPORT', ['LO', 24]],
  ['MONEE', ['MO', 8]],
  ['NEW LENOX', ['NL', 20]],
  ['PEOTONE', ['PE', 2]],
  ['PLAINFIELD', ['PL', 35]],
  ['REED', ['RE', 3]],
  ['TROY', ['TR', 22]],
  ['WASHINGTON', ['WA', 3]],
  ['WESLEY', ['WE', 1]],
  ['WILL', ['WL', 1]],
  ['WILMINGTON', ['WI', 3]],
  ['WILTON', ['WT', 1]],
]);

const withheldTownships = new Set(['HOMER', 'MANHATTAN', 'WHEATLAND']);

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|tbd|none)\b/iu;

const months: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseFooterDate(text: string): string | null {
  const m =
    /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), ([A-Za-z]+) (\d{1,2}), (202[6-8])$/u.exec(
      words(text),
    );
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = months[m[1].toLowerCase()];
  if (!month) return null;
  const date = `${m[3]}-${month}-${m[2].padStart(2, '0')}`;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

function locateSeat(township: string, numText: string) {
  const entry = reviewedTownships.get(township);
  const num = Number(numText);
  if (!entry || !Number.isInteger(num) || num < 1 || num > entry[1]) return null;
  const seat = `${township} PCT ${String(num).padStart(3, '0')}`;
  const district = `tiger:vtd:1719700${entry[0]}${String(num).padStart(2, '0')}`;
  return { seat, district };
}

function parseSeatLabel(seat: string) {
  const m = /^([A-Z]+(?: [A-Z]+)*) PCT (\d{3})$/u.exec(seat);
  return m?.[1] && m[2] ? locateSeat(m[1], m[2]) : null;
}

export function willPeriod(asOf: string, readOn: string, today: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(asOf) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(readOn) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(today) &&
    asOf >= '2026-04-07' &&
    asOf <= readOn &&
    readOn <= today &&
    today < '2028-04-10' &&
    Date.parse(today) - Date.parse(readOn) <= 7 * 86_400_000
  );
}

export function willTitle(unit: string, title: string, seat: string | null): string | null {
  const match = Object.values(parties).find((p) => p.unit === unit);
  return match && seat && title === role + seat && parseSeatLabel(seat)?.seat === seat
    ? unit + ' ' + title
    : null;
}

export function willDistrict(row: DirectoryHolder): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [banner, partyCode, seatLabel, printed, ...rest] = row.quote.split(' … ');
  if (
    rest.length ||
    banner !== termBanner ||
    partyCode !== config.code ||
    seatLabel !== row.seat ||
    !printed ||
    printed !== row.name ||
    unavailable.test(printed)
  )
    return null;
  const parsed = holderName(printed);
  if (!parsed || parsed.full !== printed || hasUnsafeComma(printed, parsed)) return null;
  const loc = parseSeatLabel(seatLabel);
  return loc?.seat === row.seat ? loc.district : null;
}

export function willUnit(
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
    !row.as_of ||
    !willPeriod(row.as_of, row.read_on, today) ||
    !willDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) =>
      u.source_key === config.unitKey &&
      u.kind === 'party' &&
      u.state === 'IL' &&
      u.name === config.unit,
  );
  return found.length === 1 ? config.unitKey : null;
}

function clusterRows(items: readonly PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const existing = rows.find((r) => Math.abs(r.y - item.y) <= 3);
    if (existing) existing.items.push(item);
    else rows.push({ y: item.y, items: [item] });
  }
  return rows.map((r) => r.items.sort((a, b) => a.x - b.x));
}

export function parseWillCommittee(
  pages: readonly (readonly PdfItem[])[],
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(today) || today < '2026-04-07' || today >= '2028-04-10')
    return invalid;
  if (pages.length === 0) return invalid;

  const firstPageText = pages[0]?.map((i) => words(i.str)) ?? [];
  if (!firstPageText.includes(documentHeading) || !firstPageText.includes(termBanner))
    return invalid;

  let asOf: string | null = null;
  for (const page of pages) {
    for (const item of page) {
      if (item.y <= 50) {
        const parsed = parseFooterDate(item.str);
        if (parsed) {
          if (asOf !== null && asOf !== parsed) return invalid;
          asOf = parsed;
        }
      }
    }
  }
  if (!asOf || !willPeriod(asOf, today, today)) return invalid;

  let currentTownship: string | null = null;
  const seenSeats = new Set<string>();
  const buckets: Record<PartyKey, { readonly row: DirectoryRow; readonly id: string }[]> = {
    democratic: [],
    republican: [],
  };
  let unread = 0;

  for (const page of pages) {
    for (const line of clusterRows(page)) {
      const first = line[0];
      if (!first) continue;

      // Township heading centered on its own line (e.g. CHANNAHON, GREEN GARDEN, WILTON).
      if (line.length === 1 && first.x >= 180 && first.x <= 360) {
        const heading = words(first.str).toUpperCase();
        if (reviewedTownships.has(heading) || withheldTownships.has(heading)) {
          currentTownship = heading;
          continue;
        }
      }

      if (!currentTownship || withheldTownships.has(currentTownship)) continue;

      const pctItem = line.find((it) => it.x < 40 && /^\d{1,2}$/u.test(words(it.str)));
      const partyItem = line.find((it) => it.x >= 40 && it.x < 70 && /^[DR]$/u.test(words(it.str)));
      if (!pctItem || !partyItem) continue;

      const pctNum = words(pctItem.str);
      const partyCode = words(partyItem.str) as 'D' | 'R';
      const partyKey: PartyKey = partyCode === 'D' ? 'democratic' : 'republican';
      const loc = locateSeat(currentTownship, pctNum);
      if (!loc) return invalid;

      const seatKey = `${partyCode}|${loc.seat}`;
      if (seenSeats.has(seatKey)) return invalid;
      seenSeats.add(seatKey);

      const nameText = words(
        line
          .filter((it) => it.x >= 70 && it.x < 460)
          .map((it) => it.str)
          .join(' '),
      )
        .replace(/[‘’]/gu, "'")
        .replace(/[“”]/gu, '"');
      if (!nameText || unavailable.test(nameText)) {
        unread++;
        continue;
      }

      const holder = holderName(nameText);
      const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
      if (!holder || holder.full !== nameText || hasUnsafeComma(nameText, holder) || !id) {
        unread++;
        continue;
      }

      const apptText = words(
        line
          .filter((it) => it.x >= 460)
          .map((it) => it.str)
          .join(' '),
      );
      const selection = /\bAPPT\b/iu.test(apptText) ? 'appointed' : 'elected';
      const config = parties[partyKey];

      buckets[partyKey].push({
        id,
        row: directoryRow({
          directory,
          unit: { state: 'IL', kind: null, name: config.unit, county: 'Will County' },
          holder,
          seat: loc.seat,
          officeTitle: role + loc.seat,
          party: partyKey,
          selection,
          asOf,
          readOn: today,
          sourceUrl: url,
          quote: [termBanner, partyCode, loc.seat, holder.full].join(' … '),
        }),
      });
    }
  }

  const candidates: DirectoryRow[] = [];
  for (const bucket of [buckets.democratic, buckets.republican]) {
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
    counts: countsOf(rows, pages.length, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readWillCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(ctx.today) ||
    ctx.today < '2026-04-07' ||
    ctx.today >= '2028-04-10'
  )
    return { kind: 'not_found', directory, url };
  const maxBytes = 6_000_000;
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
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(Buffer.concat(chunks));
  } catch {
    return { kind: 'format', directory, url };
  }
  return parseWillCommittee(pages, ctx.today);
}
