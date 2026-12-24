// Circuit Court of Cook County, Illinois sitting elected Circuit Judges from the official
// Circuit Court of Cook County Judges directory (`https://www.cookcountycourtil.gov/judges`).
//
// Under Ill. Const. art. VI, §§ 7 and 12, Circuit Judges of the Circuit Court of Cook County
// are elected to six-year terms (while Associate Judges are appointed by the Circuit Judges under
// art. VI, § 8). This adapter reads paginated views (`?page=0..N`) and strictly retains only
// rows explicitly labeled `Circuit Judge` (including Presiding/Chief/Supervising Circuit Judges),
// excluding all `Associate Judge` entries. Phone numbers and courtroom/location columns are
// never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['il-cook-circuit-judges'] as const;

export const IL_COOK_JUDGES_URL = 'https://www.cookcountycourtil.gov/judges';

export const IL_COOK_CIRCUIT_JUDGES: DirectorySource = {
  key: 'il-cook-circuit-judges',
  state: 'IL',
  name: 'Circuit Court of Cook County Judges Directory (Elected Circuit Judges)',
  publisher: 'Circuit Court of Cook County, Illinois',
  url: IL_COOK_JUDGES_URL,
  hosts: ['www.cookcountycourtil.gov'],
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
    'Official Circuit Court of Cook County directory of sitting elected Circuit Judges across paginated views. Strictly excludes appointed Associate Judges and never parses courthouse phone or room columns.',
};

const MAX_BYTES = 1_500_000;
const MAX_PAGES = 15;
const IsoDateSchema = z.iso.date();

const COOK_OFFICE_TITLE = 'Judge of the Circuit Court of Cook County';

/** Parses one paginated Cook County Circuit Court Judges HTML page into `DirectoryRow` entries. */
export function parseIlCookJudgesPage(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly nextUrl: string | null;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('tbody tr').toArray();
  if (trs.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of trs) {
    const titleCell = $(tr).find('td.views-field-title').first();
    if (titleCell.length === 0) continue;

    const rawName = words(titleCell.find('a').first().text());
    const clone = titleCell.clone();
    clone.find('a').remove();
    clone.find('br').replaceWith(' ');
    const roleText = words(clone.text());

    if (rawName === '' || roleText === '') continue;
    // Exclude appointed Associate Judges; keep only elected Circuit Judges (including Chief/Presiding).
    if (/\bAssociate\s+Judge\b/iu.test(roleText)) continue;
    if (!/\bCircuit\s+Judge\b/iu.test(roleText) && !/\bChief\s+Judge\b/iu.test(roleText)) {
      continue;
    }

    // Normalize `Last, III, First` -> `First Last III` before flipLastFirst.
    const normalizedRaw = rawName.replace(
      /^([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V),\s*(.+)$/iu,
      '$3 $1 $2',
    );
    const holder = parseJudgeName(flipLastFirst(normalizedRaw));
    if (holder === null) {
      unread.push(`${rawName} | ${roleText}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bChief\s+Judge\b/iu.test(roleText)
      ? 'Chief Judge'
      : /\bPresiding\s+Judge\b/iu.test(roleText)
        ? 'Presiding Judge'
        : 'Circuit Judge';

    rows.push(
      directoryRow({
        directory: IL_COOK_CIRCUIT_JUDGES.key,
        unit: { state: 'IL', name: 'Illinois', kind: null, county: null },
        officeTitle: COOK_OFFICE_TITLE,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${COOK_OFFICE_TITLE} | ${holder.full} (${role})`,
        readOn: source.readOn,
      }),
    );
  }

  let nextUrl: string | null = null;
  const nextHref = $('a[rel="next"], li.pager__item--next a').first().attr('href');
  if (nextHref) {
    try {
      const resolved = new URL(nextHref, source.sourceUrl);
      if (resolved.origin === new URL(IL_COOK_JUDGES_URL).origin) {
        nextUrl = resolved.toString();
      }
    } catch {
      nextUrl = null;
    }
  }

  return { rows, unread, nextUrl };
}

/** Reads all paginated Cook County Circuit Court Judges pages through the fetcher. */
export async function readIlCookCircuitJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_COOK_CIRCUIT_JUDGES.key;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const seenNames = new Set<string>();
  const visited = new Set<string>();
  let nextUrl: string | null = IL_COOK_JUDGES_URL;
  let fetched = 0;

  while (nextUrl !== null && fetched < MAX_PAGES) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IL',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    fetched += 1;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseIlCookJudgesPage(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      if (fetched === 1) return { kind: 'format', directory, url: file.finalUrl };
      break;
    }
    for (const row of parsed.rows) {
      const key = row.holder?.full.toLowerCase() ?? '';
      if (!key || seenNames.has(key)) continue;
      seenNames.add(key);
      allRows.push(row);
    }
    allUnread.push(...parsed.unread);
    nextUrl = parsed.nextUrl;
  }

  if (allRows.length < 150 || allRows.length > 350) {
    return { kind: 'format', directory, url: IL_COOK_JUDGES_URL };
  }
  allRows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, fetched, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
