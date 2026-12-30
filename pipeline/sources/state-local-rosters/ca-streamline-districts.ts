// California Streamline special-district board reader for candidate vendor sites
// (`<host>.specialdistrict.org/board-members`).
//
// Verification rules:
// 1. Name-bearing hosts (`how: 'name'`): fetch `/board-members` and accept only when the page
//    title / heading matches the candidate unit's identifying tokens and passes California checks.
// 2. Acronym / letter-only hosts (`how: 'letters'`): fetch the home page `/` first; verify the
//    home page title and footer (district name tokens + California state/ZIP or county) to pick
//    one unambiguous unit before reading `/board-members`.
// 3. Parse BOTH Streamline card layouts (`streamlineSpecialDistrictCards`) AND cardless
//    table/list/paragraph layouts (excluding manager/staff/clerk/operator/attorney/bookkeeper).
// 4. Hold/skip expired terms (any printed term ending prior to `readOn`, including December 2026)
//    until the district posts its new board, and never store phone, email, or street addresses.
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { z } from 'zod';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { streamlineSpecialDistrictCards } from '../../crawlers/streamline.ts';
import { termFromText } from '../../crawlers/parsers/bodies/terms.ts';
import type { RunContext } from '../../lib/runner.ts';
import { CA_STREAMLINE_CANDIDATES } from './ca-streamline-districts-data.ts';
import type { CaStreamlineCandidate } from './ca-streamline-districts-data.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-streamline-districts'] as const;

export const CA_STREAMLINE_HOST_SUFFIX = '.specialdistrict.org';

export const CA_STREAMLINE_DISTRICTS: DirectorySource = {
  key: 'ca-streamline-districts',
  state: 'CA',
  name: 'California Special District Streamline Board Pages',
  publisher: 'California special districts (Streamline)',
  url: 'https://www.specialdistrict.org/',
  hosts: ['specialdistrict.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'termEnd', 'selection'],
  notes:
    'Public board-of-directors pages hosted by California special districts on Streamline. Verifies name-bearing hosts by title and letter-only hosts by home-page title and footer, reads both card and cardless list layouts, excludes staff/managers, holds expired terms, and drops all contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const STOP_TOKENS = new Set([
  'the',
  'of',
  'and',
  'for',
  'at',
  'in',
  'on',
  'to',
  'a',
  'an',
  'district',
  'dist',
  'county',
  'co',
  'community',
  'cmty',
  'services',
  'service',
  'serv',
  'water',
  'fire',
  'protection',
  'protec',
  'sanitary',
  'sanitation',
  'public',
  'utility',
  'utilities',
  'irrigation',
  'recreation',
  'park',
  'parks',
  'resource',
  'conservation',
  'veterans',
  'memorial',
  'healthcare',
  'health',
  'care',
  'hospital',
  'cemetery',
  'csd',
  'cwd',
  'fpd',
  'pud',
  'rcd',
  'rpd',
  'vmd',
  'california',
  'ca',
]);

const STAFF_ROLE_RE =
  /\b(?:general\s+manager|district\s+manager|manager|clerk\s+of\s+the\s+board|district\s+clerk|board\s+clerk|board\s+secretary|recording\s+secretary|office\s+manager|administrator|superintendent|operator|attorney|legal\s+counsel|counsel|engineer|bookkeeper|accountant|auditor|chief|fire\s+chief|assistant\s+chief|battalion\s+chief|finance\s+officer|billing|staff|employee|consultant|coordinator|inspector|receptionist|executive\s+director|managing\s+director)\b/iu;

const BOARD_ROLE_RE =
  /\b(?:president|vice[- ]?president|chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|director|board\s+member|trustee|commissioner|treasurer|secretary\/?treasurer|secretary\s*(?:&|and)\s*treasurer|member|division\s+\d+|seat\s+\d+|ward\s+\d+|zone\s+\d+)\b/iu;

const VACANT_RE =
  /\b(?:vacan(?:t|cy)|open\s+(?:seat|position)|unfilled|tbd|to\s+be\s+(?:appointed|filled|determined))\b/iu;

const NON_NAME_RE =
  /\b(?:board|district|county|water|sewer|fire|public|meeting|election|notice|contact|phone|email|address|position|title|term|expires?|office|director|president|treasurer|secretary|trustee|commissioner|member|vacant|division|seat|zone|minutes|agenda|california)\b/iu;

const STATE_ZIP_RE = /\b([A-Z]{2})\s+(\d{5})(?:-\d{4})?\b/gu;
const OTHER_CHROME = 'nav,aside,footer,[role=navigation],[aria-hidden=true],[hidden],template';

function tokenize(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, ' ')
    .split(/\s+/u)
    .filter((tok) => tok.length >= 2);
}

/** Extracts distinctive name tokens for a California special district unit. */
export function caDistrictStemTokens(unitName: string): readonly string[] {
  return tokenize(unitName).filter((tok) => !STOP_TOKENS.has(tok) && !/^\d+$/u.test(tok));
}

function pageStatesInText(rawText: string): ReadonlySet<string> {
  const states = new Set<string>();
  for (const match of rawText.matchAll(STATE_ZIP_RE)) {
    const code = match[1];
    if (code !== undefined) states.add(code.toUpperCase());
  }
  return states;
}

/**
 * Verifies whether a Streamline home or `/board-members` page belongs to `candidate`.
 * - Rejects suspicious/parked pages and pages whose footer state/ZIP places them outside CA.
 * - Requires all distinctive stem tokens of the candidate unit to appear in `<title>`/`<h1>`
 *   (or title + footer for acronym/letter-only hosts).
 */
export function matchesCaStreamlineCandidate(
  html: string,
  candidate: CaStreamlineCandidate,
): boolean {
  if (isSuspiciousPage(html)) return false;
  const $ = load(html);
  const titleText = words($('title').first().text());
  const h1Text = words($('h1').first().text());
  const footerText = words($('footer').text());
  const bodyStates = pageStatesInText(words($('body').text()));
  if (bodyStates.size > 0 && !bodyStates.has('CA')) {
    return false;
  }

  const stems = caDistrictStemTokens(candidate.unit);
  if (stems.length === 0) return false;

  const identityHaystack =
    candidate.how === 'letters'
      ? `${titleText} ${h1Text} ${footerText}`.toLowerCase()
      : `${titleText} ${h1Text}`.toLowerCase();
  const haystackTokens = new Set(tokenize(identityHaystack));
  const matched = stems.filter((s) => haystackTokens.has(s)).length;
  if (matched < stems.length) return false;

  // For letter-only hosts shared across multiple California candidates, also require California
  // or the candidate's county to appear in the title/footer/body when available.
  if (candidate.how === 'letters') {
    const fullLower = `${titleText} ${h1Text} ${footerText}`.toLowerCase();
    const countyStem = candidate.county.replace(/\s+County$/iu, '').toLowerCase();
    const hasCaProof =
      bodyStates.has('CA') ||
      /\bcalifornia\b/iu.test(fullLower) ||
      (countyStem !== '' && fullLower.includes(countyStem));
    if (!hasCaProof) return false;
  }

  return true;
}

/**
 * Resolves a single matching California candidate for an acronym (`how: 'letters'`) Streamline host
 * using its home-page title and footer. Returns `null` when zero or multiple units match.
 */
export function resolveCaStreamlineLetterHost(
  homeHtml: string,
  candidates: readonly CaStreamlineCandidate[],
): CaStreamlineCandidate | null {
  const uniqueByUnit = new Map<string, CaStreamlineCandidate>();
  for (const c of candidates) {
    if (!uniqueByUnit.has(c.unitKey)) uniqueByUnit.set(c.unitKey, c);
  }
  const matched = [...uniqueByUnit.values()].filter((c) =>
    matchesCaStreamlineCandidate(homeHtml, c),
  );
  return matched.length === 1 ? (matched[0] ?? null) : null;
}

export type CaStreamlineParsedMember = {
  readonly name: string;
  readonly role: string;
  readonly termEnd: string | null;
  readonly quote: string;
};

export type CaStreamlineParseResult = {
  readonly members: readonly CaStreamlineParsedMember[];
  readonly vacancies: number;
  readonly heldExpired: number;
  readonly skippedStaff: number;
};

function isTermExpired(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  const clean = termEnd.trim();
  if (/^\d{4}$/u.test(clean)) return Number(clean) < Number(readOn.slice(0, 4));
  if (/^\d{4}-\d{2}$/u.test(clean)) return clean <= readOn.slice(0, 7);
  if (/^\d{4}-\d{2}-\d{2}$/u.test(clean)) return clean < readOn.slice(0, 10);
  return false;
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

function isStaffOnlyRole(role: string): boolean {
  if (!STAFF_ROLE_RE.test(role)) return false;
  return !/\b(?:director|president|vice[- ]?president|trustee|commissioner|treasurer|board\s+member)\b/iu.test(
    role,
  );
}

function parseCardlessListMembers($: CheerioAPI): {
  readonly raw: readonly {
    readonly name: string;
    readonly role: string;
    readonly termRaw: string | null;
  }[];
  readonly vacancies: number;
  readonly skippedStaff: number;
} {
  const raw: { readonly name: string; readonly role: string; readonly termRaw: string | null }[] =
    [];
  let vacancies = 0;
  let skippedStaff = 0;

  const main = $('main').first().length > 0 ? $('main').first() : $('body').first();

  // Layout 1: HTML tables with Name / Position / Term columns (Contact column dropped).
  for (const table of main.find('table').toArray()) {
    const t = $(table);
    if (t.closest(OTHER_CHROME).length > 0) continue;
    const rows = t.find('tr').toArray();
    if (rows.length < 2) continue;
    const headerCells = $(rows[0])
      .find('th, td')
      .map((_, c) => words($(c).text()).toLowerCase())
      .get();
    const nameCol = headerCells.findIndex((h) => /\b(?:name|director|member|trustee)\b/u.test(h));
    const roleCol = headerCells.findIndex((h) =>
      /\b(?:position|title|role|office|seat|division)\b/u.test(h),
    );
    const termCol = headerCells.findIndex((h) => /\b(?:term|expires?|expiration)\b/u.test(h));
    if (nameCol === -1) continue;

    for (const tr of rows.slice(1)) {
      const cells = $(tr)
        .find('td, th')
        .map((_, c) => scrubContact($(c).text()))
        .get();
      const cellName = cells[nameCol] ?? '';
      const cellRole = roleCol !== -1 ? (cells[roleCol] ?? '') : 'Director';
      const cellTerm = termCol !== -1 ? (cells[termCol] ?? '') : null;
      if (cellName === '') continue;
      if (VACANT_RE.test(cellName)) {
        vacancies += 1;
        continue;
      }
      if (isStaffOnlyRole(cellRole) || isStaffOnlyRole(cellName)) {
        skippedStaff += 1;
        continue;
      }
      raw.push({
        name: cellName,
        role: cellRole || 'Director',
        termRaw: cellTerm && cellTerm !== '' ? cellTerm : null,
      });
    }
  }

  if (raw.length > 0 || vacancies > 0) {
    return { raw, vacancies, skippedStaff };
  }

  // Layout 2: Cardless bullet lists or paragraphs ("Jordan Avery - President (Term expires Dec 2028)").
  const lines = main
    .find('li, p')
    .filter((_, el) => $(el).closest(OTHER_CHROME).length === 0)
    .map((_, el) => scrubContact($(el).text()))
    .get()
    .filter((line) => line.length >= 5 && line.length <= 220);

  for (const line of lines) {
    if (VACANT_RE.test(line)) {
      vacancies += 1;
      continue;
    }
    if (isStaffOnlyRole(line)) {
      skippedStaff += 1;
      continue;
    }
    const split =
      /^([^,–—\-:|(]{4,60}?)\s*(?:[-–—:|]|,\s*(?=(?:president|vice|chair|secretary|treasurer|director|trustee|commissioner|member|division|seat|ward|zone)))\s*(.+)$/iu.exec(
        line,
      );
    if (!split?.[1] || !split[2]) continue;
    const left = words(split[1]);
    const right = words(split[2]);
    if (BOARD_ROLE_RE.test(right) && !isStaffOnlyRole(right)) {
      raw.push({ name: left, role: right, termRaw: right });
    } else if (BOARD_ROLE_RE.test(left) && !isStaffOnlyRole(left)) {
      raw.push({ name: right, role: left, termRaw: right });
    }
  }

  return { raw, vacancies, skippedStaff };
}

/**
 * Parses a verified California Streamline `/board-members` page (both card and cardless list/table
 * layouts), dropping staff, holding expired terms (including Dec 2026), and enforcing zero PII.
 */
export function parseCaStreamlineBoardHtml(
  html: string,
  candidate: CaStreamlineCandidate,
  readOn: string,
): CaStreamlineParseResult | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  if (isSuspiciousPage(html)) return null;
  const $ = load(html);

  const candidatesRaw: {
    readonly name: string;
    readonly role: string;
    readonly termRaw: string | null;
  }[] = [];
  let vacancies = 0;
  let skippedStaff = 0;

  const cards = streamlineSpecialDistrictCards($);
  if (cards !== null && cards.cards.length > 0) {
    for (const card of cards.cards) {
      if (VACANT_RE.test(card.name)) {
        vacancies += 1;
        continue;
      }
      if (isStaffOnlyRole(card.position) || isStaffOnlyRole(card.name)) {
        skippedStaff += 1;
        continue;
      }
      candidatesRaw.push({
        name: scrubContact(card.name),
        role: scrubContact(card.position),
        termRaw: card.term !== null ? scrubContact(card.term) : null,
      });
    }
  } else {
    const fallback = parseCardlessListMembers($);
    candidatesRaw.push(...fallback.raw);
    vacancies += fallback.vacancies;
    skippedStaff += fallback.skippedStaff;
  }

  const seen = new Set<string>();
  const members: CaStreamlineParsedMember[] = [];
  let heldExpired = 0;

  for (const item of candidatesRaw) {
    if (looksPersonal(item.name) || looksPersonal(item.role)) continue;
    if (NON_NAME_RE.test(item.name)) continue;
    const cleanedName = item.name.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
    const parsed = holderName(cleanedName);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(cleanedName, parsed)) {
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
    if (isTermExpired(termEnd, readOn)) {
      heldExpired += 1;
      continue;
    }

    const cleanRole = item.role.replace(/\s*\([^)]*\)\s*$/u, '').trim() || 'Director';
    const quote = words(
      `${candidate.unit} | ${parsed.full} | ${cleanRole}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
    );
    if (looksPersonal(quote)) continue;

    seen.add(key);
    members.push({
      name: parsed.full,
      role: cleanRole,
      termEnd,
      quote,
    });
  }

  return { members, vacancies, heldExpired, skippedStaff };
}

/** Converts parsed Streamline board members into `DirectoryRow` records for `candidate`. */
export function caStreamlineDirectoryRows(
  candidate: CaStreamlineCandidate,
  parsed: CaStreamlineParseResult,
  sourceUrl: string,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  for (const member of parsed.members) {
    const holder = holderName(member.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: CA_STREAMLINE_DISTRICTS.key,
        unit: {
          state: 'CA',
          name: candidate.unit,
          kind: 'special_district',
          county: candidate.county,
        },
        officeTitle: 'Director',
        role: member.role,
        holder,
        termEnd: member.termEnd,
        selection: candidate.selection === 'elected' ? 'elected' : null,
        sourceUrl,
        quote: member.quote,
        readOn,
      }),
    );
  }
  return rows;
}

/** Canonical California Streamline special-district board title helper. */
export function caStreamlineDistrictTitle(unitName: string, role: string): string | null {
  if (role !== 'Director') return null;
  if (unitName.trim().length < 3) return null;
  return `${unitName} Board of Directors`;
}

/**
 * Reads California Streamline special-district board pages from the 324-entry candidate registry.
 * Name-bearing hosts query `/board-members` directly; letter-only hosts resolve identity on `/` first.
 */
export async function readCaStreamlineDistricts(
  ctx: RunContext,
  candidates: readonly CaStreamlineCandidate[] = CA_STREAMLINE_CANDIDATES,
): Promise<DirectoryRead> {
  const directory = CA_STREAMLINE_DISTRICTS.key;
  const byHost = new Map<string, CaStreamlineCandidate[]>();
  for (const candidate of candidates) {
    const list = byHost.get(candidate.host) ?? [];
    list.push(candidate);
    byHost.set(candidate.host, list);
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const [host, hostCandidates] of byHost) {
    const origin = `https://${host}${CA_STREAMLINE_HOST_SUFFIX}`;
    const mode = hostCandidates[0]?.how ?? 'letters';
    let target: CaStreamlineCandidate | null = null;

    if (mode === 'letters') {
      const home = await fetchBody(ctx, `${origin}/`, {
        class: 'crawl',
        maxBytes: MAX_BYTES,
        state: 'CA',
      });
      if (home.kind !== 'ok') {
        if (home.kind === 'deferred') return readFailure(directory, home);
        if (home.kind === 'refused') refused.push(`${origin}/`);
        else failed.push(`${origin}/`);
        continue;
      }
      docs += 1;
      const homeHtml = new TextDecoder('utf-8').decode(home.bytes);
      target = resolveCaStreamlineLetterHost(homeHtml, hostCandidates);
      if (target === null) {
        unread.push(`${host} | unresolved_letter_host`);
        continue;
      }
    } else {
      const uniqueUnits = new Map(hostCandidates.map((c) => [c.unitKey, c]));
      if (uniqueUnits.size !== 1) {
        unread.push(`${host} | ambiguous_name_host`);
        continue;
      }
      target = [...uniqueUnits.values()][0] ?? null;
    }

    if (target === null) continue;
    const boardUrl = `${origin}/board-members`;
    const page = await fetchBody(ctx, boardUrl, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: 'CA',
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(boardUrl);
      else failed.push(boardUrl);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    if (mode === 'name' && !matchesCaStreamlineCandidate(html, target)) {
      unread.push(`${host} | title_mismatch:${target.unit}`);
      continue;
    }
    const parsed = parseCaStreamlineBoardHtml(html, target, ctx.today);
    if (parsed === null || parsed.members.length === 0) {
      unread.push(`${host} | no_current_members:${target.unit}`);
      continue;
    }
    rows.push(...caStreamlineDirectoryRows(target, parsed, page.finalUrl, ctx.today));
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
