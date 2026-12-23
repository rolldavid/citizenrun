// Santa Barbara County Superior Court sitting judges from the Superior Court of California,
// County of Santa Barbara Judicial Assignments directory
// (`www.santabarbara.courts.ca.gov/general-information/judicial-assignments`).
//
// Reads only `.usa-accordion__button` department headers, retaining strictly `Judge <Name>`
// assignments while excluding appointed Court Commissioners and vacant departments.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-santabarbara-judges'] as const;

export const CA_SANTABARBARA_JUDGES_URL =
  'https://www.santabarbara.courts.ca.gov/general-information/judicial-assignments';
export const CA_SANTABARBARA_MAX_JUDGES = 21;

export const CA_SANTABARBARA_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Superior Court of California, County of Santa Barbara Judicial Assignments',
  publisher: 'Superior Court of California, County of Santa Barbara',
  url: CA_SANTABARBARA_JUDGES_URL,
  hosts: ['www.santabarbara.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.santabarbara.courts.ca.gov/public-resources/privacy-statement',
    sentence:
      'The Santa Barbara Superior Court privacy statement describes server log collection with no restriction on reading or reusing public judicial assignment listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official Santa Barbara County Superior Court Judicial Assignments page. Reads only accordion headers matching Judge entries, excluding appointed Court Commissioners and vacant departments.',
};

const MAX_BYTES = 1_500_000;
const OFFICE_TITLE = 'Santa Barbara County Superior Court Judge';
const DEPT_JUDGE_RE = /^Dept\.?\s*[A-Za-z0-9-]+:\s*(.+)$/iu;
const IsoDateSchema = z.iso.date();

/**
 * Parses the Santa Barbara County Superior Court Judicial Assignments HTML into sitting Judge
 * `DirectoryRow` entries.
 */
export function parseCaSantaBarbaraJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const buttons = $('button.usa-accordion__button').toArray();
  if (buttons.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of buttons) {
    const label = words($(el).text());
    const match = DEPT_JUDGE_RE.exec(label);
    if (match === null) continue;

    const rest = words(match[1] ?? '');
    if (rest === '' || isBlockedJudgeText(rest)) continue;
    if (!/\bjudge\b/iu.test(rest)) continue;

    const holder = parseJudgeName(rest);
    if (holder === null) {
      unread.push(label);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_SANTABARBARA_JUDGES.key,
        unit: { state: 'CA', name: 'Santa Barbara County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${OFFICE_TITLE} | ${label}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SANTABARBARA_MAX_JUDGES) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads Santa Barbara County Superior Court sitting judges through the fetcher. */
export async function readCaSantaBarbaraJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SANTABARBARA_JUDGES.key;
  const file = await fetchBody(ctx, CA_SANTABARBARA_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSantaBarbaraJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 10) {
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
