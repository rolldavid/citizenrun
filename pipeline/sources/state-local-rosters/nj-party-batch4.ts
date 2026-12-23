// Sitting New Jersey state & county party rosters:
// 1. New Jersey Democratic State Committee — County Chairs across all 21 counties
// 2. New Jersey Democratic State Committee — State Committee Members across all 21 counties (N.J.S.A. 19:5-4)
// 3. New Jersey Republican State Committee — County Chairs across all 21 counties
// Drops all emails, websites, and social links at parse time.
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

export const SOURCE_IDS = [
  'nj-democratic-county-chairs',
  'nj-democratic-state-committee',
  'nj-republican-county-chairs',
] as const;

const NJDEMS_COUNTIES_URL = 'https://www.njdems.org/county-parties';
const NJDEMS_SC_URL = 'https://www.njdems.org/state-committee-members';
const NJGOP_COUNTIES_URL = 'https://www.njgop.org/leadership/counties/';
const SEP = ' … ';

export const NJ_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'County Parties — New Jersey Democratic Party',
  publisher: 'New Jersey Democratic State Committee',
  url: NJDEMS_COUNTIES_URL,
  hosts: ['www.njdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Sitting New Jersey Democratic County Chairs across all 21 counties. Reads only county name and chair name; drops mailto email links and external websites at parse time.',
};

export const NJ_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'State Committee Members — New Jersey Democratic Party',
  publisher: 'New Jersey Democratic State Committee',
  url: NJDEMS_SC_URL,
  hosts: ['www.njdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting New Jersey Democratic State Committee members by county (N.J.S.A. 19:5-4). Published list contains only county headings and member names with zero contact fields.',
};

export const NJ_REPUBLICAN_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NJ',
  name: 'County Leadership – New Jersey Republican Party',
  publisher: 'New Jersey Republican State Committee',
  url: NJGOP_COUNTIES_URL,
  hosts: ['www.njgop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.njgop.org/terms/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Sitting New Jersey Republican County Chairmen across all 21 counties. Strips Hon. honorifics and omits social links. Terms page reviewed 2026-12-23 covers privacy and SMS opt-in with no reading or reuse restriction.',
};

export const NJ_PARTY_BATCH4_SOURCES: readonly DirectorySource[] = [
  NJ_DEMOCRATIC_COUNTY_CHAIRS,
  NJ_DEMOCRATIC_STATE_COMMITTEE,
  NJ_REPUBLICAN_COUNTY_CHAIRS,
] as const;

const NJ_COUNTIES = new Set<string>([
  'Atlantic',
  'Bergen',
  'Burlington',
  'Camden',
  'Cape May',
  'Cumberland',
  'Essex',
  'Gloucester',
  'Hudson',
  'Hunterdon',
  'Mercer',
  'Middlesex',
  'Monmouth',
  'Morris',
  'Ocean',
  'Passaic',
  'Salem',
  'Somerset',
  'Sussex',
  'Union',
  'Warren',
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function njPartyBatch4Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2028-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/^(?:Hon\.?|Honorable|Sen\.?|Senator|Assemblyman|Assemblywoman|Mayor)\s+/iu, ''),
  );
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

// --- 1. NJ Democratic County Chairs ---

export function parseNjDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: NJDEMS_COUNTIES_URL } as const;
  if (!njPartyBatch4Period(day)) return invalid;

  const $ = load(html);
  if (!/County Parties/iu.test(words($('title').text()))) return invalid;

  const descBlocks = $('[data-field="individualDescription"]').toArray();
  const seenCounties = new Set<string>();
  const duplicateCounties = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];

  for (const el of descBlocks) {
    // Walk up at most 3 ancestors to find the county heading belonging to this card.
    let county = '';
    let cur = $(el);
    for (let depth = 0; depth < 4 && !county; depth++) {
      const candidates = cur
        .find('h2,h3,h4,h5,[data-field="title"]')
        .toArray()
        .map((h) => words($(h).text()).replace(/\s+County$/iu, ''));
      const matched = candidates.find((c) => NJ_COUNTIES.has(c));
      if (matched) county = matched;
      cur = cur.parent();
    }
    if (!county) continue;

    // Extract only the chair name inside <p>, discarding <a> email links and text after <br>.
    const p = $(el).find('p').first().clone();
    p.find('a').remove();
    p.find('br').replaceWith('\n');
    const firstLine = words((p.text().split('\n')[0] ?? '').replace(/^Chair:?\s*/iu, ''));
    const holder = cleanPerson(firstLine);
    if (!holder) continue;

    if (seenCounties.has(county)) {
      duplicateCounties.add(county);
      continue;
    }
    seenCounties.add(county);

    parsed.push({
      county,
      holder,
      quote: [county + ' County', 'Chair', holder.full].join(SEP),
    });
  }

  if (parsed.length < 15) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateCounties.has(item.county)) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NJ',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: item.county + ' County',
      },
      officeTitle: 'County Chair',
      holder: item.holder,
      party: 'democratic',
      sourceUrl: NJDEMS_COUNTIES_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, descBlocks.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. NJ Democratic State Committee Members ---

export function parseNjDemocraticStateCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: NJDEMS_SC_URL } as const;
  if (!njPartyBatch4Period(day)) return invalid;

  const $ = load(html);
  if (!/State Committee Members/iu.test(words($('title').text()))) return invalid;

  const titleBlocks = $('[data-field="title"]').toArray();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalItems = 0;

  for (const tb of titleBlocks) {
    const heading = words($(tb).find('h5,h4,h3').first().text());
    const county = heading.replace(/\s+County$/iu, '');
    if (!NJ_COUNTIES.has(county)) continue;

    const valueEl = $(tb).nextAll('[data-field="value"]').first();
    const listItems = valueEl.find('li').toArray();
    for (const li of listItems) {
      const raw = words($(li).text());
      if (!raw) continue;
      totalItems++;
      const holder = cleanPerson(raw);
      if (!holder) continue;
      parsed.push({
        county,
        holder,
        quote: [county + ' County', 'State Committee Member', holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 50) return invalid;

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
      unit: {
        state: 'NJ',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: item.county + ' County',
      },
      officeTitle: `Democratic State Committee Member, ${item.county} County`,
      seat: `${item.county} County`,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: NJDEMS_SC_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalItems - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 3. NJ Republican County Chairs ---

export function parseNjRepublicanCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: NJGOP_COUNTIES_URL } as const;
  if (!njPartyBatch4Period(day)) return invalid;

  const $ = load(html);
  if (!/County Leadership/iu.test(words($('title').text()))) return invalid;

  const cols = $('.wp-block-column').toArray();
  const seenCounties = new Set<string>();
  const duplicateCounties = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly roleLabel: string;
    readonly quote: string;
  }[] = [];
  let countyCols = 0;

  for (const col of cols) {
    const county = words($(col).find('h4').first().text()).replace(/\s+County$/iu, '');
    if (!NJ_COUNTIES.has(county)) continue;
    countyCols++;

    const p = $(col).find('p').first().clone();
    const strongName = words(p.find('strong,b').first().text());
    p.find('br').replaceWith(' ');
    const pText = words(p.text());
    const roleLabel = /\bChairwoman\b/iu.test(pText)
      ? 'County Chairwoman'
      : /\bChair(?:man|person)?\b/iu.test(pText)
        ? 'County Chairman'
        : '';
    if (!strongName || !roleLabel) continue;

    const holder = cleanPerson(strongName);
    if (!holder) continue;

    if (seenCounties.has(county)) {
      duplicateCounties.add(county);
      continue;
    }
    seenCounties.add(county);

    parsed.push({
      county,
      holder,
      roleLabel,
      quote: [county + ' County', holder.full, roleLabel].join(SEP),
    });
  }

  if (parsed.length < 15) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateCounties.has(item.county)) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NJ',
        kind: null,
        name: `${item.county} County Republican Party`,
        county: item.county + ' County',
      },
      officeTitle: item.roleLabel,
      holder: item.holder,
      party: 'republican',
      sourceUrl: NJGOP_COUNTIES_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, countyCols - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- Network Readers ---

async function fetchHtml(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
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
  return new TextDecoder().decode(Buffer.concat(parts));
}

export async function readNjDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!njPartyBatch4Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NJDEMS_COUNTIES_URL };
  }
  const html = await fetchHtml(ctx, key, NJDEMS_COUNTIES_URL, 2_000_000);
  if (typeof html !== 'string') return html;
  return parseNjDemocraticCountyChairs(html, ctx.today);
}

export async function readNjDemocraticStateCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!njPartyBatch4Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NJDEMS_SC_URL };
  }
  const html = await fetchHtml(ctx, key, NJDEMS_SC_URL, 2_000_000);
  if (typeof html !== 'string') return html;
  return parseNjDemocraticStateCommittee(html, ctx.today);
}

export async function readNjRepublicanCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!njPartyBatch4Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NJGOP_COUNTIES_URL };
  }
  const html = await fetchHtml(ctx, key, NJGOP_COUNTIES_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseNjRepublicanCountyChairs(html, ctx.today);
}
