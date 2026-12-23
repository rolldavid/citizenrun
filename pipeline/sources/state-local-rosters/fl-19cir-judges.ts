// Florida Nineteenth Judicial Circuit (Indian River, Martin, Okeechobee, and St. Lucie Counties)
// sitting elected Circuit Court Judges and County Court Judges from the official Nineteenth
// Judicial Circuit Judges directory (`www.circuit19.org/judges`).
//
// Reads ONLY each Elementor judge card's heading (`.elementor-heading-title`), role badge
// (`Chief Judge`, `Circuit Judge`, `County Judge`), and county badge (`Indian River`, `Martin`,
// `Okeechobee`, `St. Lucie`); skips General Magistrates and Hearing Officers, and never reads
// assistants, emails, phones, or courthouse addresses.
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

export const SOURCE_IDS = ['fl-19cir-judges'] as const;

export const FL_19CIR_URL = 'https://www.circuit19.org/judges';

export const FL_19CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Nineteenth Judicial Circuit of Florida Judges Directory',
  publisher: 'Nineteenth Judicial Circuit of Florida',
  url: FL_19CIR_URL,
  hosts: ['www.circuit19.org'],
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
    'Single-page official directory of sitting elected Circuit Judges (Judicial Circuit 19, 20 seats) and County Court Judges (Indian River, Martin, Okeechobee, and St. Lucie Counties). Skips Magistrates and Hearing Officers and retains zero contact info.',
};

const MAX_BYTES = 1_500_000;
const FL_19_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'indian river': 'Indian River County',
  martin: 'Martin County',
  okeechobee: 'Okeechobee County',
  'st. lucie': 'St. Lucie County',
  'st lucie': 'St. Lucie County',
  'saint lucie': 'St. Lucie County',
});

const IsoDateSchema = z.iso.date();

/** Parses the Nineteenth Judicial Circuit Judges directory HTML into `DirectoryRow` records. */
export function parseFl19CirHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('[data-elementor-type="loop-item"]').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('p.elementor-heading-title').first().text());
    if (rawName === '' || !/^(?:Chief\s+)?Judge\s+/iu.test(rawName)) continue;
    if (isBlockedJudgeText(rawName)) continue;

    // Extract role/county tags from icon-list items only (never assistant/email items).
    const iconTexts = card
      .find('.elementor-icon-list-text')
      .toArray()
      .map((t) => words($(t).text()));

    const isChief = iconTexts.some((t) => /^Chief\s+Judge$/iu.test(t));
    const isCircuit = isChief || iconTexts.some((t) => /^Circuit\s+Judge$/iu.test(t));
    const isCounty = !isCircuit && iconTexts.some((t) => /^County\s+Judge$/iu.test(t));
    if (!isCircuit && !isCounty) continue;

    let countyName: string | null = null;
    if (isCounty) {
      for (const t of iconTexts) {
        const key = t.replace(/\s+County$/iu, '').toLowerCase();
        if (FL_19_COUNTIES[key]) {
          countyName = FL_19_COUNTIES[key];
          break;
        }
      }
      if (countyName === null) continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(rawName);
      continue;
    }

    const resolvedCounty = countyName ?? '';
    const officeTitle = isCircuit
      ? 'Circuit Judge, Judicial Circuit 19'
      : `County Court Judge, ${resolvedCounty}`;
    const bodyName = isCircuit
      ? 'Nineteenth Judicial Circuit Court of Florida'
      : `${resolvedCounty} Court`;
    const unit = isCircuit
      ? { state: 'FL' as const, name: 'Florida', kind: null, county: null }
      : {
          state: 'FL' as const,
          name: resolvedCounty,
          kind: 'county' as const,
          county: null,
        };

    const dedupeKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: FL_19CIR_JUDGES.key,
        unit,
        officeTitle,
        bodyName,
        holder,
        role: isChief ? 'Chief Judge' : null,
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

/** Fetches and parses the Nineteenth Judicial Circuit of Florida Judges Directory. */
export async function readFl19CirJudges(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? FL_19CIR_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (body.kind !== 'ok') {
    return readFailure(FL_19CIR_JUDGES.key, body);
  }

  const parsed = parseFl19CirHtml(new TextDecoder().decode(body.bytes), {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: FL_19CIR_JUDGES.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: FL_19CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
