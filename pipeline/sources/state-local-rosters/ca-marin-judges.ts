// Superior Court of California, County of Marin sitting elected Superior Court Judges from the
// official Marin County Superior Court Judicial Assignments directory
// (`www.marin.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads ONLY rows whose `JUDGE / ASSIGNMENT` column begins with `Judge `; skips Traffic Referees,
// Commissioners, Pro Tem Judges, and courtroom phone numbers.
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

export const SOURCE_IDS = ['ca-marin-judges'] as const;

export const CA_MARIN_JUDGES_URL =
  'https://www.marin.courts.ca.gov/general-information/judicial-assignments';

export const CA_MARIN_JUDGES: DirectorySource = {
  key: 'ca-marin-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Marin Judicial Assignments',
  publisher: 'Superior Court of California, County of Marin',
  url: CA_MARIN_JUDGES_URL,
  hosts: ['www.marin.courts.ca.gov'],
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
    'Official Marin County Superior Court Judicial Assignments table covering sitting elected Marin County Superior Court Judges (12 statutory seats). Reads only rows beginning with Judge and skips Traffic Referees, Commissioners, and phone numbers.',
};

const MAX_BYTES = 1_500_000;
const JUDGE_PREFIX_RE = /^Judge\s+(.+)$/iu;
const IsoDateSchema = z.iso.date();

/** Parses the Marin County Superior Court judicial assignments HTML table. */
export function parseCaMarinJudgesHtml(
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
  const officeTitle = 'Marin County Superior Court Judge';

  for (const el of trs) {
    const tds = $(el).children('th, td').toArray();
    if (tds.length < 2) continue;

    const rawLead = words($(tds[0]).text());
    const rawRoom = words($(tds[1]).text()).replace(/[^\w-]/gu, '');
    const match = JUDGE_PREFIX_RE.exec(rawLead);
    if (!match?.[1]) continue;

    // Name sits before the first bullet (`•`) or en/em-dash (`–`, `-`).
    const rest = match[1];
    const namePart = words(rest.split(/\s*(?:•|[–—]|\s-\s)\s*/u)[0] ?? '');
    if (namePart === '' || isBlockedJudgeText(namePart)) continue;

    const holder = parseJudgeName(namePart);
    if (holder === null) {
      unread.push(rawLead);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bAssistant\s+Presiding\s+Judge\b/iu.test(rest)
      ? 'Assistant Presiding Judge'
      : /\bPresiding\s+Judge\b/iu.test(rest)
        ? 'Presiding Judge'
        : null;
    const seat =
      rawRoom !== '' && /^[A-Z0-9]{1,6}$/iu.test(rawRoom) ? `Courtroom ${rawRoom}` : null;

    rows.push(
      directoryRow({
        directory: CA_MARIN_JUDGES.key,
        unit: { state: 'CA', name: 'Marin County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Marin',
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

/** Fetches and parses the Marin County Superior Court Judicial Assignments directory. */
export async function readCaMarinJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_MARIN_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (body.kind !== 'ok') {
    return readFailure(CA_MARIN_JUDGES.key, body);
  }

  const parsed = parseCaMarinJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_MARIN_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_MARIN_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
