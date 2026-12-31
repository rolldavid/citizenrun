// Sitting Connecticut Democratic Town Committee Chairs and Co-Chairs across Connecticut towns
// (Conn. Gen. Stat. §§ 9-390, 9-392). Reads only town name and chair/co-chair names from the
// Connecticut Democratic Party directory; drops all email addresses, links, and contact lines at
// parse time and excludes sub-municipal boroughs/cities so each CT town keeps one committee body.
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

export const SOURCE_IDS = ['ct-democratic-town-committee-chairs'] as const;

export const CT_DEMS_LOCAL_URL = 'https://www.ctdems.org/dtcs';
const SEP = ' … ';
const MAX_HTML_BYTES = 3_000_000;

export const CT_DEMOCRATIC_TOWN_COMMITTEE_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Democratic Town Committees — Connecticut Democratic Party',
  publisher: 'Connecticut Democratic Party',
  url: CT_DEMS_LOCAL_URL,
  hosts: ['www.ctdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Connecticut Democratic Town Committee chairs and co-chairs across Connecticut towns (Conn. Gen. Stat. §§ 9-390, 9-392). Reads only town name and chair/co-chair names; skips sub-municipal boroughs/cities and acting/vice chairs, and discards all email and newsletter links at parse time.',
};

export const CT_DEMOCRATIC_TOWN_CHAIRS_SOURCES: readonly DirectorySource[] = [
  CT_DEMOCRATIC_TOWN_COMMITTEE_CHAIRS,
] as const;

const NON_INCUMBENT_HEADING =
  /\b(?:acting|actng|interim|vice[-\s]?chair|former|past|vacan\w*|open|unfilled|tbd|none)\b/iu;

const NON_INCUMBENT_NAME =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|actng|former|removed|tbd|none|coming\s+soon|newsletter|sign\s+up)\b/iu;

const HONORIFIC_RE =
  /^(?:(?:State\s+)?(?:Rep(?:resentative)?|Sen(?:ator)?|Dr|Hon|Mr|Mrs|Ms|Rev)\.?)\s+/iu;

const CONTACT_LINE_RE =
  /@|https?:\/\/|\bwww\.|(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}\b/iu;

const TOWN_ALIASES: Readonly<Record<string, string>> = {
  'winchester / winsted': 'Winchester',
  'winchester/winsted': 'Winchester',
};

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function ctDemChairsPeriod(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2029-01-01';
}

function normalizeCtTown(rawTitle: string): string | null {
  const plain = words(load(`<div>${rawTitle}</div>`)('div').text());
  if (!plain) return null;
  const alias = TOWN_ALIASES[plain.toLowerCase()];
  if (alias !== undefined) return alias;
  // Enforce one committee body per CT town: skip sub-municipal boroughs and cities inside a town
  // (e.g. Groton City, Stonington Borough) while keeping consolidated Naugatuck.
  if (/\b(?:borough|city)\b/iu.test(plain) && !/^naugatuck(?:\s+borough)?$/iu.test(plain)) {
    return null;
  }
  return plain.replace(/\s+borough$/iu, '').trim();
}

function cleanPerson(raw: string): HolderName | null {
  let s = raw
    .replaceAll('\u00a0', ' ')
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"')
    .replace(/\([^)]*\)/gu, ' ');
  // Strip trailing role annotations like ", Chair" or "— Co-Chair"
  s = s.replace(/(?:,|\s*[–—-])\s*(?:co-?)?chair(?:man|woman|person)?\s*$/iu, '');
  s = words(s.replace(/,\s*$/u, ''));
  for (let i = 0; i < 3; i += 1) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  s = words(s.replace(/,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?)$/iu, ''));
  if (!s || CONTACT_LINE_RE.test(s) || NON_INCUMBENT_NAME.test(s)) return null;
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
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

type RawDtcItem = {
  readonly title?: unknown;
  readonly individualDescription?: unknown;
};

function findDtcItems(nextData: unknown): readonly RawDtcItem[] | null {
  if (nextData === null || typeof nextData !== 'object') return null;
  const props = (nextData as Record<string, unknown>)['props'];
  const pageProps =
    props !== null && typeof props === 'object'
      ? (props as Record<string, unknown>)['pageProps']
      : null;
  const site =
    pageProps !== null && typeof pageProps === 'object'
      ? (pageProps as Record<string, unknown>)['site']
      : null;
  const blocks =
    site !== null && typeof site === 'object' ? (site as Record<string, unknown>)['Blocks'] : null;
  if (blocks === null || typeof blocks !== 'object') return null;

  for (const block of Object.values(blocks as Record<string, unknown>)) {
    if (block === null || typeof block !== 'object') continue;
    const data = (block as Record<string, unknown>)['data'];
    if (data === null || typeof data !== 'object') continue;
    const items = (data as Record<string, unknown>)['items'];
    if (!Array.isArray(items) || items.length < 10) continue;
    const looksLikeDtc = items.some(
      (it) =>
        it !== null &&
        typeof it === 'object' &&
        typeof (it as RawDtcItem).title === 'string' &&
        typeof (it as RawDtcItem).individualDescription === 'string',
    );
    if (looksLikeDtc) return items as readonly RawDtcItem[];
  }
  return null;
}

export function parseCtDemsTownChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: CT_DEMS_LOCAL_URL } as const;
  if (!ctDemChairsPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Democratic Town Committees/iu.test(words($('title').text()))) return invalid;

  const nextDataText = $('#__NEXT_DATA__').text().trim();
  if (!nextDataText) return invalid;

  let nextData: unknown;
  try {
    nextData = JSON.parse(nextDataText);
  } catch {
    return invalid;
  }

  const items = findDtcItems(nextData);
  if (items === null) return invalid;

  const parsed: {
    readonly town: string;
    readonly officeTitle: string;
    readonly roleLabel: string;
    readonly holder: HolderName;
  }[] = [];
  let totalRaw = 0;

  for (const item of items) {
    if (typeof item.title !== 'string' || typeof item.individualDescription !== 'string') continue;
    const town = normalizeCtTown(item.title);
    if (town === null) continue;

    const $desc = load(`<div>${item.individualDescription}</div>`);
    const chairHeading = $desc('h6, h5, h4, h3')
      .filter((_, el) => /\bchair/iu.test(words($desc(el).text())))
      .first();
    if (chairHeading.length === 0) continue;

    const headingText = words(chairHeading.text());
    if (!headingText || NON_INCUMBENT_HEADING.test(headingText)) continue;

    const namePara = chairHeading.next('p');
    if (namePara.length === 0) continue;

    const clone = namePara.clone();
    clone.find('a').remove();
    const rawHtml = (clone.html() ?? '').replace(/<br\s*\/?>/giu, '\n');
    const rawLines = load(`<div>${rawHtml}</div>`)('div')
      .text()
      .split('\n')
      .map((line) => words(line))
      .filter((line) => line !== '' && !CONTACT_LINE_RE.test(line));
    if (rawLines.length === 0) continue;

    const isCoChairHeading = /\bco-?chairs?\b/iu.test(headingText);
    const nameCandidates: { readonly holder: HolderName; readonly explicitCoChair: boolean }[] = [];
    for (const line of rawLines) {
      totalRaw += 1;
      const lineCoChair = /\bco-?chair\b/iu.test(line);
      const holder = cleanPerson(line);
      if (holder === null) continue;
      nameCandidates.push({ holder, explicitCoChair: isCoChairHeading || lineCoChair });
    }
    if (nameCandidates.length === 0) continue;
    // Never seat multiple regular chairs if the heading did not declare co-chairs.
    if (nameCandidates.length > 1 && !nameCandidates.every((c) => c.explicitCoChair)) {
      continue;
    }

    for (const cand of nameCandidates) {
      const officeTitle = cand.explicitCoChair
        ? 'Democratic Town Committee Co-Chair'
        : 'Democratic Town Committee Chair';
      const roleLabel = cand.explicitCoChair
        ? 'Democratic Town Committee Co-Chair'
        : 'Democratic Town Committee Chair';
      parsed.push({
        town,
        officeTitle,
        roleLabel,
        holder: cand.holder,
      });
    }
  }

  if (parsed.length < 10) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = `${item.town.toLowerCase()}:${personId(item.holder)}`;
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CT',
        kind: null,
        name: `${item.town} Democratic Town Committee`,
        county: null,
      },
      officeTitle: item.officeTitle,
      seat: item.town,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: CT_DEMS_LOCAL_URL,
      quote: [item.town, item.holder.full, item.roleLabel].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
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

export async function readCtDemsTownChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!ctDemChairsPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CT_DEMS_LOCAL_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: CT_DEMS_LOCAL_URL,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(CT_DEMS_LOCAL_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== CT_DEMS_LOCAL_URL) {
    return { kind: 'fetch_error', directory: key, url: CT_DEMS_LOCAL_URL };
  }
  return parseCtDemsTownChairs(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
