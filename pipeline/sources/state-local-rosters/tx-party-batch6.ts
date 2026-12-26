// Sitting Texas county party precinct chair rosters (Tex. Elec. Code §§ 171.022-.023):
// 1. Tarrant County Democratic Party (public Google Sheet CSV linked from precinct chair lookup)
// 2. Dallas County Republican Party (official current precinct chairs PDF)
// 3. Grayson County Republican Party (HTML precinct chairs table, verified on 2026 primary map)
// 4. Hays County Republican Party (HTML precinct chair cards, zero contact info published)
// Drops all email and phone columns at parse time and skips vacancies and party officers.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import { extractText } from 'unpdf';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { texasKey } from '../tx-precincts.ts';
import { cleanChairIdentity, hasUnexpectedTermsLink } from './tx-county-party.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'tx-tarrant-democratic-precinct-chairs',
  'tx-dallas-republican-precinct-chairs',
  'tx-grayson-republican-precinct-chairs',
  'tx-hays-republican-precinct-chairs',
] as const;

export type TxBatch6Config = {
  readonly key: (typeof SOURCE_IDS)[number];
  readonly county: string;
  readonly fips: string;
  readonly party: 'democratic' | 'republican';
  readonly partyLabel: 'Democratic' | 'Republican';
  readonly url: string;
  readonly host: string;
  readonly quotePrefix: string;
  readonly usesTx26Map: boolean;
};

export const TX_TARRANT_DEM_CFG: TxBatch6Config = {
  key: SOURCE_IDS[0],
  county: 'Tarrant',
  fips: '48439',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://tarrantdemocrats.org/precinct-chair-lookup/',
  host: 'tarrantdemocrats.org',
  quotePrefix: 'Precinct Chair Lookup - Tarrant County Democratic Party',
  usesTx26Map: false,
};

export const TX_DALLAS_GOP_CFG: TxBatch6Config = {
  key: SOURCE_IDS[1],
  county: 'Dallas',
  fips: '48113',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://dallasgop.org/current-precinct-chairs/',
  host: 'dallasgop.org',
  quotePrefix: 'Current Precinct Chairs - Dallas County Republican Party',
  usesTx26Map: false,
};

export const TX_GRAYSON_GOP_CFG: TxBatch6Config = {
  key: SOURCE_IDS[2],
  county: 'Grayson',
  fips: '48181',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://graysongop.org/grayson-county-precinct-chairs/',
  host: 'graysongop.org',
  quotePrefix: 'Grayson County Precinct Chairs - Grayson County Republican Party',
  usesTx26Map: true,
};

export const TX_HAYS_GOP_CFG: TxBatch6Config = {
  key: SOURCE_IDS[3],
  county: 'Hays',
  fips: '48209',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://hayscountygop.org/about/precinct-chairs',
  host: 'hayscountygop.org',
  quotePrefix: 'Precinct Chairs - Hays County GOP',
  usesTx26Map: false,
};

export const TX_PARTY_BATCH6_CONFIGS: readonly TxBatch6Config[] = [
  TX_TARRANT_DEM_CFG,
  TX_DALLAS_GOP_CFG,
  TX_GRAYSON_GOP_CFG,
  TX_HAYS_GOP_CFG,
] as const;

export const TX_TARRANT_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: TX_TARRANT_DEM_CFG.key,
  state: 'TX',
  name: TX_TARRANT_DEM_CFG.quotePrefix,
  publisher: 'Tarrant County Democratic Party',
  url: TX_TARRANT_DEM_CFG.url,
  hosts: [TX_TARRANT_DEM_CFG.host, 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Current Tarrant County Democratic Party sitting precinct chairs from the public Google Sheet linked on the precinct chair lookup page. Skips Open seats and summary rows; drops email and phone columns at parse time.',
};

export const TX_DALLAS_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_DALLAS_GOP_CFG.key,
  state: 'TX',
  name: TX_DALLAS_GOP_CFG.quotePrefix,
  publisher: 'Dallas County Republican Party',
  url: TX_DALLAS_GOP_CFG.url,
  hosts: [TX_DALLAS_GOP_CFG.host],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Current Dallas County Republican Party sitting precinct chairs PDF linked from the Current Precinct Chairs post. Reads only precinct number and name; drops email and phone columns at parse time.',
};

export const TX_GRAYSON_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_GRAYSON_GOP_CFG.key,
  state: 'TX',
  name: TX_GRAYSON_GOP_CFG.quotePrefix,
  publisher: 'Grayson County Republican Party',
  url: TX_GRAYSON_GOP_CFG.url,
  hosts: [TX_GRAYSON_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Grayson County Republican Party sitting precinct chairs table mapped to reviewed 2026 primary precincts. Skips officer rows and vacancies; page publishes names only.',
};

export const TX_HAYS_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_HAYS_GOP_CFG.key,
  state: 'TX',
  name: TX_HAYS_GOP_CFG.quotePrefix,
  publisher: 'Hays County Republican Party',
  url: TX_HAYS_GOP_CFG.url,
  hosts: [TX_HAYS_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Hays County Republican Party sitting precinct chairs cards. Skips vacant precinct cards and publishes zero personal contact info.',
};

export const TX_PARTY_BATCH6_SOURCES: readonly DirectorySource[] = [
  TX_TARRANT_DEMOCRATIC_CHAIRS,
  TX_DALLAS_REPUBLICAN_CHAIRS,
  TX_GRAYSON_REPUBLICAN_CHAIRS,
  TX_HAYS_REPUBLICAN_CHAIRS,
] as const;

const byKey = new Map<string, TxBatch6Config>(TX_PARTY_BATCH6_CONFIGS.map((c) => [c.key, c]));
const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';

export function txBatch6Config(key: string): TxBatch6Config | undefined {
  return byKey.get(key);
}

export function txBatch6UnitName(cfg: TxBatch6Config): string {
  return cfg.county + ' County ' + cfg.partyLabel + ' Party';
}

export function txBatch6UnitKey(cfg: TxBatch6Config): string {
  return 'party:TX:' + cfg.fips + ':' + cfg.party;
}

export function txBatch6Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-06-01' && day < '2028-07-01';
}

export function txBatch6Title(unitName: string, title: string, seat: string | null): string | null {
  return seat && /^\d{4}$/u.test(seat) && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function txBatch6District(row: DirectoryHolder): string | null {
  const cfg = txBatch6Config(row.directory);
  if (!cfg || !cfg.usesTx26Map || !row.seat) return null;
  return texasKey(cfg.fips, row.seat);
}

export function txBatch6Offices(
  refs: readonly OfficeRefRow[] | undefined,
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    const cfg = TX_PARTY_BATCH6_CONFIGS.find(
      (c) => c.usesTx26Map && r.jurisdiction_key === txBatch6UnitKey(c),
    );
    if (!cfg || !r.district_key.startsWith('precinct:TX:')) continue;
    const k = r.jurisdiction_key + '|' + r.district_key;
    const ok =
      !found.has(k) &&
      r.ramp === 'precinct' &&
      r.origin === 's04-expand' &&
      r.office_type_id === 'party-precinct-committee' &&
      r.jurisdiction_kind === 'party' &&
      r.county_geoid === cfg.fips &&
      r.party === cfg.party &&
      r.template_key === 'precinct-chair' &&
      r.seats === 1 &&
      r.template_seats === 1 &&
      r.partisan === true &&
      r.party_selection === 'primary_ballot' &&
      r.schedule === 'tx_party_primary' &&
      r.track_set === 'tx_party_office';
    found.set(k, ok ? r.slug : null);
  }
  return found;
}

export function txBatch6Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  const cfg = txBatch6Config(row.directory);
  if (
    !cfg ||
    !row.name ||
    !cleanChairIdentity(row.name) ||
    !row.seat ||
    !/^\d{4}$/u.test(row.seat) ||
    (cfg.usesTx26Map && !texasKey(cfg.fips, row.seat)) ||
    row.source_url !== cfg.url ||
    row.unit_kind !== null ||
    row.unit_name !== txBatch6UnitName(cfg) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== cfg.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txBatch6Period(today) ||
    !txBatch6Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  ) {
    return null;
  }
  const key = txBatch6UnitKey(cfg);
  const found = units.filter(
    (u) =>
      u.kind === 'party' && u.state === 'TX' && u.source_key === key && u.name === row.unit_name,
  );
  return found.length === 1 ? key : null;
}

function personKey(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

type RawChairEntry = { readonly rawCode: string; readonly rawName: string };

function buildBatch6Read(
  cfg: TxBatch6Config,
  entries: readonly RawChairEntry[],
  today: string,
  bodyPage: string | null,
  pagesRead: number,
  totalRecords: number,
): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch6Period(today)) return invalid;

  const seenSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { seat: string; rawCode: string; holder: HolderName }[] = [];

  for (const entry of entries) {
    const rawCode = words(entry.rawCode);
    if (!/^\d{1,4}$/u.test(rawCode)) continue;
    const seat = rawCode.padStart(4, '0');
    if (seat === '0000') continue;
    if (cfg.usesTx26Map && !texasKey(cfg.fips, seat)) continue;

    if (seenSeats.has(seat)) ambiguousSeats.add(seat);
    seenSeats.add(seat);

    const holder = cleanChairIdentity(entry.rawName);
    if (!holder) continue;

    const pk = personKey(holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);

    parsed.push({ seat, rawCode, holder });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personKey(item.holder))) continue;
    const row = directoryRow({
      directory: cfg.key,
      unit: {
        state: 'TX',
        kind: null,
        name: txBatch6UnitName(cfg),
        county: cfg.usesTx26Map ? null : cfg.county + ' County',
      },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: cfg.party,
      bodyPage,
      sourceUrl: cfg.url,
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
    counts: countsOf(rows, pagesRead, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

const TARRANT_SHEET_RE = /https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})\b/u;

export function extractTarrantSheetCsvUrl(
  html: string,
):
  | { readonly kind: 'ok'; readonly sheetUrl: string; readonly csvUrl: string }
  | { readonly kind: 'refused' }
  | null {
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) return { kind: 'refused' };
  const title = words($('title').text());
  if (!/Precinct Chair Lookup/iu.test(title) || !/Tarrant/iu.test(title)) return null;

  for (const el of $('a[href], iframe[src]').toArray()) {
    const raw = ($(el).attr('href') ?? $(el).attr('src') ?? '').trim();
    const m = TARRANT_SHEET_RE.exec(raw);
    if (m?.[1] && m[1] !== 'e') {
      return {
        kind: 'ok',
        sheetUrl: raw,
        csvUrl: `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv&gid=0`,
      };
    }
  }
  return null;
}

export function parseTarrantDemocraticChairsCsv(
  csvText: string,
  bodyPage: string,
  today: string,
): DirectoryRead {
  const cfg = TX_TARRANT_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch6Period(today)) return invalid;

  let records: string[][];
  try {
    records = parse(csvText, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    return invalid;
  }
  const header = records.shift();
  if (!header || words(header[1] ?? '').toLowerCase() !== 'name') return invalid;

  const entries: RawChairEntry[] = [];
  for (const rec of records) {
    const code = words(rec[0] ?? '');
    const rawName = words(rec[1] ?? '');
    if (!/^\d{4}$/u.test(code)) continue;
    entries.push({ rawCode: code, rawName });
  }
  if (entries.length < 20) return invalid;
  return buildBatch6Read(cfg, entries, today, bodyPage, 2, records.length);
}

export function extractDallasGopPdfUrl(
  html: string,
): { readonly kind: 'ok'; readonly pdfUrl: string } | { readonly kind: 'refused' } | null {
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) return { kind: 'refused' };
  const title = words($('title').text());
  if (!/Current Precinct Chairs/iu.test(title) || !/Dallas/iu.test(title)) return null;

  const content = $('article, main, .entry-content').first();
  const scope = content.length ? content : $('body');
  for (const a of scope.find('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    if (
      href.startsWith('https://dallasgop.org/wp-content/uploads/') &&
      /\.pdf$/iu.test(href) &&
      !/PRECINCTS\.pdf$/iu.test(href) &&
      !/Bylaws/iu.test(href) &&
      !/Treasurer/iu.test(href)
    ) {
      return { kind: 'ok', pdfUrl: href };
    }
  }
  return null;
}

export function parseDallasRepublicanChairsText(
  fullText: string,
  bodyPage: string,
  today: string,
): DirectoryRead {
  const cfg = TX_DALLAS_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch6Period(today)) return invalid;
  if (!/\bPRECINCT\s+NAME\b/iu.test(fullText)) return invalid;

  const lines = fullText.split(/\r?\n/u);
  const entries: RawChairEntry[] = [];
  for (const line of lines) {
    const trimmed = words(line);
    const m = /^(\d{4})\s+(.+)$/u.exec(trimmed);
    if (!m?.[1] || !m[2]) continue;
    const code = m[1];
    // Strip email token and everything following it (phone number) before reading name.
    const beforeEmail = m[2].replace(/\s+\S+@\S+.*$/u, '');
    const beforePhone = beforeEmail.replace(/\s+\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '');
    const rawName = words(beforePhone);
    if (!rawName) continue;
    entries.push({ rawCode: code, rawName });
  }
  if (entries.length < 20) return invalid;
  return buildBatch6Read(cfg, entries, today, bodyPage, 2, entries.length);
}

export function parseGraysonRepublicanChairs(html: string, today: string): DirectoryRead {
  const cfg = TX_GRAYSON_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch6Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  const title = words($('title').text());
  if (!/Grayson County Precinct Chairs/iu.test(title)) return invalid;

  const table = $('table')
    .toArray()
    .find((t) => {
      const hdr = $(t)
        .find('tr')
        .first()
        .find('th,td')
        .toArray()
        .map((c) => words($(c).text()).toUpperCase())
        .join('|');
      return hdr === 'PRECINCT|NAME';
    });
  if (!table) return invalid;

  const trs = $(table).find('tr').toArray().slice(1);
  const entries: RawChairEntry[] = [];
  for (const tr of trs) {
    const cells = $(tr)
      .find('td,th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length !== 2) continue;
    const [code, rawName] = cells;
    if (!code || !rawName || !/^\d{3,4}$/u.test(code)) continue;
    entries.push({ rawCode: code, rawName });
  }
  if (entries.length < 10) return invalid;
  return buildBatch6Read(cfg, entries, today, cfg.url, 1, trs.length);
}

export function parseHaysRepublicanChairs(html: string, today: string): DirectoryRead {
  const cfg = TX_HAYS_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch6Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  const title = words($('title').text());
  if (!/Precinct Chairs/iu.test(title) || !/Hays/iu.test(title)) return invalid;

  const cards = $('.precinct-chair-card').toArray();
  if (cards.length < 20) return invalid;

  const entries: RawChairEntry[] = [];
  for (const card of cards) {
    const heading = words($(card).find('h4').first().text());
    const m = /^Precinct\s+(\d{3,4})$/iu.exec(heading);
    if (!m?.[1]) continue;
    const rawName = words($(card).find('p strong').first().text());
    if (!rawName) continue;
    entries.push({ rawCode: m[1], rawName });
  }
  if (entries.length < 10) return invalid;
  return buildBatch6Read(cfg, entries, today, cfg.url, 1, cards.length);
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

export async function readTarrantDemocraticChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_TARRANT_DEM_CFG;
  if (!txBatch6Period(ctx.today)) return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  const landing = await fetchBytes(ctx, cfg.key, cfg.url, 1_500_000, false);
  if (!Buffer.isBuffer(landing)) return landing;
  const lookup = extractTarrantSheetCsvUrl(landing.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: cfg.key, url: cfg.url };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  const csvBytes = await fetchBytes(ctx, cfg.key, lookup.csvUrl, 1_000_000, true);
  if (!Buffer.isBuffer(csvBytes)) return csvBytes;
  return parseTarrantDemocraticChairsCsv(csvBytes.toString('utf8'), lookup.sheetUrl, ctx.today);
}

export async function readDallasRepublicanChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_DALLAS_GOP_CFG;
  if (!txBatch6Period(ctx.today)) return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  const landing = await fetchBytes(ctx, cfg.key, cfg.url, 1_500_000, false);
  if (!Buffer.isBuffer(landing)) return landing;
  const lookup = extractDallasGopPdfUrl(landing.toString('utf8'));
  if (!lookup) return { kind: 'format', directory: cfg.key, url: cfg.url };
  if (lookup.kind === 'refused') {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  const pdfBytes = await fetchBytes(ctx, cfg.key, lookup.pdfUrl, 2_000_000, false);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  try {
    const { text } = await extractText(new Uint8Array(pdfBytes), { mergePages: false });
    return parseDallasRepublicanChairsText(text.join('\n'), lookup.pdfUrl, ctx.today);
  } catch {
    return { kind: 'format', directory: cfg.key, url: lookup.pdfUrl };
  }
}

export async function readGraysonRepublicanChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_GRAYSON_GOP_CFG;
  if (!txBatch6Period(ctx.today)) return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  const page = await fetchBytes(ctx, cfg.key, cfg.url, 1_000_000, false);
  if (!Buffer.isBuffer(page)) return page;
  return parseGraysonRepublicanChairs(page.toString('utf8'), ctx.today);
}

export async function readHaysRepublicanChairs(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_HAYS_GOP_CFG;
  if (!txBatch6Period(ctx.today)) return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  const page = await fetchBytes(ctx, cfg.key, cfg.url, 1_000_000, false);
  if (!Buffer.isBuffer(page)) return page;
  return parseHaysRepublicanChairs(page.toString('utf8'), ctx.today);
}
