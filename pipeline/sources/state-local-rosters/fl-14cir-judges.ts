// Florida Fourteenth Judicial Circuit (Bay, Calhoun, Gulf, Holmes, Jackson, and Washington
// Counties) sitting elected Circuit Judges and County Court Judges from the official Fourteenth
// Judicial Circuit Judges directory (`https://www.jud14.flcourts.org/judges`).
//
// Under Fla. Const. art. V, §§ 10-11, Circuit Judges and County Court Judges are elected in
// nonpartisan elections to six-year terms. Reads only the first two tables (Circuit Judges and
// County Judges) — specifically the `Judge` and `County` columns — while strictly excluding the
// `Senior Judges` table and discarding Judicial Assistant, Phone, and Fax columns at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-14cir-judges'] as const;

export const FL_14CIR_JUDGES_URL = 'https://www.jud14.flcourts.org/judges';

export const FL_14CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Fourteenth Judicial Circuit Judges Directory',
  publisher: 'Fourteenth Judicial Circuit of Florida',
  url: FL_14CIR_JUDGES_URL,
  hosts: ['www.jud14.flcourts.org'],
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
    'Official Fourteenth Judicial Circuit of Florida directory of sitting elected Circuit Judges and County Court Judges across Bay, Calhoun, Gulf, Holmes, Jackson, and Washington Counties. Excludes Senior Judges and drops judicial assistant, phone, and fax columns at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const FL14_COUNTIES: ReadonlySet<string> = new Set([
  'bay',
  'calhoun',
  'gulf',
  'holmes',
  'jackson',
  'washington',
]);

/** Parses the Fourteenth Judicial Circuit judges HTML page into `DirectoryRow` entries. */
export function parseFl14CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let section: 'circuit' | 'county' | 'skip' = 'circuit';

  $('h2, h3, h4, table').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'table') {
      const heading = words($(el).text()).toLowerCase();
      if (heading.includes('senior judge')) section = 'skip';
      else if (heading.includes('county judge')) section = 'county';
      else if (heading.includes('circuit judge')) section = 'circuit';
      return;
    }

    if (section === 'skip') return;
    const trs = $(el).find('tbody tr').toArray();
    if (trs.length === 0) return;

    for (const tr of trs) {
      const cells = $(tr).find('th, td').toArray();
      if (cells.length < 3) continue;
      const rawName = words($(cells[0]).text());
      const rawCounty = words($(cells[2]).text());
      if (rawName === '' || /^judge$/iu.test(rawName) || FL14_COUNTIES.has(rawName.toLowerCase())) {
        continue;
      }

      const holder = parseJudgeName(rawName);
      if (holder === null) {
        if (!/\b(?:vacant|senior)\b/iu.test(rawName)) {
          unread.push(`${section} | ${rawName}`);
        }
        continue;
      }

      if (section === 'circuit') {
        const officeTitle = 'Circuit Judge, Judicial Circuit 14';
        const key = `${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: FL_14CIR_JUDGES.key,
            unit: { state: 'FL', name: 'Florida', kind: null, county: null },
            officeTitle,
            holder,
            role: 'Circuit Judge',
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${officeTitle} | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      } else {
        const countyBase = rawCounty.replace(/\s+County$/iu, '');
        if (!FL14_COUNTIES.has(countyBase.toLowerCase())) {
          unread.push(`county | ${rawName} (${rawCounty})`);
          continue;
        }
        const countyName = `${countyBase.charAt(0).toUpperCase()}${countyBase.slice(1).toLowerCase()} County`;
        const officeTitle = `County Court Judge, ${countyName}`;
        const key = `${officeTitle}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        rows.push(
          directoryRow({
            directory: FL_14CIR_JUDGES.key,
            unit: { state: 'FL', name: countyName, kind: 'county', county: null },
            officeTitle,
            holder,
            role: 'County Court Judge',
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${officeTitle} | ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  });

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Florida Fourteenth Judicial Circuit judges directory through the fetcher. */
export async function readFl14CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_14CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_14CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl14CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 15 || parsed.rows.length > 40) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
