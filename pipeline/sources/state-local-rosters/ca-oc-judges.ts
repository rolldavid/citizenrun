// Superior Court of California, County of Orange sitting elected Superior Court Judges from the
// official Orange County Superior Court Judicial Officers directory
// (`www.occourts.org/general-information/judicial-officers`).
//
// Reads ONLY the `Judges` column (column 0) and `Dept.` column (column 3); skips appointed
// Court Commissioners (`(COMM.)` / `Commissioner`) and never reads phone numbers or contact info.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  flipLastFirst,
  isBlockedJudgeText,
  parseJudgeName,
} from './judicial-helpers-batch2.ts';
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

export const SOURCE_IDS = ['ca-oc-judges'] as const;

export const CA_OC_JUDGES_URL = 'https://www.occourts.org/general-information/judicial-officers';

export const CA_OC_JUDGES: DirectorySource = {
  key: 'ca-oc-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Orange Judicial Officers Directory',
  publisher: 'Superior Court of California, County of Orange',
  url: CA_OC_JUDGES_URL,
  hosts: ['www.occourts.org'],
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
    'Official Orange County Superior Court judicial officers directory covering sitting elected Orange County Superior Court Judges. Skips appointed Commissioners ((COMM.)), vacant rows, and all phone columns.',
};

const MAX_BYTES = 1_500_000;
const COMM_RE = /\(\s*COMM\.?\s*\)|\bComm(?:issioner)?\.?(?=\s|$|\)|,)|\bReferee\b|\bPro\s+Tem\b/iu;
const IsoDateSchema = z.iso.date();

/** Parses the Orange County Superior Court judicial officers table HTML. */
export function parseCaOcJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tbody tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const officeTitle = 'Orange County Superior Court Judge';

  for (const el of trs) {
    const tds = $(el).find('td').toArray();
    if (tds.length < 2) continue;

    const rawName = words($(tds[0]).text());
    const rawDept = tds[3] ? words($(tds[3]).text()) : '';
    if (rawName === '' || /^Judges?$/iu.test(rawName)) continue;
    // Skip appointed Court Commissioners (`(COMM.)`, `CMxx` departments).
    if (COMM_RE.test(rawName) || /^CM\d/iu.test(rawDept)) continue;
    if (isBlockedJudgeText(rawName)) continue;

    const flipped = flipLastFirst(rawName);
    const holder = parseJudgeName(flipped);
    if (holder === null) {
      unread.push(rawName);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const seat =
      rawDept !== '' && /^[A-Z0-9]{1,8}$/iu.test(rawDept) ? `Department ${rawDept}` : null;

    rows.push(
      directoryRow({
        directory: CA_OC_JUDGES.key,
        unit: { state: 'CA', name: 'Orange County', kind: 'county', county: null },
        officeTitle,
        bodyName: 'Superior Court of California, County of Orange',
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

/** Fetches and parses the Orange County Superior Court Judicial Officers directory. */
export async function readCaOcJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? CA_OC_JUDGES_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (body.kind !== 'ok') {
    return readFailure(CA_OC_JUDGES.key, body);
  }

  const parsed = parseCaOcJudgesHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: CA_OC_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: CA_OC_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
