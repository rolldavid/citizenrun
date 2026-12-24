// Florida Fifth Judicial Circuit sitting Circuit and County Court Judges from the official
// Fifth Judicial Circuit county judiciary directories (`www.circuit5.org/courts-judges/<county>/judiciary/`).
// The Fifth Judicial Circuit covers Citrus, Hernando, Lake, Marion, and Sumter Counties
// (s. 26.021(5), F.S.).
//
// Reads only `h3.name` and `div.title` inside each `.judge-content` card; assistant names,
// office telephone numbers, and fax numbers in sibling divs are never read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-5cir-judges'] as const;

export const FL_5CIR_ROOT_URL = 'https://www.circuit5.org/courts-judges/';

export const FL_5CIR_COUNTY_PAGES = [
  {
    county: 'Citrus County',
    url: 'https://www.circuit5.org/courts-judges/citrus-county/judiciary/',
  },
  {
    county: 'Hernando County',
    url: 'https://www.circuit5.org/courts-judges/hernando-county/judiciary/',
  },
  {
    county: 'Lake County',
    url: 'https://www.circuit5.org/courts-judges/lake-county/judiciary/',
  },
  {
    county: 'Marion County',
    url: 'https://www.circuit5.org/courts-judges/marion-county/judiciary/',
  },
  {
    county: 'Sumter County',
    url: 'https://www.circuit5.org/courts-judges/sumter-county/judiciary/',
  },
] as const;

export const FL_5CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Fifth Judicial Circuit Judiciary Directories',
  publisher: 'Fifth Judicial Circuit of Florida',
  url: FL_5CIR_ROOT_URL,
  hosts: ['www.circuit5.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Fifth Judicial Circuit county judiciary directories covering Citrus, Hernando, Lake, Marion, and Sumter Counties. Reads only judge name and bench title; excludes senior judges, magistrates, hearing officers, assistants, and phone/fax numbers.',
};

const MAX_BYTES = 1_500_000;
const CIRCUIT_OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 5';
const IsoDateSchema = z.iso.date();

function normalizeRawJudgeName(raw: string): string {
  return words(raw)
    .replace(/\s*-\s+/gu, '-')
    .replace(/\b(II|III|IV|V|VI)\.(?=$|\s)/gu, '$1');
}

/**
 * Parses one Fifth Judicial Circuit county judiciary page into sitting Circuit Judge and County
 * Court Judge `DirectoryRow` entries.
 */
export function parseFl5CirCountyHtml(
  html: string,
  source: {
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.judge-content').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('h3.name').first().text());
    const rawTitle = words(card.find('.title').first().text());
    if (rawName === '' && rawTitle === '') continue;

    if (
      isBlockedJudgeText(rawName) ||
      isBlockedJudgeText(rawTitle) ||
      /\bmagistrate\b/iu.test(rawTitle)
    ) {
      continue;
    }

    const titleLower = rawTitle.toLowerCase();
    const isCountyJudge = /\bcounty\s+(?:court\s+)?judge\b/u.test(titleLower);
    const isCircuitJudge =
      !isCountyJudge &&
      (/\bcircuit\s+judge\b/u.test(titleLower) ||
        /\bchief\s+judge\b/u.test(titleLower) ||
        /\badministrative\s+judge\b/u.test(titleLower));

    if (!isCountyJudge && !isCircuitJudge) {
      unread.push(`${source.county} | ${rawName} | ${rawTitle}`);
      continue;
    }

    const cleanedName = normalizeRawJudgeName(rawName);
    const holder = parseJudgeName(cleanedName);
    if (holder === null) {
      unread.push(`${source.county} | ${rawName} | ${rawTitle}`);
      continue;
    }

    const officeTitle = isCountyJudge
      ? `County Court Judge, ${source.county}`
      : CIRCUIT_OFFICE_TITLE;
    const unit = isCountyJudge
      ? { state: 'FL', name: source.county, kind: 'county' as const, county: null }
      : { state: 'FL', name: 'Florida', kind: null, county: null };

    rows.push(
      directoryRow({
        directory: FL_5CIR_JUDGES.key,
        unit,
        officeTitle,
        holder,
        role: rawTitle,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${officeTitle} | ${cleanedName} (${rawTitle})`),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Reads all five Fifth Judicial Circuit county judiciary pages through the fetcher. */
export async function readFl5CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_5CIR_JUDGES.key;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const seen = new Set<string>();
  let pages = 0;

  for (const target of FL_5CIR_COUNTY_PAGES) {
    const file = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'FL',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    pages += 1;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseFl5CirCountyHtml(html, {
      county: target.county,
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null || parsed.rows.length === 0) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    for (const row of parsed.rows) {
      const dedupeKey = `${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
  }

  const circuitCount = allRows.filter((r) => r.officeTitle === CIRCUIT_OFFICE_TITLE).length;
  if (circuitCount < 20 || circuitCount > 34) {
    return { kind: 'format', directory, url: FL_5CIR_ROOT_URL };
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pages, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
