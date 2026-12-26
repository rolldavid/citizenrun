// Direct county party precinct chair rosters across seven additional Texas counties
// in the 2026 primary precinct map (Tex. Elec. Code §§ 171.022-.023).
// Incumbents only; skip vacancies, organizers, party officers, and all contact columns.
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { texasKey } from '../tx-precincts.ts';
import {
  buildTxCountyPartyRows,
  cleanChairIdentity,
  fetchStreamBytes,
  hasUnexpectedTermsLink,
  txCountyPartyPeriod,
  txCountyPartyTitle,
  txCountyPartyUnitKey,
  txCountyPartyUnitName,
} from './tx-county-party.ts';
import type { PrecinctChairEntry, TxCountyPartyConfig } from './tx-county-party.ts';
import { words } from './types.ts';
import type { DirectoryRead, DirectorySource } from './types.ts';

export const TX_BRAZORIA_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-brazoria-democratic-precinct-chairs',
  county: 'Brazoria',
  fips: '48039',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://brazoriademocrats.com/precinct-chairs/',
  host: 'brazoriademocrats.com',
  quotePrefix: 'Precinct Chairs - Brazoria County Democratic Party',
};

export const TX_JEFFERSON_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-jefferson-democratic-precinct-chairs',
  county: 'Jefferson',
  fips: '48245',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://jeffersoncountydemocrats.com/precincts',
  host: 'jeffersoncountydemocrats.com',
  quotePrefix: 'Precincts & Precinct Chairs | Jefferson County Democratic Party',
};

export const TX_PARKER_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-parker-democratic-precinct-chairs',
  county: 'Parker',
  fips: '48367',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://parkercountydemocrats.org/precinct-chairs/',
  host: 'parkercountydemocrats.org',
  quotePrefix: 'Precinct Chairs - Parker County Democratic Party',
};

export const TX_GRAYSON_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-grayson-democratic-precinct-chairs',
  county: 'Grayson',
  fips: '48181',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://graysondemocrats.org/officers/',
  host: 'graysondemocrats.org',
  quotePrefix: 'Officers and Precinct Chairs - Grayson County Democratic Party',
};

export const TX_LLANO_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-llano-republican-precinct-chairs',
  county: 'Llano',
  fips: '48299',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://llanogop.org/who-we-are/county-precinct-chairs/',
  host: 'llanogop.org',
  quotePrefix: 'Llano County GOP Precinct Chairs - Llano County Republican Party',
};

export const TX_KERR_DEM_CFG: TxCountyPartyConfig = {
  key: 'tx-kerr-democratic-precinct-chairs',
  county: 'Kerr',
  fips: '48265',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://kerrcountydemocrats.org/officers/',
  host: 'kerrcountydemocrats.org',
  quotePrefix: 'Officers and Precinct Chairs - Kerr County Democrats',
};

export const TX_CALDWELL_GOP_CFG: TxCountyPartyConfig = {
  key: 'tx-caldwell-republican-precinct-chairs',
  county: 'Caldwell',
  fips: '48055',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://ccrptx.org/about/',
  host: 'ccrptx.org',
  quotePrefix: 'About – Caldwell County Republican Party of Texas',
};

export const TX_PARTY_BATCH3_CONFIGS: readonly TxCountyPartyConfig[] = [
  TX_BRAZORIA_DEM_CFG,
  TX_JEFFERSON_DEM_CFG,
  TX_PARKER_DEM_CFG,
  TX_GRAYSON_DEM_CFG,
  TX_LLANO_GOP_CFG,
  TX_KERR_DEM_CFG,
  TX_CALDWELL_GOP_CFG,
] as const;

export const SOURCE_IDS = [
  'tx-brazoria-democratic-precinct-chairs',
  'tx-jefferson-democratic-precinct-chairs',
  'tx-parker-democratic-precinct-chairs',
  'tx-grayson-democratic-precinct-chairs',
  'tx-llano-republican-precinct-chairs',
  'tx-kerr-democratic-precinct-chairs',
  'tx-caldwell-republican-precinct-chairs',
] as const;

export const TX_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = TX_PARTY_BATCH3_CONFIGS.map(
  (cfg) => ({
    key: cfg.key,
    state: 'TX',
    name: cfg.quotePrefix,
    publisher: `${cfg.county} County ${cfg.partyLabel} Party`,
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
    notes: `Current ${cfg.county} County ${cfg.partyLabel} precinct chair directory. Reads only precinct number and sitting chair name; skips vacancies, non-chair roles, and all contact fields.`,
  }),
);

const byKey = new Map(TX_PARTY_BATCH3_CONFIGS.map((c) => [c.key, c]));
const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';

export function txPartyBatch3Config(key: string): TxCountyPartyConfig | undefined {
  return byKey.get(key);
}

export function txPartyBatch3District(row: DirectoryHolder): string | null {
  const cfg = txPartyBatch3Config(row.directory);
  return cfg && row.seat ? texasKey(cfg.fips, row.seat) : null;
}

export function txPartyBatch3Title(
  unitName: string,
  title: string,
  seat: string | null,
): string | null {
  return txCountyPartyTitle(unitName, title, seat);
}

export function txPartyBatch3Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  const cfg = txPartyBatch3Config(row.directory);
  if (
    !cfg ||
    !row.name ||
    !cleanChairIdentity(row.name) ||
    !row.seat ||
    !txPartyBatch3District(row) ||
    row.source_url !== cfg.url ||
    row.unit_kind !== null ||
    row.unit_name !== txCountyPartyUnitName(cfg) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== cfg.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txCountyPartyPeriod(today) ||
    !txCountyPartyPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  )
    return null;

  const [prefix, precPart, namePart, ...extra] = row.quote.split(SEP);
  const rawDigits = /^Precinct (\d{1,4})$/u.exec(precPart ?? '')?.[1];
  if (
    prefix !== cfg.quotePrefix ||
    !rawDigits ||
    rawDigits.padStart(4, '0') !== row.seat ||
    namePart !== row.name ||
    extra.length > 0
  )
    return null;

  const k = txCountyPartyUnitKey(cfg);
  const matches = units.filter((u) => u.source_key === k);
  return matches.length === 1 &&
    matches[0]?.state === 'TX' &&
    matches[0].kind === 'party' &&
    matches[0].name === txCountyPartyUnitName(cfg)
    ? k
    : null;
}

export function txPartyBatch3Offices(
  refs: readonly OfficeRefRow[] | undefined,
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    const cfg = TX_PARTY_BATCH3_CONFIGS.find((c) => r.jurisdiction_key === txCountyPartyUnitKey(c));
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

export function txPartyBatch3Fallback<
  T extends { officeKey: string; proof: { source_url: string | null } },
>(
  rows: readonly T[],
  holders: readonly { office_key: string; until: string | null }[],
  vacancies: readonly { office_key: string }[],
): T[] {
  const urls = new Set(TX_PARTY_BATCH3_CONFIGS.map((c) => c.url));
  const reserved = new Set(vacancies.map((v) => v.office_key));
  for (const h of holders) if (h.until === null) reserved.add(h.office_key);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!urls.has(row.proof.source_url ?? '') || seen.has(row.officeKey)) {
      reserved.add(row.officeKey);
    }
    seen.add(row.officeKey);
  }
  return rows.filter((r) => !reserved.has(r.officeKey) || !urls.has(r.proof.source_url ?? ''));
}

export function parseBrazoriaDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_BRAZORIA_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const tables = $('table');
  if (tables.length !== 1) return invalid;

  const trs = tables.find('tr').toArray();
  const headerRow = trs.shift();
  const header = headerRow
    ? $(headerRow)
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()))
    : null;
  if (header?.join('|') !== 'Precinct|Chair') return invalid;
  if (trs.length < 40 || trs.length > 200) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const tr of trs) {
    const cells = $(tr).children('td,th');
    if (cells.length !== 2) return invalid;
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
    totalRecords: trs.length,
  });
}

export function parseJeffersonDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_JEFFERSON_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const tables = $('table');
  if (tables.length !== 1) return invalid;

  const headers = tables
    .find('thead tr th')
    .toArray()
    .map((th) => words($(th).text()));
  if (headers.join('|') !== 'Precinct|Congress|State House|State Senate|SBOE|Chair|Email|Phone') {
    return invalid;
  }

  const bodyRows = tables.find('tbody tr').toArray();
  if (bodyRows.length < 60 || bodyRows.length > 200) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const tr of bodyRows) {
    const cells = $(tr).children('td');
    if (cells.length !== 8) return invalid;
    const code = words(cells.eq(0).text());
    const chair = words(cells.eq(5).text());
    if (!code) return invalid;
    const rawName = chair === '—' || chair === '-' ? '' : chair;
    entries.push({ code, rawName });
  }

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: bodyRows.length,
  });
}

export function parseParkerDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_PARKER_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const cards = $('.jltma-team-member-content').toArray();
  if (cards.length < 5 || cards.length > 100) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const card of cards) {
    const designation = words($(card).find('.jltma-team-member-designation').first().text());
    const m = /^Precinct (\d{1,4})$/u.exec(designation);
    if (!m?.[1]) continue;
    const rawName = words($(card).find('.jltma-team-member-name').first().text());
    entries.push({ code: m[1], rawName });
  }
  if (!entries.length) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export function parseGraysonDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_GRAYSON_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const paragraphs = $('p')
    .toArray()
    .filter((p) => {
      const clone = $(p).clone();
      clone.find('br').replaceWith('\n');
      const lines = clone.text().split('\n').map(words).filter(Boolean);
      const precinctLines = lines.filter((l) => /^\d{3}\s+\S+/u.test(l));
      return precinctLines.length >= 5 && precinctLines.length >= lines.length - 2;
    });
  const block = paragraphs[0];
  if (paragraphs.length !== 1 || !block) return invalid;

  const clone = $(block).clone();
  clone.find('br').replaceWith('\n');
  const lines = clone.text().split('\n').map(words).filter(Boolean);
  if (lines.length < 5 || lines.length > 100) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const line of lines) {
    const m = /^(\d{1,4})\s+(.+)$/u.exec(line);
    if (!m?.[1] || !m[2]) continue;
    entries.push({ code: m[1], rawName: m[2] });
  }
  if (!entries.length) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export function parseLlanoGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_LLANO_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const captions = $('figcaption.wp-element-caption').toArray();
  if (captions.length < 5 || captions.length > 50) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const fig of captions) {
    const clone = $(fig).clone();
    clone.find('br').replaceWith('\n');
    const lines = clone.text().split('\n').map(words).filter(Boolean);
    const rawName = lines[0] ?? '';
    const roleLine = lines[1] ?? '';
    const m = /^Chair,\s*Precinct (\d{1,4})(?:\s*&.*)?$/iu.exec(roleLine);
    if (!m?.[1]) continue;
    entries.push({ code: m[1], rawName });
  }
  if (!entries.length) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

export function parseKerrDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_KERR_DEM_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const tables = $('table');
  if (tables.length !== 1) return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const td of tables.find('td').toArray()) {
    const clone = $(td).clone();
    clone.find('br').replaceWith('\n');
    const lines = clone.text().split('\n').map(words).filter(Boolean);
    if (!lines.length) continue;
    const first = lines[0] ?? '';
    const openMatch = /^Precinct (\d{1,4})\s*:\s*Open$/iu.exec(first);
    if (openMatch?.[1]) {
      entries.push({ code: openMatch[1], rawName: '' });
      continue;
    }
    const codeMatch = /^Precinct (\d{1,4})$/u.exec(first);
    if (!codeMatch?.[1]) continue;
    entries.push({ code: codeMatch[1], rawName: lines[1] ?? '' });
  }
  if (entries.length < 5 || entries.length > 60) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

const CALDWELL_TITLE = /^About [–-] Caldwell County Republican Party of Texas$/u;

export function parseCaldwellGopParty(html: string, today: string): DirectoryRead {
  const cfg = TX_CALDWELL_GOP_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txCountyPartyPeriod(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTermsLink($)) {
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  }
  if (!CALDWELL_TITLE.test(words($('title').text()))) return invalid;

  const tables = $('table');
  if (tables.length !== 1) return invalid;

  const rows = tables.find('tr').toArray();
  const headerRow = rows.shift();
  const header = headerRow
    ? $(headerRow)
        .children('th,td')
        .toArray()
        .map((c) => words($(c).text()))
    : null;
  if (header?.join('|') !== 'Pct/Office|Name') return invalid;

  const entries: PrecinctChairEntry[] = [];
  for (const tr of rows) {
    const cells = $(tr).children('td,th');
    if (cells.length !== 2) return invalid;
    const label = words(cells.eq(0).text());
    const m = /^Chair (\d{1,4})$/u.exec(label);
    if (!m?.[1]) continue;
    entries.push({ code: m[1], rawName: words(cells.eq(1).text()) });
  }
  if (entries.length < 10 || entries.length > 60) return invalid;

  return buildTxCountyPartyRows({
    cfg,
    entries,
    today,
    bodyPage: null,
    pagesRead: 1,
    totalRecords: entries.length,
  });
}

const PARSERS: Readonly<Record<string, (html: string, today: string) => DirectoryRead>> = {
  [TX_BRAZORIA_DEM_CFG.key]: parseBrazoriaDemParty,
  [TX_JEFFERSON_DEM_CFG.key]: parseJeffersonDemParty,
  [TX_PARKER_DEM_CFG.key]: parseParkerDemParty,
  [TX_GRAYSON_DEM_CFG.key]: parseGraysonDemParty,
  [TX_LLANO_GOP_CFG.key]: parseLlanoGopParty,
  [TX_KERR_DEM_CFG.key]: parseKerrDemParty,
  [TX_CALDWELL_GOP_CFG.key]: parseCaldwellGopParty,
};

export async function readTxPartyBatch3(
  ctx: RunContext,
  cfg: TxCountyPartyConfig,
): Promise<DirectoryRead> {
  if (!txCountyPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const parser = PARSERS[cfg.key];
  if (!parser) return { kind: 'format', directory: cfg.key, url: cfg.url };
  const bytes = await fetchStreamBytes(ctx, cfg.key, cfg.url, 2_000_000);
  if (!Buffer.isBuffer(bytes)) return bytes;
  return parser(bytes.toString('utf8'), ctx.today);
}
