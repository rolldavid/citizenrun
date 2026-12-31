// South Dakota county commissioner minutes township bond reader for Tripp County
// (`trippcounty.us/trippcountyminutes.html`, 43 organized townships -> 86 Clerk & Treasurer seats)
// and compatible county bond-approval minutes (such as McCook County cross-checks).
//
// Each spring between April 1 and June 10 following South Dakota's first-Tuesday-in-March annual
// township meetings, the Tripp County Commission approves the official bonds of all 43 township
// clerks and 43 township treasurers:
//   `Treasurer $20,000.00 Bonds: Name, Township; Next Name, Next Township`
//   `Clerk Bonds: Name, Township; ...`
//
// Streams PDFs transiently in memory, handles officers lawfully holding both Clerk and Treasurer
// posts in the same township (9 dual holders in Tripp County), excludes Tripp County's four
// unorganized townships (Wright, Gassman, Pahapesto, Progressive), and retains zero PII.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import { extractPdfLinesFromBytes } from './county-local-directories.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['sd-tripp-township-bond-minutes'] as const;

export const SD_TRIPP_MINUTES_INDEX_URL = 'https://trippcounty.us/trippcountyminutes.html';

export const SD_TRIPP_TOWNSHIP_BOND_MINUTES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'Tripp County Commission Minutes (Township Clerk and Treasurer Bonds)',
  publisher: 'Tripp County Auditor',
  url: SD_TRIPP_MINUTES_INDEX_URL,
  hosts: ['trippcounty.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Discovers Tripp County Commission minutes PDFs from the annual April 1 to June 10 bond-approval window containing Twp and Bonds, extracting all 86 Clerk and Treasurer rows across the 43 organized townships while preserving dual Clerk/Treasurer holders and excluding unorganized townships.',
};

const MAX_HTML_BYTES = 1_500_000;
const MAX_PDF_BYTES = 10_000_000;
const IsoDateSchema = z.iso.date();

// Tripp County minutes explicitly classify these four areas as unorganized townships (never emit).
const TRIPP_UNORGANIZED_TOWNSHIPS: ReadonlySet<string> = new Set([
  'wright',
  'gassman',
  'pahapesto',
  'progressive',
]);

const MONTH_MAP: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

export type MinutesLinkCandidate = {
  readonly url: string;
  readonly minutesDate: string;
};

/** Returns true when an ISO date falls in the annual South Dakota township bond window (Apr 1 - Jun 10). */
export function isInBondMinutesWindow(isoDate: string): boolean {
  if (!IsoDateSchema.safeParse(isoDate).success) return false;
  const md = isoDate.slice(5);
  return md >= '04-01' && md <= '06-10';
}

/** Extracts an ISO date from a minutes link href or label (e.g. `4-28-26`, `04-28-2026`, `April 28, 2026`). */
export function parseMinutesDateFromText(raw: string): string | null {
  const mdyNum = /(?:^|[^\d])(\d{1,2})[-_/.](\d{1,2})[-_/.](\d{2,4})(?:[^\d]|$)/u.exec(raw);
  if (mdyNum?.[1] !== undefined && mdyNum[2] !== undefined && mdyNum[3] !== undefined) {
    const month = Number(mdyNum[1]);
    const day = Number(mdyNum[2]);
    const yearRaw = Number(mdyNum[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31 && year >= 2024 && year <= 2035) {
      const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
  }

  const mdyWord =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (mdyWord?.[1] !== undefined && mdyWord[2] !== undefined && mdyWord[3] !== undefined) {
    const month = MONTH_MAP[mdyWord[1].slice(0, 3).toLowerCase()];
    const day = Number(mdyWord[2]);
    const year = Number(mdyWord[3]);
    if (month !== undefined && day >= 1 && day <= 31) {
      const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (IsoDateSchema.safeParse(iso).success) return iso;
    }
  }
  return null;
}

/**
 * Discovers minutes PDF links within the April 1 – June 10 annual bond-approval window, ordered
 * newest-first so the most recent post-March-meeting year is scanned first.
 */
export function discoverBondMinutesLinks(
  html: string,
  baseUrl: string,
  minYear?: number,
): readonly MinutesLinkCandidate[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: MinutesLinkCandidate[] = [];

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (href === '' || !/\.pdf(?:\?|$)/iu.test(href)) return;
    const date = parseMinutesDateFromText(`${href} ${text}`);
    if (date === null || !isInBondMinutesWindow(date)) return;
    if (minYear !== undefined && Number(date.slice(0, 4)) < minYear) return;
    try {
      const resolved = new URL(href, baseUrl).href;
      if (!resolved.startsWith('https://') || seen.has(resolved)) return;
      seen.add(resolved);
      out.push({ url: resolved, minutesDate: date });
    } catch {
      // ignore invalid href
    }
  });

  out.sort((a, b) => (b.minutesDate < a.minutesDate ? -1 : b.minutesDate > a.minutesDate ? 1 : 0));
  return out;
}

function cleanSdTownshipName(raw: string): string {
  return words(raw)
    .replace(/\s+(?:township|twp\.?)$/iu, '')
    .replace(/^[\s.,;:-]+|[\s.,;:-]+$/gu, '')
    .trim();
}

/** Returns true when minutes text mentions both township (`Twp`/`Township`) and `Bonds`/`Bond`. */
export function minutesMentionTownshipBonds(text: string): boolean {
  return /\b(?:twp\.?|townships?)\b/iu.test(text) && /\bbonds?\b/iu.test(text);
}

/**
 * Parses township Clerk and Treasurer bond approvals from South Dakota county commission minutes
 * text (Tripp County format `Treasurer $20,000.00 Bonds: Name, Township; ...` and `Clerk Bonds: ...`,
 * as well as McCook County format `CLERK: Name, Township; ...` / `TREASURER: Name, Township; ...`).
 *
 * Preserves people holding both Clerk and Treasurer in the same township as two distinct office rows.
 */
export function parseSdTownshipBondMinutes(
  lines: readonly string[],
  source: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly minutesDate: string;
    readonly county?: string;
    readonly directory?: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const directory = source.directory ?? SD_TRIPP_TOWNSHIP_BOND_MINUTES.key;
  const county = source.county ?? 'Tripp County';
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return { rows: [], unread: [] };
  }

  const fullText = words(lines.join(' '));
  if (!minutesMentionTownshipBonds(fullText)) {
    return { rows: [], unread: [] };
  }

  // Locate bond section headers in order (`Treasurer [$amount] Bonds:`, `Clerk [$amount] Bonds:`,
  // or `TREASURER:` / `CLERK:` inside a township bonds motion).
  const headerRe =
    /\b(?:township\s+)?(treasurer|clerk)(?:\s+\$[\d,]+(?:\.\d{2})?)?(?:\s+bonds?)?\s*:/giu;
  const matches = [...fullText.matchAll(headerRe)];
  if (matches.length === 0) {
    return { rows: [], unread: [] };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (let idx = 0; idx < matches.length; idx++) {
    const m = matches[idx];
    if (m === undefined || m[1] === undefined) continue;
    const roleRaw = m[1].toLowerCase();
    const officeTitle = roleRaw === 'treasurer' ? 'Treasurer' : 'Clerk';
    const bodyStart = m.index + m[0].length;
    const nextStart = matches[idx + 1]?.index ?? fullText.length;
    let segment = fullText.slice(bodyStart, nextStart);

    // Trim trailing motion boilerplate (e.g. "Motion carried", "All voting aye", "Unorganized ...").
    const stopIdx = segment.search(
      /\b(?:motion\s+(?:by|carried|seconded|to\s+approve)|all\s+voting\s+aye|aye\s+all|unorganized\s+townships?|adjourn|commissioners?\s+met|moved\s+by|seconded\s+by)\b/iu,
    );
    if (stopIdx >= 0) {
      segment = segment.slice(0, stopIdx);
    }

    // Entries are separated by semicolons (or periods after `Twp.` when a line omits semicolons).
    const parts = segment
      .split(/\s*;\s*/u)
      .map((p) => words(p.replace(/\.$/u, '')))
      .filter((p) => p !== '');

    for (const part of parts) {
      // Expected form: `First Last, Township Name` or `First Last, Jr., Township Name`.
      const lastComma = part.lastIndexOf(',');
      if (lastComma <= 0) {
        if (part.length > 3) unread.push(`${officeTitle}: ${part}`);
        continue;
      }
      const rawHolder = words(part.slice(0, lastComma));
      const rawTown = cleanSdTownshipName(part.slice(lastComma + 1));
      if (rawHolder === '' || rawTown === '') continue;

      if (
        county.toLowerCase().startsWith('tripp') &&
        TRIPP_UNORGANIZED_TOWNSHIPS.has(rawTown.toLowerCase())
      ) {
        continue;
      }

      const holder = holderName(rawHolder);
      if (holder === null) {
        unread.push(`${officeTitle} (${rawTown}): ${rawHolder}`);
        continue;
      }

      // Dedup strictly on (township, officeTitle, holder) so a person holding BOTH Clerk and
      // Treasurer in the same township keeps BOTH rows.
      const dedupKey = `${rawTown.toLowerCase()}|${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);

      const unit: DirectoryUnit = {
        state: 'SD',
        name: rawTown,
        kind: 'township',
        county,
      };

      const row = directoryRow({
        directory,
        sourceUrl: source.sourceUrl,
        readOn: source.readOn,
        asOf: source.minutesDate,
        unit,
        officeTitle,
        bodyName: null,
        holder,
        selection: 'elected',
        quote: words(`${rawTown} Township ${officeTitle} Bond — ${holder.full}`),
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  return { rows, unread };
}

/** Fetches Tripp County's minutes index, finds April 1 – June 10 bond minutes, and parses Clerk/Treasurer rows. */
export async function readSdTrippTownshipBondMinutes(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SD_TRIPP_TOWNSHIP_BOND_MINUTES.key;
  const indexRes = await streamTransient(ctx, SD_TRIPP_MINUTES_INDEX_URL, 'SD', MAX_HTML_BYTES);
  if (indexRes.kind !== 'ok') {
    return readFailure(directory, indexRes);
  }

  const indexHtml = indexRes.bytes.toString('utf8');
  const currentYear = Number(ctx.today.slice(0, 4));
  const minYear = currentYear - 1;
  const candidates = discoverBondMinutesLinks(indexHtml, indexRes.finalUrl, minYear);
  if (candidates.length === 0) {
    return { kind: 'format', directory, url: SD_TRIPP_MINUTES_INDEX_URL };
  }

  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const candidate of candidates) {
    // Do not seat pre-March-2027 bonds on or after the March 2, 2027 annual township meeting.
    if (ctx.today >= '2027-03-02' && candidate.minutesDate < '2027-03-02') {
      continue;
    }

    const pdfRes = await streamTransient(ctx, candidate.url, 'SD', MAX_PDF_BYTES);
    if (pdfRes.kind !== 'ok') {
      if (pdfRes.kind === 'refused') refused.push(candidate.url);
      else failed.push(candidate.url);
      continue;
    }
    documents += 1;

    let lines: string[];
    try {
      lines = await extractPdfLinesFromBytes(pdfRes.bytes, false, false);
    } catch {
      failed.push(candidate.url);
      continue;
    }

    const parsed = parseSdTownshipBondMinutes(lines, {
      sourceUrl: pdfRes.finalUrl,
      readOn: ctx.today,
      minutesDate: candidate.minutesDate,
    });
    if (parsed.rows.length > 0) {
      const clean = cleanRows(parsed.rows);
      const safeUnread = withoutContact(parsed.unread);
      return {
        kind: 'ok',
        directory,
        rows: clean.rows,
        counts: countsOf(clean.rows, documents, clean.droppedContact, safeUnread.length),
        refused,
        failed,
        unreadLines: safeUnread,
      };
    }
  }

  return { kind: 'format', directory, url: SD_TRIPP_MINUTES_INDEX_URL };
}
