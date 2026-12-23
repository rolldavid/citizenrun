// Sitting California County Democratic Central Committee rosters (Cal. Elec. Code § 7200 et seq.):
// 1. Los Angeles County Democratic Party — 2024-2028 Elected Members by Assembly District (lacdp.org PDF)
// 2. San Francisco Democratic County Central Committee — Elected Members, AD 17 & AD 19 (sfdems.org)
// 3. Santa Clara County Democratic Central Committee — Voting Members by Assembly District (sccdp.org)
// 4. Democratic Party of Sacramento County — Elected Central Committee Members, SD 1-5 (sacdems.org)
// Reads only district/seat and sitting member name; drops all emails and contact details at parse time.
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
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'ca-los-angeles-democratic-central-committee',
  'ca-san-francisco-democratic-central-committee',
  'ca-santa-clara-democratic-central-committee',
  'ca-sacramento-democratic-central-committee',
] as const;

const LA_LANDING_URL = 'https://www.lacdp.org/members';
const SF_URL = 'https://www.sfdems.org/members';
const SANTA_CLARA_URL = 'https://sccdp.org/index.php/about/central-committee/members/';
const SACRAMENTO_URL = 'https://www.sacdems.org/our-central-committee/';
const SEP = ' … ';
const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 2_000_000;

export const CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: '2024-2028 Elected Members — Los Angeles County Democratic Party',
  publisher: 'Los Angeles County Democratic Party',
  url: LA_LANDING_URL,
  hosts: ['www.lacdp.org', 'assets.nationbuilder.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'bodyPage',
  ],
  notes:
    'Sitting 2024-2028 elected members of the Los Angeles County Democratic Central Committee by Assembly District from the official PDF linked on lacdp.org/members. Source PDF contains only Assembly District, prefix, first name, and last name with zero personal contact fields.',
};

export const CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'CA',
  name: 'Members — San Francisco Democratic County Central Committee',
  publisher: 'San Francisco Democratic Party',
  url: SF_URL,
  hosts: ['www.sfdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting elected members of the San Francisco Democratic County Central Committee from Assembly Districts 17 and 19. Omits vacant seats, ex-officio state/federal officials, and duplicate executive-officer cards; zero personal contact fields.',
};

export const CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'CA',
  name: 'Voting Members — Santa Clara County Democratic Central Committee',
  publisher: 'Santa Clara County Democratic Party',
  url: SANTA_CLARA_URL,
  hosts: ['sccdp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting elected Assembly District voting members of the Santa Clara County Democratic Central Committee (ADs 23, 24, 25, 26, 28, 29). Reads only Assembly District heading and member name column; drops email column, club/youth representatives, and ex-officio officials at parse time.',
};

export const CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'CA',
  name: 'Our Central Committee — Democratic Party of Sacramento County',
  publisher: 'Democratic Party of Sacramento County',
  url: SACRAMENTO_URL,
  hosts: ['www.sacdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting elected members of the Sacramento County Democratic Central Committee across Supervisor Districts 1 through 5. Omits ex-officio officials and alternates; published roster contains zero personal contact fields.',
};

export const CA_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  CA_LA_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SF_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SANTA_CLARA_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SACRAMENTO_DEMOCRATIC_CENTRAL_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|contact|representative)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function caPartyBatch14Period(day: string): boolean {
  return validDay(day) && day >= '2026-01-01' && day < '2028-09-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/^(?:Hon\.?|Honorable|Dr\.?|Rev\.?|Mr\.?|Ms\.?|Mrs\.?|Mx\.?)\s+/iu, ''),
  );
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  if (/@|\bAT\b|https?:\/\/|www\./u.test(cleaned)) return null;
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

// --- 1. Los Angeles County Democratic Central Committee (PDF) ---

export function laDcccPdfUrl(html: string): string | null {
  const $ = load(html);
  const links = $('a[href]')
    .toArray()
    .map((a) => ({ text: words($(a).text()), href: $(a).attr('href') ?? '' }))
    .filter(
      (l) =>
        /\.pdf(?:\?|$)/iu.test(l.href) && /\b2024[-–]2028\b.*\belected members\b/iu.test(l.text),
    );
  if (links.length !== 1 || !links[0]) return null;
  const parsed = URL.parse(links[0].href, LA_LANDING_URL);
  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== 'www.lacdp.org' && parsed.hostname !== 'assets.nationbuilder.com')
  ) {
    return null;
  }
  return parsed.href;
}

type LineRow = { readonly y: number; readonly items: PdfItem[] };

function groupLines(items: readonly PdfItem[]): LineRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: LineRow[] = [];
  for (const item of sorted) {
    const existing = lines.find((l) => Math.abs(l.y - item.y) <= 4);
    if (existing) existing.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

export function parseLaDemocraticCentralCommittee(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: LA_LANDING_URL } as const;
  if (!caPartyBatch14Period(day) || pages.length === 0) return invalid;

  const allLines = pages.flatMap((p) => groupLines(p));
  const headerIdx = allLines.findIndex((line) => {
    const joined = line.items.map((i) => words(i.str).toUpperCase()).join('|');
    return joined === 'AD|PREFIX|FIRST|LAST';
  });
  if (headerIdx < 0) return invalid;

  const header = allLines[headerIdx];
  const [hAd, hPrefix, hFirst, hLast] = header?.items ?? [];
  if (!hAd || !hPrefix || !hFirst || !hLast) return invalid;
  const cutAdPrefix = (hAd.x + hPrefix.x) / 2;
  const cutPrefixFirst = (hPrefix.x + hFirst.x) / 2;
  const cutFirstLast = (hFirst.x + hLast.x) / 2;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: {
    readonly ad: string;
    readonly seat: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const line of allLines.slice(headerIdx + 1)) {
    const adParts: string[] = [];
    const firstParts: string[] = [];
    const lastParts: string[] = [];
    for (const item of line.items) {
      if (item.x < cutAdPrefix) adParts.push(item.str);
      else if (item.x < cutPrefixFirst) continue;
      else if (item.x < cutFirstLast) firstParts.push(item.str);
      else lastParts.push(item.str);
    }
    const adRaw = words(adParts.join(' '));
    if (!/^\d{2}$/u.test(adRaw)) continue;

    const first = words(firstParts.join(' '));
    const last = words(lastParts.join(' '));
    const holder = cleanPerson(`${first} ${last}`);
    if (!holder) {
      unread++;
      continue;
    }

    const pid = personId(holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);

    const seat = `Assembly District ${String(Number(adRaw))}`;
    parsed.push({
      ad: adRaw,
      seat,
      holder,
      quote: [`AD ${adRaw}`, holder.full].join(SEP),
    });
  }

  if (parsed.length < 50) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CA',
        kind: null,
        name: 'Los Angeles County Democratic Party',
        county: 'Los Angeles County',
      },
      officeTitle: `County Central Committee Member, ${item.seat}`,
      bodyName: 'Los Angeles County Democratic Central Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      selection: 'elected',
      termStart: '2024',
      termEnd: '2028',
      bodyPage: LA_LANDING_URL,
      sourceUrl,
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
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 2. San Francisco Democratic County Central Committee (HTML) ---

export function parseSfDemocraticCentralCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: SF_URL } as const;
  if (!caPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/San Francisco Democratic/iu.test(words($('title').text() + ' ' + $('h1').first().text()))) {
    return invalid;
  }

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: {
    readonly seat: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const section of $('section').toArray()) {
    const titles = $(section)
      .find('.list-section-title')
      .toArray()
      .map((el) => words($(el).text()));
    if (titles.length !== 1 || !titles[0]) continue;

    const m = /^Committee Members\s*[-–—]\s*Assembly District\s+(\d{1,2})$/iu.exec(titles[0]);
    if (!m?.[1]) continue;

    const seat = `Assembly District ${String(Number(m[1]))}`;
    const names = $(section)
      .find('.list-item-content__title')
      .toArray()
      .map((el) => words($(el).text()));

    for (const raw of names) {
      if (!raw || /^VACANT$/iu.test(raw)) {
        unread++;
        continue;
      }
      const holder = cleanPerson(raw);
      if (!holder) {
        unread++;
        continue;
      }
      const pid = personId(holder);
      if (seenPeople.has(pid)) duplicatePeople.add(pid);
      seenPeople.add(pid);

      parsed.push({
        seat,
        holder,
        quote: [titles[0], holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 12) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CA',
        kind: null,
        name: 'San Francisco Democratic Party',
        county: 'San Francisco County',
      },
      officeTitle: `County Central Committee Member, ${item.seat}`,
      bodyName: 'San Francisco Democratic County Central Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      selection: 'elected',
      sourceUrl: SF_URL,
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

// --- 3. Santa Clara County Democratic Central Committee (HTML) ---

export function parseSantaClaraDemocraticCentralCommittee(
  html: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: SANTA_CLARA_URL } as const;
  if (!caPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/Voting Members/iu.test(words($('title').text() + ' ' + $('h1,h2').text()))) return invalid;

  const content = $('.entry-content').first();
  if (content.length !== 1) return invalid;

  const nodes = content.find('h2, h3, table').toArray();
  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: {
    readonly seat: string;
    readonly heading: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];

  let inVotingSection = false;
  let currentDistrictHeading: string | null = null;
  let currentSeat: string | null = null;
  let unread = 0;

  for (const node of nodes) {
    const tag = node.tagName.toLowerCase();
    if (tag === 'h2') {
      const text = words($(node).text());
      inVotingSection = /^SCCDP Voting Members$/iu.test(text);
      currentDistrictHeading = null;
      currentSeat = null;
      continue;
    }
    if (!inVotingSection) continue;

    if (tag === 'h3') {
      const text = words($(node).text());
      const m = /^(\d{1,2})(?:st|nd|rd|th)\s+Assembly District$/iu.exec(text);
      if (m?.[1]) {
        currentDistrictHeading = text;
        currentSeat = `Assembly District ${String(Number(m[1]))}`;
      } else {
        currentDistrictHeading = null;
        currentSeat = null;
      }
      continue;
    }

    if (tag === 'table' && currentSeat && currentDistrictHeading) {
      for (const tr of $(node).find('tr').toArray()) {
        // Read only column 1 (member name); drop column 2 (email) completely.
        const rawName = words($(tr).find('td, th').first().text());
        if (!rawName) continue;
        const holder = cleanPerson(rawName);
        if (!holder) {
          unread++;
          continue;
        }
        const pid = personId(holder);
        if (seenPeople.has(pid)) duplicatePeople.add(pid);
        seenPeople.add(pid);

        parsed.push({
          seat: currentSeat,
          heading: currentDistrictHeading,
          holder,
          quote: [currentDistrictHeading, holder.full].join(SEP),
        });
      }
    }
  }

  if (parsed.length < 25) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CA',
        kind: null,
        name: 'Santa Clara County Democratic Party',
        county: 'Santa Clara County',
      },
      officeTitle: `County Central Committee Member, ${item.seat}`,
      bodyName: 'Santa Clara County Democratic Central Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      selection: 'elected',
      sourceUrl: SANTA_CLARA_URL,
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

// --- 4. Sacramento County Democratic Central Committee (HTML) ---

export function parseSacramentoDemocraticCentralCommittee(
  html: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: SACRAMENTO_URL } as const;
  if (!caPartyBatch14Period(day)) return invalid;

  const $ = load(html);
  if (!/Central Committee/iu.test(words($('title').text()))) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: {
    readonly seat: string;
    readonly heading: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let unread = 0;

  for (const headingEl of $('h3, h4, h5').toArray()) {
    const heading = words($(headingEl).text());
    const m = /^Elected members from Supervisor District\s+(\d)$/iu.exec(heading);
    if (!m?.[1]) continue;

    const seat = `Supervisor District ${String(Number(m[1]))}`;
    const list = $(headingEl).nextAll('ul').first();
    for (const li of list.find('li').toArray()) {
      const rawName = words($(li).text());
      if (!rawName) continue;
      const holder = cleanPerson(rawName);
      if (!holder) {
        unread++;
        continue;
      }
      const pid = personId(holder);
      if (seenPeople.has(pid)) duplicatePeople.add(pid);
      seenPeople.add(pid);

      parsed.push({
        seat,
        heading,
        holder,
        quote: [heading, holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 15) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'CA',
        kind: null,
        name: 'Sacramento County Democratic Party',
        county: 'Sacramento County',
      },
      officeTitle: `County Central Committee Member, ${item.seat}`,
      bodyName: 'Democratic Party of Sacramento County Central Committee',
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      selection: 'elected',
      sourceUrl: SACRAMENTO_URL,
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

// --- Fetchers ---

async function fetchCaBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  allowedHosts: readonly string[],
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'CA',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && allowedHosts.includes(u.hostname);
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > maxBytes) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  const finalParsed = URL.parse(result.finalUrl);
  if (
    result.aborted ||
    result.status !== 200 ||
    finalParsed?.protocol !== 'https:' ||
    !allowedHosts.includes(finalParsed.hostname)
  ) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

export async function readLaDemocraticCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!caPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: LA_LANDING_URL };
  }
  const htmlBytes = await fetchCaBytes(ctx, key, LA_LANDING_URL, MAX_HTML_BYTES, ['www.lacdp.org']);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = laDcccPdfUrl(htmlBytes.toString('utf8'));
  if (!pdfUrl) return { kind: 'format', directory: key, url: LA_LANDING_URL };
  const pdfBytes = await fetchCaBytes(ctx, key, pdfUrl, MAX_PDF_BYTES, [
    'www.lacdp.org',
    'assets.nationbuilder.com',
  ]);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(new Uint8Array(pdfBytes));
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
  return parseLaDemocraticCentralCommittee(pages, pdfUrl, ctx.today);
}

export async function readSfDemocraticCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!caPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SF_URL };
  }
  const htmlBytes = await fetchCaBytes(ctx, key, SF_URL, MAX_HTML_BYTES, ['www.sfdems.org']);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  return parseSfDemocraticCentralCommittee(htmlBytes.toString('utf8'), ctx.today);
}

export async function readSantaClaraDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!caPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SANTA_CLARA_URL };
  }
  const htmlBytes = await fetchCaBytes(ctx, key, SANTA_CLARA_URL, MAX_HTML_BYTES, ['sccdp.org']);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  return parseSantaClaraDemocraticCentralCommittee(htmlBytes.toString('utf8'), ctx.today);
}

export async function readSacramentoDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  if (!caPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SACRAMENTO_URL };
  }
  const htmlBytes = await fetchCaBytes(ctx, key, SACRAMENTO_URL, MAX_HTML_BYTES, [
    'www.sacdems.org',
  ]);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  return parseSacramentoDemocraticCentralCommittee(htmlBytes.toString('utf8'), ctx.today);
}
