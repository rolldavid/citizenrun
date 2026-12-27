// Denton County Republican Party Precinct Chair roster.
// Reads only Precinct Number and Precinct Chair (including explicit Vacant rows)
// from the public TablePress directory, omitting City, ZIP, and pending applications.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_DENTON_CFG,
  buildTxCountyPartyRows,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import type { PrecinctChairEntry } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-denton-republican-precinct-chairs'] as const;
const cfg = TX_DENTON_CFG;

export const TX_DENTON_REPUBLICAN_CHAIRS: DirectorySource = {
  key: cfg.key,
  state: 'TX',
  name: 'Precinct Chairs - Denton County GOP',
  publisher: 'Denton County Republican Party',
  url: cfg.url,
  hosts: [cfg.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://dentongop.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Denton County Republican precinct chair table. Reads only precinct number and chair name plus explicit Vacant rows with dated quotes; skips Application In, City and ZIP columns.',
};

const EXPECTED_TITLE = 'Precinct Chairs - Denton County GOP';
const EXPECTED_HEADER = 'Precinct Number|Precinct Chair|City|ZIP';

export function parseDentonParty(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== EXPECTED_TITLE) return invalid;

  const tables = $('table.tablepress');
  if (tables.length !== 1) return invalid;

  const headerCells = tables
    .find('thead tr th')
    .toArray()
    .map((th) => words($(th).text()));
  if (headerCells.join('|') !== EXPECTED_HEADER) return invalid;

  const bodyRows = tables.find('tbody tr').toArray();
  if (bodyRows.length < 100 || bodyRows.length > 400) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const tr of bodyRows) {
    const cells = $(tr).children('td');
    if (cells.length !== 4) return invalid;
    const code = words(cells.eq(0).text());
    const rawName = words(cells.eq(1).text());
    if (!code) return invalid;
    entries.push({ code, rawName });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: bodyRows.length,
    keepPrintedVacancies: true,
  });
}

export async function readDentonParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseDentonParty(bytes.toString('utf8'), ctx.today);
}
