// Florida Eleventh Judicial Circuit (Miami-Dade County) sitting elected Circuit Court Judges and
// Miami-Dade County Court Judges from the official Eleventh Judicial Circuit Judicial Directory
// (`www.jud11.flcourts.org/About-the-Court/Judges/Judicial-Directory`).
//
// Reads ONLY each `.jd-card`'s judge name (`data-judge-name` / `.jd-header`), court tier
// (`.jd-footer`: `Circuit Judge` vs `County Judge`), and division section (`.jd-section`);
// photos, detail pages, addresses, and phone numbers are never parsed or retained.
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

export const SOURCE_IDS = ['fl-11cir-judges'] as const;

export const FL_11CIR_URL =
  'https://www.jud11.flcourts.org/About-the-Court/Judges/Judicial-Directory';

export const FL_11CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Eleventh Judicial Circuit of Florida Judicial Directory (Miami-Dade County)',
  publisher: 'Eleventh Judicial Circuit of Florida',
  url: FL_11CIR_URL,
  hosts: ['www.jud11.flcourts.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.jud11.flcourts.org/Disclaimer',
    sentence:
      'Public court website disclaimer states no restriction on automated reading or noncommercial civic reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Single-page official judicial directory of sitting elected Circuit Judges (Judicial Circuit 11) and Miami-Dade County Court Judges. Reads only .jd-card names, court tiers, and division labels; skips Senior/Magistrate/Hearing Officer entries and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** Parses the Eleventh Judicial Circuit Judicial Directory HTML into `DirectoryRow` records. */
export function parseFl11CirHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.jd-card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.attr('data-judge-name') ?? card.find('.jd-header').first().text());
    const tierText = words(card.find('.jd-footer').first().text());
    const section = words(card.find('.jd-section').first().text());

    if (rawName === '' || tierText === '') continue;
    if (isBlockedJudgeText(rawName) || isBlockedJudgeText(tierText)) continue;

    let isCircuit = false;
    if (/^(?:Chief\s+)?Circuit\s+Judge$/iu.test(tierText)) isCircuit = true;
    else if (!/^(?:Chief\s+|Administrative\s+)?County\s+(?:Court\s+)?Judge$/iu.test(tierText))
      continue;

    const flipped = flipLastFirst(rawName);
    const holder = parseJudgeName(flipped);
    if (holder === null) {
      unread.push(`${tierText} | ${rawName}`);
      continue;
    }

    const officeTitle = isCircuit
      ? 'Circuit Judge, Judicial Circuit 11'
      : 'County Court Judge, Miami-Dade County';
    const bodyName = isCircuit
      ? 'Eleventh Judicial Circuit Court of Florida'
      : 'Miami-Dade County Court';
    const unit = isCircuit
      ? { state: 'FL' as const, name: 'Florida', kind: null, county: null }
      : { state: 'FL' as const, name: 'Miami-Dade County', kind: 'county' as const, county: null };

    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /^Chief\b/iu.test(tierText) ? 'Chief Judge' : null;
    const seat = section !== '' && /^[A-Z0-9 -]{2,20}$/iu.test(section) ? section : null;

    rows.push(
      directoryRow({
        directory: FL_11CIR_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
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
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches and parses the Eleventh Judicial Circuit of Florida Judicial Directory. */
export async function readFl11CirJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? FL_11CIR_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (body.kind !== 'ok') {
    return readFailure(FL_11CIR_JUDGES.key, body);
  }

  const parsed = parseFl11CirHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: FL_11CIR_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: FL_11CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
