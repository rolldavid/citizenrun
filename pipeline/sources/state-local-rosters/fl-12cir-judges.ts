// Florida Twelfth Judicial Circuit (DeSoto, Manatee, and Sarasota Counties) sitting elected
// Circuit Court Judges from the official Twelfth Judicial Circuit Judges directory
// (`www.jud12.flcourts.org/About/Judges`).
//
// Reads ONLY `.thumb-info-inner` (judge name) and `.thumb-info-type` (court tier), keeping
// exclusively `Circuit Court Judge` entries (`Circuit Judge, Judicial Circuit 12`). County Court
// Judges (whose county assignment is not printed on the summary card), Magistrates, Hearing
// Officers, and TBD placeholders are skipped, and zero contact data is parsed or retained.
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

export const SOURCE_IDS = ['fl-12cir-judges'] as const;

export const FL_12CIR_URL = 'https://www.jud12.flcourts.org/About/Judges';

export const FL_12CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Twelfth Judicial Circuit of Florida Circuit Court Judges Directory',
  publisher: 'Twelfth Judicial Circuit of Florida',
  url: FL_12CIR_URL,
  hosts: ['www.jud12.flcourts.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-page official directory of sitting elected Circuit Court Judges of Florida Judicial Circuit 12 (DeSoto, Manatee, and Sarasota Counties). Reads only .thumb-info-inner and .thumb-info-type; skips magistrates, hearing officers, and TBD entries and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** Parses the Twelfth Judicial Circuit Judges directory HTML into `DirectoryRow` records. */
export function parseFl12CirHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('.thumb-info-title').toArray();
  if (titles.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of titles) {
    const titleBox = $(el);
    const rawName = words(titleBox.find('.thumb-info-inner').first().text());
    const tierText = words(titleBox.find('.thumb-info-type').first().text());

    if (rawName === '' || tierText === '') continue;
    const isCounty = /^County\s+Court\s+Judge$/iu.test(tierText);
    if (!isCounty && !/^Circuit\s+Court\s+Judge$/iu.test(tierText)) continue;
    const place = /\b(desoto|manatee|sarasota)\b/iu.exec(
      titleBox.closest('li').attr('class') ?? '',
    )?.[1];
    if (isCounty && place === undefined) {
      unread.push(`${tierText} | ${rawName}`);
      continue;
    }
    const countyName =
      place?.toLowerCase() === 'desoto'
        ? 'DeSoto'
        : `${place?.[0]?.toUpperCase() ?? ''}${place?.slice(1).toLowerCase() ?? ''}`;
    if (isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${tierText} | ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /^Chief\s+Judge\b/iu.test(rawName) ? 'Chief Judge' : null;
    const officeTitle = isCounty ? 'County Court Judge' : 'Circuit Judge, Judicial Circuit 12';

    rows.push(
      directoryRow({
        directory: FL_12CIR_JUDGES.key,
        unit: isCounty
          ? { state: 'FL', name: countyName, kind: 'county', county: countyName }
          : { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle,
        bodyName: isCounty ? 'County Court' : 'Twelfth Judicial Circuit Court of Florida',
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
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

/** Fetches and parses the Twelfth Judicial Circuit of Florida Judges Directory. */
export async function readFl12CirJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? FL_12CIR_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (body.kind !== 'ok') {
    return readFailure(FL_12CIR_JUDGES.key, body);
  }

  const parsed = parseFl12CirHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: FL_12CIR_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: FL_12CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
