// Official Atlanta, Georgia City Council & Mayor sitting roster reader (`ga-atlanta-council`):
// reads all 17 elected municipal seats of the City of Atlanta from the official city pages:
// - `https://citycouncil.atlantaga.gov/` (Council President, Posts 1-3 At Large, Districts 1-12)
// - `https://www.atlantaga.gov/government/mayor-s-office` (Mayor)
//
// Browser-compatible: accepts an optional browser HTML fetcher (`fetchHtml`) for edge-protected
// pages while falling back cleanly to `ctx.fetcher` with immediate stop-on-challenge / 403 / 429
// handling. Retains zero personal contact data and validates every row through `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['ga-atlanta-council'] as const;

export const GA_ATLANTA_COUNCIL_URL = 'https://citycouncil.atlantaga.gov/';
export const GA_ATLANTA_MAYOR_URL = 'https://www.atlantaga.gov/government/mayor-s-office';
export const GA_ATLANTA_SEAT_COUNT = 17;

export const GA_ATLANTA_COUNCIL: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Atlanta City Council and Mayor Official Roster',
  publisher: 'City of Atlanta, Georgia',
  url: GA_ATLANTA_COUNCIL_URL,
  hosts: ['citycouncil.atlantaga.gov', 'www.atlantaga.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.atlantaga.gov/government/mayor-s-office',
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Atlanta sitting roster covering all 17 elected charter offices (Mayor, City Council President, Posts 1-3 At Large, and Districts 1-12). Supports browser-rendered HTML or direct fetch with immediate stop-on-challenge/403/429 and zero PII retention.',
};

const ATLANTA_UNIT: DirectoryUnit = {
  state: 'GA',
  name: 'Atlanta',
  kind: 'city',
  county: 'Fulton',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const POST_SEAT_RE = /\bPost\s+([1-3])(?:\s+At[- ]Large)?\b/iu;
const DISTRICT_SEAT_RE = /\bDistrict\s+(1[0-2]|[1-9])\b/iu;
const PRESIDENT_SEAT_RE = /\b(?:City\s+)?Council\s+President\b/iu;
const MAYOR_HEADING_RE = /\bMayor\s+([A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,4})\b/u;
const ROLE_PREFIX_RE =
  /^(?:City\s+Council\s+President|Council\s+President|Council\s*member|Council\s+Member|Councilwoman|Councilman|Mayor|Hon\.?|Honorable|Dr\.?)\s+/iu;
const CREDENTIAL_SUFFIX_RE = /,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?)$/iu;
const NON_SITTING_RE = /\b(?:acting|interim|former|elect|pending|open|tbd)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Exact office title in `data/templates/ga/municipal.yaml` for rows from this roster. */
export function atlantaCouncilOfficeTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  const normUnit = unitName.trim().toLowerCase();
  if (normUnit !== 'atlanta' && normUnit !== 'atlanta city') return null;
  if (officeTitle === 'Mayor') return 'Atlanta city Mayor';
  if (officeTitle === 'City Council President') return 'Atlanta city City Council President';
  if (officeTitle === 'City Council Member' && seat !== null) {
    if (/^Post [1-3] At Large$/u.test(seat) || /^District (?:1[0-2]|[1-9])$/u.test(seat)) {
      return `Atlanta city City Council Member, ${seat}`;
    }
  }
  return null;
}

type ParsedSeat = {
  readonly seatKey: string;
  readonly officeTitle: 'City Council President' | 'City Council Member';
  readonly seat: string | null;
  readonly role: string | null;
};

function parseCouncilSeatLabel(rawLabel: string): ParsedSeat | null {
  const label = words(rawLabel);
  if (PRESIDENT_SEAT_RE.test(label)) {
    return {
      seatKey: 'Council President',
      officeTitle: 'City Council President',
      seat: null,
      role: 'President',
    };
  }
  const postMatch = POST_SEAT_RE.exec(label);
  if (postMatch?.[1] !== undefined) {
    const seat = `Post ${postMatch[1]} At Large`;
    return {
      seatKey: seat,
      officeTitle: 'City Council Member',
      seat,
      role: null,
    };
  }
  const distMatch = DISTRICT_SEAT_RE.exec(label);
  if (distMatch?.[1] !== undefined) {
    const seat = `District ${distMatch[1]}`;
    return {
      seatKey: seat,
      officeTitle: 'City Council Member',
      seat,
      role: null,
    };
  }
  return null;
}

function cleanPersonName(raw: string): string {
  let out = words(raw).replace(CREDENTIAL_SUFFIX_RE, '');
  for (let pass = 0; pass < 2; pass += 1) {
    out = words(out.replace(ROLE_PREFIX_RE, ''));
  }
  return out;
}

/**
 * Pure parser for the Atlanta City Council HTML (`https://citycouncil.atlantaga.gov/`): extracts
 * Council President, Posts 1-3 At Large, and Districts 1-12 (up to 16 seats). Supports card
 * grids (`.council-member`, `.member-card`, `article`, `li`) and standard HTML tables.
 */
export function parseAtlantaCouncilHtml(
  html: string,
  day: string,
  sourceUrl: string = GA_ATLANTA_COUNCIL_URL,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(day).success) return null;
  const $ = load(html);
  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const tryRecord = (rawSeat: string, rawName: string): boolean => {
    const seatInfo = parseCouncilSeatLabel(rawSeat);
    if (seatInfo === null) return false;
    if (seenSeats.has(seatInfo.seatKey)) return true;

    const cleanedName = cleanPersonName(rawName);
    if (isExplicitVacancyText(cleanedName)) {
      seenSeats.add(seatInfo.seatKey);
      rows.push(
        directoryRow({
          directory: GA_ATLANTA_COUNCIL.key,
          unit: ATLANTA_UNIT,
          officeTitle: seatInfo.officeTitle,
          bodyName: 'City Council',
          seat: seatInfo.seat,
          holder: null,
          role: seatInfo.role,
          selection: 'elected',
          vacant: true,
          sourceUrl,
          quote: words(`${seatInfo.seatKey} | Vacant`),
          readOn: day,
        }),
      );
      return true;
    }

    if (cleanedName === '' || NON_SITTING_RE.test(cleanedName)) {
      unread.push(`${seatInfo.seatKey} | ${rawName}`);
      return true;
    }
    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${seatInfo.seatKey} | ${rawName}`);
      return true;
    }
    const nameId = holder.full.toLowerCase();
    if (seenNames.has(nameId)) return true;

    seenSeats.add(seatInfo.seatKey);
    seenNames.add(nameId);
    rows.push(
      directoryRow({
        directory: GA_ATLANTA_COUNCIL.key,
        unit: ATLANTA_UNIT,
        officeTitle: seatInfo.officeTitle,
        bodyName: 'City Council',
        seat: seatInfo.seat,
        holder,
        role: seatInfo.role,
        selection: 'elected',
        sourceUrl,
        quote: words(`Atlanta City Council | ${seatInfo.seatKey} | ${holder.full}`),
        readOn: day,
      }),
    );
    return true;
  };

  // Strategy 1: Structured council member cards.
  const cardSelectors =
    '.council-member, .member-card, .bio-card, [data-council-seat], article, .views-row';
  for (const el of $(cardSelectors).toArray()) {
    const card = $(el);
    const dataSeat = card.attr('data-council-seat') ?? '';
    const rawSeat = words(
      dataSeat ||
        card
          .find(
            '.seat, .district, .member-district, .member-position, .bio-card__position, h4, .subtitle',
          )
          .first()
          .text(),
    );
    const rawName = words(
      card.find('.name, .member-name, .bio-card__name, h2, h3, strong').first().text(),
    );
    if (rawSeat !== '' && rawName !== '') {
      tryRecord(rawSeat, rawName);
    }
  }

  // Strategy 2: HTML tables with Seat/District and Member/Name columns.
  if (rows.length === 0) {
    for (const tr of $('table tr').toArray()) {
      const cells = $(tr)
        .children('td')
        .toArray()
        .map((cell) => words($(cell).text()));
      if (cells.length < 2) continue;
      const first = cells[0] ?? '';
      const second = cells[1] ?? '';
      if (parseCouncilSeatLabel(first) !== null) {
        tryRecord(first, second);
      } else if (parseCouncilSeatLabel(second) !== null) {
        tryRecord(second, first);
      }
    }
  }

  // Strategy 3: Inline list items / links (`District 1 - Name`, `Post 2 At Large: Name`).
  if (rows.length === 0) {
    for (const el of $('li, a').toArray()) {
      const text = words($(el).text());
      const split = /^(.+?)\s*(?::|\s[-–—|]\s)\s*(.+)$/u.exec(text);
      if (split?.[1] === undefined || split[2] === undefined) continue;
      if (parseCouncilSeatLabel(split[1]) !== null) {
        tryRecord(split[1], split[2]);
      } else if (parseCouncilSeatLabel(split[2]) !== null) {
        tryRecord(split[2], split[1]);
      }
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? a.officeTitle ?? '', b.seat ?? b.officeTitle ?? ''));
  return { rows, unread };
}

/**
 * Pure parser for the City of Atlanta Mayor's Office HTML
 * (`https://www.atlantaga.gov/government/mayor-s-office`).
 */
export function parseAtlantaMayorHtml(
  html: string,
  day: string,
  sourceUrl: string = GA_ATLANTA_MAYOR_URL,
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(day).success) return null;
  const $ = load(html);

  const candidateTexts: string[] = [];
  for (const selector of [
    '[data-mayor-name]',
    '.mayor-name',
    '.bio-card__name',
    'h1',
    'h2',
    'h3',
    'title',
    'meta[property="og:title"]',
    'p',
  ]) {
    for (const el of $(selector).toArray()) {
      const val =
        selector === 'meta[property="og:title"]'
          ? ($(el).attr('content') ?? '')
          : ($(el).attr('data-mayor-name') ?? $(el).text());
      const cleaned = words(val);
      if (cleaned !== '') candidateTexts.push(cleaned);
    }
  }

  for (const text of candidateTexts) {
    const match = MAYOR_HEADING_RE.exec(text);
    const rawCandidate =
      match?.[1] !== undefined
        ? match[1]
        : /^(?:Mayor\s+)?[A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,3}$/u.test(text) &&
            !/\b(?:Office|Atlanta|Government|City|Welcome|Home)\b/iu.test(text)
          ? cleanPersonName(text)
          : null;
    if (rawCandidate === null) continue;
    const cleaned = cleanPersonName(rawCandidate);
    if (cleaned === '' || NON_SITTING_RE.test(cleaned)) continue;
    const holder = holderName(cleaned);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleaned, holder)
    ) {
      continue;
    }
    return directoryRow({
      directory: GA_ATLANTA_COUNCIL.key,
      unit: ATLANTA_UNIT,
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      seat: null,
      holder,
      role: 'Mayor',
      selection: 'elected',
      sourceUrl,
      quote: words(`City of Atlanta | Mayor ${holder.full}`),
      readOn: day,
    });
  }

  return null;
}

/** Combines the parsed Council (16 seats) and Mayor (1 seat) pages into a validated `DirectoryRead`. */
export function parseAtlantaRosterPages(input: {
  readonly councilHtml: string;
  readonly mayorHtml: string | null;
  readonly day: string;
  readonly councilUrl?: string;
  readonly mayorUrl?: string;
}): DirectoryRead {
  const directory = GA_ATLANTA_COUNCIL.key;
  const councilUrl = input.councilUrl ?? GA_ATLANTA_COUNCIL_URL;
  const mayorUrl = input.mayorUrl ?? GA_ATLANTA_MAYOR_URL;

  const council = parseAtlantaCouncilHtml(input.councilHtml, input.day, councilUrl);
  const mayor =
    input.mayorHtml !== null ? parseAtlantaMayorHtml(input.mayorHtml, input.day, mayorUrl) : null;

  const combined: DirectoryRow[] = [
    ...(mayor !== null ? [mayor] : []),
    ...(council !== null ? council.rows : []),
  ];
  if (combined.length === 0) {
    return { kind: 'format', directory, url: councilUrl };
  }

  const { rows, droppedContact } = cleanRows(combined);
  if (rows.length === 0) {
    return { kind: 'format', directory, url: councilUrl };
  }

  const docs = (council !== null ? 1 : 0) + (mayor !== null ? 1 : 0);
  const unread = council?.unread ?? [];
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, docs, droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: [...unread],
  };
}

export type AtlantaHtmlFetcher = (
  url: string,
) => Promise<
  | { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'refused'; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'error' }
>;

async function defaultFetchPage(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string }
  | { readonly kind: 'refused'; readonly status: number | null }
  | { readonly kind: 'deferred' }
  | { readonly kind: 'error' }
> {
  const res = await fetchBody(ctx, url, {
    class: 'adapter',
    state: 'GA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') {
    if (res.kind === 'refused') {
      return { kind: 'refused', status: res.status };
    }
    if (res.kind === 'deferred') {
      return { kind: 'deferred' };
    }
    return { kind: 'error' };
  }
  try {
    return {
      kind: 'ok',
      html: new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      finalUrl: res.finalUrl,
    };
  } catch {
    return { kind: 'error' };
  }
}

/**
 * Reads all 17 City of Atlanta charter seats (Mayor + 16 Council seats). Accepts an optional
 * browser-backed `fetchHtml` callback; otherwise uses `ctx.fetcher` with stop-on-challenge guard.
 */
export async function readGaAtlantaCouncil(
  ctx: RunContext,
  options?: { readonly fetchHtml?: AtlantaHtmlFetcher },
): Promise<DirectoryRead> {
  const directory = GA_ATLANTA_COUNCIL.key;
  const fetchPage = options?.fetchHtml ?? ((url: string) => defaultFetchPage(ctx, url));

  const councilRes = await fetchPage(GA_ATLANTA_COUNCIL_URL);
  if (councilRes.kind === 'refused') {
    return { kind: 'refused', directory, url: GA_ATLANTA_COUNCIL_URL, status: councilRes.status };
  }
  if (councilRes.kind === 'deferred') {
    return { kind: 'deferred', directory };
  }
  if (councilRes.kind !== 'ok') {
    return readFailure(directory, {
      kind: 'fetch_error',
      url: GA_ATLANTA_COUNCIL_URL,
    });
  }

  const mayorRes = await fetchPage(GA_ATLANTA_MAYOR_URL);
  const mayorHtml = mayorRes.kind === 'ok' ? mayorRes.html : null;
  const mayorUrl = mayorRes.kind === 'ok' ? mayorRes.finalUrl : GA_ATLANTA_MAYOR_URL;

  const parsed = parseAtlantaRosterPages({
    councilHtml: councilRes.html,
    mayorHtml,
    day: ctx.today,
    councilUrl: councilRes.finalUrl,
    mayorUrl,
  });

  if (parsed.kind === 'ok' && mayorRes.kind === 'refused') {
    return {
      ...parsed,
      refused: [...parsed.refused, GA_ATLANTA_MAYOR_URL],
    };
  }
  return parsed;
}
