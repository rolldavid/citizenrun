// Direct county party sitting Precinct Chair rosters for Lubbock, Gillespie,
// Atascosa, Hays, and Rockwall counties, Texas (Tex. Elec. Code §§ 171.022-.023).
// Incumbents only; skips vacancies, open seats, duplicates, and all contact links.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { texasKey } from '../tx-precincts.ts';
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
  'tx-lubbock-republican-precinct-chairs',
  'tx-gillespie-republican-precinct-chairs',
  'tx-atascosa-republican-precinct-chairs',
  'tx-hays-democratic-precinct-chairs',
  'tx-rockwall-republican-precinct-chairs',
] as const;

export type TxBatch4Config = {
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

export const TX_LUBBOCK_CFG: TxBatch4Config = {
  key: SOURCE_IDS[0],
  county: 'Lubbock',
  fips: '48303',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://www.lubbockcountygop.org/precinctchairs',
  host: 'www.lubbockcountygop.org',
  quotePrefix: 'Precinct Chairs | Lubbock County Republican Party',
  usesTx26Map: true,
};

export const TX_GILLESPIE_CFG: TxBatch4Config = {
  key: SOURCE_IDS[1],
  county: 'Gillespie',
  fips: '48171',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://gillespiegop.org/about/',
  host: 'gillespiegop.org',
  quotePrefix: 'About - Gillespie County Republican Party',
  usesTx26Map: true,
};

export const TX_ATASCOSA_CFG: TxBatch4Config = {
  key: SOURCE_IDS[2],
  county: 'Atascosa',
  fips: '48013',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://atascosagop.org/your-executive-committee',
  host: 'atascosagop.org',
  quotePrefix: 'Atascosa County Republican Party Executive Committee',
  usesTx26Map: true,
};

export const TX_HAYS_CFG: TxBatch4Config = {
  key: SOURCE_IDS[3],
  county: 'Hays',
  fips: '48209',
  party: 'democratic',
  partyLabel: 'Democratic',
  url: 'https://haysdems.org/hays-county-dems-precinct-chairs/',
  host: 'haysdems.org',
  quotePrefix: 'Precinct Chair Leads & Precinct Chairs | The Hays County Democratic Party',
  usesTx26Map: false,
};

export const TX_ROCKWALL_CFG: TxBatch4Config = {
  key: SOURCE_IDS[4],
  county: 'Rockwall',
  fips: '48397',
  party: 'republican',
  partyLabel: 'Republican',
  url: 'https://rockwallgop.org/precinct-chairs/',
  host: 'rockwallgop.org',
  quotePrefix: 'Precinct Chairs - Republican Party of Rockwall County',
  usesTx26Map: false,
};

export const TX_PARTY_BATCH4_CONFIGS: readonly TxBatch4Config[] = [
  TX_LUBBOCK_CFG,
  TX_GILLESPIE_CFG,
  TX_ATASCOSA_CFG,
  TX_HAYS_CFG,
  TX_ROCKWALL_CFG,
] as const;

const byKey = new Map(TX_PARTY_BATCH4_CONFIGS.map((c) => [c.key, c]));

export const TX_LUBBOCK_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_LUBBOCK_CFG.key,
  state: 'TX',
  name: TX_LUBBOCK_CFG.quotePrefix,
  publisher: 'Lubbock County Republican Party',
  url: TX_LUBBOCK_CFG.url,
  hosts: [TX_LUBBOCK_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Lubbock County Republican precinct chair roster. Publishes only precinct numbers and sitting chair names with zero contact information.',
};

export const TX_GILLESPIE_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_GILLESPIE_CFG.key,
  state: 'TX',
  name: 'Precinct Chairs - Gillespie County Republican Party',
  publisher: 'Gillespie County Republican Party',
  url: TX_GILLESPIE_CFG.url,
  hosts: [TX_GILLESPIE_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://gillespiegop.org/privacy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Gillespie County Republican precinct chair section. Reads only heading names and precinct chair labels; omits biographies, emails, and phone numbers.',
};

export const TX_ATASCOSA_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_ATASCOSA_CFG.key,
  state: 'TX',
  name: TX_ATASCOSA_CFG.quotePrefix,
  publisher: 'Atascosa County Republican Party',
  url: TX_ATASCOSA_CFG.url,
  hosts: [TX_ATASCOSA_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Atascosa County Republican executive committee roster. Reads only precinct chair headings; skips Vacant entries and drops all email addresses.',
};

export const TX_HAYS_DEMOCRATIC_CHAIRS: DirectorySource = {
  key: TX_HAYS_CFG.key,
  state: 'TX',
  name: TX_HAYS_CFG.quotePrefix,
  publisher: 'Hays County Democratic Party',
  url: TX_HAYS_CFG.url,
  hosts: [TX_HAYS_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://haysdems.org/disclaimers/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Hays County Democratic precinct chair directory. Reads only precinct number and sitting chair name across the 68 actual 2020 voting districts; skips AVAILABLE rows and drops Email links.',
};

export const TX_ROCKWALL_REPUBLICAN_CHAIRS: DirectorySource = {
  key: TX_ROCKWALL_CFG.key,
  state: 'TX',
  name: TX_ROCKWALL_CFG.quotePrefix,
  publisher: 'Republican Party of Rockwall County',
  url: TX_ROCKWALL_CFG.url,
  hosts: [TX_ROCKWALL_CFG.host],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-22' },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Rockwall County Republican precinct chair cards. Reads only precinct label and chair name across the 17 actual 2020 voting districts; skips OPEN cards and drops mailto links.',
};

export const TX_PARTY_BATCH4_SOURCES: readonly DirectorySource[] = [
  TX_LUBBOCK_REPUBLICAN_CHAIRS,
  TX_GILLESPIE_REPUBLICAN_CHAIRS,
  TX_ATASCOSA_REPUBLICAN_CHAIRS,
  TX_HAYS_DEMOCRATIC_CHAIRS,
  TX_ROCKWALL_REPUBLICAN_CHAIRS,
] as const;

// All 68 actual 2020 voting districts for Hays County (48209; 0 pseudo).
const HAYS_VTDS = new Set([
  '000110',
  '000111',
  '000112',
  '000113',
  '000114',
  '000115',
  '000120',
  '000121',
  '000122',
  '000123',
  '000125',
  '000126',
  '000127',
  '000128',
  '000129',
  '000130',
  '000220',
  '000221',
  '000222',
  '000223',
  '000224',
  '000225',
  '000226',
  '000227',
  '000228',
  '000229',
  '000230',
  '000231',
  '000232',
  '000233',
  '000234',
  '000235',
  '000236',
  '000238',
  '000301',
  '000315',
  '000316',
  '000317',
  '000318',
  '000330',
  '000332',
  '000333',
  '000334',
  '000335',
  '000336',
  '000337',
  '000338',
  '000339',
  '000340',
  '000413',
  '000414',
  '000415',
  '000416',
  '000417',
  '000418',
  '000419',
  '000420',
  '000421',
  '000440',
  '000441',
  '000442',
  '000443',
  '000444',
  '000445',
  '000446',
  '000447',
  '000448',
  '000449',
]);

// All 17 actual 2020 voting districts for Rockwall County (48397; 0 pseudo).
const ROCKWALL_VTDS = new Set([
  '000001',
  '000002',
  '000003',
  '000004',
  '00001A',
  '00001B',
  '00001C',
  '00002A',
  '00002B',
  '00002C',
  '00003A',
  '00003B',
  '00003C',
  '00003D',
  '00004A',
  '00004B',
  '00004C',
]);

const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const SEP = ' … ';

const NON_INCUMBENT =
  /\b(?:vacan\w*|available|open|application|applicant|pending|resigned|interim|acting|former|captain|adopted|unknown|unfilled|inactive|position|chair|tbd|deceased|removed|none|contact|volunteer|club|committee|democrats?|republicans?|interested)\b/iu;

export function txBatch4Config(key: string): TxBatch4Config | undefined {
  return byKey.get(key as (typeof SOURCE_IDS)[number]);
}

export function txBatch4UnitName(cfg: TxBatch4Config): string {
  return cfg.county + ' County ' + cfg.partyLabel + ' Party';
}

export function txBatch4UnitKey(cfg: TxBatch4Config): string {
  return 'party:TX:' + cfg.fips + ':' + cfg.party;
}

export function txBatch4Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-22' && day < '2028-01-01';
}

function cleanChairName(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/\.\s+(Jr\.?|Sr\.?)$/u, ', $1'));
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

function districtForSeat(cfg: TxBatch4Config, seat: string): string | null {
  if (cfg.usesTx26Map) return texasKey(cfg.fips, seat);
  if (cfg.key === SOURCE_IDS[3]) {
    return HAYS_VTDS.has(seat) ? 'tiger:vtd:48209' + seat : null;
  }
  if (cfg.key === SOURCE_IDS[4]) {
    return ROCKWALL_VTDS.has(seat) ? 'tiger:vtd:48397' + seat : null;
  }
  return null;
}

export function txBatch4Title(unitName: string, title: string, seat: string | null): string | null {
  if (!seat || title !== ROLE_PREFIX + seat) return null;
  if (!/^(?:\d{4}|000\d{3}|0000\d[A-Z]?)$/u.test(seat)) return null;
  return unitName + ' ' + title;
}

export function txBatch4District(row: DirectoryHolder): string | null {
  const cfg = txBatch4Config(row.directory);
  return cfg && row.seat ? districtForSeat(cfg, row.seat) : null;
}

export function txBatch4Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  const cfg = txBatch4Config(row.directory);
  if (
    !cfg ||
    !row.name ||
    !cleanChairName(row.name) ||
    !row.seat ||
    !txBatch4District(row) ||
    row.source_url !== cfg.url ||
    row.unit_kind !== null ||
    row.unit_name !== txBatch4UnitName(cfg) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== cfg.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txBatch4Period(today) ||
    !txBatch4Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  )
    return null;

  const k = txBatch4UnitKey(cfg);
  const matches = units.filter((u) => u.source_key === k);
  return matches.length === 1 &&
    matches[0]?.state === 'TX' &&
    matches[0].kind === 'party' &&
    matches[0].name === txBatch4UnitName(cfg)
    ? k
    : null;
}

export function txBatch4Offices(
  refs: readonly OfficeRefRow[] | undefined,
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    const cfg = TX_PARTY_BATCH4_CONFIGS.find(
      (c) => c.usesTx26Map && r.jurisdiction_key === txBatch4UnitKey(c),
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

export function txBatch4Fallback<
  T extends { readonly officeKey: string; readonly proof: { readonly source_url: string | null } },
>(
  rows: readonly T[],
  holders: readonly { readonly office_key: string; readonly until: string | null }[],
  vacancies: readonly { readonly office_key: string }[],
): T[] {
  const urls = new Set(TX_PARTY_BATCH4_CONFIGS.map((c) => c.url));
  const reserved = new Set(vacancies.map((v) => v.office_key));
  for (const h of holders) if (h.until === null) reserved.add(h.office_key);
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.proof.source_url || !urls.has(row.proof.source_url) || seen.has(row.officeKey)) {
      reserved.add(row.officeKey);
    }
    seen.add(row.officeKey);
  }
  return rows.filter(
    (r) => !reserved.has(r.officeKey) || !r.proof.source_url || !urls.has(r.proof.source_url),
  );
}

type RawEntry = { readonly seat: string; readonly rawCode: string; readonly rawName: string };

function buildBatch4Read(
  cfg: TxBatch4Config,
  entries: readonly RawEntry[],
  today: string,
  totalRecords: number,
): DirectoryRead {
  const failed = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return failed;

  const seenSeats = new Set<string>();
  const ambiguousSeats = new Set<string>();
  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  const parsed: { readonly seat: string; readonly rawCode: string; readonly holder: HolderName }[] =
    [];

  for (const e of entries) {
    if (!districtForSeat(cfg, e.seat)) continue;
    if (seenSeats.has(e.seat)) ambiguousSeats.add(e.seat);
    seenSeats.add(e.seat);

    const holder = cleanChairName(e.rawName);
    if (!holder) continue;

    const pk = personId(holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);

    parsed.push({ seat: e.seat, rawCode: e.rawCode, holder });
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousSeats.has(item.seat) || ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: cfg.key,
      unit: { state: 'TX', kind: null, name: txBatch4UnitName(cfg), county: null },
      officeTitle: ROLE_PREFIX + item.seat,
      seat: item.seat,
      holder: item.holder,
      party: cfg.party,
      sourceUrl: cfg.url,
      quote: [cfg.quotePrefix, 'Precinct ' + item.rawCode, item.holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return failed;
  return {
    kind: 'ok',
    directory: cfg.key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 1. Lubbock County GOP ---

export function parseLubbockParty(html: string, today: string): DirectoryRead {
  const cfg = TX_LUBBOCK_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($))
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const entries: RawEntry[] = [];
  const pctNodes = $('h5')
    .toArray()
    .filter((el) => /^Precinct \d{1,4}$/u.test(words($(el).text())));
  if (pctNodes.length < 20 || pctNodes.length > 200) return invalid;

  for (const el of pctNodes) {
    const rawCode = /^Precinct (\d{1,4})$/u.exec(words($(el).text()))?.[1];
    const container = $(el).parent();
    const nameEl = container.nextAll().find('h4').first();
    const rawName = words(nameEl.text());
    if (!rawCode || !rawName) return invalid;
    entries.push({ seat: rawCode.padStart(4, '0'), rawCode, rawName });
  }

  return buildBatch4Read(cfg, entries, today, pctNodes.length);
}

// --- 2. Gillespie County GOP ---

export function parseGillespieParty(html: string, today: string): DirectoryRead {
  const cfg = TX_GILLESPIE_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($))
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const section = $('#precinctchairs');
  if (section.length !== 1) return invalid;

  const blurbs = section.find('.et_pb_blurb_content').toArray();
  if (blurbs.length < 5 || blurbs.length > 40) return invalid;

  const entries: RawEntry[] = [];
  for (const blurb of blurbs) {
    const rawName = words($(blurb).find('h4.et_pb_module_header').first().text());
    const label = words($(blurb).find('p').first().text());
    const rawCode = /^Precinct (\d{1,3}) Chair$/iu.exec(label)?.[1];
    if (!rawName || !rawCode) continue;
    entries.push({ seat: rawCode.padStart(4, '0'), rawCode, rawName });
  }

  if (entries.length < 5) return invalid;
  return buildBatch4Read(cfg, entries, today, blurbs.length);
}

// --- 3. Atascosa County GOP ---

export function parseAtascosaParty(html: string, today: string): DirectoryRead {
  const cfg = TX_ATASCOSA_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($))
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  if (!words($('title').text()).includes('Atascosa County Republican Party')) return invalid;

  const entries: RawEntry[] = [];
  let matched = 0;
  for (const el of $('h3').toArray()) {
    const heading = words($(el).text());
    const m = /^(.+?)\s*-\s*Precinct\s+(\d{1,3})\s+Chair$/iu.exec(heading);
    if (!m?.[1] || !m[2]) continue;
    matched++;
    entries.push({ seat: m[2].padStart(4, '0'), rawCode: m[2], rawName: words(m[1]) });
  }

  if (matched < 10 || matched > 60) return invalid;
  return buildBatch4Read(cfg, entries, today, matched);
}

// --- 4. Hays County Democratic Party ---

export function parseHaysDemParty(html: string, today: string): DirectoryRead {
  const cfg = TX_HAYS_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($))
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const tables = $('table').toArray();
  const chairTable = tables.find((t) => $(t).find('tr').length >= 30);
  if (!chairTable) return invalid;

  const trs = $(chairTable).find('tr').toArray();
  const entries: RawEntry[] = [];

  for (const tr of trs) {
    const cell = $(tr).find('td').eq(1);
    if (!cell.length) continue;
    const text = words(cell.text());
    const precMatch = /Precinct\s*#\s*(\d{3})\b/iu.exec(text);
    if (!precMatch?.[1]) continue;
    const rawCode = precMatch[1];
    const beforeCity = text.split(/\bCity:/iu)[0] ?? '';
    const rawName = words(beforeCity);
    if (!rawName) continue;
    entries.push({ seat: rawCode.padStart(6, '0'), rawCode, rawName });
  }

  if (entries.length < 20) return invalid;
  return buildBatch4Read(cfg, entries, today, trs.length);
}

// --- 5. Rockwall County GOP ---

export function parseRockwallParty(html: string, today: string): DirectoryRead {
  const cfg = TX_ROCKWALL_CFG;
  const invalid = { kind: 'format', directory: cfg.key, url: cfg.url } as const;
  if (!txBatch4Period(today)) return invalid;
  const $ = load(html);
  if (hasUnexpectedTermsLink($))
    return { kind: 'refused', directory: cfg.key, url: cfg.url, status: 200 };
  if (words($('title').text()) !== cfg.quotePrefix) return invalid;

  const entries: RawEntry[] = [];
  let cards = 0;

  const parseCard = (label: string, rawName: string) => {
    const m = /^Prec(?:i|e)nct\s+(\d[A-Z]?)$/iu.exec(words(label));
    if (!m?.[1]) return;
    cards++;
    const code = m[1].toUpperCase();
    const seat = code.padStart(6, '0');
    entries.push({ seat, rawCode: code, rawName: words(rawName) });
  };

  for (const bio of $('.e-link-in-bio__bio').toArray()) {
    parseCard(
      $(bio).find('.e-link-in-bio__heading').first().text(),
      $(bio).find('.e-link-in-bio__title').first().text(),
    );
  }
  for (const box of $('.elementor-image-box-content').toArray()) {
    parseCard(
      $(box).find('.elementor-image-box-title').first().text(),
      $(box).find('.elementor-image-box-description').first().text(),
    );
  }

  if (cards < 10 || cards > 60) return invalid;
  return buildBatch4Read(cfg, entries, today, cards);
}

async function fetchTxPage(
  ctx: RunContext,
  cfg: TxBatch4Config,
  maxBytes: number,
  parse: (html: string, today: string) => DirectoryRead,
): Promise<DirectoryRead> {
  if (!txBatch4Period(ctx.today)) {
    return { kind: 'not_found', directory: cfg.key, url: cfg.url };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: cfg.url,
      state: 'TX',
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
  if (result.kind !== 'streamed') return readFailure(cfg.key, failureOf(cfg.url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== cfg.url) {
    return { kind: 'fetch_error', directory: cfg.key, url: cfg.url };
  }
  return parse(Buffer.concat(parts).toString('utf8'), ctx.today);
}

export function readLubbockParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchTxPage(ctx, TX_LUBBOCK_CFG, 3_500_000, parseLubbockParty);
}

export function readGillespieParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchTxPage(ctx, TX_GILLESPIE_CFG, 1_000_000, parseGillespieParty);
}

export function readAtascosaParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchTxPage(ctx, TX_ATASCOSA_CFG, 1_000_000, parseAtascosaParty);
}

export function readHaysDemParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchTxPage(ctx, TX_HAYS_CFG, 1_000_000, parseHaysDemParty);
}

export function readRockwallParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchTxPage(ctx, TX_ROCKWALL_CFG, 1_000_000, parseRockwallParty);
}
