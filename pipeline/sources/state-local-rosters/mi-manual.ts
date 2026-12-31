// The Manual reports a November 2024 election. Its winners are historical evidence
// only. Keep them outside DirectoryRead so they cannot be placed as incumbents.
import { createHash } from 'node:crypto';
import { looksPersonal, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { fetchBody, hasUnsafeComma, holderName, words } from './types.ts';
import type { FetchFailure, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const MI_MANUAL = {
  key: 'mi-manual-county-winners-2024',
  state: 'MI',
  name: 'Michigan Manual 2025–2026, County Officers Elected in November 2024',
  publisher: 'Michigan Legislative Service Bureau',
  url: 'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0598-P0614.pdf',
  terms: {
    decision: 'allow',
    url: 'https://www.legislature.mi.gov/Home/AutomatedDataCollectionPolicy',
    sentence: 'Automated requests are limited to a maximum of one (1) request per second.',
    readOn: '2026-12-17',
  },
} as const;

const EDITION = 'f9b8fc9641eedcd972b13ebf0a2ba70f594e00e83957ec22f5bd2dc72b7be83a';
const HEADING = 'COUNTY OFFICERS ELECTED IN NOVEMBER 2024';
const SOURCE = 'Election results as reported by the counties.';

// A single winner printed for a road commission need not mean a single seat.
// Preserve distinct titles even if another office performs similar duties.
const roles = new Set([
  'Clerk',
  'County Executive',
  'Drain Commissioner',
  'Mine Inspector',
  'Prosecuting Attorney',
  'Public Works Commissioner',
  'Register of Deeds',
  'Sheriff',
  'Surveyor',
  'Treasurer',
  'Water Resources Commissioner',
]);

export type MichiganCountyWinner = {
  readonly state: 'MI';
  readonly county: string;
  readonly officeTitle: string;
  readonly electionMonth: '2024-11';
  readonly winner: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
  readonly possibleCombinedOffice: boolean;
};

type MichiganElectionRead =
  | { readonly kind: 'ok'; readonly winners: readonly MichiganCountyWinner[] }
  | { readonly kind: 'format' }
  | FetchFailure;

type CountyOffice = {
  readonly state: string;
  readonly county: string;
  readonly title: string;
  readonly slug: string;
  readonly seats: number;
  readonly placeholder: boolean;
};

/** An existing office for election review. A combined clerk/register needs the ballot title. */
export function michiganWinnerOffice(
  entry: MichiganCountyWinner,
  offices: readonly CountyOffice[],
): string | null {
  // The prosecutor listed for Oceana on p. 610 conflicts with the county's
  // own 2024 returns. Hold this role statewide for county-level verification.
  if (
    entry.officeTitle === 'Prosecuting Attorney' ||
    entry.possibleCombinedOffice ||
    !roles.has(entry.officeTitle)
  )
    return null;
  const title =
    entry.officeTitle === 'County Executive'
      ? entry.county + ' Executive'
      : entry.county + ' ' + entry.officeTitle;
  const matches = offices.filter(
    (o) => o.state === 'MI' && o.county === entry.county && o.title === title,
  );
  const only = matches[0];
  return matches.length === 1 && only?.seats === 1 && !only.placeholder ? only.slug : null;
}

function winnerName(raw: string): string | null {
  if (
    /\b(?:vacant|vacancy|appointed|acting|interim|office|department|courthouse|district|commission|county|city|hall|street|box|annex|building|and)\b/iu.test(
      raw,
    ) ||
    /[,](?! (?:Jr\.|Sr\.|II|III|IV)$)|[()*@;:]/u.test(raw)
  )
    return null;
  const name = holderName(raw);
  return name?.full === raw ? raw : null;
}

export function readMichiganElectionPages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
): MichiganElectionRead {
  const invalid = { kind: 'format' } as const;
  if (
    pages.length !== 17 ||
    !pages[0]?.some((t) => t.str === HEADING) ||
    !pages[16]?.some((t) => t.str === SOURCE) ||
    readOn < '2025-01-01'
  )
    return invalid;
  const winners: MichiganCountyWinner[] = [];
  const seen = new Set<string>();
  for (const [index, page] of pages.entries()) {
    // The first role sits one or two points above its county's baseline.
    const headings = page
      .filter((t) => t.x === 61 && t.y < 597 && t.y > 50)
      .sort((a, b) => b.y - a.y);
    const lines = new Map<number, PdfItem[]>();
    for (const item of page) {
      if (item.x < 176 || item.y <= 50 || item.y >= 597) continue;
      const line = lines.get(item.y) ?? [];
      line.push(item);
      lines.set(item.y, line);
    }
    const entries = new Map<string, Map<string, string>>();
    for (const { str } of headings) {
      if (!/^[A-Z][A-Za-z. ]+$/u.test(str) || seen.has(str) || looksPersonal(str)) return invalid;
      seen.add(str);
      entries.set(str, new Map());
    }
    for (const [y, line] of lines) {
      line.sort((a, b) => a.x - b.x);
      const first = line[0];
      if (first?.x !== 176) continue;
      const role = first.str.replace(/ –$/u, '');
      if (!roles.has(role)) continue;
      const heading = headings.findLast((h) => y <= h.y + 2);
      const county = heading && entries.get(heading.str);
      const raw = words(
        line
          .slice(1)
          .map((t) => t.str)
          .join(' '),
      ).replace(/ ,/gu, ',');
      const winner = winnerName(raw);
      if (!county || county.has(role) || !winner || first.str !== role + ' –') return invalid;
      county.set(role, winner);
    }
    for (const [name, officers] of entries) {
      if (!officers.size) return invalid;
      for (const [officeTitle, winner] of officers) {
        const quote = officeTitle + ' – ' + winner;
        if (looksPersonal(quote)) return invalid;
        winners.push({
          state: 'MI',
          county: name + ' County',
          officeTitle,
          winner,
          electionMonth: '2024-11',
          readOn,
          quote,
          sourceUrl: MI_MANUAL.url + '#page=' + String(index + 1),
          possibleCombinedOffice:
            (officeTitle === 'Clerk' || officeTitle === 'Register of Deeds') &&
            officers.get('Clerk') === officers.get('Register of Deeds'),
        });
      }
    }
  }
  if (
    seen.size !== 83 ||
    winners[0]?.county !== 'Alcona County' ||
    winners.at(-1)?.county !== 'Wexford County'
  )
    return invalid;
  return { kind: 'ok', winners };
}

export async function readMichiganManual(ctx: RunContext): Promise<MichiganElectionRead> {
  const body = await fetchBody(ctx, MI_MANUAL.url, {
    class: 'adapter',
    state: 'MI',
    maxBytes: 4_000_000,
  });
  if (body.kind !== 'ok') return body;
  if (
    body.finalUrl !== MI_MANUAL.url ||
    createHash('sha256').update(body.bytes).digest('hex') !== EDITION
  )
    return { kind: 'format' };
  const read = readMichiganElectionPages(await pdfItems(body.bytes), ctx.today);
  // The pinned edition has 520 individual entries across the eleven eligible roles.
  return read.kind === 'ok' && read.winners.length === 520 ? read : { kind: 'format' };
}

// --- Michigan Statewide Elected Education Boards (Michigan Manual + Live University Pages) ------

export const MI_STATEWIDE_BOARD_KEYS = [
  'state-board-of-education',
  'university-of-michigan-regents',
  'michigan-state-university-trustees',
  'wayne-state-university-governors',
] as const;

export type MichiganStatewideBoardKey = (typeof MI_STATEWIDE_BOARD_KEYS)[number];

const MI_STATEWIDE_BOARD_SET: ReadonlySet<string> = new Set(MI_STATEWIDE_BOARD_KEYS);

/** True when `templateKey` is one of Michigan's four statewide elected education boards. */
export function isMichiganStatewideBoardKey(
  templateKey: string,
): templateKey is MichiganStatewideBoardKey {
  return MI_STATEWIDE_BOARD_SET.has(templateKey);
}

export const MI_MANUAL_SBOE = {
  key: 'mi-manual-state-board-of-education',
  state: 'MI',
  name: 'Michigan Manual 2025–2026, State Board of Education',
  publisher: 'Michigan Legislative Service Bureau',
  url: 'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0387-p0388.pdf',
  terms: MI_MANUAL.terms,
} as const;

export const MI_MANUAL_UNIVERSITIES = {
  key: 'mi-manual-statewide-university-boards',
  state: 'MI',
  name: 'Michigan Manual 2025–2026, Institutions of Higher Education',
  publisher: 'Michigan Legislative Service Bureau',
  url: 'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-p0540-p0582.pdf',
  terms: MI_MANUAL.terms,
} as const;

export const MI_MSU_TRUSTEES_URL = 'https://trustees.msu.edu/about/meet-the-trustees';
export const MI_WSU_GOVERNORS_URL = 'https://bog.wayne.edu/members';

export type MichiganStatewideBoardMember = {
  readonly state: 'MI';
  readonly templateKey: MichiganStatewideBoardKey;
  readonly boardName: string;
  readonly holder: HolderName;
  readonly role: string | null;
  readonly party: 'democratic' | 'republican' | null;
  /** Printed term expiration date (`YYYY-MM-DD`, e.g. `2027-01-01` or `2026-12-31`). */
  readonly termEnd: string;
  /** Statutory term end date under MCL 168.289 (`YYYY-01-01`, e.g. Dec 31 2026 -> 2027-01-01). */
  readonly statutoryTermEnd: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type MichiganStatewideBoardsRead =
  | { readonly kind: 'ok'; readonly members: readonly MichiganStatewideBoardMember[] }
  | { readonly kind: 'format' }
  | FetchFailure;

const IsoDateSchema = z.iso.date();

const BOARD_ROLES = new Set([
  'President',
  'Co-Vice President',
  'Vice President',
  'Treasurer',
  'Secretary',
  'NASBE Delegate',
  'Chair',
  'Vice Chair',
]);

const GENERATIONAL_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/u;

const MANUAL_MONTHS: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

/** Reconstructs PDF text lines grouped by rounded y coordinate, respecting tight kerning gaps. */
function reconstructPdfLines(page: readonly PdfItem[]): { y: number; text: string }[] {
  const buckets = new Map<number, PdfItem[]>();
  for (const item of page) {
    const y = Math.round(item.y);
    const list = buckets.get(y) ?? [];
    list.push(item);
    buckets.set(y, list);
  }
  const out: { y: number; text: string }[] = [];
  for (const [y, items] of [...buckets.entries()].sort((a, b) => b[0] - a[0])) {
    items.sort((a, b) => a.x - b.x);
    let line = '';
    let prevEnd: number | null = null;
    for (const item of items) {
      const fragment = item.str;
      if (fragment === '') continue;
      if (line === '') {
        line = fragment;
      } else {
        const gap = prevEnd === null ? 99 : item.x - prevEnd;
        const tightPunct =
          /^[,.;:)-]/u.test(fragment) ||
          /[-(\s]$/u.test(line) ||
          (gap <= 1.2 && !/\s$/u.test(line));
        line += tightPunct ? fragment : ` ${fragment}`;
      }
      prevEnd = item.x + item.width;
    }
    const cleaned = words(line).replace(/\s+([,.;:)])/gu, '$1');
    if (cleaned !== '') out.push({ y, text: cleaned });
  }
  return out;
}

/** Parses `Jan. 1, 2031`, `Dec. 31, 2026`, or `January 1, 2035` into `{ termEnd, statutoryTermEnd }`. */
function parseManualTermEnd(raw: string): { termEnd: string; statutoryTermEnd: string } | null {
  const cleaned = words(raw)
    .replace(/\bJ\s+an\b/giu, 'Jan')
    .replace(/\bD\s+ec\b/giu, 'Dec')
    .replace(/\s+\./gu, '.');
  const m = /\b([A-Za-z]{3,9})\.?\s*(\d{1,2}),\s*(20\d{2})\b/u.exec(cleaned);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MANUAL_MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const dayNum = Number(m[2]);
  const yearNum = Number(m[3]);
  const termEnd = `${String(yearNum)}-${month}-${String(dayNum).padStart(2, '0')}`;
  if (!IsoDateSchema.safeParse(termEnd).success) return null;
  // MCL 168.289 fixes all four statewide education board terms to end at 12 noon on January 1.
  // Wayne State prints December 31 of the preceding year for the exact same handover boundary.
  const statutoryTermEnd =
    month === '12' && dayNum === 31 ? `${String(yearNum + 1)}-01-01` : termEnd;
  return { termEnd, statutoryTermEnd };
}

function parseBoardMemberLine(
  line: string,
  boardName: string,
  templateKey: MichiganStatewideBoardKey,
  sourceUrl: string,
  readOn: string,
): MichiganStatewideBoardMember | null {
  // Member rows carry dot leaders separating the name/hometown from the printed expiration date.
  const dotMatch = /^(?<left>.+?)(?:\s*\.\s*){3,}(?<right>.+)$/u.exec(line);
  if (!dotMatch?.groups?.['left'] || !dotMatch.groups['right']) return null;
  const left = words(dotMatch.groups['left']);
  const right = words(dotMatch.groups['right']);
  const parsedDate = parseManualTermEnd(right);
  if (parsedDate === null) return null;

  // Extract optional parenthetical role such as `(Chair)` or `(Vice Chair)` from the hometown side.
  let role: string | null = null;
  const parenRole = /\(([^)]+)\)\s*$/u.exec(left);
  const leftNoParen =
    parenRole?.[1] !== undefined && BOARD_ROLES.has(words(parenRole[1]))
      ? ((role = words(parenRole[1])), words(left.slice(0, parenRole.index)))
      : left;

  const segments = leftNoParen
    .split(',')
    .map((s) => words(s))
    .filter((s) => s !== '');
  if (segments.length < 2) return null;

  let rawName = segments[0] ?? '';
  let nextIdx = 1;
  if (segments[1] !== undefined && GENERATIONAL_SUFFIX_RE.test(segments[1])) {
    rawName = `${rawName}, ${segments[1]}`;
    nextIdx = 2;
  }

  // Optional board officer role sits between name and hometown on the State Board of Education.
  const maybeRole = segments[nextIdx];
  if (role === null && maybeRole !== undefined && BOARD_ROLES.has(maybeRole)) {
    role = maybeRole;
  }
  // Remaining segment is the member's hometown (e.g. Saginaw, Detroit) — drop it completely.
  const holder = holderName(rawName);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(rawName, holder)
  ) {
    return null;
  }

  const roleText = role !== null ? ` (${role})` : '';
  const quote = `${boardName} — ${holder.full}${roleText}, term expires ${parsedDate.termEnd}`;
  if (looksPersonal(quote) || looksPersonal(holder.full)) return null;

  return {
    state: 'MI',
    templateKey,
    boardName,
    holder,
    role,
    party: null,
    termEnd: parsedDate.termEnd,
    statutoryTermEnd: parsedDate.statutoryTermEnd,
    sourceUrl,
    quote,
    readOn,
  };
}

/**
 * Parses the Michigan Manual State Board of Education PDF (`2025-MM-P0387-p0388.pdf`).
 * Extracts all 8 elected members with their term expiration dates, drops hometowns,
 * and stops before the ex-officio Governor and Superintendent lines.
 */
export function parseMichiganManualSboePages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
  sourceUrl: string = MI_MANUAL_SBOE.url,
): MichiganStatewideBoardsRead {
  if (!IsoDateSchema.safeParse(readOn).success || pages.length === 0) {
    return { kind: 'format' };
  }
  for (const [index, page] of pages.entries()) {
    const lines = reconstructPdfLines(page);
    const headingIdx = lines.findIndex((l) => /^STATE BOARD OF EDUCATION$/iu.test(l.text));
    if (headingIdx < 0) continue;

    const members: MichiganStatewideBoardMember[] = [];
    const seen = new Set<string>();
    const pageUrl = `${sourceUrl}#page=${String(index + 1)}`;
    for (let i = headingIdx + 1; i < lines.length; i += 1) {
      const text = lines[i]?.text ?? '';
      if (/^ex officio$/iu.test(text) || /\bsuperintendent of public instruction\b/iu.test(text)) {
        break;
      }
      const member = parseBoardMemberLine(
        text,
        'State Board of Education',
        'state-board-of-education',
        pageUrl,
        readOn,
      );
      if (member === null) continue;
      const key = member.holder.full.toLowerCase();
      if (seen.has(key)) return { kind: 'format' };
      seen.add(key);
      members.push(member);
    }
    if (members.length === 8) {
      return { kind: 'ok', members };
    }
    return { kind: 'format' };
  }
  return { kind: 'format' };
}

type ElectedUniversitySpec = {
  readonly domainRe: RegExp;
  readonly headingRe: RegExp;
  readonly templateKey: MichiganStatewideBoardKey;
  readonly boardName: string;
};

// Strictly the three constitutionally elected university governing boards (Mich. Const. art. VIII, § 5).
// The other ten public universities in the same PDF chapter have governor-appointed boards and are excluded.
const ELECTED_UNIVERSITIES: readonly ElectedUniversitySpec[] = [
  {
    domainRe: /\bwww\.umich\.edu\b/iu,
    headingRe: /^BOARD\s+OF\s+REGENTS$/iu,
    templateKey: 'university-of-michigan-regents',
    boardName: 'University of Michigan Board of Regents',
  },
  {
    domainRe: /\bwww\.msu\.edu\b/iu,
    headingRe: /^BOARD\s+OF\s+TRUSTEES$/iu,
    templateKey: 'michigan-state-university-trustees',
    boardName: 'Michigan State University Board of Trustees',
  },
  {
    domainRe: /\bwww\.wayne\.edu\b/iu,
    headingRe: /^BOARD\s+OF\s+GOVERNORS$/iu,
    templateKey: 'wayne-state-university-governors',
    boardName: 'Wayne State University Board of Governors',
  },
];

/**
 * Parses the Michigan Manual Higher Education PDF (`2025-MM-p0540-p0582.pdf`) for the three
 * elected university governing boards (UM, MSU, WSU — 8 members each, 24 total), excluding all
 * governor-appointed university boards, ex-officio presidents, and member hometowns.
 */
export function parseMichiganManualUniversityPages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
  sourceUrl: string = MI_MANUAL_UNIVERSITIES.url,
): MichiganStatewideBoardsRead {
  if (!IsoDateSchema.safeParse(readOn).success || pages.length === 0) {
    return { kind: 'format' };
  }
  const foundByBoard = new Map<MichiganStatewideBoardKey, MichiganStatewideBoardMember[]>();

  for (const [index, page] of pages.entries()) {
    const lines = reconstructPdfLines(page);
    const fullText = lines.map((l) => l.text).join('\n');
    const spec = ELECTED_UNIVERSITIES.find((u) => u.domainRe.test(fullText));
    if (spec === undefined) continue;

    const headingIdx = lines.findIndex((l) => spec.headingRe.test(l.text));
    if (headingIdx < 0) continue;

    const members: MichiganStatewideBoardMember[] = [];
    const seen = new Set<string>();
    const pageUrl = `${sourceUrl}#page=${String(index + 1)}`;
    for (let i = headingIdx + 1; i < lines.length; i += 1) {
      const text = lines[i]?.text ?? '';
      if (
        /\b(?:ex officio|interim president|,\s*president)\b/iu.test(text) &&
        !/\.\s*\.\s*\./u.test(text)
      ) {
        break;
      }
      const member = parseBoardMemberLine(text, spec.boardName, spec.templateKey, pageUrl, readOn);
      if (member === null) continue;
      const key = member.holder.full.toLowerCase();
      if (seen.has(key)) return { kind: 'format' };
      seen.add(key);
      members.push(member);
    }
    if (members.length !== 8 || foundByBoard.has(spec.templateKey)) {
      return { kind: 'format' };
    }
    foundByBoard.set(spec.templateKey, members);
  }

  if (foundByBoard.size !== ELECTED_UNIVERSITIES.length) {
    return { kind: 'format' };
  }
  const all: MichiganStatewideBoardMember[] = [];
  for (const spec of ELECTED_UNIVERSITIES) {
    const rows = foundByBoard.get(spec.templateKey);
    if (!rows || rows.length !== 8) return { kind: 'format' };
    all.push(...rows);
  }
  return { kind: 'ok', members: all };
}

/**
 * Parses the live Michigan State University Board of Trustees roster page
 * (`https://trustees.msu.edu/about/meet-the-trustees`) into its 8 members and term ends.
 */
export function parseMsuTrusteesHtml(
  html: string,
  readOn: string,
  sourceUrl: string = MI_MSU_TRUSTEES_URL,
): MichiganStatewideBoardsRead {
  if (!IsoDateSchema.safeParse(readOn).success) return { kind: 'format' };
  const $ = load(html);
  const members: MichiganStatewideBoardMember[] = [];
  const seen = new Set<string>();

  $('p').each((_, el) => {
    const termText = words($(el).text());
    if (!/\bTerm ends\b/iu.test(termText)) return;
    const parsedDate = parseManualTermEnd(termText);
    if (parsedDate === null) return;

    const roleMatch = /^(Chair|Vice Chair)\s*\|/iu.exec(termText);
    const role = roleMatch?.[1] ? words(roleMatch[1]) : null;

    // Walk up to the enclosing trustee card containing the heading/name alongside the term line.
    // Prefer an explicit heading element (`h2, h3, h4, a`) before falling back to inline text
    // preceding the term line so separate party/role `<p>` tags are never mistaken for the name.
    let rawName = '';
    let node = $(el);
    let cardNode = $(el);
    for (let depth = 0; depth < 5; depth += 1) {
      node = node.parent();
      const heading = words(node.find('h2, h3, h4, a').first().text());
      if (heading !== '' && !/\b(?:Term ends|Read Bio|Meet the Trustees)\b/iu.test(heading)) {
        rawName = heading;
        cardNode = node;
        break;
      }
    }
    if (rawName === '') {
      node = $(el);
      for (let depth = 0; depth < 5; depth += 1) {
        node = node.parent();
        const combined = words(node.text());
        const idx = combined.indexOf(termText);
        if (idx > 2) {
          const before = words(combined.slice(0, idx));
          if (
            before !== '' &&
            before.length <= 80 &&
            !/\bBoard of Trustees\b/iu.test(before) &&
            !/^(?:Democrat(?:ic)?|Republican|Independent)$/iu.test(before)
          ) {
            rawName = before;
            cardNode = node;
            break;
          }
        }
      }
    }

    const cardText = words(
      cardNode
        .find('*')
        .toArray()
        .map((child) =>
          words(
            $(child)
              .contents()
              .filter((_, c) => c.nodeType === 3)
              .text(),
          ),
        )
        .filter((s) => s !== '')
        .join(' ') || cardNode.text(),
    );
    let party: 'democratic' | 'republican' | null = null;
    const hasDem = /\bDemocrat(?:ic)?\b|\(\s*D\s*\)/iu.test(cardText);
    const hasRep = /\bRepublican\b|\(\s*R\s*\)/iu.test(cardText);
    if (hasDem && !hasRep) party = 'democratic';
    else if (hasRep && !hasDem) party = 'republican';

    const cleanRawName = words(rawName.replace(/\s*\(\s*[DR]\s*\)\s*$/iu, ''));
    const holder = holderName(cleanRawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanRawName, holder)
    ) {
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const roleText = role !== null ? ` (${role})` : '';
    const quote = `Michigan State University Board of Trustees — ${holder.full}${roleText}, term ends ${parsedDate.termEnd}`;
    if (looksPersonal(quote) || looksPersonal(holder.full)) return;

    members.push({
      state: 'MI',
      templateKey: 'michigan-state-university-trustees',
      boardName: 'Michigan State University Board of Trustees',
      holder,
      role,
      party,
      termEnd: parsedDate.termEnd,
      statutoryTermEnd: parsedDate.statutoryTermEnd,
      sourceUrl,
      quote,
      readOn,
    });
  });

  return members.length === 8 ? { kind: 'ok', members } : { kind: 'format' };
}

/**
 * Extracts the official member profile links from Wayne State University's Board of Governors
 * index page (`https://bog.wayne.edu/members`), including non-standard paths such as `/atkinson`.
 */
export function parseWsuGovernorsIndexHtml(
  html: string,
  baseUrl: string = MI_WSU_GOVERNORS_URL,
): readonly string[] {
  const $ = load(html);
  const urls: string[] = [];
  const seen = new Set<string>();
  const origin = new URL(baseUrl).origin;

  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') ?? '').trim();
    if (href === '' || href.startsWith('#') || href.startsWith('mailto:')) return;
    const isMemberCard =
      $(el).attr('aria-labelledby')?.startsWith('promo-') === true ||
      /^\/members\/[a-z0-9-]+$/iu.test(href);
    if (!isMemberCard) return;
    if (
      /\.pdf$/iu.test(href) ||
      /^\/(?:members|committee-membership|meetings|bylaws)\/?$/iu.test(href)
    ) {
      return;
    }
    const resolved = new URL(href, origin).toString();
    if (new URL(resolved).origin !== origin || seen.has(resolved)) return;
    seen.add(resolved);
    urls.push(resolved);
  });

  return urls;
}

/**
 * Parses an individual Wayne State University Board of Governors member page, extracting only
 * name, optional chair/vice chair role, party, and term end date while stripping emails and bios.
 */
export function parseWsuGovernorDetailHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
): MichiganStatewideBoardMember | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const $ = load(html.replace(/<br\s*\/?>/giu, ' '));
  const rawName = words($('h1').first().text());
  const holder = holderName(rawName);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(rawName, holder)
  ) {
    return null;
  }

  let termEndParsed: { termEnd: string; statutoryTermEnd: string } | null = null;
  let party: 'democratic' | 'republican' | null = null;
  let role: string | null = null;

  for (const el of $('p').toArray()) {
    const text = words($(el).text());
    if (role === null && /^(?:Chair|Vice Chair)$/iu.test(text)) {
      role = text;
    }
    if (termEndParsed === null && /Term of Office:/iu.test(text)) {
      const rangeMatch =
        /Term of Office:\s*[A-Za-z]+\.?\s+\d{1,2},\s*\d{4}\s*[-–—]\s*([A-Za-z]+\.?\s+\d{1,2},\s*20\d{2})/iu.exec(
          text,
        );
      if (rangeMatch?.[1]) {
        termEndParsed = parseManualTermEnd(rangeMatch[1]);
      }
      if (/\bDemocrat(?:ic)?\b/iu.test(text)) party = 'democratic';
      else if (/\bRepublican\b/iu.test(text)) party = 'republican';
    }
  }

  if (termEndParsed === null) return null;
  const roleText = role !== null ? ` (${role})` : '';
  const quote = `Wayne State University Board of Governors — ${holder.full}${roleText}, term ends ${termEndParsed.termEnd}`;
  if (looksPersonal(quote) || looksPersonal(holder.full)) return null;

  return {
    state: 'MI',
    templateKey: 'wayne-state-university-governors',
    boardName: 'Wayne State University Board of Governors',
    holder,
    role,
    party,
    termEnd: termEndParsed.termEnd,
    statutoryTermEnd: termEndParsed.statutoryTermEnd,
    sourceUrl,
    quote,
    readOn,
  };
}

function normalizedBoardPersonKey(name: string): string {
  const parsed = parseName(name.replace(/-/gu, ' '), 'first_last');
  const first = (parsed.first ?? '').charAt(0).toLowerCase();
  const last = (parsed.last ?? '').toLowerCase().replace(/[^a-z]+/gu, '');
  return `${first}:${last}`;
}

/**
 * Cross-checks Michigan Manual MSU trustee rows against the live MSU trustees page:
 * - Refines sitting-term dates where the live page fixes a printed manual typo (e.g. Jan. 1, 2031).
 * - Never seats a newly elected 2035 member before January 1, 2027.
 * - For a re-elected incumbent already showing a 2035 term end before `2027-01-01`, keeps the
 *   active `2027-01-01` term end until `2027-01-01` and advances to `2035-01-01` on/after it.
 */
export function mergeMichiganManualWithMsuLive(
  manualMembers: readonly MichiganStatewideBoardMember[],
  msuLiveMembers: readonly MichiganStatewideBoardMember[],
  today: string,
): readonly MichiganStatewideBoardMember[] {
  const liveByPerson = new Map<string, MichiganStatewideBoardMember>();
  for (const live of msuLiveMembers) {
    if (live.templateKey !== 'michigan-state-university-trustees') continue;
    liveByPerson.set(normalizedBoardPersonKey(live.holder.full), live);
  }
  if (liveByPerson.size === 0) return manualMembers;

  return manualMembers.map((member) => {
    if (member.templateKey !== 'michigan-state-university-trustees') return member;
    const live = liveByPerson.get(normalizedBoardPersonKey(member.holder.full));
    if (live === undefined) return member;

    // Live MSU page posted 2035 terms in late December 2026 before the Jan 1, 2027 handover.
    const isNextCycleRenewal =
      member.statutoryTermEnd === '2027-01-01' && live.statutoryTermEnd === '2035-01-01';
    if (isNextCycleRenewal && today < '2027-01-01') {
      return member;
    }

    return {
      ...member,
      role: live.role ?? member.role,
      termEnd: live.termEnd,
      statutoryTermEnd: live.statutoryTermEnd,
      sourceUrl: live.sourceUrl,
      quote: live.quote,
    };
  });
}

/**
 * Reads all 32 elected members across Michigan's four statewide education boards from the
 * Michigan Manual 2025–2026 PDFs, optionally cross-checked against MSU's live trustees page.
 */
export async function readMichiganStatewideBoards(
  ctx: RunContext,
): Promise<MichiganStatewideBoardsRead> {
  const sboeBody = await fetchBody(ctx, MI_MANUAL_SBOE.url, {
    class: 'adapter',
    state: 'MI',
    maxBytes: 4_000_000,
  });
  if (sboeBody.kind !== 'ok') return sboeBody;
  const sboe = parseMichiganManualSboePages(await pdfItems(sboeBody.bytes), ctx.today);
  if (sboe.kind !== 'ok') return sboe;

  const univBody = await fetchBody(ctx, MI_MANUAL_UNIVERSITIES.url, {
    class: 'adapter',
    state: 'MI',
    maxBytes: 12_000_000,
  });
  if (univBody.kind !== 'ok') return univBody;
  const univ = parseMichiganManualUniversityPages(await pdfItems(univBody.bytes), ctx.today);
  if (univ.kind !== 'ok') return univ;

  let combined: readonly MichiganStatewideBoardMember[] = [...sboe.members, ...univ.members];
  if (combined.length !== 32) return { kind: 'format' };

  // Optional live MSU cross-check; if unavailable, keep the verified Manual roster intact.
  const msuBody = await fetchBody(ctx, MI_MSU_TRUSTEES_URL, {
    class: 'adapter',
    state: 'MI',
    maxBytes: 2_000_000,
  });
  if (msuBody.kind === 'ok') {
    const msuLive = parseMsuTrusteesHtml(Buffer.from(msuBody.bytes).toString('utf8'), ctx.today);
    if (msuLive.kind === 'ok') {
      combined = mergeMichiganManualWithMsuLive(combined, msuLive.members, ctx.today);
    }
  }

  return { kind: 'ok', members: combined };
}
