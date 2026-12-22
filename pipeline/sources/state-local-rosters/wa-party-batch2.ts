// Direct party-published Precinct Committee Officer (PCO) rosters for Washington
// counties on the 2026 general precinct map (RCW 29A.80.031, 29A.80.051):
// King County LD 37 Democrats, Whatcom County Democrats, and Walla Walla County Democrats.
// Zero contact columns are published or retained on any of these three rosters.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { washingtonPrecinct } from '../wa-precincts.ts';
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

const role = 'Precinct Committee Officer, Precinct ';

const kingKey = 'wa-king-ld37-democratic-pcos';
const kingUrl = 'https://37dems.org/our-precinct-officers/';
const kingTitle = 'Our Precinct Officers – 37th District Democrats';
const kingUnit = 'King County Democratic Party';

const whatcomKey = 'wa-whatcom-democratic-pcos';
const whatcomUrl = 'https://whatcomdemocrats.org/pcos/find';
const whatcomTitle = 'Find your PCO | Whatcom Democrats';
const whatcomUnit = 'Whatcom County Democratic Party';

const wallaWallaKey = 'wa-wallawalla-democratic-pcos';
const wallaWallaUrl = 'https://www.wallawallademocrats.com/pcos/';
const wallaWallaTitle = 'Precinct Committee Officers (PCOs) — Walla Walla Democrats';
const wallaWallaUnit = 'Walla Walla County Democratic Party';

export const WA_KING_LD37_DEM_PCOS: DirectorySource = {
  key: kingKey,
  state: 'WA',
  name: '37th Legislative District Democratic Precinct Officers (2027-2028)',
  publisher: '37th Legislative District Democrats',
  url: kingUrl,
  hosts: ['37dems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'selection'],
  notes:
    'Current Democratic Precinct Committee Officers for King County Legislative District 37, explicitly stating the 2027-2028 term beginning December 1, 2026. Zero contact fields on page.',
};

export const WA_WHATCOM_DEM_PCOS: DirectorySource = {
  key: whatcomKey,
  state: 'WA',
  name: 'Whatcom County Democratic Precinct Committee Officers',
  publisher: 'Whatcom County Democrats',
  url: whatcomUrl,
  hosts: ['whatcomdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://whatcomdemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'selection'],
  notes:
    'Current Whatcom County Democratic PCO directory queried across complete non-overlapping precinct number prefixes. Skips vacant seats and disputed precinct 239. Zero contact fields on page.',
};

export const WA_WALLAWALLA_DEM_PCOS: DirectorySource = {
  key: wallaWallaKey,
  state: 'WA',
  name: 'Walla Walla County Democratic Precinct Committee Officers',
  publisher: 'Walla Walla County Democrats',
  url: wallaWallaUrl,
  hosts: ['www.wallawallademocrats.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'selection'],
  notes:
    'Current Walla Walla County Democratic PCO roster covering elected and appointed officers across county precincts. Skips vacant seats. Zero contact fields on page.',
};

export const SOURCE_IDS = [
  'wa-king-ld37-democratic-pcos',
  'wa-whatcom-democratic-pcos',
  'wa-wallawalla-democratic-pcos',
] as const;

export const WA_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  WA_KING_LD37_DEM_PCOS,
  WA_WHATCOM_DEM_PCOS,
  WA_WALLAWALLA_DEM_PCOS,
] as const;

export const WA_PARTY_BATCH2_KEYS = new Set<string>(WA_PARTY_BATCH2_SOURCES.map((s) => s.key));

export function isWaPartyBatch2(directory: string): boolean {
  return WA_PARTY_BATCH2_KEYS.has(directory);
}

// Washington two-year PCO term runs December 1 of even-numbered years through
// November 30 two years later (RCW 29A.80.051).
export function waPartyBatch2Period(day: string): boolean {
  return day >= '2026-12-01' && day < '2028-12-01' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|tbd|none|this could be you)\b/iu;

function normalizeText(raw: string): string {
  return words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''))
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"');
}

function hasTermsLink(html: string): boolean {
  const $ = load(html);
  return $('a[href]')
    .toArray()
    .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()));
}

// Complete prefix partition covering every 3-digit Whatcom County precinct code
// while keeping each server response well under the 25-row search cap.
export const WHATCOM_PREFIXES = [
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '20',
  '21',
  '22',
  '23',
  '24',
  '25',
  '26',
  '27',
  '30',
  '40',
  '50',
  '60',
  '61',
  '70',
  '80',
] as const;

const WHATCOM_DISPUTED = new Set(['239']);

// Verified Walla Walla County precinct numbers matching the 2020 and 2026 county
// precinct numbering (including College Place 1-6 -> 61-63, 66-68).
const WALLA_WALLA_PRECINCTS = new Map<string, string>([
  ['alderbrook 01', '01'],
  ['alder 02', '02'],
  ['ash 03', '03'],
  ['baumeister 04', '04'],
  ['birch 05', '05'],
  ['clark 06', '06'],
  ['college 07', '07'],
  ['edison 08', '08'],
  ['garfield 09', '09'],
  ['green park 10', '10'],
  ['henderson 11', '11'],
  ['isaacs 12', '12'],
  ['jefferson 13', '13'],
  ['cottonwood 14', '14'],
  ['carey 15', '15'],
  ['maple 16', '16'],
  ['marcus 17', '17'],
  ['monroe 18', '18'],
  ['veterans 19', '19'],
  ['paine 20', '20'],
  ['pine 21', '21'],
  ['pleasant 22', '22'],
  ['sharpstein 23', '23'],
  ['spruce 24', '24'],
  ['stadium 25', '25'],
  ['tausick 26', '26'],
  ['wainwright 28', '28'],
  ['watertown 29', '29'],
  ['abbott 31', '31'],
  ['baker 33', '33'],
  ['ice harbor 34', '34'],
  ['berney 35', '35'],
  ['blalock 36', '36'],
  ['braden 37', '37'],
  ['burbank 38', '38'],
  ['clyde 39', '39'],
  ['derry 40', '40'],
  ['dixie 41', '41'],
  ['eureka 42', '42'],
  ['frenchtown 44', '44'],
  ['garrison 46', '46'],
  ['gose 47', '47'],
  ['lincoln 49', '49'],
  ['mill creek 50', '50'],
  ['moore 51', '51'],
  ['prospect point 52', '52'],
  ['ritz 53', '53'],
  ['mcnary 54', '54'],
  ['touchet 4 55', '55'],
  ['twin grove 57', '57'],
  ['yellowhawk 58', '58'],
  ['wallula 59', '59'],
  ['washington 60', '60'],
  ['college place 1', '61'],
  ['college place 2', '62'],
  ['college place 3', '63'],
  ['prescott 64', '64'],
  ['waitsburg 65', '65'],
  ['college place 4', '66'],
  ['college place 5', '67'],
  ['college place 6', '68'],
]);

function kingDistrictFromSeat(seat: string): string | null {
  const m = /^[A-Z]{2,4} 37-(\d{4})$/u.exec(seat);
  return m?.[1] ? `precinct:WA:53033:KI0000${m[1]}` : null;
}

function whatcomDistrictFromSeat(seat: string): string | null {
  if (!/^[1-8]\d{2}$/u.test(seat) || WHATCOM_DISPUTED.has(seat)) return null;
  return `precinct:WA:53073:WM00000${seat}`;
}

function wallaWallaDistrictFromSeat(seat: string): string | null {
  const num = WALLA_WALLA_PRECINCTS.get(seat.toLowerCase());
  return num ? `precinct:WA:53071:WL000000${num}` : null;
}

function dedupeAndClean(
  directory: string,
  url: string,
  pages: number,
  entries: readonly { readonly row: DirectoryRow; readonly id: string }[],
  initialUnread: number,
): DirectoryRead {
  let unread = initialUnread;
  const counts = new Map<string, number>();
  for (const entry of entries) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  const candidates: DirectoryRow[] = [];
  for (const entry of entries) {
    if (counts.get(entry.id) === 1) candidates.push(entry.row);
    else unread++;
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function parseKingLd37Pcos(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: kingKey, url: kingUrl } as const;
  if (!waPartyBatch2Period(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== kingTitle) return invalid;
  if (hasTermsLink(html)) return { kind: 'refused', directory: kingKey, url: kingUrl, status: 200 };
  if (!/2027-2028 term and took office on 12\/1\/26/iu.test(words($('body').text())))
    return invalid;

  const tables = $('table.has-fixed-layout');
  if (tables.length !== 1) return invalid;
  const trs = tables.first().find('tr').toArray();
  const header = trs.shift();
  if (
    !header ||
    $(header)
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()))
      .join('|') !== 'Precinct Committee Officer|Precinct' ||
    trs.length === 0
  )
    return invalid;

  const seenSeats = new Set<string>();
  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const tr of trs) {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => normalizeText($(c).text()));
    if (cells.length !== 2) return invalid;
    const [rawName = '', rawSeat = ''] = cells;
    const seat = rawSeat.toUpperCase();
    if (!kingDistrictFromSeat(seat)) {
      unread++;
      continue;
    }
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    if (!rawName || unavailable.test(rawName)) {
      unread++;
      continue;
    }
    const holder = holderName(rawName);
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || holder.full !== rawName || hasUnsafeComma(rawName, holder) || !id) {
      unread++;
      continue;
    }

    entries.push({
      id,
      row: directoryRow({
        directory: kingKey,
        unit: { state: 'WA', kind: null, name: kingUnit, county: 'King County' },
        holder,
        seat,
        officeTitle: role + seat,
        party: 'democratic',
        selection: 'elected',
        readOn: today,
        sourceUrl: kingUrl,
        quote: [kingTitle, seat, holder.full].join(' … '),
      }),
    });
  }

  return dedupeAndClean(kingKey, kingUrl, 1, entries, unread);
}

export type WhatcomRow = {
  readonly seat: string;
  readonly name: string;
  readonly status: 'elected' | 'appointed' | 'vacant';
  readonly pageUrl: string;
};

export function parseWhatcomPage(
  html: string,
  pageUrl: string,
): { readonly rows: readonly WhatcomRow[]; readonly totalRows: number } | 'refused' | null {
  const $ = load(html);
  if (words($('title').text()) !== whatcomTitle) return null;
  if (hasTermsLink(html)) return 'refused';

  const tables = $('table');
  if (tables.length !== 1) return null;
  const trs = tables.first().find('tr').toArray();
  const header = trs.shift();
  if (
    !header ||
    $(header)
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()))
      .join('|') !== 'Precinct|LD|PCO|Status'
  )
    return null;

  const rows: WhatcomRow[] = [];
  for (const tr of trs) {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => normalizeText($(c).text()));
    if (cells.length !== 4) return null;
    const [pctCell = '', , nameCell = '', statusCell = ''] = cells;
    const seat = /^([1-8]\d{2})(?:\s*·\s*\1)?$/u.exec(pctCell)?.[1];
    const statusLower = statusCell.toLowerCase();
    if (
      !seat ||
      (statusLower !== 'elected' && statusLower !== 'appointed' && statusLower !== 'vacant')
    )
      return null;
    rows.push({
      seat,
      name: nameCell,
      status: statusLower,
      pageUrl,
    });
  }
  return { rows, totalRows: trs.length };
}

export function buildWhatcomPcos(
  parsedPages: readonly { readonly rows: readonly WhatcomRow[]; readonly totalRows: number }[],
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: whatcomKey, url: whatcomUrl } as const;
  if (!waPartyBatch2Period(today) || parsedPages.length === 0) return invalid;

  const bySeat = new Map<string, WhatcomRow>();
  for (const page of parsedPages) {
    // Reject if any prefix hit the server's 25-row truncation cap.
    if (page.totalRows >= 25) return invalid;
    for (const row of page.rows) {
      const prior = bySeat.get(row.seat);
      if (prior && (prior.name !== row.name || prior.status !== row.status)) return invalid;
      bySeat.set(row.seat, row);
    }
  }
  if (bySeat.size < 150) return invalid;

  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const seat of [...bySeat.keys()].sort()) {
    const row = bySeat.get(seat);
    if (!row) continue;
    if (!whatcomDistrictFromSeat(seat)) {
      unread++;
      continue;
    }
    if (row.status === 'vacant' || !row.name || unavailable.test(row.name)) {
      unread++;
      continue;
    }
    const holder = holderName(row.name);
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || holder.full !== row.name || hasUnsafeComma(row.name, holder) || !id) {
      unread++;
      continue;
    }

    entries.push({
      id,
      row: directoryRow({
        directory: whatcomKey,
        unit: { state: 'WA', kind: null, name: whatcomUnit, county: 'Whatcom County' },
        holder,
        seat,
        officeTitle: role + seat,
        party: 'democratic',
        selection: row.status,
        readOn: today,
        sourceUrl: row.pageUrl,
        bodyPage: whatcomUrl,
        quote: [whatcomTitle, seat, holder.full, row.status].join(' … '),
      }),
    });
  }

  return dedupeAndClean(whatcomKey, whatcomUrl, parsedPages.length, entries, unread);
}

export function parseWallaWallaPcos(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: wallaWallaKey, url: wallaWallaUrl } as const;
  if (!waPartyBatch2Period(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== wallaWallaTitle) return invalid;
  if (hasTermsLink(html))
    return { kind: 'refused', directory: wallaWallaKey, url: wallaWallaUrl, status: 200 };

  const cards = $('.list-item').toArray();
  if (cards.length < 50) return invalid;

  const seenSeats = new Set<string>();
  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const el of cards) {
    const card = $(el);
    const rawSeat = normalizeText(card.find('h2.list-item-content__title').first().text());
    const rawDesc = normalizeText(card.find('.list-item-content__description').first().text());
    if (!rawSeat) continue;
    const district = wallaWallaDistrictFromSeat(rawSeat);
    if (!district) {
      unread++;
      continue;
    }
    if (seenSeats.has(rawSeat)) return invalid;
    seenSeats.add(rawSeat);

    const appointed = /\(\s*appointed\s*\)$/iu.test(rawDesc);
    const cleanedName = normalizeText(rawDesc.replace(/\s*\(\s*appointed\s*\)$/iu, ''));
    if (!cleanedName || unavailable.test(cleanedName)) {
      unread++;
      continue;
    }
    const holder = holderName(cleanedName);
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || holder.full !== cleanedName || hasUnsafeComma(cleanedName, holder) || !id) {
      unread++;
      continue;
    }

    entries.push({
      id,
      row: directoryRow({
        directory: wallaWallaKey,
        unit: { state: 'WA', kind: null, name: wallaWallaUnit, county: 'Walla Walla County' },
        holder,
        seat: rawSeat,
        officeTitle: role + rawSeat,
        party: 'democratic',
        selection: appointed ? 'appointed' : 'elected',
        readOn: today,
        sourceUrl: wallaWallaUrl,
        quote: [wallaWallaTitle, rawSeat, rawDesc].join(' … '),
      }),
    });
  }

  return dedupeAndClean(wallaWallaKey, wallaWallaUrl, 1, entries, unread);
}

export function waPartyBatch2District(row: DirectoryHolder): string | null {
  if (!row.seat || !row.name || row.office_title !== role + row.seat) return null;
  if (unavailable.test(row.name)) return null;
  const parsed = holderName(row.name);
  if (!parsed || parsed.full !== row.name || hasUnsafeComma(row.name, parsed)) return null;

  if (row.directory === kingKey) {
    const [heading, seat, printed, ...rest] = row.quote.split(' … ');
    if (
      rest.length ||
      row.unit_name !== kingUnit ||
      row.source_url !== kingUrl ||
      heading !== kingTitle ||
      seat !== row.seat ||
      printed !== row.name
    )
      return null;
    return kingDistrictFromSeat(seat);
  }
  if (row.directory === whatcomKey) {
    const [heading, seat, printed, status, ...rest] = row.quote.split(' … ');
    if (
      rest.length ||
      row.unit_name !== whatcomUnit ||
      row.body_page !== whatcomUrl ||
      !row.source_url.startsWith(whatcomUrl + '?q=') ||
      heading !== whatcomTitle ||
      seat !== row.seat ||
      printed !== row.name ||
      (status !== 'elected' && status !== 'appointed')
    )
      return null;
    return whatcomDistrictFromSeat(seat);
  }
  if (row.directory === wallaWallaKey) {
    const [heading, seat, rawDesc, ...rest] = row.quote.split(' … ');
    if (
      rest.length ||
      row.unit_name !== wallaWallaUnit ||
      row.source_url !== wallaWallaUrl ||
      heading !== wallaWallaTitle ||
      seat !== row.seat ||
      !rawDesc ||
      normalizeText(rawDesc.replace(/\s*\(\s*appointed\s*\)$/iu, '')) !== row.name
    )
      return null;
    return wallaWallaDistrictFromSeat(seat);
  }
  return null;
}

const configByDirectory: Readonly<
  Record<string, { readonly fips: string; readonly unit: string; readonly unitKey: string }>
> = {
  [kingKey]: { fips: '53033', unit: kingUnit, unitKey: 'party:WA:53033:democratic' },
  [whatcomKey]: { fips: '53073', unit: whatcomUnit, unitKey: 'party:WA:53073:democratic' },
  [wallaWallaKey]: { fips: '53071', unit: wallaWallaUnit, unitKey: 'party:WA:53071:democratic' },
};

// Match direct Washington PCO rosters strictly to existing, non-placeholder,
// single-seat 2026 general precinct offices in the same county party unit.
export function waPartyBatch2Seats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[];
  readonly offices: readonly BodyOffice[];
  readonly refs?: readonly OfficeRefRow[] | undefined;
  readonly records?:
    | ReadonlyMap<
        string,
        {
          readonly title: string;
          readonly placeholder: boolean;
          readonly district_key?: string | null;
          readonly partisan?: boolean | null;
        }
      >
    | undefined;
  readonly today: string;
}): Map<DirectoryHolder, { readonly unit: string; readonly slug: string }> {
  const placed = new Map<DirectoryHolder, { readonly unit: string; readonly slug: string }>();
  if (!input.records || !waPartyBatch2Period(input.today)) return placed;

  const validUnits = new Set(
    input.units
      .filter((u) => u.kind === 'party' && u.state === 'WA')
      .map((u) => u.source_key + '|' + u.name),
  );
  const byDistrict = new Map<string, BodyOffice | null>();
  for (const office of input.offices) {
    if (office.officeTypeId !== 'party-precinct-committee' || office.seats !== 1) continue;
    const rec = input.records.get(office.slug);
    if (!rec || rec.placeholder || rec.partisan !== true || !rec.district_key) continue;
    if (!washingtonPrecinct(rec.district_key)) continue;
    const k = office.jurisdictionKey + '|' + rec.district_key;
    byDistrict.set(k, byDistrict.has(k) ? null : office);
  }

  const refSet = input.refs
    ? new Map(
        input.refs
          .filter((r) => r.office_type_id === 'party-precinct-committee')
          .map((r) => [r.slug, r] as const),
      )
    : null;

  const districtCounts = new Map<string, number>();
  for (const row of input.rows) {
    if (!isWaPartyBatch2(row.directory)) continue;
    const d = waPartyBatch2District(row);
    if (d) {
      const k = row.directory + '|' + d;
      districtCounts.set(k, (districtCounts.get(k) ?? 0) + 1);
    }
  }

  for (const row of input.rows) {
    const cfg = configByDirectory[row.directory];
    if (!cfg) continue;
    if (
      row.unit_kind !== null ||
      row.unit_name !== cfg.unit ||
      row.term_start !== null ||
      row.term_end !== null ||
      !waPartyBatch2Period(row.read_on) ||
      row.read_on > input.today ||
      !(Date.parse(input.today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
      !validUnits.has(cfg.unitKey + '|' + cfg.unit)
    )
      continue;
    const district = waPartyBatch2District(row);
    if (!district || districtCounts.get(row.directory + '|' + district) !== 1) continue;

    const office = byDistrict.get(cfg.unitKey + '|' + district);
    if (!office) continue;
    const rec = input.records.get(office.slug);
    if (!rec) continue;
    if (refSet) {
      const ref = refSet.get(office.slug);
      if (
        !ref ||
        ref.origin !== 's04-expand' ||
        ref.ramp !== 'precinct' ||
        ref.seats !== 1 ||
        ref.party !== 'democratic' ||
        ref.county_geoid !== cfg.fips ||
        ref.district_key !== district
      )
        continue;
    }

    const prefix = cfg.unit + ' ' + role;
    if (!rec.title.startsWith(prefix)) continue;
    const officeSeat = words(rec.title.slice(prefix.length));
    if (row.directory === kingKey && officeSeat !== row.seat) continue;
    if (row.directory === whatcomKey && officeSeat !== row.seat) continue;
    if (row.directory === wallaWallaKey) {
      const expectedCode = Number(district.slice(-2));
      const seatNumMatch = /(\d+)$/u.exec(officeSeat);
      const seatNum = seatNumMatch?.[1] ? Number(seatNumMatch[1]) : null;
      const isCollegePlace =
        row.seat?.toLowerCase().startsWith('college place ') &&
        /^college place [1-6]$/iu.test(officeSeat);
      if (!isCollegePlace && seatNum !== expectedCode) continue;
    }

    placed.set(row, { unit: cfg.unitKey, slug: office.slug });
  }
  return placed;
}

async function fetchHtml(ctx: RunContext, directory: string, targetUrl: string, maxBytes: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url: targetUrl,
      state: 'WA',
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
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(targetUrl, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== targetUrl)
    return { kind: 'fetch_error', directory, url: targetUrl } as const;
  return Buffer.concat(chunks).toString('utf8');
}

export async function readKingLd37Pcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waPartyBatch2Period(ctx.today))
    return { kind: 'not_found', directory: kingKey, url: kingUrl };
  const html = await fetchHtml(ctx, kingKey, kingUrl, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseKingLd37Pcos(html, ctx.today);
}

export async function readWhatcomPcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waPartyBatch2Period(ctx.today))
    return { kind: 'not_found', directory: whatcomKey, url: whatcomUrl };
  const pages: { readonly rows: readonly WhatcomRow[]; readonly totalRows: number }[] = [];
  for (const prefix of WHATCOM_PREFIXES) {
    const pageUrl = `${whatcomUrl}?q=${prefix}`;
    const html = await fetchHtml(ctx, whatcomKey, pageUrl, 500_000);
    if (typeof html !== 'string') return html;
    const parsed = parseWhatcomPage(html, pageUrl);
    if (parsed === 'refused')
      return { kind: 'refused', directory: whatcomKey, url: pageUrl, status: 200 };
    if (!parsed) return { kind: 'format', directory: whatcomKey, url: pageUrl };
    pages.push(parsed);
  }
  return buildWhatcomPcos(pages, ctx.today);
}

export async function readWallaWallaPcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waPartyBatch2Period(ctx.today))
    return { kind: 'not_found', directory: wallaWallaKey, url: wallaWallaUrl };
  const html = await fetchHtml(ctx, wallaWallaKey, wallaWallaUrl, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseWallaWallaPcos(html, ctx.today);
}
