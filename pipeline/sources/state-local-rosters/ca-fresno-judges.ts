// Superior Court of California, County of Fresno sitting elected Superior Court Judges from the
// official Fresno County Superior Court Judicial Assignments directory
// (`www.fresno.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads ONLY the `Department / Courthouse` (column 0) and `Judge / Commissioner` (column 2)
// columns; skips appointed Court Commissioners (`Comm.` / `Commissioner`), `Retired Judges`,
// `Pro Tems`, `Closed`, and `Vacant` entries, and never reads phone numbers.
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

export const SOURCE_IDS = ['ca-fresno-judges'] as const;

export const CA_FRESNO_JUDGES_URL =
  'https://www.fresno.courts.ca.gov/general-information/judicial-assignments';

export const CA_FRESNO_JUDGES: DirectorySource = {
  key: 'ca-fresno-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Fresno Judicial Assignments',
  publisher: 'Superior Court of California, County of Fresno',
  url: CA_FRESNO_JUDGES_URL,
  hosts: ['www.fresno.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.ca.gov/11529.htm',
    sentence:
      'California Judicial Branch terms of use contain no restriction on automated reading or noncommercial civic reuse of public court directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official Fresno County Superior Court Judicial Assignments table covering sitting elected Fresno County Superior Court Judges. Skips Commissioners, Retired Judges, Pro Tems, Closed/Vacant departments, and phone columns.',
};

const MAX_BYTES = 1_500_000;
const SKIP_ENTRY_RE =
  /\bComm(?:issioner)?\.?(?=\s|$|\)|,)|\b(?:Retired|Ret\.?\s*Judges|Pro\s+Tems?|Closed|Vacant|Unassigned|To\s+Be\s+Determined|TBD|Rotating|Assigned\s+Judges)\b/iu;
const IsoDateSchema = z.iso.date();

/** Parses the Fresno County Superior Court judicial assignments HTML table. */
export function parseCaFresnoJudgesHtml(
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
  const officeTitle = 'Fresno County Superior Court Judge';

  for (const el of trs) {
    const tds = $(el).children('th, td').toArray();
    if (tds.length < 3) continue;

    const rawDept = words($(tds[0]).text());
    const rawName = words($(tds[2]).text());
    if (rawName === '' || /^Judge\s*\/\s*Commissioner$/iu.test(rawName)) continue;
    if (/\d{3}[-.\s]\d{4}/u.test(rawName)) continue;
    if (SKIP_ENTRY_RE.test(rawName) || isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(rawName);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const deptMatch = /\bDept\.?\s*([0-9A-Z]+)/iu.exec(rawDept);
    const seat = deptMatch?.[1] ? `Department ${deptMatch[1]}` : null;

    rows.push(
      directoryRow({
        directory: CA_FRESNO_JUDGES.key,
        unit: { state: 'CA', name: 'Fresno County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Fresno',
        seat,
        holder,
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

/** Fetches and parses the Fresno County Superior Court Judicial Assignments directory. */
export async function readCaFresnoJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_FRESNO_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (body.kind !== 'ok') {
    return readFailure(CA_FRESNO_JUDGES.key, body);
  }

  const parsed = parseCaFresnoJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_FRESNO_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_FRESNO_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
