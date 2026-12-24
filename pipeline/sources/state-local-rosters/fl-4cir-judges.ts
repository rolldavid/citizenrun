// Florida Fourth Judicial Circuit (Duval, Clay, and Nassau Counties) sitting elected Circuit
// Court and County Court judges from the official Fourth Judicial Circuit website
// (`https://www.jud4.org/circuit-and-county-judges-of-the-fourth-judicial-circuit`).
//
// Under Fla. Const. art. V, §§ 10-11, Circuit Judges and County Court Judges are elected in
// nonpartisan elections to six-year terms. Reads only the county section headings (`Duval County`,
// `Clay County`, `Nassau County`), court subheadings (`Circuit Court`, `County Court`), and the
// `Division` and `Judge` columns of each table; telephone numbers, courtroom numbers, and
// procedure links are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-4cir-judges'] as const;

export const FL_4CIR_JUDGES_URL =
  'https://www.jud4.org/circuit-and-county-judges-of-the-fourth-judicial-circuit';

export const FL_4CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Fourth Judicial Circuit Judges Directory',
  publisher: 'Fourth Judicial Circuit of Florida',
  url: FL_4CIR_JUDGES_URL,
  hosts: ['www.jud4.org'],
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
    'Official Fourth Judicial Circuit of Florida directory of sitting elected Circuit Judges and County Court Judges across Duval, Clay, and Nassau Counties. Reads only county/court headings and judge names; phone numbers and courtroom numbers are discarded at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^(Duval|Clay|Nassau)\s+County$/iu;
const COURT_HEADING_RE = /^(Circuit|County)\s+Court$/iu;

/** Parses the Fourth Judicial Circuit judges HTML page into `DirectoryRow` entries. */
export function parseFl4CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentCounty: string | null = null;
  let currentCourt: 'circuit' | 'county' | null = null;

  $('h1, h2, h3, h4, h5, p, table').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag !== 'table') {
      // Ignore paragraphs inside tables.
      if ($(el).closest('table').length > 0) return;
      const text = words($(el).text());
      const ctyMatch = COUNTY_HEADING_RE.exec(text);
      if (ctyMatch?.[1]) {
        currentCounty = `${ctyMatch[1].charAt(0).toUpperCase()}${ctyMatch[1].slice(1).toLowerCase()} County`;
        currentCourt = null;
        return;
      }
      const crtMatch = COURT_HEADING_RE.exec(text);
      if (crtMatch?.[1]) {
        currentCourt = crtMatch[1].toLowerCase() === 'circuit' ? 'circuit' : 'county';
      }
      return;
    }

    if (currentCounty === null || currentCourt === null) return;

    const headers = $(el)
      .find('thead th, tr:first-child th, tr:first-child td')
      .toArray()
      .map((cell) => words($(cell).text()).toLowerCase());
    const judgeIdx = headers.findIndex((h) => h.includes('judge'));
    const divIdx = headers.findIndex((h) => h.includes('division'));
    if (judgeIdx < 0) return;

    const bodyRows =
      $(el).find('tbody tr').length > 0
        ? $(el).find('tbody tr').toArray()
        : $(el).find('tr').toArray().slice(1);

    for (const tr of bodyRows) {
      const cells = $(tr).find('td, th').toArray();
      const rawName = words($(cells[judgeIdx]).text()).replace(/\*+$/gu, '').trim();
      if (rawName === '' || /^judge$/iu.test(rawName)) continue;

      const divText = divIdx >= 0 ? words($(cells[divIdx]).text()) : '';
      const holder = parseJudgeName(rawName);
      if (holder === null) {
        if (!/\b(?:vacant|senior|magistrate|hearing\s+officer)\b/iu.test(rawName)) {
          unread.push(`${currentCounty} ${currentCourt} | ${rawName}`);
        }
        continue;
      }

      const isCircuit = currentCourt === 'circuit';
      const officeTitle = isCircuit
        ? 'Circuit Judge, Judicial Circuit 4'
        : `County Court Judge, ${currentCounty}`;
      // Duval County Court Judge is defined at state scope in fl/courts.yaml; Clay and Nassau are county-scoped.
      const unit =
        isCircuit || currentCounty === 'Duval County'
          ? { state: 'FL', name: 'Florida', kind: null, county: null }
          : { state: 'FL', name: currentCounty, kind: 'county' as const, county: null };

      const dedupeKey = `${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const role = /^CJ$/iu.test(divText)
        ? 'Chief Judge'
        : isCircuit
          ? 'Circuit Judge'
          : 'County Court Judge';

      rows.push(
        directoryRow({
          directory: FL_4CIR_JUDGES.key,
          unit,
          officeTitle,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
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

/** Reads the Florida Fourth Judicial Circuit judges directory through the fetcher. */
export async function readFl4CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_4CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_4CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl4CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 30 || parsed.rows.length > 90) {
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
