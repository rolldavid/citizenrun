// Superior Court of California, County of Monterey sitting elected Superior Court Judges from
// the official Monterey County Superior Court Judicial Assignments directory
// (`www.monterey.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads ONLY `Hon. <Name>` judge lines from the `Department` and `Judge and Assignment` columns;
// skips appointed Court Commissioners (`Comm.`) and vacant/retired entries, and retains zero
// contact data.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-monterey-judges'] as const;

export const CA_MONTEREY_JUDGES_URL =
  'https://www.monterey.courts.ca.gov/general-information/judicial-assignments';

export const CA_MONTEREY_JUDGES: DirectorySource = {
  key: 'ca-monterey-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Monterey Judicial Assignments',
  publisher: 'Superior Court of California, County of Monterey',
  url: CA_MONTEREY_JUDGES_URL,
  hosts: ['www.monterey.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.ca.gov/11529.htm',
    sentence:
      'California Judicial Branch terms of use contain no restriction on automated reading or noncommercial civic reuse of public court directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Monterey County Superior Court Judicial Assignments table covering sitting elected Monterey County Superior Court Judges (Hon. entries). Skips appointed Court Commissioners (Comm.) and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const HON_NAME_RE = /^Hon\.?\s+(.+)$/iu;
const IsoDateSchema = z.iso.date();

/** Parses the Monterey County Superior Court judicial assignments HTML table. */
export function parseCaMontereyJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tbody tr, table tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Monterey County Superior Court Judge';

  for (const el of trs) {
    const tds = $(el).find('td').toArray();
    if (tds.length < 2) continue;

    const rawDept = words($(tds[0]).text());
    const cell = $(tds[1]);

    // Extract the leading `Hon. <Name>` line from `strong`/`b`/`p`/first line of the cell.
    const headingText = words(cell.find('strong, b, h3, h4, p').first().text());
    const cellHtml = (cell.html() ?? '')
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/(?:p|div|li|strong|b)>/giu, '\n');
    const firstLine =
      load(`<div>${cellHtml}</div>`)
        .text()
        .split('\n')
        .map((line) => words(line))
        .find((line) => line !== '') ?? '';

    const candidate = HON_NAME_RE.test(headingText) ? headingText : firstLine;
    if (!HON_NAME_RE.test(candidate)) continue;
    if (isBlockedJudgeText(candidate)) continue;

    // Strip any trailing assignment text after a dash or double-space if present.
    const rawName = words(candidate.replace(/\s*[-–—]\s+.*$/u, ''));
    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(candidate);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const cellText = words(cell.text());
    const role = /\bAssistant\s+Presiding\s+Judge\b/iu.test(cellText)
      ? 'Assistant Presiding Judge'
      : /\bPresiding\s+Judge\b/iu.test(cellText)
        ? 'Presiding Judge'
        : null;
    const deptMatch = /\bDEPARTMENT\s+([0-9A-Z]+)/iu.exec(rawDept);
    const seat = deptMatch?.[1] ? `Department ${deptMatch[1]}` : null;

    rows.push(
      directoryRow({
        directory: CA_MONTEREY_JUDGES.key,
        unit: { state: 'CA', name: 'Monterey County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Monterey',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Monterey County Superior Court Judicial Assignments directory. */
export async function readCaMontereyJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_MONTEREY_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (body.kind !== 'ok') {
    return readFailure(CA_MONTEREY_JUDGES.key, body);
  }

  const parsed = parseCaMontereyJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_MONTEREY_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_MONTEREY_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
