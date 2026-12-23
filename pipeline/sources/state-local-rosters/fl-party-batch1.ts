// Official Broward County Supervisor of Elections sitting Precinct Committee
// Member rosters (Fla. Stat. § 103.091, 2024-2028 four-year term).
// Both official PDFs publish only Precinct, First Name, Last Name, and Office (CM/CW)
// with zero contact information.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'fl-broward-democratic-precinct-committee',
  'fl-broward-republican-precinct-committee',
] as const;

const INDEX_URL = 'https://browardvotes.gov/candidates/executive-committee';
const FILE_PREFIX = 'https://browardvotes.gov/sites/default/files/';
const SEP = ' … ';

export const FL_BROWARD_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Democratic Precinct Committee Members of Broward County',
  publisher: 'Broward County Supervisor of Elections',
  url: INDEX_URL,
  hosts: ['browardvotes.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://browardvotes.gov/privacy-policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf'],
  notes:
    'Official Broward County Supervisor of Elections PDF of sitting Democratic precinct committeemen and committeewomen for the 2024-2028 term. Contains no contact fields.',
};

export const FL_BROWARD_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'FL',
  name: 'Republican Precinct Committee Members of Broward County',
  publisher: 'Broward County Supervisor of Elections',
  url: INDEX_URL,
  hosts: ['browardvotes.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://browardvotes.gov/privacy-policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'asOf'],
  notes:
    'Official Broward County Supervisor of Elections PDF of sitting Republican precinct committeemen and committeewomen for the 2024-2028 term. Contains no contact fields.',
};

export const FL_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  FL_BROWARD_DEMOCRATIC_COMMITTEE,
  FL_BROWARD_REPUBLICAN_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' '));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

function groupPdfRows(items: readonly PdfItem[]): PdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfItem[][] = [];
  for (const item of sorted) {
    if (!words(item.str)) continue;
    const last = rows.at(-1);
    if (last?.[0] && Math.abs(last[0].y - item.y) <= 3) last.push(item);
    else rows.push([item]);
  }
  for (const row of rows) row.sort((a, b) => a.x - b.x);
  return rows;
}

export function flBrowardPeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2024-12-01' && day < '2028-12-01';
}

export function browardPdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  const resolve = (href: string): string | null => {
    if (href.startsWith(FILE_PREFIX) && href.endsWith('.pdf')) return href;
    if (href.startsWith('/sites/default/files/') && href.endsWith('.pdf')) {
      return 'https://browardvotes.gov' + href;
    }
    return null;
  };
  const urls = $('a[href]')
    .toArray()
    .map((a) => resolve($(a).attr('href') ?? ''))
    .filter((u): u is string => u !== null);
  const dem = [
    ...new Set(urls.filter((u) => /democratic-party-precinct-committee-members/iu.test(u))),
  ];
  const rep = [...new Set(urls.filter((u) => /republican-executive-committeemen/iu.test(u)))];
  if (dem.length !== 1 || rep.length !== 1 || !dem[0] || !rep[0]) return null;
  return { democratic: dem[0], republican: rep[0] };
}

function parseRevisionDate(line: string): string | null {
  const full = /^Rev\.\s*(\d{1,2})\/(\d{1,2})\/(202[4-8])$/u.exec(line);
  if (full?.[1] && full[2] && full[3]) {
    const iso = full[3] + '-' + full[1].padStart(2, '0') + '-' + full[2].padStart(2, '0');
    const t = Date.parse(iso);
    return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === iso ? iso : null;
  }
  const monthOnly = /^Rev\.\s*(\d{1,2})\/(202[4-8])$/u.exec(line);
  if (monthOnly?.[1] && monthOnly[2]) {
    const m = Number(monthOnly[1]);
    if (m >= 1 && m <= 12) return monthOnly[2] + '-' + String(m).padStart(2, '0') + '-01';
  }
  return null;
}

export function parseBrowardCommitteePdf(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  pdfUrl: string,
  today: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: INDEX_URL } as const;
  if (!flBrowardPeriod(today) || pages.length < 1 || pages.length > 25) return invalid;

  const expectedBanner =
    party === 'democratic' ? 'Democratic Precinct Committee' : 'Republican Precinct Committee';
  const unitName =
    'Broward County ' + (party === 'democratic' ? 'Democratic' : 'Republican') + ' Party';

  let sawBanner = false;
  let asOf: string | null = null;
  let totalRows = 0;

  const parsed: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly roleTitle: string;
    readonly quote: string;
  }[] = [];

  for (const page of pages) {
    let firstX: number | null = null;
    let lastX: number | null = null;
    let officeX: number | null = null;

    for (const row of groupPdfRows(page)) {
      const line = words(row.map((i) => i.str).join(' '));
      if (line === expectedBanner) {
        sawBanner = true;
        continue;
      }
      if (line.startsWith('Rev.')) {
        asOf = parseRevisionDate(line);
        continue;
      }
      if (/^(?:CW|CM)\s*-\s*Committee(?:wo)?man$/u.test(line)) continue;
      if (
        row.some((i) => words(i.str) === 'Precinct') &&
        row.some((i) => words(i.str) === 'First Name') &&
        row.some((i) => words(i.str) === 'Last Name') &&
        row.some((i) => words(i.str) === 'Office')
      ) {
        firstX = row.find((i) => words(i.str) === 'First Name')?.x ?? null;
        lastX = row.find((i) => words(i.str) === 'Last Name')?.x ?? null;
        officeX = row.find((i) => words(i.str) === 'Office')?.x ?? null;
        continue;
      }
      if (firstX === null || lastX === null || officeX === null) continue;
      const fx = firstX;
      const lx = lastX;
      const ox = officeX;

      const precinct = words(
        row
          .filter((i) => i.x < fx - 10)
          .map((i) => i.str)
          .join(' '),
      ).toUpperCase();
      if (!/^[A-Z]\d{3}$/u.test(precinct)) continue;
      totalRows++;

      const first = words(
        row
          .filter((i) => i.x >= fx - 10 && i.x < lx - 10)
          .map((i) => i.str)
          .join(' '),
      );
      const last = words(
        row
          .filter((i) => i.x >= lx - 10 && i.x < ox - 10)
          .map((i) => i.str)
          .join(' '),
      );
      const officeCode = words(
        row
          .filter((i) => i.x >= ox - 10)
          .map((i) => i.str)
          .join(' '),
      );
      if ((officeCode !== 'CM' && officeCode !== 'CW') || !first || !last) continue;

      const holder = cleanPerson(first + ' ' + last);
      if (!holder) continue;

      const roleTitle =
        officeCode === 'CM'
          ? 'Precinct Committeeman, Precinct ' + precinct
          : 'Precinct Committeewoman, Precinct ' + precinct;

      parsed.push({
        seat: precinct,
        holder,
        roleTitle,
        quote: [expectedBanner, precinct, holder.full, officeCode].join(SEP),
      });
    }
  }

  if (!sawBanner || !asOf || totalRows < 20) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'FL', kind: null, name: unitName, county: 'Broward County' },
      officeTitle: item.roleTitle,
      seat: item.seat,
      holder: item.holder,
      party,
      sourceUrl: pdfUrl,
      quote: item.quote,
      readOn: today,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pages.length, droppedContact, Math.max(0, totalRows - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'FL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readBrowardParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  if (!flBrowardPeriod(ctx.today)) return { kind: 'not_found', directory: key, url: INDEX_URL };
  const indexBytes = await fetchBytes(ctx, key, INDEX_URL, 1_000_000);
  if (!Buffer.isBuffer(indexBytes)) return indexBytes;
  const links = browardPdfLinks(indexBytes.toString('utf8'));
  if (!links) return { kind: 'format', directory: key, url: INDEX_URL };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdfBytes = await fetchBytes(ctx, key, pdfUrl, 3_000_000);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  try {
    return parseBrowardCommitteePdf(await pdfItems(pdfBytes), party, pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: key, url: INDEX_URL };
  }
}

export function readBrowardDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readBrowardParty(ctx, 'democratic');
}

export function readBrowardRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readBrowardParty(ctx, 'republican');
}
