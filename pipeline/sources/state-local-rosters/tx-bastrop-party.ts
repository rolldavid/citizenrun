// Bastrop County Republican Party Precinct Chair roster.
// Reads only precinct numbers and sitting chair names from the public card grid,
// omitting Vacant cards and all contact links.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_BASTROP_CFG,
  buildTxCountyPartyRows,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
} from './tx-county-party.ts';
import type { PrecinctChairEntry } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-bastrop-republican-precinct-chairs'] as const;
const cfg = TX_BASTROP_CFG;

export const TX_BASTROP_REPUBLICAN_CHAIRS: DirectorySource = {
  key: cfg.key,
  state: 'TX',
  name: 'Precinct Chairs | Bastrop County Republican Party',
  publisher: 'Bastrop County Republican Party',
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
    'Current Bastrop County Republican precinct chair directory. Reads only precinct number and chair name; skips Vacant cards and contact links.',
};

const EXPECTED_TITLE = 'Precinct Chairs | Bastrop County Republican Party';

export function parseBastropParty(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== EXPECTED_TITLE) return invalid;

  const cards = $('div[data-precinct][data-name]').toArray();
  if (cards.length < 10 || cards.length > 60) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const card of cards) {
    const code = words($(card).attr('data-precinct') ?? '');
    const dataName = words($(card).attr('data-name') ?? '');
    const badge = words($(card).find('span').first().text());
    const heading = words($(card).find('h3').first().text());
    if (!code || code !== badge || !heading) return invalid;
    if (dataName.toLowerCase() !== heading.toLowerCase()) return invalid;
    entries.push({ code, rawName: heading });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: cards.length,
  });
}

export async function readBastropParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 1_500_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parseBastropParty(bytes.toString('utf8'), ctx.today);
}
