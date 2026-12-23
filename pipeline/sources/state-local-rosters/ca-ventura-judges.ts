// Ventura County, California Superior Court sitting elected judges from the official Superior
// Court of California, County of Ventura Judicial Assignments directory
// (`https://www.ventura.courts.ca.gov/judicial-assignments-ventura`).
//
// Under Cal. Const. art. VI, § 16, Superior Court Judges are elected countywide to six-year
// nonpartisan terms, whereas Court Commissioners are appointed by the court. Reads the
// `<table class="tablesorter">` Judicial Officer and Title columns, retaining strictly Judge
// entries (`Judge`, `Presiding Judge`, `Assistant Presiding Judge`, `Supervising ... Judge`) and
// excluding all Commissioners and vacancies.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-ventura-judges'] as const;

export const CA_VENTURA_JUDGES_URL =
  'https://www.ventura.courts.ca.gov/judicial-assignments-ventura';

export const CA_VENTURA_JUDGES: DirectorySource = {
  key: 'ca-ventura-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Ventura Judicial Assignments',
  publisher: 'Superior Court of California, County of Ventura',
  url: CA_VENTURA_JUDGES_URL,
  hosts: ['www.ventura.courts.ca.gov'],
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
    'Official Superior Court of California, County of Ventura judicial assignments table. Filters strictly to sitting Judge titles and excludes appointed Commissioners and vacant courtrooms; contains no personal contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const OFFICE_TITLE = 'Ventura County Superior Court Judge';

/** Parses the Ventura County Superior Court Judicial Assignments HTML into `DirectoryRow` entries. */
export function parseCaVenturaJudgesHtml(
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

  for (const tr of trs) {
    const cells = $(tr).find('td, th').toArray();
    if (cells.length < 3) continue;

    const rawName = words($(cells[1]).text());
    const rawTitle = words($(cells[2]).text());

    if (rawName === '' || rawTitle === '') continue;
    if (
      /\b(?:commissioner|referee|pro\s+tem|vacant|unassigned|tbd)\b/iu.test(
        `${rawName} ${rawTitle}`,
      )
    ) {
      continue;
    }
    if (!/\bJudge\b/iu.test(rawTitle)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${rawTitle}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_VENTURA_JUDGES.key,
        unit: { state: 'CA', name: 'Ventura County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role: rawTitle,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${OFFICE_TITLE} | ${holder.full} (${rawTitle})`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Ventura County Superior Court Judicial Assignments directory through the fetcher. */
export async function readCaVenturaJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_VENTURA_JUDGES.key;
  const file = await fetchBody(ctx, CA_VENTURA_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaVenturaJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 18 || parsed.rows.length > 45) {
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
