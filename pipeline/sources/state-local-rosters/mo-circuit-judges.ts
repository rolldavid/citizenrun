// Missouri sitting Circuit Judges and Associate Circuit Judges across all 46 judicial circuits
// from the official Missouri Secretary of State 2025-2026 Missouri Roster PDF
// (`https://www.sos.mo.gov/CMSImages/Publications/MORoster/2025-2026_MO_Roster.pdf`).
//
// Under Mo. Const. art. V, §§ 15, 16, and 25, Missouri Circuit Judges and Associate Circuit Judges
// are elected in partisan elections (or retained under the Nonpartisan Court Plan in Circuits 6,
// 7, 16, 21, 22, and 31). In the official Roster PDF's "Circuit and Associate Circuit Judges"
// section, Circuit Judges are typeset in the bold header font (`No. <N>, ...` and bold name lines)
// whereas Associate Circuit Judges are typeset in the regular body font.
//
// Reads only circuit number, optional division number, judge name, and county parenthetical;
// courthouse street addresses, PO boxes, and telephone numbers are discarded at parse.
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['mo-circuit-judges'] as const;

export const MO_ROSTER_PDF_URL =
  'https://www.sos.mo.gov/CMSImages/Publications/MORoster/2025-2026_MO_Roster.pdf';

export const MO_CIRCUIT_JUDGES: DirectorySource = {
  key: 'mo-circuit-judges',
  state: 'MO',
  name: 'Missouri Secretary of State 2025-2026 Roster: Circuit & Associate Circuit Judges',
  publisher: 'Missouri Secretary of State',
  url: MO_ROSTER_PDF_URL,
  hosts: ['www.sos.mo.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official 2025-2026 Missouri Roster PDF published by the Missouri Secretary of State covering sitting Circuit Judges and Associate Circuit Judges across all 46 judicial circuits. Uses PDF font weight to separate bold Circuit Judge entries from regular-weight Associate Circuit Judge entries; courthouse addresses and phone numbers are dropped at parse.',
};

const MAX_BYTES = 15_000_000;
const SAME_LINE_PT = 3.0;
const IsoDateSchema = z.iso.date();

/** Circuits whose `data/templates/mo/courts.yaml` Circuit Judge offices are keyed by Division number. */
const DIVIDED_CIRCUITS: ReadonlySet<number> = new Set([
  5, 11, 13, 17, 20, 23, 24, 25, 26, 29, 32, 38, 42, 43,
]);

export type MoPdfItem = {
  readonly x: number;
  readonly y: number;
  readonly fontName: string;
  readonly str: string;
};

type GroupedLine = {
  readonly y: number;
  readonly firstX: number;
  readonly firstFont: string;
  readonly text: string;
};

const CIRCUIT_PREFIX_RE = /^No\.\s*(\d+),\s*(.+)$/u;
const ENTRY_RE = /^([^,(]+?)(?:,\s*Div\.\s*(\d+))?,\s*\(([A-Za-z][^)]*)\)/u;

function groupPageLines(items: readonly MoPdfItem[]): GroupedLine[] {
  const nonEmpty = items
    .filter((it) => words(it.str) !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const buckets: MoPdfItem[][] = [];
  for (const item of nonEmpty) {
    const existing = buckets.find((b) => Math.abs((b[0]?.y ?? 0) - item.y) <= SAME_LINE_PT);
    if (existing) existing.push(item);
    else buckets.push([item]);
  }
  return buckets.map((bucket) => {
    bucket.sort((a, b) => a.x - b.x);
    return {
      y: bucket[0]?.y ?? 0,
      firstX: bucket[0]?.x ?? 0,
      firstFont: bucket[0]?.fontName ?? '',
      text: words(bucket.map((it) => it.str).join(' ')),
    };
  });
}

function normalizeMoCounty(raw: string): { readonly name: string; readonly isCity: boolean } {
  const cleaned = words(raw);
  if (/^St\.?\s*Louis\s+City$/iu.test(cleaned) || /^City\s+of\s+St\.?\s*Louis$/iu.test(cleaned)) {
    return { name: 'City of St. Louis', isCity: true };
  }
  const base = cleaned.replace(/\s+County$/iu, '');
  return { name: `${base} County`, isCity: false };
}

/** Parses PDF item pages from the Missouri Roster Circuit Judges section into `DirectoryRow` entries. */
export function parseMoCircuitPages(
  pages: readonly (readonly MoPdfItem[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success || pages.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let inSection = false;
  let currentCircuit: number | null = null;
  let boldFont: string | null = null;

  for (const pageItems of pages) {
    const lines = groupPageLines(pageItems);
    const pageJoined = lines.map((l) => l.text).join('\n');

    if (!inSection) {
      if (/\bNo\.\s*1,\s*/u.test(pageJoined) && /Name,\s*County/iu.test(pageJoined)) {
        inSection = true;
      } else {
        continue;
      }
    } else if (/Alphabetical\s+List\s+of\s+Missouri\s+Judges/iu.test(pageJoined)) {
      break;
    }

    for (const line of lines) {
      if (
        /^Missouri\s+Roster/iu.test(line.text) ||
        /^Circuit\s+Name,\s*County/iu.test(line.text) ||
        /^\d+$/.test(line.text)
      ) {
        continue;
      }

      let body = line.text;
      let isCircuitJudge = false;

      const circMatch = CIRCUIT_PREFIX_RE.exec(body);
      if (circMatch?.[1] && circMatch[2]) {
        currentCircuit = Number.parseInt(circMatch[1], 10);
        if (boldFont === null && line.firstFont !== '') {
          boldFont = line.firstFont;
        }
        isCircuitJudge = true;
        body = words(circMatch[2]);
      } else if (currentCircuit === null) {
        continue;
      } else {
        // Bold font on a judge line marks an additional Circuit Judge in the same circuit.
        isCircuitJudge = boldFont !== null && line.firstFont === boldFont;
      }

      const entryMatch = ENTRY_RE.exec(body);
      if (entryMatch === null || !entryMatch[1] || !entryMatch[3]) {
        continue;
      }

      const rawName = words(entryMatch[1]);
      const division = entryMatch[2] ?? null;
      const countiesText = words(entryMatch[3]);

      const circuitStr = String(currentCircuit);
      const holder = parseJudgeName(rawName);
      if (holder === null) {
        unread.push(`Circuit ${circuitStr} | ${rawName}`);
        continue;
      }

      let officeTitle: string;
      let unit: DirectoryUnit;
      let role: string;

      if (isCircuitJudge) {
        officeTitle =
          division !== null && DIVIDED_CIRCUITS.has(currentCircuit)
            ? `Circuit Judge, Circuit ${circuitStr}, Division ${division}`
            : `Circuit Judge, Circuit ${circuitStr}`;
        unit = { state: 'MO', name: 'Missouri', kind: null, county: null };
        role = 'Circuit Judge';
      } else {
        const firstCounty = words(countiesText.split(',')[0] ?? '');
        if (firstCounty === '') continue;
        const normalized = normalizeMoCounty(firstCounty);
        if (normalized.isCity) {
          officeTitle = 'Associate Circuit Judge, City of St. Louis';
          unit = { state: 'MO', name: 'Missouri', kind: null, county: null };
        } else {
          officeTitle = `Associate Circuit Judge, ${normalized.name}`;
          unit = { state: 'MO', name: normalized.name, kind: 'county', county: null };
        }
        role = 'Associate Circuit Judge';
      }

      const dedupeKey = `${officeTitle}|${unit.name}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      rows.push(
        directoryRow({
          directory: MO_CIRCUIT_JUDGES.key,
          unit,
          officeTitle,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Extracts text items with coordinates and font names from the Missouri Roster PDF pages 75-98. */
async function extractMoJudicialPdfPages(
  bytes: Uint8Array,
): Promise<readonly (readonly MoPdfItem[])[]> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const total = doc.numPages;
  const startPage = Math.min(75, total);
  const endPage = Math.min(100, total);
  const pages: MoPdfItem[][] = [];

  for (let p = startPage; p <= endPage; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const items: MoPdfItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || typeof raw.str !== 'string') continue;
      const transform = 'transform' in raw && Array.isArray(raw.transform) ? raw.transform : null;
      const x = typeof transform?.[4] === 'number' ? transform[4] : 0;
      const y = typeof transform?.[5] === 'number' ? transform[5] : 0;
      const fontName = 'fontName' in raw && typeof raw.fontName === 'string' ? raw.fontName : '';
      items.push({ x, y, fontName, str: raw.str });
    }
    pages.push(items);
  }
  return pages;
}

/** Reads the Missouri Secretary of State 2025-2026 Roster PDF through the fetcher. */
export async function readMoCircuitJudges(
  ctx: RunContext,
  extractPages?: (bytes: Uint8Array) => Promise<readonly (readonly MoPdfItem[])[]>,
): Promise<DirectoryRead> {
  const directory = MO_CIRCUIT_JUDGES.key;
  const file = await fetchBody(ctx, MO_ROSTER_PDF_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: readonly (readonly MoPdfItem[])[];
  try {
    pages = extractPages
      ? await extractPages(file.bytes)
      : await extractMoJudicialPdfPages(file.bytes);
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseMoCircuitPages(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 250 || parsed.rows.length > 500) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
