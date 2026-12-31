// Rural Water Impact / MunicipalImpact special-district board reader.
//
// Hosting signature: IPs 69.16.237.57 / 69.16.237.158 or hosts ending in `.myruralwater.com` /
// `.municipalimpact.com`. Whole boards stand at `/board-members`; sites without the page redirect
// to `/404.html` with `<title>404 | <body name></title>`.
//
// Safety rules:
// 1. Verify `<title>` (`Board Members | <body name>`) AND footer state + 5-digit ZIP match our
//    target unit's state so cross-state namesake sites (e.g. Glenwood TX vs OR, Southington CT vs OH)
//    place nobody.
// 2. Read both the Position / Name / Contact table layout AND inline `"Name, post, date to date"`
//    lines, tolerating boilerplate `"We will be listing this information soon"` when a board is present.
// 3. Exclude non-elected staff (clerk, manager, operator, attorney, bookkeeper, superintendent,
//    engineer) and any person marked `appointed`.
// 4. Count explicit `Vacant` chairs as vacancies and NEVER store phone numbers or emails from the
//    Contact column.
import { load } from 'cheerio';
import { z } from 'zod';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { termFromText } from '../../crawlers/parsers/bodies/terms.ts';
import type { RunContext } from '../../lib/runner.ts';
import { extractSubdistrictSeat } from './district-service-crosswalk.ts';
import { RURAL_WATER_IMPACT_SITES } from './rural-water-impact-data.ts';
import type { RuralWaterImpactSite } from './rural-water-impact-data.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['rural-water-impact-boards'] as const;

export const RURAL_WATER_IMPACT_SOURCE: DirectorySource = {
  key: 'rural-water-impact-boards',
  state: 'US',
  name: 'Rural Water Impact / MunicipalImpact District Board Pages',
  publisher: 'Special districts (Rural Water Impact / MunicipalImpact)',
  url: 'https://www.myruralwater.com/',
  hosts: ['myruralwater.com', 'municipalimpact.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Public `/board-members` pages on Rural Water Impact / MunicipalImpact water, sewer, utility, and community services district sites. Verifies title and footer state/ZIP, excludes staff and appointed persons, counts explicit vacancies, and drops the Contact column.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const STOP_WORDS = new Set([
  'the',
  'of',
  'and',
  'for',
  'at',
  'in',
  'on',
  'to',
  'county',
  'co',
  'public',
  'water',
  'supply',
  'sewer',
  'sanitation',
  'sanitary',
  'utility',
  'special',
  'district',
  'dist',
  'control',
  'improvement',
  'municipal',
  'community',
  'services',
  'service',
  'mud',
  'sud',
  'pwsd',
  'wcid',
  'mwd',
  'pud',
  'csd',
  'board',
  'members',
]);

const STAFF_OR_APPOINTED_RE =
  /\b(?:appointed|general\s+manager|district\s+manager|manager|clerk|district\s+clerk|board\s+clerk|operator|attorney|counsel|bookkeeper|accountant|auditor|engineer|superintendent|office\s+manager|billing|administrator|staff|employee|recording\s+secretary|secretary\s+to\s+the\s+board)\b/iu;

const ELECTED_ROLE_RE =
  /\b(?:president|vice[- ]?president|v-?p\b|chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|director|trustee|commissioner|board\s+member|member|treasurer|secretary\/?treasurer|secretary\s*(?:&|and)\s*treasurer|sub-?district\s*(?:#|no\.?\s*)?\d+|division\s*(?:#|no\.?\s*)?\d+|ward\s*(?:#|no\.?\s*)?\d+|zone\s*(?:#|no\.?\s*)?\d+)\b/iu;

const VACANT_RE =
  /\b(?:vacan(?:t|cy)|open\s+(?:seat|position)|unfilled|tbd|to\s+be\s+(?:appointed|filled|determined))\b/iu;

const NON_NAME_RE =
  /\b(?:board|district|county|water|sewer|public|meeting|election|notice|contact|phone|email|position|name|vacant|term|minutes|agenda|subscribe|weather|information\s+soon)\b/iu;

const STATE_ZIP_RE = /\b([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/gu;

export type RuralWaterImpactMember = {
  readonly name: string;
  readonly position: string;
  readonly seat: string | null;
  readonly termEnd: string | null;
  readonly quote: string;
};

export type RuralWaterImpactParseResult =
  | {
      readonly kind: 'ok';
      readonly members: readonly RuralWaterImpactMember[];
      readonly vacancies: number;
      readonly skippedStaff: number;
      readonly footerState: string;
      readonly footerZip: string;
    }
  | { readonly kind: 'not_found' | 'suspicious' | 'wrong_state' | 'wrong_body' | 'empty' };

function tokensOf(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .split(/\s+/u)
    .filter((tok) => tok.length >= 2);
}

function scrubContact(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, ' ')
      .replace(
        /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu,
        ' ',
      ),
  );
}

function isStaffOrAppointed(role: string, lineText = ''): boolean {
  if (/\bappointed\b/iu.test(role) || /\bappointed\b/iu.test(lineText)) return true;
  if (!STAFF_OR_APPOINTED_RE.test(role)) return false;
  return !/\b(?:director|president|vice[- ]?president|trustee|commissioner|treasurer|board\s+member)\b/iu.test(
    role,
  );
}

function isExpiredTerm(termEnd: string | null, readOn: string): boolean {
  return isTermEndBeyondReaderFloor(termEnd, readOn);
}

/**
 * Parses a Rural Water Impact / MunicipalImpact `/board-members` page for `site`.
 * Strictly rejects 404 pages, footer state mismatches, and body-title mismatches.
 */
export function parseRuralWaterImpactHtml(
  html: string,
  site: RuralWaterImpactSite,
  readOn: string,
): RuralWaterImpactParseResult {
  if (!IsoDateSchema.safeParse(readOn).success) return { kind: 'empty' };
  if (isSuspiciousPage(html)) return { kind: 'suspicious' };

  const $ = load(html);
  const titleText = words($('title').first().text());
  if (/^404\b/iu.test(titleText) || /\b404\s*\|/u.test(titleText)) {
    return { kind: 'not_found' };
  }

  // Footer town, state, and ZIP must match our unit's state.
  const fullBodyText = words($('body').text());
  const footerText = words($('footer').text()) || fullBodyText;
  let footerState: string | null = null;
  let footerZip: string | null = null;
  for (const match of footerText.matchAll(STATE_ZIP_RE)) {
    if (match[1] !== undefined && match[2] !== undefined) {
      footerState = match[1].toUpperCase();
      footerZip = match[2];
      break;
    }
  }
  if (footerState === null) {
    for (const match of fullBodyText.matchAll(STATE_ZIP_RE)) {
      if (match[1] !== undefined && match[2] !== undefined) {
        footerState = match[1].toUpperCase();
        footerZip = match[2];
        break;
      }
    }
  }
  if (footerState === null || footerZip === null || footerState !== site.state.toUpperCase()) {
    return { kind: 'wrong_state' };
  }

  // Title (`Board Members | <body name>`) or main heading must match our target unit's identifying tokens.
  const titlePart = titleText.includes('|')
    ? words(titleText.split('|').slice(-1)[0] ?? '')
    : titleText;
  const headingText = words($('h1, h2').first().text());
  const identityTokens = new Set(tokensOf(`${titlePart} ${headingText} ${footerText}`));
  const stems = tokensOf(site.body).filter((tok) => !STOP_WORDS.has(tok) && !/^\d+$/u.test(tok));
  if (
    stems.length > 0 &&
    stems.filter((s) => identityTokens.has(s)).length < Math.ceil(stems.length * 0.6)
  ) {
    return { kind: 'wrong_body' };
  }

  $('nav, footer, aside, script, style, noscript, template').remove();

  const rawEntries: {
    readonly name: string;
    readonly position: string;
    readonly termRaw: string | null;
  }[] = [];
  let vacancies = 0;
  let skippedStaff = 0;

  // Layout A: Standard Rural Water Impact table (`Position | Name | Contact`).
  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr').toArray();
    if (rows.length < 2) continue;
    const headers = $(rows[0])
      .find('th, td')
      .map((_, c) => words($(c).text()).toLowerCase())
      .get();
    const posCol = headers.findIndex((h) =>
      /\b(?:position|title|office|role|seat|sub-?district|division|ward|zone)\b/u.test(h),
    );
    const seatCol = headers.findIndex(
      (h, idx) =>
        idx !== posCol && /\b(?:seat|sub-?district|division|ward|zone|district)\b/u.test(h),
    );
    const nameCol = headers.findIndex((h) => /\b(?:name|director|member|trustee)\b/u.test(h));
    const termCol = headers.findIndex((h) => /\b(?:term|expires?|expiration|dates?)\b/u.test(h));
    if (nameCol === -1) continue;

    for (const tr of rows.slice(1)) {
      const cells = $(tr)
        .find('td, th')
        .map((_, c) => words($(c).text()))
        .get();
      // Strictly read ONLY Position, Seat/Subdistrict, Name, and Term columns — never touch Contact.
      const cellName = scrubContact(cells[nameCol] ?? '');
      const cellPosRaw = posCol !== -1 ? scrubContact(cells[posCol] ?? '') : 'Director';
      const cellSeatRaw = seatCol !== -1 ? scrubContact(cells[seatCol] ?? '') : '';
      const cellPos =
        cellSeatRaw !== '' && !cellPosRaw.toLowerCase().includes(cellSeatRaw.toLowerCase())
          ? words(`${cellPosRaw} ${cellSeatRaw}`)
          : cellPosRaw;
      const cellTerm = termCol !== -1 ? scrubContact(cells[termCol] ?? '') : null;
      if (cellName === '') continue;
      if (VACANT_RE.test(cellName)) {
        vacancies += 1;
        continue;
      }
      if (isStaffOrAppointed(cellPos, cellName)) {
        skippedStaff += 1;
        continue;
      }
      rawEntries.push({
        name: cellName,
        position: cellPos || 'Director',
        termRaw: cellTerm && cellTerm !== '' ? cellTerm : null,
      });
    }
  }

  // Layout B: Inline lines ("Jordan Avery, President, 2024 to 2028" or "Jordan Avery - Director").
  // Boilerplate "We will be listing this information soon" is skipped without discarding the page.
  if (rawEntries.length === 0 && vacancies === 0) {
    const lines = $('p, li, div')
      .filter((_, el) => $(el).children('p, li, table, div').length === 0)
      .map((_, el) => scrubContact($(el).text()))
      .get()
      .filter(
        (line) =>
          line.length >= 5 &&
          line.length <= 220 &&
          !/we\s+will\s+be\s+listing\s+this\s+information\s+soon/iu.test(line),
      );
    for (const line of lines) {
      if (VACANT_RE.test(line)) {
        vacancies += 1;
        continue;
      }
      if (isStaffOrAppointed(line, line)) {
        skippedStaff += 1;
        continue;
      }
      const split = /^([^,–—\-:|]{4,60}?)\s*(?:,\s*|[-–—:|]\s*)(.+)$/u.exec(line);
      if (!split?.[1] || !split[2]) continue;
      const left = words(split[1]);
      const right = words(split[2]);
      if (ELECTED_ROLE_RE.test(right) && !isStaffOrAppointed(right, line)) {
        rawEntries.push({ name: left, position: right, termRaw: right });
      } else if (ELECTED_ROLE_RE.test(left) && !isStaffOrAppointed(left, line)) {
        rawEntries.push({ name: right, position: left, termRaw: right });
      }
    }
  }

  const seen = new Set<string>();
  const members: RuralWaterImpactMember[] = [];
  for (const item of rawEntries) {
    if (looksPersonal(item.name) || looksPersonal(item.position)) continue;
    if (NON_NAME_RE.test(item.name)) continue;
    const cleanName = item.name.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
    const parsed = holderName(cleanName);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(cleanName, parsed)) {
      continue;
    }
    const key = nameKey(parsed.first, parsed.last);
    if (!key || seen.has(key)) continue;

    const termEnd =
      item.termRaw !== null
        ? (termFromText(item.termRaw)?.end ??
          termFromText(`Term expires ${item.termRaw}`)?.end ??
          null)
        : null;
    if (isExpiredTerm(termEnd, readOn)) continue;

    const cleanPosition =
      item.position
        .replace(/,?\s*(?:20\d{2}\s*(?:to|-|–|—)\s*20\d{2}|term.*|expires?.*)$/iu, '')
        .trim() || 'Director';
    const seat = extractSubdistrictSeat(cleanPosition);
    const quote = words(
      `${site.body} | ${parsed.full} | ${cleanPosition}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
    );
    if (looksPersonal(quote)) continue;

    seen.add(key);
    members.push({
      name: parsed.full,
      position: cleanPosition,
      seat,
      termEnd,
      quote,
    });
  }

  if (members.length === 0 && vacancies === 0) return { kind: 'empty' };
  return {
    kind: 'ok',
    members,
    vacancies,
    skippedStaff,
    footerState,
    footerZip,
  };
}

/** Reads verified Rural Water Impact / MunicipalImpact special-district board pages for `state`. */
export async function readRuralWaterImpactBoards(
  ctx: RunContext,
  state: string,
  sites: readonly RuralWaterImpactSite[] = RURAL_WATER_IMPACT_SITES,
): Promise<DirectoryRead> {
  const directory = RURAL_WATER_IMPACT_SOURCE.key;
  const targets = sites.filter((s) => s.state === state);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const site of targets) {
    const page = await fetchBody(ctx, site.url, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: site.state,
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(site.url);
      else failed.push(site.url);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseRuralWaterImpactHtml(html, site, ctx.today);
    if (parsed.kind !== 'ok') {
      unread.push(`${site.unitKey} | ${parsed.kind}`);
      continue;
    }
    for (const member of parsed.members) {
      const holder = holderName(member.name);
      if (holder === null) continue;
      rows.push(
        directoryRow({
          directory,
          unit: {
            state: site.state,
            name: site.body,
            kind: 'special_district',
            county: site.county,
          },
          officeTitle: 'Director',
          seat: member.seat,
          role: member.position,
          holder,
          termEnd: member.termEnd,
          selection: 'elected',
          sourceUrl: page.finalUrl,
          quote: member.quote,
          readOn: ctx.today,
        }),
      );
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
