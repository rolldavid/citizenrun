// Erie County Association of School Boards member-districts directory reader
// (`https://www.ecasb.org/member-districts`): reads sitting public school district Boards of
// Education across Erie County and neighboring member districts.
//
// Each board block opens at a `President:` line and closes at `District Clerk`, `Superintendent`,
// `Programs`, or the next district heading. District headings are found by walking backwards from
// `President:` past the street address or PO Box (ignoring phone lines) so mixed-case headings
// (such as Kenmore-Town of Tonawanda Union Free School District) are never merged into the
// preceding district. BOCES and associate/institute boards are excluded, duplicate names within a
// district are collapsed, contact data is never retained, and a fetch or parse failure preserves
// the last good board snapshot with its original read date.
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
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ny-erie-schools'] as const;

export const NY_ERIE_SCHOOLS_URL = 'https://www.ecasb.org/member-districts';

export const NY_ERIE_SCHOOLS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NY',
  name: 'Erie County Association of School Boards Member Districts Directory',
  publisher: 'Erie County Association of School Boards',
  url: NY_ERIE_SCHOOLS_URL,
  hosts: ['www.ecasb.org', 'ecasb.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-page directory of sitting Boards of Education for Erie County and neighboring member school districts. Uses backward address-anchored heading detection for mixed-case district headings, skips BOCES boards, deduplicates repeated officers, and preserves the last good board snapshot on fetch failure.',
};

const MAX_BYTES = 2_000_000;
const SNAPSHOT_KEY = 'state-local-rosters/ny-erie-schools/last-good.json';
const IsoDateSchema = z.iso.date();

const SnapshotSchema = z.object({
  version: z.literal(1),
  savedAt: z.string(),
  rows: z.array(z.custom<DirectoryRow>((val) => typeof val === 'object' && val !== null)),
});

const PRESIDENT_OPEN_RE = /^President\s*:/u;
const ADDR_RE = /^(?:\d+[ -]|P\.?\s*O\.?\s*Box|Box\s+\d)/iu;
const PHONE_RE = /^[([ ]?\d{3}[)\] ]?[ .-]+\d{3}\b/u;
const END_RE =
  /^(?:District Clerk|Supt|Superintendent|District Supt|Interim|Secretary|Follow us|Associate Member|HOME$|Clerk|©|bottom|Programs\b)/iu;
const SKIP_RE = /^(?:www\.|TBD$|vacan|Board Members?:?$|Trustees?:?$|Board of Education:?$|\S+@)/iu;
const KIND_RE =
  /(?:CENTRAL|UNION FREE|CITY|SCHOOLS|BOCES|INSTITUTE|DISTRICT|Union Free|Central School|School District|Public Schools|City Schools?)\b/u;
const KIND_START_RE =
  /^(?:CENTRAL|UNION FREE|CITY|SCHOOLS|BOCES|INSTITUTE|DISTRICT|Union Free|Central School|School District|Public Schools|City Schools?)\b/u;
const NON_DISTRICT_RE = /\b(?:BOCES|Board of Cooperative|Institute|Associate Member)\b/iu;

const ROLE_PREFIX_RE =
  /^(Vice[ -]Presidents?(?:\(s\))?|President|Trustees?|Board Members?|Members?)\s*:?\s*/iu;

const SMALL_TITLE_WORDS: ReadonlySet<string> = new Set(['of', 'and', 'the', 'in', 'at']);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function htmlToLines(html: string): string[] {
  const prepared = html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr|td|th|h[1-6]|a)>/giu, '\n');
  const $ = load(prepared);
  return $.root()
    .text()
    .split('\n')
    .map((line) => line.replace(/[\s\u00a0\u200b]+/gu, ' ').trim())
    .filter((line) => line.length > 0);
}

/** Normalizes ALL-CAPS school district headings to title case while preserving mixed-case headings. */
export function normalizeNySchoolDistrictName(raw: string): string {
  const clean = words(raw).replace(/^[(\s]+|[)\s:]+$/gu, '');
  if (clean === '') return '';
  const letters = clean.replace(/[^A-Za-z]/gu, '');
  if (letters.length === 0 || letters !== letters.toUpperCase()) {
    return clean;
  }
  return clean
    .split(' ')
    .map((word, idx) =>
      word
        .split('-')
        .map((part, partIdx) => {
          const lower = part.toLowerCase();
          if (idx > 0 && partIdx === 0 && SMALL_TITLE_WORDS.has(lower)) return lower;
          const first = lower.charAt(0);
          return first === '' ? '' : first.toUpperCase() + lower.slice(1);
        })
        .join('-'),
    )
    .join(' ');
}

function roleFromLine(line: string): string | null {
  const match = ROLE_PREFIX_RE.exec(line);
  if (match?.[1] === undefined) return null;
  const label = match[1].toLowerCase();
  if (label.startsWith('vice')) return 'Vice President';
  if (label === 'president') return 'President';
  return null;
}

function extractNamesFromLine(line: string): readonly string[] {
  const body = line.replace(ROLE_PREFIX_RE, '');
  const out: string[] = [];
  for (const part of body.split(/\s+&\s+/u)) {
    const cleaned = words(part.replace(/\([^)]*\)/gu, ''))
      .replace(/^[:,\s]+|[:,\s]+$/gu, '')
      .replace(/^Dr\.?\s+/u, '');
    if (cleaned === '' || cleaned === 'TBD') continue;
    if (/\d|\bvacan/iu.test(cleaned)) continue;
    const tokenCount = cleaned.split(' ').length;
    if (tokenCount < 2 || tokenCount > 6) continue;
    out.push(cleaned);
  }
  return out;
}

export type NySchoolBoardBlock = {
  readonly district: string;
  readonly rawHeading: string;
  readonly members: readonly {
    readonly name: string;
    readonly role: string | null;
  }[];
};

/**
 * Extracts raw school board blocks from the HTML using backward address-anchored heading
 * detection (handling both ALL-CAPS and mixed-case district headings).
 */
export function extractNySchoolBoardBlocks(html: string): readonly NySchoolBoardBlock[] {
  const lines = htmlToLines(html);
  const presidentIndices: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (PRESIDENT_OPEN_RE.test(lines[i] ?? '')) {
      presidentIndices.push(i);
    }
  }
  if (presidentIndices.length === 0) return [];

  const headings: { readonly start: number; readonly raw: string }[] = [];
  for (const p of presidentIndices) {
    let j = p;
    while (j > 0 && !(ADDR_RE.test(lines[j] ?? '') && !PHONE_RE.test(lines[j] ?? ''))) {
      j -= 1;
    }
    while (j > 0 && ADDR_RE.test(lines[j - 1] ?? '') && !PHONE_RE.test(lines[j - 1] ?? '')) {
      j -= 1;
    }
    let k = Math.max(0, j - 1);
    while (k > 0 && !KIND_RE.test(lines.slice(k, j).join(' ')) && j - k < 4) {
      k -= 1;
    }
    const lineK = lines[k] ?? '';
    if (
      k > 0 &&
      lineK.length <= 32 &&
      KIND_START_RE.test(lineK) &&
      !END_RE.test(lines[k - 1] ?? '')
    ) {
      k -= 1;
    }
    if (k > 0 && (lines[k] ?? '').startsWith('(')) {
      k -= 1;
    }
    const raw = words(lines.slice(k, j).join(' ')).replace(/^[(\s]+|[(\s]+$/gu, '');
    headings.push({ start: k, raw });
  }

  const blocks: NySchoolBoardBlock[] = [];
  for (let idx = 0; idx < presidentIndices.length; idx += 1) {
    const start = presidentIndices[idx];
    const heading = headings[idx];
    if (start === undefined || heading === undefined) continue;
    const nextHeading = headings[idx + 1];
    const stop = nextHeading !== undefined ? nextHeading.start : lines.length;
    const rawHeading = heading.raw;
    const district = normalizeNySchoolDistrictName(rawHeading);

    const members: { readonly name: string; readonly role: string | null }[] = [];
    const seen = new Set<string>();
    for (const line of lines.slice(start, stop)) {
      if (END_RE.test(line)) break;
      if (SKIP_RE.test(line)) continue;
      const role = roleFromLine(line);
      for (const name of extractNamesFromLine(line)) {
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        members.push({ name, role });
      }
    }
    blocks.push({ district, rawHeading, members });
  }
  return blocks;
}

/**
 * Parses the Erie County Association of School Boards member-districts page into sitting
 * Board of Education `DirectoryRow` entries. Skips BOCES / associate boards and deduplicates
 * repeated members within each district.
 */
export function parseNyErieSchoolsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const blocks = extractNySchoolBoardBlocks(html);
  if (blocks.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const block of blocks) {
    if (block.district === '' || NON_DISTRICT_RE.test(block.rawHeading)) {
      continue;
    }
    for (const member of block.members) {
      const holder = holderName(member.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(member.name, holder)
      ) {
        unread.push(`${block.district} | ${member.name}`);
        continue;
      }
      rows.push(
        directoryRow({
          directory: NY_ERIE_SCHOOLS.key,
          unit: {
            state: 'NY',
            name: block.district,
            kind: 'school_district',
            county: null,
          },
          officeTitle: 'Board of Education',
          bodyName: 'Board of Education',
          holder,
          role: member.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: words(
            `${block.district} | Board of Education | ${member.role ? `${member.role}: ` : ''}${holder.full}`,
          ),
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

async function loadLastGoodRows(
  ctx: RunContext,
  explicit?: readonly DirectoryRow[],
): Promise<readonly DirectoryRow[] | null> {
  if (explicit !== undefined && explicit.length > 0) return explicit;
  try {
    const saved = await ctx.bucket.getJson(SNAPSHOT_KEY, SnapshotSchema);
    return saved !== null && saved.rows.length > 0 ? saved.rows : null;
  } catch {
    return null;
  }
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

function preservedRead(
  directory: string,
  previousRows: readonly DirectoryRow[],
  failedUrl: string,
): DirectoryRead {
  const clean = cleanRows(previousRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 0, clean.droppedContact, 0),
    refused: [],
    failed: [failedUrl],
    unreadLines: [],
  };
}

/**
 * Fetches and parses the Erie County Association of School Boards member-districts page.
 * Preserves the last good board snapshot (with its original `readOn` date) when a live fetch
 * or parse fails.
 */
export async function readNyErieSchools(
  ctx: RunContext,
  opts?: { readonly previous?: readonly DirectoryRow[] },
): Promise<DirectoryRead> {
  const directory = NY_ERIE_SCHOOLS.key;
  const page = await fetchBody(ctx, NY_ERIE_SCHOOLS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NY',
  });
  if (page.kind !== 'ok') {
    const previous = await loadLastGoodRows(ctx, opts?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, NY_ERIE_SCHOOLS_URL);
    }
    return readFailure(directory, page);
  }

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseNyErieSchoolsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    const previous = await loadLastGoodRows(ctx, opts?.previous);
    if (previous !== null) {
      return preservedRead(directory, previous, page.finalUrl);
    }
    return { kind: 'format', directory, url: page.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  await saveLastGoodRows(ctx, clean.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
