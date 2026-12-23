// Cassia County Elections publishes the current Republican and Democratic
// precinct committeeman rosters as two official PDFs linked from its precinct
// committeemen page. Read only Precinct, Party Affiliation, and Name columns
// (x < 410), never reading the Address column.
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

const directory = 'id-cassia-committee';
export const SOURCE_IDS = ['id-cassia-committee'] as const;
const landingUrl = 'https://www.cassia.gov/precinctcommitteemen';
const repPdfUrl =
  'https://www.cassia.gov/media/Elections/Precinct%20Committeeman/rep-current-precinct-committeemen.pdf';
const demPdfUrl =
  'https://www.cassia.gov/media/Elections/Precinct%20Committeeman/dem-current-precinct-committeemen.pdf';
const pageTitle = 'Cassia County Idaho - Precinct Committeemen';
const termBanner = '2 yr term 2026-2028';
const role = 'Precinct Committeeman, Precinct ';

export const CASSIA_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'ID',
  name: 'Precinct Committeemen (2026-2028)',
  publisher: 'Cassia County Elections',
  url: landingUrl,
  hosts: ['www.cassia.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat', 'asOf'],
  notes:
    'Current Republican and Democratic precinct committeeman PDFs linked from the official Cassia County Elections page for the 2026-2028 term. Read only Precinct, Party, and Name columns; drop the Address column at parse time.',
};

type PartyKey = 'republican' | 'democratic';
const parties: Readonly<
  Record<
    PartyKey,
    {
      readonly code: 'REP' | 'DEM';
      readonly heading: string;
      readonly pdfUrl: string;
      readonly unit: string;
      readonly unitKey: string;
    }
  >
> = {
  republican: {
    code: 'REP',
    heading: 'Cassia County Republican Central Committee',
    pdfUrl: repPdfUrl,
    unit: 'Cassia County Republican Party',
    unitKey: 'party:ID:16031:republican',
  },
  democratic: {
    code: 'DEM',
    heading: 'Cassia County Democratic Central Committee',
    pdfUrl: demPdfUrl,
    unit: 'Cassia County Democratic Party',
    unitKey: 'party:ID:16031:democratic',
  },
};

// Complete 24-precinct Cassia County roster matching the 2020 voting district inventory.
const precincts = new Map<string, { readonly seat: string; readonly district: string }>([
  ['101 burley 1', { seat: 'BURLEY 1', district: 'tiger:vtd:16031312701' }],
  ['102 burley 2', { seat: 'BURLEY 2', district: 'tiger:vtd:16031312702' }],
  ['103 burley 3', { seat: 'BURLEY 3', district: 'tiger:vtd:16031312703' }],
  ['104 burley 4', { seat: 'BURLEY 4', district: 'tiger:vtd:16031312704' }],
  ['105 burley 5', { seat: 'BURLEY 5', district: 'tiger:vtd:16031312705' }],
  ['106 burley 6', { seat: 'BURLEY 6', district: 'tiger:vtd:16031312706' }],
  ['107 albion', { seat: 'ALBION', district: 'tiger:vtd:16031312707' }],
  ['108 almo', { seat: 'ALMO', district: 'tiger:vtd:16031312708' }],
  ['109 bridge', { seat: 'BRIDGE', district: 'tiger:vtd:16031312709' }],
  ['110 declo', { seat: 'DECLO', district: 'tiger:vtd:16031312710' }],
  ['111 elba', { seat: 'ELBA', district: 'tiger:vtd:16031312711' }],
  ['112 grandview', { seat: 'GRANDVIEW', district: 'tiger:vtd:16031312712' }],
  ['113 heglar-yale', { seat: 'HEGLAR-YALE', district: 'tiger:vtd:16031312713' }],
  ['114 jackson', { seat: 'JACKSON', district: 'tiger:vtd:16031312714' }],
  ['115 malta', { seat: 'MALTA', district: 'tiger:vtd:16031312715' }],
  ['116 oakley 1', { seat: 'OAKLEY 1', district: 'tiger:vtd:16031312716' }],
  ['117 oakley 2', { seat: 'OAKLEY 2', district: 'tiger:vtd:16031312717' }],
  ['118 parsons', { seat: 'PARSONS', district: 'tiger:vtd:16031312718' }],
  ['119 pella', { seat: 'PELLA', district: 'tiger:vtd:16031312719' }],
  ['120 springdale', { seat: 'SPRINGDALE', district: 'tiger:vtd:16031312720' }],
  ["121 starrh's ferry", { seat: 'STARRHS', district: 'tiger:vtd:16031312721' }],
  ['122 sublett', { seat: 'SUBLETT', district: 'tiger:vtd:16031312722' }],
  ['123 unity', { seat: 'UNITY', district: 'tiger:vtd:16031312723' }],
  ['124 view', { seat: 'VIEW', district: 'tiger:vtd:16031312724' }],
]);

const bySeat = new Map([...precincts.values()].map((p) => [p.seat, p.district]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|tbd|none)\b/iu;

function normalizeLabel(raw: string): string {
  return words(raw).replace(/[‘’]/gu, "'").toLowerCase();
}

function normalizeName(raw: string): string {
  return words(raw).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
}

function parseUpdatedDate(text: string): string | null {
  const m = /\bupdated as of (\d{1,2})\/(\d{1,2})\/(202[6-8])\b/iu.exec(words(text));
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const date = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    ? date
    : null;
}

export function cassiaPeriod(asOf: string, readOn: string, today: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/u.test(asOf) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(readOn) &&
    /^\d{4}-\d{2}-\d{2}$/u.test(today) &&
    asOf >= '2026-05-27' &&
    asOf <= readOn &&
    readOn <= today &&
    today < '2028-05-27' &&
    Date.parse(today) - Date.parse(readOn) <= 7 * 86_400_000
  );
}

export function cassiaTitle(unit: string, title: string, seat: string | null): string | null {
  const match = Object.values(parties).find((p) => p.unit === unit);
  return match && seat && bySeat.has(seat) && title === role + seat ? unit + ' ' + title : null;
}

export function cassiaDistrict(row: DirectoryHolder): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [banner, partyCode, rawLabel, printed, ...rest] = row.quote.split(' … ');
  if (
    rest.length ||
    banner !== termBanner ||
    partyCode !== config.code ||
    !rawLabel ||
    !printed ||
    printed !== row.name ||
    unavailable.test(printed)
  )
    return null;
  const target = precincts.get(normalizeLabel(rawLabel));
  if (!target || target.seat !== row.seat) return null;
  const parsed = holderName(printed);
  if (!parsed || parsed.full !== printed || hasUnsafeComma(printed, parsed)) return null;
  return target.district;
}

export function cassiaUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (
    !config ||
    row.directory !== directory ||
    row.source_url !== config.pdfUrl ||
    row.body_page !== landingUrl ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.as_of ||
    !cassiaPeriod(row.as_of, row.read_on, today) ||
    !cassiaDistrict(row)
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

export function verifyCassiaLanding(html: string): 'ok' | 'refused' | 'format' {
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return 'format';
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return 'refused';
  const hrefs = new Set(
    $('a[href]')
      .toArray()
      .map((a) => {
        try {
          return new URL(($(a).attr('href') ?? '').trim(), landingUrl).toString();
        } catch {
          return '';
        }
      }),
  );
  return hrefs.has(repPdfUrl) && hrefs.has(demPdfUrl) ? 'ok' : 'format';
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

function parsePartyPdf(
  partyKey: PartyKey,
  pages: readonly (readonly PdfItem[])[],
  today: string,
): {
  readonly entries: readonly { readonly row: DirectoryRow; readonly id: string }[];
  readonly unread: number;
} | null {
  const config = parties[partyKey];
  if (pages.length !== 1) return null;
  const items = pages[0] ?? [];
  const allStrings = items.map((it) => words(it.str));
  if (!allStrings.includes(config.heading) || !allStrings.includes(termBanner)) return null;

  const lines = clusterRows(items);
  let asOf: string | null = null;
  for (const line of lines) {
    const joined = words(line.map((it) => it.str).join(' '));
    const found = parseUpdatedDate(joined);
    if (found) asOf = found;
  }
  if (!asOf || !cassiaPeriod(asOf, today, today)) return null;

  const seen = new Set<string>();
  const entries: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const line of lines) {
    const labelText = words(
      line
        .filter((it) => it.x < 185)
        .map((it) => it.str)
        .join(' '),
    );
    const partyText = words(
      line
        .filter((it) => it.x >= 185 && it.x < 260)
        .map((it) => it.str)
        .join(' '),
    );
    if (partyText !== config.code) continue;

    const target = precincts.get(normalizeLabel(labelText));
    if (!target || seen.has(target.seat)) return null;
    seen.add(target.seat);

    const nameText = normalizeName(
      line
        .filter((it) => it.x >= 260 && it.x < 410)
        .map((it) => it.str)
        .join(' '),
    );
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

    entries.push({
      id,
      row: directoryRow({
        directory,
        unit: { state: 'ID', kind: null, name: config.unit, county: 'Cassia County' },
        holder,
        seat: target.seat,
        officeTitle: role + target.seat,
        party: partyKey,
        asOf,
        readOn: today,
        sourceUrl: config.pdfUrl,
        bodyPage: landingUrl,
        quote: [termBanner, config.code, labelText, holder.full].join(' … '),
      }),
    });
  }

  if (seen.size !== precincts.size) return null;
  return { entries, unread };
}

export function parseCassiaCommittee(
  repPages: readonly (readonly PdfItem[])[],
  demPages: readonly (readonly PdfItem[])[],
  today: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory, url: landingUrl } as const;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(today) || today < '2026-05-27' || today >= '2028-05-27')
    return invalid;
  const rep = parsePartyPdf('republican', repPages, today);
  const dem = parsePartyPdf('democratic', demPages, today);
  if (!rep || !dem) return invalid;

  let unread = rep.unread + dem.unread;
  const candidates: DirectoryRow[] = [];
  for (const bucket of [rep.entries, dem.entries]) {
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
    counts: countsOf(rows, 3, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(ctx: RunContext, targetUrl: string, maxBytes: number) {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url: targetUrl,
      state: 'ID',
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
  return Buffer.concat(chunks);
}

export async function readCassiaCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (
    !/^\d{4}-\d{2}-\d{2}$/u.test(ctx.today) ||
    ctx.today < '2026-05-27' ||
    ctx.today >= '2028-05-27'
  )
    return { kind: 'not_found', directory, url: landingUrl };
  const landing = await fetchBytes(ctx, landingUrl, 500_000);
  if (!Buffer.isBuffer(landing)) return landing;
  const check = verifyCassiaLanding(landing.toString('utf8'));
  if (check === 'refused') return { kind: 'refused', directory, url: landingUrl, status: 200 };
  if (check !== 'ok') return { kind: 'format', directory, url: landingUrl };

  const repBytes = await fetchBytes(ctx, repPdfUrl, 1_500_000);
  if (!Buffer.isBuffer(repBytes)) return repBytes;
  const demBytes = await fetchBytes(ctx, demPdfUrl, 1_500_000);
  if (!Buffer.isBuffer(demBytes)) return demBytes;

  let repPages: PdfItem[][];
  let demPages: PdfItem[][];
  try {
    repPages = await pdfItems(repBytes);
    demPages = await pdfItems(demBytes);
  } catch {
    return { kind: 'format', directory, url: landingUrl };
  }
  return parseCassiaCommittee(repPages, demPages, ctx.today);
}
