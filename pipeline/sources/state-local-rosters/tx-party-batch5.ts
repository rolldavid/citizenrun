// Direct county party sitting Precinct Chair rosters for Dallas County Democratic
// Party and Fort Bend County Republican Party, Texas (Tex. Elec. Code §§ 171.022-.023).
// Incumbents only; skips vacancies, foster captains, duplicates, and drops all
// address, phone, and email columns/links at parse time.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { parse } from 'csv-parse/sync';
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
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'tx-dallas-democratic-precinct-chairs',
  'tx-fort-bend-republican-precinct-chairs',
] as const;

export type TxBatch5Config = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly fips: string;
  readonly party: 'democratic' | 'republican';
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly url: string;
  readonly host: string;
  readonly quotePrefix: string;
};

export const TX_DALLAS_DEM_CFG: TxBatch5Config = {
  key: SOURCE_IDS[0],
  county: 'Dallas',
  fips: '48113',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://www.dallasdemocrats.org/party/precinct-chairs/',
  host: 'www.dallasdemocrats.org',
  quotePrefix: 'Dallas County Democrats | Precinct Chairs',
};

export const TX_FORT_BEND_GOP_CFG: TxBatch5Config = {
  key: SOURCE_IDS[1],
  county: 'Fort Bend',
  fips: '48157',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://fbcgop.org/precinct-chairs-fbcgop/',
  host: 'fbcgop.org',
  quotePrefix: 'Precinct Chairs FBCGOP - Fort Bend County Republican Party',
};

export const TX_PARTY_BATCH5_CONFIGS: readonly TxBatch5Config[] = [
  TX_DALLAS_DEM_CFG,
  TX_FORT_BEND_GOP_CFG,
] as const;

export const TX_DALLAS_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: TX_DALLAS_DEM_CFG.key,
  state: 'TX',
  name: TX_DALLAS_DEM_CFG.quotePrefix,
  publisher: 'Dallas County Democratic Party',
  url: TX_DALLAS_DEM_CFG.url,
  hosts: [TX_DALLAS_DEM_CFG.host, 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.dallasdemocrats.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Dallas County Democratic Party sitting precinct chairs (PC rows only; skips foster captains and vacancies) from the public spreadsheet linked on the precinct chairs page. Drops street address, city, ZIP, phone, and email columns at parse time.',
};

export const TX_FORT_BEND_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_FORT_BEND_GOP_CFG.key,
  state: 'TX',
  name: TX_FORT_BEND_GOP_CFG.quotePrefix,
  publisher: 'Fort Bend County Republican Party',
  url: TX_FORT_BEND_GOP_CFG.url,
  hosts: [TX_FORT_BEND_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://fbcgop.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Fort Bend County Republican Party sitting precinct chairs table across Precincts 1-4. Skips vacant entries and drops all anchor href contact links at parse time.',
};

export const TX_PARTY_BATCH5_SOURCES: readonly DirectorySource[] = [
  TX_DALLAS_DEMOCRATIC_CHAIRS,
  TX_FORT_BEND_REPUBLICAN_CHAIRS,
] as const;

const byKey: ReadonlyMap<string, TxBatch5Config> = new Map(
  TX_PARTY_BATCH5_CONFIGS.map((c) => [c.key, c]),
);
const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';
const SHEET_RE = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})\//u;

const NON_INCUMBENT =
  /\b(?:vacan\w*|application|applicant|pending|resigned|interim|acting|former|captain|foster|adopted|unknown|unfilled|open|inactive|position|chair|tbd|deceased|removed|none|contact|volunteer|club|committee|democrats?|republicans?)\b/iu;

export function txBatch5Config(key: string): TxBatch5Config | undefined {
  return byKey.get(key);
}

export function txBatch5UnitName(cfg: TxBatch5Config): string {
  return cfg.county + ' County ' + cfg.partyLabel + ' Party';
}

export function txBatch5UnitKey(cfg: TxBatch5Config): string {
  return 'party:TX:' + cfg.fips + ':' + cfg.party;
}

export function txBatch5Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-22' && day < '2028-01-01';
}

function cleanChairName(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function hasUnexpectedTermsLink($: CheerioAPI): boolean {
  return $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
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

type RawEntry = {
  readonly seat: string;
  readonly rawCode: string;
  readonly rawName: string;
};

function buildBatch5Read(
  cfg: TxBatch5Config,
  entries: readonly RawEntry[],
  today: string,
  sourceUrl: string,
  documents: number,
  totalRecords: number,
): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch5Period(today)) return invalid;

  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: { seat: string; rawCode: string; holder: HolderName }[] = [];

  for (const entry of entries) {
    if (seenSeats.has(entry.seat)) duplicateSeats.add(entry.seat);
    seenSeats.add(entry.seat);

    const holder = cleanChairName(entry.rawName);
    if (!holder) continue;

    const pid = personId(holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);

    parsed.push({ seat: entry.seat, rawCode: entry.rawCode, holder });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateSeats.has(item.seat) || duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: cfg.key,
      unit: {
        state: 'TX',
        kind: null,
        name: txBatch5UnitName(cfg),
        county: cfg.county + ' County',
      },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: cfg.party,
      bodyPage: cfg.url,
      sourceUrl,
      quote: [cfg.quotePrefix, 'Precinct ' + item.rawCode, item.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: cfg.key,
    rows,
    counts: countsOf(rows, documents, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export function txBatch5Title(unitName: string, title: string, seat: string | null): string | null {
  return seat && /^\d{4}$/u.test(seat) && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function txBatch5Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  const cfg = txBatch5Config(row.directory);
  if (
    !cfg ||
    !row.name ||
    !cleanChairName(row.name) ||
    !row.seat ||
    !/^\d{4}$/u.test(row.seat) ||
    row.unit_kind !== null ||
    row.unit_name !== txBatch5UnitName(cfg) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== cfg.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txBatch5Period(today) ||
    !txBatch5Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  ) {
    return null;
  }

  const [prefix, precPart, namePart, ...extra] = row.quote.split(SEP);
  const rawCode = /^Precinct (\d{4})$/u.exec(precPart ?? '')?.[1];
  if (
    prefix !== cfg.quotePrefix ||
    !rawCode ||
    rawCode !== row.seat ||
    namePart !== row.name ||
    extra.length > 0
  ) {
    return null;
  }

  const key = txBatch5UnitKey(cfg);
  const matches = units.filter((u) => u.source_key === key);
  return matches.length === 1 &&
    matches[0]?.state === 'TX' &&
    matches[0].kind === 'party' &&
    matches[0].name === txBatch5UnitName(cfg)
    ? key
    : null;
}

// --- 1. Dallas County Democratic Party ---

export function dallasSheetCsvUrl(
  html: string,
):
  | { readonly kind: 'ok'; readonly csvUrl: string; readonly sheetUrl: string }
  | { readonly kind: 'refused' }
  | null {
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) return { kind: 'refused' };
  if (words($('title').text()) !== TX_DALLAS_DEM_CFG.quotePrefix) return null;

  const sheetLinks = $('a[href]')
    .toArray()
    .map((a) => ({ text: words($(a).text()), href: $(a).attr('href') ?? '' }))
    .filter((l) => SHEET_RE.test(l.href) && /\bprecinct chairs\b/iu.test(l.text));

  if (sheetLinks.length !== 1 || !sheetLinks[0]) return null;
  const match = SHEET_RE.exec(sheetLinks[0].href);
  if (!match?.[1]) return null;
  return {
    kind: 'ok',
    sheetUrl: sheetLinks[0].href,
    csvUrl: `https://docs.google.com/spreadsheets/d/${match[1]}/export?format=csv`,
  };
}

export function parseDallasDemocraticChairsCsv(
  csvText: string,
  sourceUrl: string,
  today: string,
): DirectoryRead {
  const cfg = TX_DALLAS_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch5Period(today)) return invalid;

  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(csvText, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      trim: true,
    });
  } catch {
    return invalid;
  }

  const sample = records[0];
  if (
    records.length < 100 ||
    !sample ||
    !('Precinct Number' in sample) ||
    !('PC/Foster' in sample) ||
    !('First Name' in sample) ||
    !('Last Name' in sample)
  ) {
    return invalid;
  }

  const entries: RawEntry[] = [];
  for (const record of records) {
    const rawCode = words(record['Precinct Number'] ?? '');
    if (!/^\d{4}$/u.test(rawCode)) continue;
    const roleFlag = words(record['PC/Foster'] ?? '');
    if (!/^PC$/iu.test(roleFlag)) continue;
    const first = words(record['First Name'] ?? '');
    const last = words(record['Last Name'] ?? '');
    if (!first || !last) continue;
    entries.push({ seat: rawCode, rawCode, rawName: first + ' ' + last });
  }

  if (entries.length < 50) return invalid;
  return buildBatch5Read(cfg, entries, today, sourceUrl, 2, records.length);
}

// --- 2. Fort Bend County Republican Party ---

export function parseFortBendRepublicanChairs(html: string, today: string): DirectoryRead {
  const cfg = TX_FORT_BEND_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch5Period(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const table = $('table').first();
  const headers = table
    .find('thead th')
    .toArray()
    .map((th) => words($(th).text()));
  if (
    table.length !== 1 ||
    headers.length !== 4 ||
    headers[0] !== 'Precinct 1' ||
    headers[1] !== 'Precinct 2' ||
    headers[2] !== 'Precinct 3' ||
    headers[3] !== 'Precinct 4'
  ) {
    return invalid;
  }

  const anchors = table.find('tbody td a').toArray();
  if (anchors.length < 20) return invalid;

  const entries: RawEntry[] = [];
  for (const anchor of anchors) {
    // Drop href completely; read only the precinct number and member name separated by <br>.
    const inner = $(anchor).html() ?? '';
    const parts = inner
      .split(/<br\s*\/?>/iu)
      .map((part) => words(load(part).text()))
      .filter((part) => part !== '');
    if (parts.length !== 2) continue;
    const [rawCode, rawName] = parts;
    if (!rawCode || !rawName || !/^\d{4}$/u.test(rawCode)) continue;
    if (/^\.{2,}$/u.test(rawName)) continue;
    entries.push({ seat: rawCode, rawCode, rawName });
  }

  if (entries.length < 20) return invalid;
  return buildBatch5Read(cfg, entries, today, cfg.url, 1, anchors.length);
}

async function fetchBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  allowGoogleRedirect: boolean,
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'TX',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (next) => {
        if (!allowGoogleRedirect) return false;
        const parsed = new URL(next);
        return parsed.protocol === 'https:' && parsed.hostname.endsWith('.googleusercontent.com');
      },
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
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

export async function readDallasDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_DALLAS_DEM_CFG;
  if (!txBatch5Period(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const landing = await fetchBytes(ctx, cfg.key, cfg.url, 1_500_000, false);
  if (!Buffer.isBuffer(landing)) return landing;
  const lookup = dallasSheetCsvUrl(landing.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: cfg.key, url: cfg.url };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  const csvBytes = await fetchBytes(ctx, cfg.key, lookup.csvUrl, 1_000_000, true);
  if (!Buffer.isBuffer(csvBytes)) return csvBytes;
  return parseDallasDemocraticChairsCsv(csvBytes.toString('utf8'), lookup.sheetUrl, ctx.today);
}

export async function readFortBendRepublicanChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_FORT_BEND_GOP_CFG;
  if (!txBatch5Period(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const page = await fetchBytes(ctx, cfg.key, cfg.url, 1_500_000, false);
  if (!Buffer.isBuffer(page)) return page;
  return parseFortBendRepublicanChairs(page.toString('utf8'), ctx.today);
}
