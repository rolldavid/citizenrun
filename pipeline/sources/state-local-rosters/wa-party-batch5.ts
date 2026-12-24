// Sitting Island County Republican Precinct Committee Officers (RCW 29A.80.051,
// 2026-2028 term) published across the 100s, 200s, and 300s precinct pages on
// islandcountygop.net. Skips vacant seats and appointed precinct captains, and
// strips all email addresses at parse time.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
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

export const SOURCE_IDS = ['wa-island-republican-pcos'] as const;

const DIRECTORY = SOURCE_IDS[0];
const INDEX_URL = 'https://www.islandcountygop.net/pco-s';
export const ISLAND_GOP_PAGES = [
  'https://www.islandcountygop.net/copy-of-pco-s',
  'https://www.islandcountygop.net/copy-of-pco-for-100-s',
  'https://www.islandcountygop.net/copy-of-pco-for-100-s-1',
] as const;
const UNIT_NAME = 'Island County Republican Party';
const UNIT_KEY = 'party:WA:53029:republican';
const ROLE_PREFIX = 'Precinct Committee Officer, Precinct ';
const SEP = ' … ';

export const WA_ISLAND_REPUBLICAN_PCOS: DirectorySource = {
  key: DIRECTORY,
  state: 'WA',
  name: 'Island County Republican Precinct Committee Officers',
  publisher: 'Island County Republican Party',
  url: INDEX_URL,
  hosts: ['www.islandcountygop.net'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle', 'bodyPage'],
  notes:
    'Current sitting Island County Republican Precinct Committee Officers across the 100s, 200s, and 300s precinct pages. Explicitly excludes vacant seats and appointed precinct captains; drops all email fields at parse time.',
};

export const WA_PARTY_BATCH5_SOURCES: readonly DirectorySource[] = [
  WA_ISLAND_REPUBLICAN_PCOS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|captain|captian|email|purchace|purchase)\b/iu;

export function waBatch5Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-01' && day < '2028-12-01';
}

export function waBatch5Title(unitName: string, title: string, seat: string | null): string | null {
  return unitName === UNIT_NAME && seat && /^\d{3}$/u.test(seat) && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

export function waBatch5District(row: DirectoryHolder): string | null {
  return row.directory === DIRECTORY && row.seat && /^\d{3}$/u.test(row.seat)
    ? `precinct:WA:53029:IS00000${row.seat}`
    : null;
}

export function waBatch5Unit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  if (
    row.directory !== DIRECTORY ||
    row.unit_kind !== null ||
    row.unit_name !== UNIT_NAME ||
    row.roster_party !== 'republican' ||
    row.term_start !== null ||
    row.term_end !== null ||
    !row.name ||
    !row.seat ||
    !/^\d{3}$/u.test(row.seat) ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.source_url !== INDEX_URL ||
    !waBatch5Period(today) ||
    !waBatch5Period(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000)
  )
    return null;

  const found = units.filter(
    (u) =>
      u.source_key === UNIT_KEY && u.kind === 'party' && u.state === 'WA' && u.name === UNIT_NAME,
  );
  return found.length === 1 ? UNIT_KEY : null;
}

function cleanText(raw: string): string {
  return words(
    raw
      .replaceAll('\u200b', '')
      .replaceAll('\u200d', '')
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"'),
  );
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = cleanText(raw);
  if (!cleaned || /@|^\d+['’]?s$/iu.test(cleaned) || NON_INCUMBENT.test(cleaned)) return null;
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

function hasUnexpectedTerms(html: string): boolean {
  const $ = load(html);
  return $('a[href]')
    .toArray()
    .some((a) =>
      /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
        words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
      ),
    );
}

export type IslandPcoEntry = {
  readonly code: string;
  readonly rawName: string;
  readonly pageUrl: string;
};

export function extractIslandPcoPageEntries(
  html: string,
  pageUrl: string,
):
  | { readonly kind: 'ok'; readonly entries: IslandPcoEntry[]; readonly totalMarkers: number }
  | { readonly kind: 'refused' }
  | null {
  if (hasUnexpectedTerms(html)) return { kind: 'refused' };
  const $ = load(html);
  const title = words($('title').text());
  if (!/Island County/iu.test(title)) return null;

  const els = $('[data-testid="richTextElement"]')
    .toArray()
    .map((el) => cleanText($(el).text()))
    .filter(Boolean);

  const entries: IslandPcoEntry[] = [];
  let totalMarkers = 0;

  for (let i = 0; i < els.length; i++) {
    const label = els[i] ?? '';
    if (/Precin?ct\s*#\s*\d{3}/iu.test(label)) totalMarkers++;
    const pm = /^PC\s*O\s+Precin?ct\s*#\s*(\d{3})$/iu.exec(label);
    if (!pm?.[1]) continue;
    const code = pm[1];
    const prev1 = els[i - 1] ?? '';
    const prev2 = els[i - 2] ?? '';
    const rawName = /@|email|purchace|purchase/iu.test(prev1) ? prev2 : prev1;
    if (!rawName || /^100['’]?s$|^200['’]?s$|^300['’]?s$/iu.test(rawName)) continue;
    entries.push({ code, rawName, pageUrl });
  }
  return totalMarkers >= 10 ? { kind: 'ok', entries, totalMarkers } : null;
}

export function buildIslandRepublicanPcos(input: {
  readonly entries: readonly IslandPcoEntry[];
  readonly totalMarkers: number;
  readonly pagesRead: number;
  readonly today: string;
}): DirectoryRead {
  const { entries, totalMarkers, pagesRead, today } = input;
  const invalid = { kind: 'format', directory: DIRECTORY, url: INDEX_URL } as const;
  if (!waBatch5Period(today)) return invalid;

  const seenCodes = new Set<string>();
  const dupCodes = new Set<string>();
  const parsed: { readonly code: string; readonly holder: HolderName; readonly pageUrl: string }[] =
    [];
  let unread = 0;

  for (const entry of entries) {
    if (seenCodes.has(entry.code)) dupCodes.add(entry.code);
    seenCodes.add(entry.code);
    const holder = cleanPerson(entry.rawName);
    if (!holder) {
      unread++;
      continue;
    }
    parsed.push({ code: entry.code, holder, pageUrl: entry.pageUrl });
  }

  const personCounts = new Map<string, number>();
  for (const p of parsed) {
    const id = personId(p.holder);
    personCounts.set(id, (personCounts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const p of parsed) {
    if (dupCodes.has(p.code) || personCounts.get(personId(p.holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: DIRECTORY,
      unit: { state: 'WA', kind: null, name: UNIT_NAME, county: 'Island County' },
      officeTitle: ROLE_PREFIX + p.code,
      seat: p.code,
      holder: p.holder,
      party: 'republican',
      sourceUrl: INDEX_URL,
      bodyPage: p.pageUrl,
      quote: ['Island County Republican Party', `Precinct #${p.code}`, 'PCO', p.holder.full].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 10) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, Math.max(unread, totalMarkers - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readIslandRepublicanPcos(ctx: RunContext): Promise<DirectoryRead> {
  if (!waBatch5Period(ctx.today))
    return { kind: 'not_found', directory: DIRECTORY, url: INDEX_URL };
  const allEntries: IslandPcoEntry[] = [];
  let totalMarkers = 0;

  for (const pageUrl of ISLAND_GOP_PAGES) {
    const parts: Uint8Array[] = [];
    const maxBytes = 2_000_000;
    let total = 0;
    const result = await ctx.fetcher.stream(
      {
        url: pageUrl,
        state: 'WA',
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
    if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(pageUrl, result));
    if (result.status !== 200 || result.aborted || result.finalUrl !== pageUrl) {
      return { kind: 'fetch_error', directory: DIRECTORY, url: pageUrl };
    }
    const parsed = extractIslandPcoPageEntries(
      new TextDecoder('utf-8').decode(Buffer.concat(parts)),
      pageUrl,
    );
    if (!parsed) return { kind: 'format', directory: DIRECTORY, url: pageUrl };
    if (parsed.kind === 'refused') {
      return { kind: 'refused', directory: DIRECTORY, url: pageUrl, status: 200 };
    }
    allEntries.push(...parsed.entries);
    totalMarkers += parsed.totalMarkers;
  }

  return buildIslandRepublicanPcos({
    entries: allEntries,
    totalMarkers,
    pagesRead: ISLAND_GOP_PAGES.length,
    today: ctx.today,
  });
}
