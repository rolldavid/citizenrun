// Florida Eighteenth Judicial Circuit (Brevard & Seminole Counties) sitting Circuit Judges (26)
// and County Court Judges (11 Brevard, 6 Seminole) from the official Judgepublic PDF
// (`https://flcourts18.org/docs/cir/Judgepublic.pdf`).
//
// Reads judge names, court level, county, and `DESG` group designation only; drops judicial
// assistant names, phones, emails, room numbers, and senior/magistrate entries in memory.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { pdfPageLines } from './batch23-shared.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-18cir-judges'] as const;

export const FL_18CIR_JUDGES_URL = 'https://flcourts18.org/docs/cir/Judgepublic.pdf';

export const FL_18CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Eighteenth Judicial Circuit Judges Directory PDF (Brevard & Seminole)',
  publisher: 'Eighteenth Judicial Circuit of Florida',
  url: FL_18CIR_JUDGES_URL,
  hosts: ['flcourts18.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Reads Circuit 18 judges (26 circuit, 11 Brevard county, 6 Seminole county) from flcourts18.org/docs/cir/Judgepublic.pdf using the DESG group column. Drops judicial assistants, phones, emails, senior judges, and magistrates in memory.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const REVISED_DATE_RE =
  /\b(?:revised|updated|as\s+of)\s*:?\s*(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/iu;

function parseRevisedDate(lines: readonly string[]): string | null {
  for (const line of lines.slice(0, 15)) {
    const m = REVISED_DATE_RE.exec(line);
    if (m?.[1] !== undefined && m[2] !== undefined && m[3] !== undefined) {
      return `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Parses lines extracted from the 18th Judicial Circuit `Judgepublic.pdf` (`Judge | DESG | ...`)
 * into `DirectoryRow` records for Circuit 18, Brevard County Court, and Seminole County Court.
 */
export function parseFl18CirJudgesLines(
  lines: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const asOf = parseRevisedDate(lines);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  type ActiveSection = 'circuit' | 'brevard' | 'seminole' | 'ignore';
  let section: ActiveSection = 'ignore';

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (
      /\b(?:senior\s+judges?|general\s+magistrates?|hearing\s+officers?|retired)\b/iu.test(line)
    ) {
      section = 'ignore';
      continue;
    }
    if (/\bcircuit\s+(?:court\s+)?judges?\b/iu.test(line) && !/\bgroup\b/iu.test(line)) {
      section = 'circuit';
      continue;
    }
    if (/\bbrevard\s+county\s+(?:court\s+)?judges?\b/iu.test(line)) {
      section = 'brevard';
      continue;
    }
    if (/\bseminole\s+county\s+(?:court\s+)?judges?\b/iu.test(line)) {
      section = 'seminole';
      continue;
    }
    if (section === 'ignore') continue;
    if (/^(?:judge|name|desg|group|division|judicial\s+assistant)\b/iu.test(line)) continue;

    // Expected row patterns:
    // - Pipe-separated columns: `Judge Ada Example | 14 | Brevard | ...`
    // - Inline DESG token: `Ada Example  CIR-14  ...` or `Example, Ada  GRP 3  (321) 555-0100`
    const cells = line.split('|').map((c) => words(c));
    let rawName = '';
    let desg = '';

    if (cells.length >= 2) {
      rawName = cells[0] ?? '';
      desg = cells[1] ?? '';
    } else {
      const m = /^(.+?)\s+(?:(?:CIR|CTY|GRP|GROUP|DESG)[- ]?0*([1-9]\d?[A-Z]?)|([1-9]\d?))\b/u.exec(
        line.replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '').trim(),
      );
      if (m?.[1] !== undefined) {
        rawName = words(m[1]);
        desg = words(m[2] ?? m[3] ?? '');
      }
    }

    if (rawName === '' || /\b(?:vacant|open|tbd|assistant)\b/iu.test(rawName)) continue;

    // Convert `Last, First` to `First Last` before judge-name parsing.
    const commaName = /^([A-Za-z.' -]+),\s*([A-Za-z.' -]+)$/.exec(rawName);
    const orderedName =
      commaName?.[1] !== undefined && commaName[2] !== undefined
        ? `${commaName[2]} ${commaName[1]}`
        : rawName;

    const holder = parseJudgeName(orderedName);
    if (holder === null) {
      unread.push(line.replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '').trim());
      continue;
    }

    const groupNum = /\b0*([1-9]\d?)\b/u.exec(desg)?.[1] ?? null;
    const seat = groupNum !== null ? `Group ${groupNum}` : null;

    const officeTitle =
      section === 'circuit'
        ? 'Circuit Judge, Judicial Circuit 18'
        : section === 'brevard'
          ? 'County Court Judge, Brevard County'
          : 'County Court Judge, Seminole County';
    const unit =
      section === 'circuit'
        ? { state: 'FL', name: 'Florida', kind: null, county: null }
        : section === 'brevard'
          ? { state: 'FL', name: 'Brevard County', kind: 'county' as const, county: null }
          : { state: 'FL', name: 'Seminole County', kind: 'county' as const, county: null };

    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: FL_18CIR_JUDGES.key,
        unit,
        officeTitle,
        seat,
        holder,
        role: section === 'circuit' ? 'Circuit Judge' : 'County Court Judge',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}${seat !== null ? ` | ${seat}` : ''} | ${holder.full}`,
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Florida 18th Judicial Circuit `Judgepublic.pdf` through the fetcher. */
export async function readFl18CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_18CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_18CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let lines: string[];
  try {
    const pages = await pdfPageLines(file.bytes, 2);
    lines = pages.flatMap((page) =>
      page.map((row) =>
        row
          .map((item) => words(item.str))
          .filter((t) => t !== '')
          .join(' | '),
      ),
    );
  } catch {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const parsed = parseFl18CirJudgesLines(lines, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 30 || parsed.rows.length > 50) {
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
