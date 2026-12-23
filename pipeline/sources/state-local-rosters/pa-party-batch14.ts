// Sitting Delaware County, Pennsylvania municipal party committee leadership rosters (25 P.S. § 2837):
// 1. Delaware County Democratic Committee — Local Municipal Committee Chairs (delcodems.com)
// 2. Delaware County Republican Party — Republican Municipal Organization Leaders (delawarecountygop.org)
// Reads only municipality/committee label and leader name; drops all email addresses and external links.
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
  'pa-delaware-democratic-local-chairs',
  'pa-delaware-republican-local-leaders',
] as const;

const DELCO_DEMS_URL = 'https://www.delcodems.com/about-us/local-committees/';
const DELCO_GOP_URL = 'https://www.delawarecountygop.org/municipal-leaders';
const SEP = ' … ';
const MAX_HTML_BYTES = 2_000_000;

export const PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Local Committees — Delaware County Democratic Committee',
  publisher: 'Delaware County Democratic Committee',
  url: DELCO_DEMS_URL,
  hosts: ['www.delcodems.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party'],
  notes:
    'Sitting local municipal Democratic committee chairs across Delaware County, PA. Reads only municipality committee label and Chair name from the Local Committees table; skips committees in formation and drops links and contact details.',
};

export const PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'PA',
  name: 'Republican Municipal Organization Leaders — Delaware County GOP',
  publisher: 'Delaware County Republican Party',
  url: DELCO_GOP_URL,
  hosts: ['www.delawarecountygop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party'],
  notes:
    'Sitting Republican municipal organization leaders across Delaware County, PA. Reads only municipality label and leader name from the accordion blocks; drops all email lines and external links at parse time.',
};

export const PA_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  PA_DELAWARE_DEMOCRATIC_LOCAL_CHAIRS,
  PA_DELAWARE_REPUBLICAN_LOCAL_LEADERS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact|in formation|coming soon)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function paPartyBatch14Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2030-07-01';
}

function titleCaseToken(token: string): string {
  const upper = token.toUpperCase();
  if (SUFFIX_CANON[upper]) return SUFFIX_CANON[upper];
  if (/^[A-Z]\.?$/u.test(token)) return token.toUpperCase();
  if (/^\([A-Z]{2,}\)$/u.test(token)) {
    const inner = token.slice(1, -1);
    return '(' + inner.slice(0, 1) + inner.slice(1).toLowerCase() + ')';
  }
  if (/^MC[A-Z]{2,}$/u.test(token)) {
    return 'Mc' + token.slice(2, 3) + token.slice(3).toLowerCase();
  }
  return token
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub ? sub.slice(0, 1).toUpperCase() + sub.slice(1).toLowerCase() : ''))
        .join("'"),
    )
    .join('-');
}

function normalizeAllCaps(raw: string): string {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned
      .split(' ')
      .map((tok) => {
        const comma = tok.endsWith(',');
        const core = comma ? tok.slice(0, -1) : tok;
        return titleCaseToken(core) + (comma ? ',' : '');
      })
      .join(' ');
  }
  return cleaned;
}

function normalizeMunicipality(raw: string): string {
  const cleaned = normalizeAllCaps(raw)
    .replace(/\bTwp\.?$/iu, 'Township')
    .replace(/\bBoro\.?$/iu, 'Borough');
  return words(cleaned);
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = normalizeAllCaps(raw)
    .replace(/^(?:Hon\.?|Dr\.?|Rev\.?)\s+/iu, '')
    .trim();
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  if (/@|\bhttps?:\/\/|\bwww\.|\d{3}[-.)\s]\d{3}/iu.test(cleaned)) return null;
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

// --- 1. Delaware County Democratic Local Committee Chairs ---

export function parseDelawareDemocraticLocalChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: DELCO_DEMS_URL } as const;
  if (!paPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/Local Committees/iu.test(words($('title').text()))) return invalid;

  const rowsEl = $('table tr').toArray();
  const seenSeats = new Set<string>();
  const duplicateSeats = new Set<string>();
  const parsed: {
    readonly municipality: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const tr of rowsEl) {
    const cellText = words($(tr).find('td').first().text());
    if (!cellText || /^Committees$/iu.test(cellText)) continue;
    if (/\bIn Formation\b/iu.test(cellText)) {
      unread++;
      continue;
    }

    const m = /^(.+?)\s*(?:Co-)?Chair(?:s|person|man|woman)?\s*:\s*(.+)$/iu.exec(cellText);
    if (!m?.[1] || !m[2]) {
      unread++;
      continue;
    }

    const committeeRaw = words(m[1]);
    const municipality = words(
      committeeRaw
        .replace(
          /\s+Democratic\s+(?:Committee|Organization|Club|Party|Association|Council).*$/iu,
          '',
        )
        .replace(/\s+Democrats$/iu, ''),
    );
    if (!municipality) {
      unread++;
      continue;
    }

    // Split co-chairs separated by " and " or " & " or " / " into individual sitting chair entries.
    const chairNames = m[2]
      .split(/\s+(?:and|&)\s+|\s*\/\s*/iu)
      .map((s) => words(s))
      .filter(Boolean);

    const validHolders = chairNames
      .map((n) => cleanPerson(n))
      .filter((h): h is HolderName => h !== null);
    if (!validHolders.length) {
      unread++;
      continue;
    }

    const seatKey = municipality.toLowerCase();
    if (seenSeats.has(seatKey)) {
      duplicateSeats.add(seatKey);
      continue;
    }
    seenSeats.add(seatKey);

    for (const holder of validHolders) {
      parsed.push({
        municipality,
        holder,
        quote: [committeeRaw, 'Chair: ' + holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 20) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pid = personId(item.holder);
    if (seenPeople.has(pid)) ambiguousPeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (
      duplicateSeats.has(item.municipality.toLowerCase()) ||
      ambiguousPeople.has(personId(item.holder))
    ) {
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Delaware County Democratic Party',
        county: 'Delaware County',
      },
      officeTitle: `Local Committee Chair, ${item.municipality}`,
      bodyName: 'Delaware County Democratic Committee',
      seat: item.municipality,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: DELCO_DEMS_URL,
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
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. Delaware County Republican Municipal Leaders ---

export function parseDelawareRepublicanLocalLeaders(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: DELCO_GOP_URL } as const;
  if (!paPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (
    !/DELCO GOP|Delaware County/iu.test(words($('title').text() + ' ' + $('h1,h2').first().text()))
  ) {
    return invalid;
  }

  const items = $('li.accordion-item').toArray();
  const seenMunicipalities = new Set<string>();
  const duplicateMunicipalities = new Set<string>();
  const parsed: {
    readonly municipality: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const el of items) {
    const rawMuni = words($(el).find('.accordion-item__title').first().text());
    if (!rawMuni) continue;
    const municipality = normalizeMunicipality(rawMuni);
    if (!municipality) continue;

    // Read paragraph lines in the accordion description and keep only clean person names (drop emails/phones/URLs).
    const descEl = $(el).find('.accordion-item__description');
    const lines = descEl
      .find('p')
      .toArray()
      .flatMap((p) => {
        const innerHtml = $(p).html() ?? '';
        return innerHtml.split(/<br\s*\/?>/iu).map((frag) => words(load(frag).text()));
      })
      .filter(Boolean);

    const holders: HolderName[] = [];
    for (const line of lines) {
      if (/@|https?:\/\/|www\.|\d{3}[-.)\s]\d{3}/iu.test(line)) continue;
      // Strip leading role prefixes like "Chairman:" or "Leader:" if present.
      const stripped = words(
        line.replace(/^(?:Chair(?:man|woman|person)?|Leader|Co-Chair)\s*:\s*/iu, ''),
      );
      const holder = cleanPerson(stripped);
      if (holder) holders.push(holder);
    }

    if (!holders.length) {
      unread++;
      continue;
    }

    const muniKey = municipality.toLowerCase();
    if (seenMunicipalities.has(muniKey)) {
      duplicateMunicipalities.add(muniKey);
      continue;
    }
    seenMunicipalities.add(muniKey);

    for (const holder of holders) {
      parsed.push({
        municipality,
        holder,
        quote: [municipality, holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 20) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pid = personId(item.holder);
    if (seenPeople.has(pid)) ambiguousPeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (
      duplicateMunicipalities.has(item.municipality.toLowerCase()) ||
      ambiguousPeople.has(personId(item.holder))
    ) {
      continue;
    }
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Delaware County Republican Party',
        county: 'Delaware County',
      },
      officeTitle: `Municipal Organization Leader, ${item.municipality}`,
      bodyName: 'Delaware County Republican Party',
      seat: item.municipality,
      holder: item.holder,
      party: 'republican',
      sourceUrl: DELCO_GOP_URL,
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
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

async function fetchPaHtml(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead> {
  const expectedHost = URL.parse(url)?.hostname;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && u.hostname === expectedHost;
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > MAX_HTML_BYTES) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return new TextDecoder().decode(Buffer.concat(parts));
}

export async function readDelawareDemocraticLocalChairs(ctx: RunContext): Promise<DirectoryRead> {
  if (!paPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[0], url: DELCO_DEMS_URL };
  }
  const html = await fetchPaHtml(ctx, SOURCE_IDS[0], DELCO_DEMS_URL);
  if (typeof html !== 'string') return html;
  return parseDelawareDemocraticLocalChairs(html, ctx.today);
}

export async function readDelawareRepublicanLocalLeaders(ctx: RunContext): Promise<DirectoryRead> {
  if (!paPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: SOURCE_IDS[1], url: DELCO_GOP_URL };
  }
  const html = await fetchPaHtml(ctx, SOURCE_IDS[1], DELCO_GOP_URL);
  if (typeof html !== 'string') return html;
  return parseDelawareRepublicanLocalLeaders(html, ctx.today);
}
