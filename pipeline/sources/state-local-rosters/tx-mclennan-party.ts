// McLennan County Republican Party Precinct Chair roster.
// Reads only precinct numbers and sitting chair names from the public page.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_MCLENNAN_CFG,
  buildTxCountyPartyRows,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import type { PrecinctChairEntry } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-mclennan-republican-precinct-chairs'] as const;
const cfg = TX_MCLENNAN_CFG;

export const TX_MCLENNAN_REPUBLICAN_CHAIRS: DirectorySource = {
  key: cfg.key,
  state: 'TX',
  name: 'Precinct Chairs – McLennan County Republican Party',
  publisher: 'McLennan County Republican Party',
  url: cfg.url,
  hosts: [cfg.host],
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
    'Current McLennan County Republican precinct chair list. Reads only precinct number and sitting chair name.',
};

const EXPECTED_TITLE = /^Precinct Chairs [–-] McLennan County Republican Party$/u;

export function parseMcLennanParty(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (!EXPECTED_TITLE.test(words($('title').text()))) return invalid;

  const blocks = $('.fl-rich-text')
    .toArray()
    .filter((el) => {
      const clone = $(el).clone();
      clone.find('br').replaceWith('\n');
      const lines = clone.text().split('\n').map(words).filter(Boolean);
      return lines.length >= 20 && lines.every((l) => /^\d{1,4}\s*[–-]\s*\S+/u.test(l));
    });
  const block = blocks[0];
  if (blocks.length !== 1 || !block) return invalid;

  const clone = $(block).clone();
  clone.find('br').replaceWith('\n');
  const lines = clone.text().split('\n').map(words).filter(Boolean);
  if (lines.length < 20 || lines.length > 150) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const line of lines) {
    const m = /^(\d{1,4})\s*[–-]\s*(.+)$/u.exec(line);
    if (!m?.[1] || !m[2]) return invalid;
    entries.push({ code: m[1], rawName: m[2] });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: lines.length,
  });
}

export async function readMcLennanParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_000_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseMcLennanParty(bytes.toString('utf8'), ctx.today);
}
