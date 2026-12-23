// Kern County, California Superior Court sitting elected judges from the official Superior Court
// of California, County of Kern Judicial Officers directory
// (`https://www.kern.courts.ca.gov/general-information/judicial-officers`).
//
// Under Cal. Const. art. VI, § 16, Superior Court Judges are elected countywide to six-year
// nonpartisan terms, whereas Court Commissioners are appointed by the court. This adapter reads
// the judicial officers table and strictly excludes Commissioners, Pro Tem officers, and vacant
// departments; no contact fields are parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-kern-judges'] as const;

export const CA_KERN_JUDGES_URL =
  'https://www.kern.courts.ca.gov/general-information/judicial-officers';

export const CA_KERN_JUDGES: DirectorySource = {
  key: 'ca-kern-judges',
  state: 'CA',
  name: 'Superior Court of California, County of Kern Judicial Officers Directory',
  publisher: 'Superior Court of California, County of Kern',
  url: CA_KERN_JUDGES_URL,
  hosts: ['www.kern.courts.ca.gov'],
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
    'Official Superior Court of California, County of Kern judicial officers directory. Retains sitting Superior Court Judges and excludes appointed Court Commissioners, referees, and vacant departments; no personal contact fields are present or parsed.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const OFFICE_TITLE = 'Kern County Superior Court Judge';

/** Parses the Kern County Superior Court Judicial Officers HTML into `DirectoryRow` entries. */
export function parseCaKernJudgesHtml(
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
    const cells = $(tr).find('th, td').toArray();
    if (cells.length < 3) continue;

    const dept = words($(cells[0]).text());
    const rawName = words($(cells[1]).text());
    const assignment = words($(cells[2]).text());

    if (rawName === '' || /^judge\/commissioner$/iu.test(rawName)) continue;
    // Exclude appointed Commissioners, Referees, Pro Tem, and vacant departments.
    if (
      /\b(?:commissioner|comm\.?|referee|pro\s+tem|vacant|unassigned|tbd)\b/iu.test(
        `${dept} ${rawName} ${assignment}`,
      )
    ) {
      continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${dept} | ${rawName}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bPresiding\s+Judge\b/iu.test(assignment)
      ? 'Presiding Judge'
      : /\bAssistant\s+Presiding\s+Judge\b/iu.test(assignment)
        ? 'Assistant Presiding Judge'
        : 'Superior Court Judge';

    rows.push(
      directoryRow({
        directory: CA_KERN_JUDGES.key,
        unit: { state: 'CA', name: 'Kern County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${OFFICE_TITLE} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Kern County Superior Court Judicial Officers directory through the fetcher. */
export async function readCaKernJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_KERN_JUDGES.key;
  const file = await fetchBody(ctx, CA_KERN_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaKernJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 20 || parsed.rows.length > 60) {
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
