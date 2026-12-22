// Montana sitting Clerks of the District Court from the Montana Judicial Branch Court Locator
// (`https://courts.mt.gov/CourtLocator/` and its 22 Judicial District pages).
//
// Only the county name and sitting Clerk of the District Court name are read; courthouse street
// addresses, post office boxes, map links, and phone numbers are dropped at parse and every row
// passes `cleanRows`. Consolidated city-counties (`Deer Lodge County` / `Silver Bow County`) are
// excluded from `montanaDistrictClerkTitle` to stay aligned with the canonical county templates.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const MT_LOCATOR_URL = 'https://courts.mt.gov/CourtLocator/';

export const MT_DISTRICT_CLERKS: DirectorySource = {
  key: 'mt-courts-district-clerks',
  state: 'MT',
  name: 'Montana Judicial Branch Court Locator (Clerks of the District Court)',
  publisher: 'Montana Judicial Branch',
  url: MT_LOCATOR_URL,
  hosts: ['courts.mt.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://mt.gov/1240-X06.pdf',
    sentence:
      'State of Montana Internet Privacy and Security Policy notes public records are posted for electronic access and imposes no restriction on automated reading or reuse.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads the Montana Judicial Branch Court Locator index and all 22 Judicial District pages for sitting county Clerks of the District Court; courthouse addresses, map links, and phone numbers are dropped at parse.',
};

const MAX_PAGE_BYTES = 1_500_000;

const CONSOLIDATED_COUNTIES: ReadonlySet<string> = new Set([
  'Deer Lodge County',
  'Silver Bow County',
]);

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|chief\s+deputy|hon\.?|judge|justice|magistrate|master|office|court|website|phone|fax|none|n\/a)\b/iu;

const DISTRICT_SLUG_RE = /^\d{1,2}(?:st|nd|rd|th)JudicialDistrict$/u;

export type MontanaDistrictIndex = {
  readonly slug: string;
  readonly url: string;
  readonly counties: readonly string[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeCountyKey(raw: string): string {
  return words(raw)
    .replace(/&/gu, ' and ')
    .replace(/\s+county$/iu, '')
    .toLowerCase()
    .replace(/[^a-z]+/gu, ' ')
    .trim();
}

/** Canonical Montana Clerk of the District Court title for exact placement against MT templates. */
export function montanaDistrictClerkTitle(unitName: string, role: string): string | null {
  if (!/^[A-Z][A-Za-z. ]{1,35} County$/u.test(unitName)) return null;
  if (CONSOLIDATED_COUNTIES.has(unitName)) return null;
  if (role !== 'Clerk of the District Court') return null;
  return `${unitName} Clerk of the District Court`;
}

/**
 * Parses the Montana Court Locator index page (`https://courts.mt.gov/CourtLocator/`) and returns
 * the unique judicial district slugs with their expected county names.
 */
export function parseMontanaLocatorIndex(html: string): readonly MontanaDistrictIndex[] | null {
  const $ = load(html);
  const select = $('select[id^="byCounty"]').first();
  if (select.length === 0) return null;

  const bySlug = new Map<string, Set<string>>();
  for (const option of select.find('option').toArray()) {
    const slug = ($(option).attr('value') ?? '').trim();
    const label = words($(option).text());
    if (slug === '' || !DISTRICT_SLUG_RE.test(slug)) continue;
    if (!/^[A-Z][A-Za-z. ]{1,35} County$/u.test(label)) continue;
    const set = bySlug.get(slug) ?? new Set<string>();
    set.add(label);
    bySlug.set(slug, set);
  }

  if (bySlug.size === 0) return null;
  return [...bySlug.entries()]
    .sort(([a], [b]) => {
      const na = Number.parseInt(a, 10);
      const nb = Number.parseInt(b, 10);
      return na - nb || byteOrder(a, b);
    })
    .map(([slug, counties]) => ({
      slug,
      url: new URL(slug, MT_LOCATOR_URL).href,
      counties: [...counties].sort(byteOrder),
    }));
}

function matchCountyFromHeading(
  headingText: string,
  expectedByKey: ReadonlyMap<string, string>,
): string | null {
  const text = words(headingText)
    .replace(/\u200b/gu, '')
    .trim();
  if (text === '') return null;
  // Skip summary banner headings like "Clerk of District Court (Golden Valley, Meagher, ...)".
  if (text.includes('(') && /counties\)/iu.test(text)) return null;

  const patterns = [
    /^clerk\s+of\s+(.+?)\s+(?:county\s+)?district\s+court$/iu,
    /^(.+?)\s+county\s+district\s+court$/iu,
    /^(.+?)\s+county$/iu,
  ];
  for (const re of patterns) {
    const match = re.exec(text);
    if (match?.[1] === undefined) continue;
    const key = normalizeCountyKey(match[1]);
    const exact = expectedByKey.get(key);
    if (exact !== undefined) return exact;
  }
  return null;
}

/**
 * Parses one Montana Judicial District page (`https://courts.mt.gov/CourtLocator/<slug>`) for its
 * sitting Clerks of the District Court.
 */
export function parseMontanaDistrictPage(
  html: string,
  expectedCounties: readonly string[],
  sourceUrl: string,
  readOn: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: number;
  readonly droppedContact: number;
} | null {
  const $ = load(html);
  const cards = $('div.card').toArray();
  const clerkCard = cards.find((card) => {
    const header = words($(card).find('.card-header').first().text());
    return /\b(?:clerk\s+of\s+district\s+court|district\s+court\s+clerk)\b/iu.test(header);
  });
  if (clerkCard === undefined) return null;

  const body = $(clerkCard).find('.card-body').first();
  if (body.length === 0) return null;

  const expectedByKey = new Map(expectedCounties.map((name) => [normalizeCountyKey(name), name]));
  const countyNames = new Map<string, Set<string>>();
  let currentCounty: string | null =
    expectedCounties.length === 1 ? (expectedCounties[0] ?? null) : null;
  let unread = 0;

  for (const child of body.children().toArray()) {
    const tag = child.tagName?.toLowerCase() ?? '';
    if (tag === 'h3' || tag === 'h4' || tag === 'h5') {
      const matched = matchCountyFromHeading($(child).text(), expectedByKey);
      if (matched !== null) {
        currentCounty = matched;
      }
      continue;
    }

    if (currentCounty === null) continue;
    const strongEls = $(child).find('strong, b').toArray();
    const candidates = strongEls
      .map((el) =>
        words(
          $(el)
            .text()
            .replace(/\u200b/gu, ''),
        ),
      )
      .filter((text) => text !== '' && !/^website$/iu.test(text));

    for (const candidate of candidates) {
      if (NON_INCUMBENT_WORDS.test(candidate)) {
        unread += 1;
        continue;
      }
      const holder = holderName(candidate);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(holder.full, holder)
      ) {
        unread += 1;
        continue;
      }
      const set = countyNames.get(currentCounty) ?? new Set<string>();
      set.add(holder.full);
      countyNames.set(currentCounty, set);
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const [countyName, names] of [...countyNames.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    if (names.size !== 1) {
      unread += names.size;
      continue;
    }
    const [onlyName] = names;
    if (onlyName === undefined) continue;
    const holder = holderName(onlyName);
    if (holder === null) {
      unread += 1;
      continue;
    }
    rawRows.push(
      directoryRow({
        directory: MT_DISTRICT_CLERKS.key,
        unit: { state: 'MT', name: countyName, kind: 'county', county: null },
        officeTitle: 'Clerk of the District Court',
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${countyName} — Clerk of the District Court: ${holder.full}`,
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    unread,
    droppedContact: cleaned.droppedContact,
  };
}

/** Fetches the Montana Court Locator index and all 22 Judicial District pages through the fetcher. */
export async function readMontanaDistrictClerks(ctx: RunContext): Promise<DirectoryRead> {
  const indexRes = await fetchBody(ctx, MT_LOCATOR_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'MT',
  });
  if (indexRes.kind !== 'ok') return readFailure(MT_DISTRICT_CLERKS.key, indexRes);

  const indexHtml = Buffer.from(indexRes.bytes).toString('utf8');
  const districts = parseMontanaLocatorIndex(indexHtml);
  if (districts === null) {
    return { kind: 'format', directory: MT_DISTRICT_CLERKS.key, url: MT_LOCATOR_URL };
  }

  const rowsByCounty = new Map<string, DirectoryRow>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let droppedContact = 0;
  let unread = 0;

  for (const district of districts) {
    const res = await fetchBody(ctx, district.url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'MT',
    });
    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(district.url);
      else failed.push(district.url);
      continue;
    }
    documents += 1;
    const html = Buffer.from(res.bytes).toString('utf8');
    const parsed = parseMontanaDistrictPage(html, district.counties, district.url, ctx.today);
    if (parsed === null) {
      failed.push(district.url);
      continue;
    }
    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
    for (const row of parsed.rows) {
      if (!rowsByCounty.has(row.unit.name)) {
        rowsByCounty.set(row.unit.name, row);
      }
    }
  }

  const rows = [...rowsByCounty.values()].sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  if (rows.length === 0) {
    return { kind: 'format', directory: MT_DISTRICT_CLERKS.key, url: MT_LOCATOR_URL };
  }

  return {
    kind: 'ok',
    directory: MT_DISTRICT_CLERKS.key,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
