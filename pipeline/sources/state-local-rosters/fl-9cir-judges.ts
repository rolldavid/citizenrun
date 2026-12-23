// Florida Ninth Judicial Circuit (Orange and Osceola Counties) sitting elected Circuit Court
// Judges and County Court Judges from the official Ninth Judicial Circuit Judges directory
// (`ninthcircuit.org/about/judges`).
//
// Reads ONLY each judge entry's heading (`.judge__name`) and court tier (`.judge__type`:
// `Circuit`, `Orange County`, or `Osceola County`); phone numbers, courthouse room numbers,
// emails, and judicial assistant fields are never parsed or retained.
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

export const SOURCE_IDS = ['fl-9cir-judges'] as const;

export const FL_9CIR_URL = 'https://ninthcircuit.org/about/judges';

export const FL_9CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Ninth Judicial Circuit of Florida Judges Directory (Orange & Osceola Counties)',
  publisher: 'Ninth Judicial Circuit Court of Florida',
  url: FL_9CIR_URL,
  hosts: ['ninthcircuit.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Single-page official directory of sitting elected Circuit Judges (Judicial Circuit 9) and Orange County and Osceola County Court Judges. Reads only .judge__name and .judge__type; skips vacant division placeholders, magistrates, and hearing officers and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** Parses the Ninth Judicial Circuit Judges directory HTML into `DirectoryRow` records. */
export function parseFl9CirHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const infos = $('.judge__info').toArray();
  if (infos.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of infos) {
    const box = $(el);
    const rawName = words(box.find('.judge__name').first().text());
    const tierText = words(box.find('.judge__type').first().text());

    if (rawName === '' || tierText === '') continue;
    // Vacant divisions appear as `Division 40-2` / `Division 38-3`.
    if (/^Division\s+/iu.test(rawName)) continue;
    if (isBlockedJudgeText(rawName) || isBlockedJudgeText(tierText)) continue;

    let officeTitle: string;
    let bodyName: string;
    let unit: DirectoryRow['unit'];

    if (/^Circuit$/iu.test(tierText)) {
      officeTitle = 'Circuit Judge, Judicial Circuit 9';
      bodyName = 'Ninth Judicial Circuit Court of Florida';
      unit = { state: 'FL', name: 'Florida', kind: null, county: null };
    } else if (/^Orange\s+County$/iu.test(tierText)) {
      officeTitle = 'County Court Judge, Orange County';
      bodyName = 'Orange County Court';
      unit = { state: 'FL', name: 'Orange County', kind: 'county', county: null };
    } else if (/^Osceola\s+County$/iu.test(tierText)) {
      officeTitle = 'County Court Judge, Osceola County';
      bodyName = 'Osceola County Court';
      unit = { state: 'FL', name: 'Osceola County', kind: 'county', county: null };
    } else {
      continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${tierText} | ${rawName}`);
      continue;
    }

    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: FL_9CIR_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Ninth Judicial Circuit of Florida Judges Directory. */
export async function readFl9CirJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? FL_9CIR_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (body.kind !== 'ok') {
    return readFailure(FL_9CIR_JUDGES.key, body);
  }

  const parsed = parseFl9CirHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: FL_9CIR_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: FL_9CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
