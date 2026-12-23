// Sitting Maryland County Republican Central Committee rosters for Frederick
// and Anne Arundel counties (Md. Code, Election Law §§ 4-202, 4-203, 2026-2030 term).
// Excludes non-member appointed officers (such as Frederick's appointed Treasurer)
// and drops all email links and biographies at parse time.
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
  'md-frederick-republican-central-committee',
  'md-anne-arundel-republican-central-committee',
] as const;

const FREDERICK_URL = 'https://frederickcountymdgop.com/central-committee-members/';
const ANNE_ARUNDEL_URL = 'https://www.aagop.org/home/leadership-3/';
const SEP = ' … ';

export const MD_FREDERICK_PARTY: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: 'Central Committee Members - Frederick County Republican Party',
  publisher: 'Frederick County Republican Central Committee',
  url: FREDERICK_URL,
  hosts: ['frederickcountymdgop.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party'],
  notes:
    'Current 2026-2030 nine-member Frederick County Republican Central Committee. Explicitly excludes the appointed non-member Treasurer and drops all biographies.',
};

export const MD_ANNE_ARUNDEL_PARTY: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MD',
  name: 'Leadership - Anne Arundel County Republican Central Committee',
  publisher: 'Anne Arundel County Republican Central Committee',
  url: ANNE_ARUNDEL_URL,
  hosts: ['www.aagop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Anne Arundel County Republican Central Committee members by County Council District and At Large. Strips all mailto links and obfuscated contact attributes at parse time.',
};

export const MD_PARTY_BATCH1_SOURCES: readonly DirectorySource[] = [
  MD_FREDERICK_PARTY,
  MD_ANNE_ARUNDEL_PARTY,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|treasurer|non-member)\b/iu;

export function mdBatch1Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-11-17' && day < '2030-11-19';
}

function cleanMemberName(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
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

function hasUnexpectedTerms($: ReturnType<typeof load>): boolean {
  return $('a[href]')
    .toArray()
    .some((a) =>
      /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
        words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
      ),
    );
}

// --- 1. Frederick County Republican Central Committee (9 elected members) ---

const FREDERICK_ELECTED_ROLES = new Set(['Chairman', 'Vice Chairman', 'Secretary', 'Member']);

export function parseFrederickParty(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: FREDERICK_URL } as const;
  if (!mdBatch1Period(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTerms($))
    return { kind: 'refused', directory: key, url: FREDERICK_URL, status: 200 };
  if (words($('title').text()) !== 'Central Committee Members') return invalid;

  const parsed: { readonly holder: HolderName; readonly role: string }[] = [];
  let seenCards = 0;

  for (const img of $('img[alt]').toArray()) {
    const parent = $(img).parent();
    const divs = parent
      .children('div')
      .toArray()
      .map((d) => words($(d).text()));
    if (divs.length < 2) continue;
    const [rawName, rawRole] = divs;
    if (!rawName || !rawRole) continue;
    if (
      rawRole === 'Treasurer' ||
      (!FREDERICK_ELECTED_ROLES.has(rawRole) && !/^(?:Chair|Vice|Member)/iu.test(rawRole))
    ) {
      if (rawRole === 'Treasurer') seenCards++;
      continue;
    }
    if (!FREDERICK_ELECTED_ROLES.has(rawRole)) continue;
    seenCards++;
    const holder = cleanMemberName(rawName);
    if (!holder) continue;
    parsed.push({ holder, role: rawRole });
  }

  if (parsed.length < 1 || parsed.length > 9) return invalid;

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    counts.set(pk, (counts.get(pk) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MD',
        kind: null,
        name: 'Frederick County Republican Party',
        county: 'Frederick County',
      },
      officeTitle: 'Central Committee Member',
      holder: item.holder,
      party: 'republican',
      sourceUrl: FREDERICK_URL,
      quote: ['Frederick County Republican Central Committee', item.holder.full, item.role].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, seenCards - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. Anne Arundel County Republican Central Committee ---

export function parseAnneArundelParty(html: string, today: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: ANNE_ARUNDEL_URL } as const;
  if (!mdBatch1Period(today)) return invalid;

  const $ = load(html);
  if (hasUnexpectedTerms($)) {
    return { kind: 'refused', directory: key, url: ANNE_ARUNDEL_URL, status: 200 };
  }
  if (
    words($('title').text()) !== 'Leadership - Anne Arundel County Republican Central Committee'
  ) {
    return invalid;
  }

  const cells = $('table td').toArray();
  if (cells.length < 5 || cells.length > 40) return invalid;

  const parsed: { readonly holder: HolderName; readonly seat: string }[] = [];
  let totalCells = 0;

  for (const td of cells) {
    const clone = $(td).clone();
    clone.find('br').replaceWith('\n');
    const lines = clone
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter(Boolean);
    if (lines.length < 2) continue;

    const districtLine = lines.find((l) => /^(?:Council District [1-7]|At Large)$/iu.test(l));
    if (!districtLine) continue;
    totalCells++;

    const rawName = words($(td).find('a').first().text()) || lines[0] || '';
    const holder = cleanMemberName(rawName);
    if (!holder) continue;
    parsed.push({ holder, seat: districtLine });
  }

  if (parsed.length < 5 || parsed.length > 25) return invalid;

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    counts.set(pk, (counts.get(pk) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MD',
        kind: null,
        name: 'Anne Arundel County Republican Party',
        county: 'Anne Arundel County',
      },
      officeTitle: 'Central Committee Member',
      seat: item.seat,
      holder: item.holder,
      party: 'republican',
      sourceUrl: ANNE_ARUNDEL_URL,
      quote: ['Anne Arundel County Republican Central Committee', item.holder.full, item.seat].join(
        SEP,
      ),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalCells - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchMdPage(
  ctx: RunContext,
  directory: string,
  url: string,
  parse: (html: string, today: string) => DirectoryRead,
): Promise<DirectoryRead> {
  if (!mdBatch1Period(ctx.today)) return { kind: 'not_found', directory, url };
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_000_000;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MD',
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
  return parse(Buffer.concat(parts).toString('utf8'), ctx.today);
}

export function readFrederickParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchMdPage(ctx, SOURCE_IDS[0], FREDERICK_URL, parseFrederickParty);
}

export function readAnneArundelParty(ctx: RunContext): Promise<DirectoryRead> {
  return fetchMdPage(ctx, SOURCE_IDS[1], ANNE_ARUNDEL_URL, parseAnneArundelParty);
}
