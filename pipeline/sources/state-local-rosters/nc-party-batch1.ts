// Sitting North Carolina party rosters:
// 1. North Carolina Democratic Party — County Party Chairs across 100 counties
// 2. Buncombe County Democratic Party — County Officers, Cluster Leaders & State Executive Committee
// Drops all emails, social links, pronouns, and biographies at parse time.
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
  'nc-democratic-county-chairs',
  'nc-buncombe-democratic-committee',
] as const;

const NCDP_URL = 'https://www.ncdp.org/county-parties/';
const BUNCOMBE_URL = 'https://www.buncombedems.org/party-leaders';
const SEP = ' … ';

export const NC_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NC',
  name: 'County Parties | North Carolina Democratic Party',
  publisher: 'North Carolina Democratic Party',
  url: NCDP_URL,
  hosts: ['www.ncdp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.ncdp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Sitting North Carolina Democratic County Party Chairs across 100 counties. Reads only county name and sitting chair name; skips vacant Contact NCDP placeholders and drops all mailto and social links.',
};

export const NC_BUNCOMBE_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NC',
  name: 'Party Leaders — Buncombe County Democratic Party',
  publisher: 'Buncombe County Democratic Party',
  url: BUNCOMBE_URL,
  hosts: ['www.buncombedems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://www.buncombedems.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Buncombe County Democratic Party executive officers and NC State Executive Committee members. Skips vacant officer slots and drops all email links, pronouns, and descriptions.',
};

export const NC_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  NC_DEMOCRATIC_COUNTY_CHAIRS,
  NC_BUNCOMBE_DEMOCRATIC_COMMITTEE,
] as const;

const NC_COUNTIES = new Set<string>([
  'Alamance',
  'Alexander',
  'Alleghany',
  'Anson',
  'Ashe',
  'Avery',
  'Beaufort',
  'Bertie',
  'Bladen',
  'Brunswick',
  'Buncombe',
  'Burke',
  'Cabarrus',
  'Caldwell',
  'Camden',
  'Carteret',
  'Caswell',
  'Catawba',
  'Chatham',
  'Cherokee',
  'Chowan',
  'Clay',
  'Cleveland',
  'Columbus',
  'Craven',
  'Cumberland',
  'Currituck',
  'Dare',
  'Davidson',
  'Davie',
  'Duplin',
  'Durham',
  'Edgecombe',
  'Forsyth',
  'Franklin',
  'Gaston',
  'Gates',
  'Graham',
  'Granville',
  'Greene',
  'Guilford',
  'Halifax',
  'Harnett',
  'Haywood',
  'Henderson',
  'Hertford',
  'Hoke',
  'Hyde',
  'Iredell',
  'Jackson',
  'Johnston',
  'Jones',
  'Lee',
  'Lenoir',
  'Lincoln',
  'Macon',
  'Madison',
  'Martin',
  'McDowell',
  'Mecklenburg',
  'Mitchell',
  'Montgomery',
  'Moore',
  'Nash',
  'New Hanover',
  'Northampton',
  'Onslow',
  'Orange',
  'Pamlico',
  'Pasquotank',
  'Pender',
  'Perquimans',
  'Person',
  'Pitt',
  'Polk',
  'Randolph',
  'Richmond',
  'Robeson',
  'Rockingham',
  'Rowan',
  'Rutherford',
  'Sampson',
  'Scotland',
  'Stanly',
  'Stokes',
  'Surry',
  'Swain',
  'Transylvania',
  'Tyrrell',
  'Union',
  'Vance',
  'Wake',
  'Warren',
  'Washington',
  'Watauga',
  'Wayne',
  'Wilkes',
  'Wilson',
  'Yadkin',
  'Yancey',
]);

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact\s+ncdp)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ncPartyBatch1Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2028-07-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/^(?:Dr\.?|Rev\.?|Hon\.?)\s+/iu, ''),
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

// --- 1. North Carolina Democratic County Chairs ---

export function parseNcDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: NCDP_URL } as const;
  if (!ncPartyBatch1Period(day)) return invalid;

  const $ = load(html);
  if (!/County Parties/iu.test(words($('title').text()))) return invalid;

  const cards = $('.locality-item').toArray();
  const seenCounties = new Set<string>();
  const duplicateCounties = new Set<string>();
  const parsed: {
    readonly county: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];

  for (const card of cards) {
    const county = words($(card).find('h3.locality-title').first().text()).replace(
      /\s+County$/iu,
      '',
    );
    if (!NC_COUNTIES.has(county)) continue;

    const excerpt = words($(card).find('.excerpt p').first().text());
    if (!excerpt || NON_INCUMBENT.test(excerpt)) continue;

    const m = /^(.+?),\s*Chair(?:man|woman|person)?$/iu.exec(excerpt);
    if (!m?.[1]) continue;

    const holder = cleanPerson(m[1]);
    if (!holder) continue;

    if (seenCounties.has(county)) {
      duplicateCounties.add(county);
      continue;
    }
    seenCounties.add(county);

    parsed.push({
      county,
      holder,
      quote: [county + ' County', excerpt].join(SEP),
    });
  }

  if (parsed.length < 60) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicateCounties.has(item.county) || ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NC',
        kind: null,
        name: `${item.county} County Democratic Party`,
        county: item.county + ' County',
      },
      officeTitle: 'County Chair',
      holder: item.holder,
      party: 'democratic',
      sourceUrl: NCDP_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, cards.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. Buncombe County Democratic Party ---

type SqUserItem = {
  readonly title?: unknown;
  readonly description?: unknown;
};

function titleCaseRole(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b[a-z]/gu, (c) => c.toUpperCase())
    .replace(/\bTrainng\b/gu, 'Training');
}

export function parseBuncombeDemocraticCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: BUNCOMBE_URL } as const;
  if (!ncPartyBatch1Period(day)) return invalid;

  const $ = load(html);
  if (!/Party Leaders/iu.test(words($('title').text()))) return invalid;

  const lists: SqUserItem[][] = [];
  $('[data-current-context]').each((_, el) => {
    const raw = $(el).attr('data-current-context');
    if (!raw) return;
    try {
      const parsedJson = JSON.parse(raw) as { userItems?: unknown };
      if (Array.isArray(parsedJson.userItems) && parsedJson.userItems.length > 0) {
        lists.push(parsedJson.userItems as SqUserItem[]);
      }
    } catch {
      // Ignore non-JSON context attributes.
    }
  });

  if (lists.length < 3) return invalid;

  const unit = {
    state: 'NC',
    kind: null,
    name: 'Buncombe County Democratic Party',
    county: 'Buncombe County',
  } as const;

  const parsed: {
    readonly officeTitle: string;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  // Section 1: County Party Officers (title = person name, description = optional pronouns + ROLE).
  for (const item of lists[0] ?? []) {
    totalRaw++;
    const nameRaw = typeof item.title === 'string' ? words(item.title) : '';
    const descHtml = typeof item.description === 'string' ? item.description : '';
    if (!nameRaw || !descHtml) continue;
    const holder = cleanPerson(nameRaw);
    if (!holder) continue;

    const $d = load(descHtml);
    const firstP = $d('p').first().clone();
    firstP.find('br').replaceWith('\n');
    const lines = firstP
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l && !/^\([^)]+\)$/u.test(l));
    const roleRaw = lines[0] ?? '';
    if (!roleRaw) continue;
    const officeTitle = titleCaseRole(roleRaw);
    parsed.push({
      officeTitle,
      seat: null,
      holder,
      quote: ['County Party Officers', holder.full, officeTitle].join(SEP),
    });
  }

  // Section 3: State Executive Committee members (title = person name).
  // Section 2 (neighborhood cluster coordinators) is skipped in favor of formal party offices.
  for (const item of lists[2] ?? []) {
    totalRaw++;
    const nameRaw = typeof item.title === 'string' ? words(item.title) : '';
    if (!nameRaw) continue;
    const holder = cleanPerson(nameRaw);
    if (!holder) continue;
    parsed.push({
      officeTitle: 'State Executive Committee Member',
      seat: null,
      holder,
      quote: ['State Executive Committee', holder.full].join(SEP),
    });
  }

  if (parsed.length < 15) return invalid;

  const seenSeatPerson = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.officeTitle.toLowerCase() + ':' + personId(item.holder);
    if (seenSeatPerson.has(dedup)) continue;
    seenSeatPerson.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: item.officeTitle,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: BUNCOMBE_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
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
      state: 'NC',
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

export async function readNcDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ncPartyBatch1Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NCDP_URL };
  }
  const html = await fetchHtml(ctx, key, NCDP_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseNcDemocraticCountyChairs(html, ctx.today);
}

export async function readBuncombeDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!ncPartyBatch1Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: BUNCOMBE_URL };
  }
  const html = await fetchHtml(ctx, key, BUNCOMBE_URL, 1_500_000);
  if (typeof html !== 'string') return html;
  return parseBuncombeDemocraticCommittee(html, ctx.today);
}
