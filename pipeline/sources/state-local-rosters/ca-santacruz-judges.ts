// Santa Cruz County Superior Court sitting judges from the Superior Court of California, County
// of Santa Cruz Judicial Assignments directory
// (`www.santacruz.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads only `<h3>Department ...</h3>` and the first line of the following `<p>` containing
// `Hon. <Name>`, excluding vacant departments, visiting judges, and appointed Commissioners.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-santacruz-judges'] as const;

export const CA_SANTACRUZ_JUDGES_URL =
  'https://www.santacruz.courts.ca.gov/general-information/judicial-assignments';
export const CA_SANTACRUZ_MAX_JUDGES = 12;

export const CA_SANTACRUZ_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Superior Court of California, County of Santa Cruz Judicial Assignments',
  publisher: 'Superior Court of California, County of Santa Cruz',
  url: CA_SANTACRUZ_JUDGES_URL,
  hosts: ['www.santacruz.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Santa Cruz County Superior Court Judicial Assignments page. Reads only department headings and sitting judge lines, excluding vacant or visiting-judge seats and commissioners.',
};

const MAX_BYTES = 1_500_000;
const OFFICE_TITLE = 'Santa Cruz County Superior Court Judge';
const DEPT_RE = /^Department\s+[A-Za-z0-9]+$/iu;
const HON_RE = /^Hon\.\s+/iu;
const IsoDateSchema = z.iso.date();

/**
 * Parses the Santa Cruz County Superior Court Judicial Assignments HTML into sitting Judge
 * `DirectoryRow` entries.
 */
export function parseCaSantaCruzJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h3').filter((_i, el) => DEPT_RE.test(words($(el).text())));
  if (headings.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of headings.toArray()) {
    const dept = words($(el).text());
    const nextP = $(el).next('p');
    const rawHtml = nextP.html() ?? '';
    const firstPart = rawHtml.split(/<br\s*\/?>/iu)[0] ?? '';
    const firstLine = words(load(firstPart).text());
    const fullPara = words(nextP.text());

    if (firstLine === '' || isBlockedJudgeText(firstLine) || /\bcommissioner\b/iu.test(fullPara)) {
      continue;
    }
    if (!HON_RE.test(firstLine)) continue;

    const holder = parseJudgeName(firstLine);
    if (holder === null) {
      unread.push(`${dept} | ${firstLine}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_SANTACRUZ_JUDGES.key,
        unit: { state: 'CA', name: 'Santa Cruz County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${OFFICE_TITLE} | ${dept} | ${firstLine}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SANTACRUZ_MAX_JUDGES) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads Santa Cruz County Superior Court sitting judges through the fetcher. */
export async function readCaSantaCruzJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SANTACRUZ_JUDGES.key;
  const file = await fetchBody(ctx, CA_SANTACRUZ_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSantaCruzJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 6) {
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
