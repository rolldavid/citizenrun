// Gila County, Arizona School Superintendent governing board roster reader
// (`https://www.gilacountyaz.gov/government/school_superintendent/special_elections_-_globe_usd.php`).
//
// Reads active school district, career/technical (CVIT), and Gila Community College board
// members with their printed term-end year (`Dec. 2028`, `Dec 2030`, etc.).
//
// Strict privacy guard:
// The Gila school office page prints personal phone numbers, email addresses, and street/mailing
// addresses alongside board member entries. Every contact field is stripped immediately in memory
// before row construction, retaining ONLY name, district, and term-end year.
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
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { containsPii, scrubPiiText } from './unopposed-winners.ts';

export const SOURCE_IDS = ['az-gila-school-boards'] as const;

export const AZ_GILA_SCHOOL_BOARDS_URL =
  'https://www.gilacountyaz.gov/government/school_superintendent/special_elections_-_globe_usd.php';

/** Terms ending on or before 2026-12-31 must never load as current. */
export const AZ_GILA_MIN_TERM_END = '2027-01-01';

export const AZ_GILA_SCHOOL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'AZ',
  name: 'Gila County School Superintendent — Governing Board Members',
  publisher: 'Gila County School Superintendent',
  url: AZ_GILA_SCHOOL_BOARDS_URL,
  hosts: ['www.gilacountyaz.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads Gila County school, CVIT technical, and Gila Community College board members and term-end years from the County School Superintendent page. Strips all private phones, emails, and addresses at parse time, retaining only name, district, and term-end year.',
};

const MAX_HTML_BYTES = 2_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/az-gila-school-boards/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const HONORIFIC_RE = /^(?:(?:The\s+)?Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const ROLE_TAIL_RE =
  /(?:,\s*|\s+[-–—]\s+|\s+)(?:Board\s+)?(?:President|Vice[\s-]*President|Clerk|Member|Secretary|Treasurer|Trustee|Chairman|Chair(?:person)?)\b.*$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|tbd|none|pending|superintendent|district\s+office|gila\s+county)\b/iu;

const DISTRICT_HEADING_RE =
  /\b(?:Unified|Elementary|Union\s+High|School\s+District|USD|ESD|Institute\s+of\s+Technology|CVIT|Community\s+College|Gila\s+County\s+Provisional)\b/iu;

const TERM_END_YEAR_RE =
  /\b(?:Dec(?:ember)?\.?\s*(?:31,?\s*)?|12\/31\/|term\s+ends?\s*(?:in\s*)?|expires?\s*(?:in\s*)?)?(20[2-3]\d)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isActiveTermEnd(termEnd: string, readOn: string): boolean {
  return termEnd >= AZ_GILA_MIN_TERM_END && !isTermEndBeyondReaderFloor(termEnd, readOn);
}

/** Normalizes Gila County school/college/technical district headings into canonical unit names. */
export function normalizeGilaDistrictName(raw: string): string {
  const clean = words(raw)
    .replace(/\s+Governing\s+Board\b.*$/iu, '')
    .replace(/\s*[-–—]\s*Board\s+Members?\s*$/iu, '')
    .replace(/\s*(?:#|No\.?)\s*\d{1,3}\s*$/iu, '')
    .replace(/\bUSD\b/gu, 'Unified School District')
    .replace(/\bESD\b/gu, 'Elementary School District')
    .replace(/:+$/u, '');
  if (/^(?:CVIT|Cobre\s+Valley\s+Institute\s+of\s+Technology)\b/iu.test(clean)) {
    return 'Cobre Valley Institute of Technology District';
  }
  if (/^Gila\s+(?:County\s+Provisional\s+)?Community\s+College\b/iu.test(clean)) {
    return 'Gila Community College District';
  }
  return words(clean);
}

/**
 * Parses the Gila County School Superintendent board roster HTML into active `DirectoryRow`
 * entries. Immediately strips all emails, phone numbers, and street/mailing addresses before
 * extracting name, district, and term-end year.
 */
export function parseAzGilaSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly strippedPiiCount: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  $('script, style, nav, footer, header').remove();
  // Remove mailto / tel links before reading text so private emails & phones never reach parsing.
  let strippedLinks = 0;
  $('a[href^="mailto:"], a[href^="tel:"]').each((_, el) => {
    strippedLinks += 1;
    $(el).remove();
  });

  const blocks: { readonly tag: string; readonly text: string }[] = [];
  $('h1, h2, h3, h4, h5, p, li, tr, strong, b').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .find('td, th')
        .toArray()
        .map((c) => words($(c).text()))
        .filter((c) => c !== '');
      if (cells.length > 0) blocks.push({ tag, text: cells.join(' | ') });
      return;
    }
    if (
      (tag === 'strong' || tag === 'b') &&
      $(el).closest('tr, li, h1, h2, h3, h4, h5').length > 0
    ) {
      return;
    }
    const raw = $(el).html() ?? '';
    const splitLines = raw
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<[^>]+>/gu, ' ')
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '');
    for (const line of splitLines) {
      blocks.push({ tag, text: line });
    }
  });

  if (blocks.length === 0) return null;

  let strippedPiiCount = strippedLinks;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let currentDistrict: string | null = null;
  let pendingName: string | null = null;
  let recognizedDistricts = 0;

  const emitMember = (district: string, rawName: string, termYear: number): void => {
    const termEnd = `${String(termYear)}-12-31`;
    if (!isActiveTermEnd(termEnd, source.readOn)) return;
    const stripped = words(rawName.replace(HONORIFIC_RE, '').replace(ROLE_TAIL_RE, ''));
    if (stripped === '' || BLOCKED_NAME_RE.test(stripped) || containsPii(stripped)) return;
    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${district} | invalid_name`);
      return;
    }
    const dedupKey = `${district.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) return;
    seen.add(dedupKey);
    const isCollege = /Community\s+College/iu.test(district);
    rows.push(
      directoryRow({
        directory: AZ_GILA_SCHOOL_BOARDS.key,
        unit: {
          state: 'AZ',
          name: district,
          kind: 'school_district',
          county: 'Gila',
        },
        officeTitle: 'Governing Board Member',
        bodyName: isCollege ? 'District Governing Board' : 'Governing Board',
        seat: null,
        holder,
        termStart: null,
        termEnd,
        termYears: null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${district} | ${holder.full} | Term ends ${String(termYear)}`,
        readOn: source.readOn,
      }),
    );
  };

  for (const block of blocks) {
    const scrubbed = scrubPiiText(block.text);
    strippedPiiCount += scrubbed.strippedCount;
    const line = words(scrubbed.text);
    if (line === '') continue;

    // Heading or strong district title
    if (
      DISTRICT_HEADING_RE.test(line) &&
      !TERM_END_YEAR_RE.test(line) &&
      !/\|/u.test(line) &&
      line.length <= 100
    ) {
      currentDistrict = normalizeGilaDistrictName(line);
      recognizedDistricts += 1;
      pendingName = null;
      continue;
    }

    if (currentDistrict === null) continue;

    // Table row or single-line entry: `Name | Title | Dec. 2028` or `Name, President - Dec. 2028`
    const yearMatch = TERM_END_YEAR_RE.exec(line);
    if (yearMatch?.[1] !== undefined) {
      const year = Number(yearMatch[1]);
      const beforeYear = words(
        line
          .slice(0, yearMatch.index)
          .replace(/[|,–—-]+$/u, '')
          .split('|')[0] ?? '',
      );
      if (beforeYear !== '' && !/^(?:term|expires?|ends?|dec\.?|december)$/iu.test(beforeYear)) {
        emitMember(currentDistrict, beforeYear, year);
        pendingName = null;
      } else if (pendingName !== null) {
        emitMember(currentDistrict, pendingName, year);
        pendingName = null;
      }
      continue;
    }

    // Standalone name line followed on the next line by `Dec. 2028`
    const candidateClean = words(line.replace(HONORIFIC_RE, '').replace(ROLE_TAIL_RE, ''));
    if (
      candidateClean !== '' &&
      !BLOCKED_NAME_RE.test(candidateClean) &&
      !containsPii(candidateClean) &&
      holderName(candidateClean)?.last !== null
    ) {
      pendingName = candidateClean;
    }
  }

  if (recognizedDistricts === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, strippedPiiCount, unread };
}

function filterActiveSnapshotRows(
  rows: readonly DirectoryRow[],
  today: string,
): readonly DirectoryRow[] {
  return rows.filter((row) => row.termEnd !== null && isActiveTermEnd(row.termEnd, today));
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  const raw =
    explicit !== undefined && explicit.length > 0
      ? explicit
      : await ctx.bucket
          .getJson(SNAPSHOT_KEY, SnapshotSchema)
          .then((saved) => (saved !== null && saved.rows.length > 0 ? saved.rows : null))
          .catch(() => null);
  if (raw === null) return null;
  const active = filterActiveSnapshotRows(raw, ctx.today);
  return active.length > 0 ? active : null;
}

async function saveLastGoodRows(ctx: RunContext, rows: readonly DirectoryRow[]): Promise<void> {
  if (rows.length === 0) return;
  try {
    await ctx.bucket.putJson(
      SNAPSHOT_KEY,
      { version: 1, savedAt: ctx.now.toISOString(), rows: [...rows] },
      SnapshotSchema,
    );
  } catch {
    // Non-fatal: snapshot persistence should never fail an otherwise valid read.
  }
}

/** Fetches and parses active Gila County school, technical, and college board members. */
export async function readAzGilaSchoolBoards(
  ctx: RunContext,
  options: { readonly previousRows?: readonly DirectoryRow[] } = {},
): Promise<DirectoryRead> {
  const directory = AZ_GILA_SCHOOL_BOARDS.key;
  const page = await fetchBody(ctx, AZ_GILA_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AZ',
  });
  if (page.kind !== 'ok') {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) {
      const clean = cleanRows(previous);
      return {
        kind: 'ok',
        directory,
        rows: clean.rows,
        counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
        refused: [],
        failed: [AZ_GILA_SCHOOL_BOARDS_URL],
        unreadLines: [],
      };
    }
    return readFailure(directory, page);
  }

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseAzGilaSchoolBoardsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, options.previousRows);
    if (previous !== null) {
      const clean = cleanRows(previous);
      return {
        kind: 'ok',
        directory,
        rows: clean.rows,
        counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
        refused: [],
        failed: [page.finalUrl],
        unreadLines: [],
      };
    }
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  await saveLastGoodRows(ctx, cleaned.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: withoutContact(parsed.unread),
  };
}
