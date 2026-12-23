// Direct county party precinct chair rosters for six reviewed Texas 2026 primary counties:
// Bexar GOP, Brazos GOP, Smith GOP, Ellis GOP, Randall GOP, and Kendall GOP.
// Reads only precinct numbers and sitting chair names; drops all contact fields at parse.
import { load } from 'cheerio';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_BEXAR_GOP_CFG,
  TX_BRAZOS_GOP_CFG,
  TX_ELLIS_GOP_CFG,
  TX_KENDALL_GOP_CFG,
  TX_RANDALL_GOP_CFG,
  TX_SMITH_GOP_CFG,
  buildTxCountyPartyRows,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import type { PrecinctChairEntry } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'tx-bexar-republican-precinct-chairs',
  'tx-brazos-republican-precinct-chairs',
  'tx-smith-republican-precinct-chairs',
  'tx-ellis-republican-precinct-chairs',
  'tx-randall-republican-precinct-chairs',
  'tx-kendall-republican-precinct-chairs',
] as const;

export const TX_BEXAR_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_BEXAR_GOP_CFG.key,
  state: 'TX',
  name: 'County Precinct Chairs - Republican Party of Bexar County',
  publisher: 'Republican Party of Bexar County',
  url: TX_BEXAR_GOP_CFG.url,
  hosts: [TX_BEXAR_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Four commissioner-precinct HTML tables of sitting Bexar County Republican precinct chairs. Reads only Precinct and Precinct Chair columns; ignores email and map columns.',
};

const BRAZOS_SHEET_ID = '18pQw3XXsdMmEA87hQ4gvNwlsX65HVI_9zl9bD0Zuo2M';
export const BRAZOS_SHEET_CSV_URL =
  'https://docs.google.com/spreadsheets/d/' +
  BRAZOS_SHEET_ID +
  '/gviz/tq?sheet=PrecinctChairs&tq=select%20A%2CB%2CE&tqx=out:csv';

export const TX_BRAZOS_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_BRAZOS_GOP_CFG.key,
  state: 'TX',
  name: 'Precinct Chairs - Republican Party of Brazos County',
  publisher: 'Republican Party of Brazos County',
  url: TX_BRAZOS_GOP_CFG.url,
  hosts: [TX_BRAZOS_GOP_CFG.host, 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Public PrecinctChairs sheet backing brazosgop.org/PrecinctChairs. Queries only precinct_number, chair_name, and status columns; email and phone columns are never requested.',
};

export const TX_SMITH_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_SMITH_GOP_CFG.key,
  state: 'TX',
  name: 'Precinct Chairs – Smith County Republican Party',
  publisher: 'Smith County Republican Party',
  url: TX_SMITH_GOP_CFG.url,
  hosts: [TX_SMITH_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current 2026 Election Precinct chairs table on smithcountytxgop.com. Reads only Name and 2026 Election Precinct number; skips county officers, Vacant rows, City and Email.',
};

export const TX_ELLIS_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_ELLIS_GOP_CFG.key,
  state: 'TX',
  name: 'Precincts - Ellis County GOP',
  publisher: 'Ellis County Republican Party',
  url: TX_ELLIS_GOP_CFG.url,
  hosts: [TX_ELLIS_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Ellis County GOP precinct chair cards. Reads only precinct number and leading chair name before contact delimiter; omits emails, vice chairs, vacant and unpopulated precincts.',
};

export const TX_RANDALL_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_RANDALL_GOP_CFG.key,
  state: 'TX',
  name: 'Precinct Chairs – Randall County GOP',
  publisher: 'Randall County Republican Party',
  url: TX_RANDALL_GOP_CFG.url,
  hosts: [TX_RANDALL_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Randall County GOP precinct chair directory cards. Requires matching precinct number in card URL and heading; skips Currently Open cards.',
};

export const TX_KENDALL_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_KENDALL_GOP_CFG.key,
  state: 'TX',
  name: 'Precinct Chairs — Kendall County Republican Party',
  publisher: 'Kendall County Republican Party',
  url: TX_KENDALL_GOP_CFG.url,
  hosts: [TX_KENDALL_GOP_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Kendall County GOP precinct chair list items. Reads only title name and first Precinct paragraph; ignores email paragraphs and VACANT items.',
};

// 1. Bexar County Republican Party
export function parseBexarGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_BEXAR_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').first().text()) !== 'Republican Party of Bexar County') return invalid;

  const tables = $('table').toArray();
  if (tables.length !== 4) return invalid;

  const entries: PrecinctChairEntry[] = [];
  let totalRecords = 0;
  for (const table of tables) {
    const trs = $(table).find('tr').toArray();
    if (trs.length < 10) return invalid;
    const head = $(trs[0])
      .children('th,td')
      .toArray()
      .map((c) => words($(c).text()).toUpperCase());
    if (head.join('|') !== 'PRECINCT|PRECINCT CHAIR|SEND EMAIL|PRECINCT MAP') return invalid;
    for (const tr of trs.slice(1)) {
      const cells = $(tr).children('td');
      if (cells.length !== 4) return invalid;
      const code = words(cells.eq(0).text());
      const rawName = words(cells.eq(1).text());
      if (!code) return invalid;
      totalRecords++;
      entries.push({ code, rawName });
    }
  }
  if (totalRecords < 400 || totalRecords > 1200) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords,
  });
}

export async function readBexarGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_BEXAR_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 2_000_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseBexarGopParty(bytes.toString('utf8'), ctx.today);
}

// 2. Brazos County Republican Party (Google Sheets CSV with contact columns omitted on wire)
export function parseBrazosGopCsv(csvText: string, today: string): DirectoryRead {
  const cfg = TX_BRAZOS_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  let records: string[][];
  try {
    records = parse(csvText, { skip_empty_lines: true, max_record_size: 4096 });
  } catch {
    return invalid;
  }
  const header = records.shift()?.map((h) => words(h).toLowerCase());
  if (!header || header.join('|') !== 'precinct_number|chair_name|status') return invalid;
  if (records.length < 30 || records.length > 200) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const row of records) {
    if (row.length !== 3) return invalid;
    const code = words(row[0] ?? '');
    const rawName = words(row[1] ?? '');
    const status = words(row[2] ?? '').toLowerCase();
    if (!code) return invalid;
    entries.push({ code, rawName: status === 'active' ? rawName : '' });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: records.length,
  });
}

export async function readBrazosGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_BRAZOS_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, BRAZOS_SHEET_CSV_URL, 500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseBrazosGopCsv(bytes.toString('utf8'), ctx.today);
}

// 3. Smith County Republican Party
export function parseSmithGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_SMITH_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').first().text()) !== 'Precinct Chairs – Smith County Republican Party') {
    return invalid;
  }

  const table = $('table').first();
  if (table.length !== 1) return invalid;
  const trs = table.find('tr').toArray();
  if (trs.length < 20) return invalid;

  const head = $(trs[0])
    .children('th,td')
    .toArray()
    .map((c) => words($(c).text()));
  if (head.join('|') !== 'Name|Office|City|Email') return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const tr of trs.slice(1)) {
    const cells = $(tr).children('td');
    if (cells.length !== 4) return invalid;
    const rawName = words(cells.eq(0).text());
    const office = words(cells.eq(1).text());
    const m = /^2026 Election Precinct (\d{1,4})(?:\s*\(PDF\))?$/iu.exec(office);
    if (!m?.[1]) continue;
    entries.push({ code: m[1], rawName });
  }
  if (entries.length < 15) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export async function readSmithGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_SMITH_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseSmithGopParty(bytes.toString('utf8'), ctx.today);
}

// 4. Ellis County Republican Party
export function parseEllisGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_ELLIS_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').first().text()) !== 'Precincts') return invalid;

  const titles = $('[data-aid^="MENU_SECTION"][data-aid$="_TITLE"]').toArray();
  if (titles.length < 20 || titles.length > 150) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const el of titles) {
    const aid = $(el).attr('data-aid') ?? '';
    const titleText = words($(el).text());
    const m = /^(\d{1,4})\s*\(SD\s*\d+\)$/iu.exec(titleText);
    if (!m?.[1]) return invalid;
    const descAid = aid.replace(/_TITLE$/u, '_DESC');
    const firstP = words(
      $('[data-aid="' + descAid + '"] p')
        .first()
        .text(),
    );
    // Leading text before " - " holds chair name; remainder holds obfuscated email.
    const chairPart = firstP.includes(' - ')
      ? words(firstP.slice(0, firstP.indexOf(' - ')))
      : firstP;
    const rawName = /@|\bno residents\b|\bvice chair\b/iu.test(chairPart) ? '' : chairPart;
    entries.push({ code: m[1], rawName });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export async function readEllisGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_ELLIS_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseEllisGopParty(bytes.toString('utf8'), ctx.today);
}

// 5. Randall County Republican Party
export function parseRandallGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_RANDALL_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').first().text()) !== 'Precinct Chairs – Randall County GOP') return invalid;

  const cards = $('a[href*="/precinct-chairs/precinct-chair-"]').toArray();
  if (cards.length < 10 || cards.length > 100) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const card of cards) {
    const href = $(card).attr('href') ?? '';
    const hrefCode = /\/precinct-chairs\/precinct-chair-(\d{1,4})\/?$/u.exec(href)?.[1];
    const heading = words($(card).find('h1,h2,h3,h4,h5,h6,p,span').first().text());
    const m = /^(\d{1,4})\s+(.+)$/u.exec(heading);
    if (!hrefCode || !m?.[1] || !m[2] || m[1] !== hrefCode) return invalid;
    entries.push({ code: hrefCode, rawName: words(m[2]) });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export async function readRandallGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_RANDALL_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseRandallGopParty(bytes.toString('utf8'), ctx.today);
}

// 6. Kendall County Republican Party
export function parseKendallGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_KENDALL_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').first().text()) !== 'Precinct Chairs — Kendall County Republican Party') {
    return invalid;
  }

  const items = $('li.list-item').toArray();
  if (items.length < 8 || items.length > 60) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const item of items) {
    const rawName = words($(item).find('.list-item-content__title').first().text());
    const precText = words($(item).find('.list-item-content__description p').first().text());
    const m = /^Precinct\s+(\d{1,4})$/iu.exec(precText);
    if (!m?.[1]) return invalid;
    entries.push({ code: m[1], rawName });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export async function readKendallGopParty(ctx: RunContext): Promise<DirectoryRead> {
  const cfg = TX_KENDALL_GOP_CFG;
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseKendallGopParty(bytes.toString('utf8'), ctx.today);
}
