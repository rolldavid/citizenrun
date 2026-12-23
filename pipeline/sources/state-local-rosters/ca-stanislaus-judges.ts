// Superior Court of California, County of Stanislaus sitting elected Superior Court Judges from
// the official Stanislaus County Superior Court Judicial Assignments directory
// (`www.stanislaus.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads ONLY the `Dept`, `Judge`, and `Assignments` columns; skips appointed Court Commissioners,
// vacant/retired entries, and any contact data.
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

export const SOURCE_IDS = ['ca-stanislaus-judges'] as const;

export const CA_STANISLAUS_JUDGES_URL =
  'https://www.stanislaus.courts.ca.gov/general-information/judicial-assignments';

export const CA_STANISLAUS_JUDGES: DirectorySource = {
  key: 'ca-stanislaus-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Stanislaus Judicial Assignments',
  publisher: 'Superior Court of California, County of Stanislaus',
  url: CA_STANISLAUS_JUDGES_URL,
  hosts: ['www.stanislaus.courts.ca.gov'],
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
    'Official Stanislaus County Superior Court Judicial Assignments table covering sitting elected Stanislaus County Superior Court Judges. Skips Commissioners and vacant/retired entries and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const SKIP_ENTRY_RE =
  /\bComm(?:issioner)?\.?(?=\s|$|\)|,)|\b(?:Retired|Pro\s+Tem|Vacant|Closed|Unassigned)\b/iu;
const IsoDateSchema = z.iso.date();

/** Parses the Stanislaus County Superior Court judicial assignments HTML table. */
export function parseCaStanislausJudgesHtml(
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
  const officeTitle = 'Stanislaus County Superior Court Judge';

  for (const el of trs) {
    const tds = $(el).find('td').toArray();
    if (tds.length < 2) continue;

    const rawDept = words($(tds[0]).text());
    const rawName = words($(tds[1]).text());
    const rawAssign = tds[2] ? words($(tds[2]).text()) : '';

    if (rawName === '' || /^Judge$/iu.test(rawName)) continue;
    if (SKIP_ENTRY_RE.test(rawName) || SKIP_ENTRY_RE.test(rawAssign)) continue;
    if (isBlockedJudgeText(rawName) || isBlockedJudgeText(rawAssign)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(rawName);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bPresiding\s+Judge\b/iu.test(rawAssign) ? 'Presiding Judge' : null;
    const seat = /^\d+[A-Z]?$/u.test(rawDept) ? `Department ${rawDept}` : null;

    rows.push(
      directoryRow({
        directory: CA_STANISLAUS_JUDGES.key,
        unit: { state: 'CA', name: 'Stanislaus County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Stanislaus',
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

/** Fetches and parses the Stanislaus County Superior Court Judicial Assignments directory. */
export async function readCaStanislausJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_STANISLAUS_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (body.kind !== 'ok') {
    return readFailure(CA_STANISLAUS_JUDGES.key, body);
  }

  const parsed = parseCaStanislausJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_STANISLAUS_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_STANISLAUS_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
