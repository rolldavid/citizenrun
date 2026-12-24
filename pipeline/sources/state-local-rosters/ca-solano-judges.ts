// Solano County Superior Court sitting judges from the Superior Court of California, County of
// Solano Judicial Directory (`solano.courts.ca.gov/general-information/judicial-directory`).
//
// Reads only `<p><strong>Honorable ...</strong></p>` and its immediately following role line
// (`Department N Judge`), excluding Court Commissioners, courthouse street addresses, and phone
// numbers.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-solano-judges'] as const;

export const CA_SOLANO_JUDGES_URL =
  'https://solano.courts.ca.gov/general-information/judicial-directory';
export const CA_SOLANO_MAX_JUDGES = 20;

export const CA_SOLANO_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Superior Court of California, County of Solano Judicial Directory',
  publisher: 'Superior Court of California, County of Solano',
  url: CA_SOLANO_JUDGES_URL,
  hosts: ['solano.courts.ca.gov'],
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
    'Official Solano County Superior Court Judicial Directory. Retains strictly sitting Judges and excludes appointed Court Commissioners, addresses, and telephone numbers.',
};

const MAX_BYTES = 1_500_000;
const OFFICE_TITLE = 'Solano County Superior Court Judge';
const HONORABLE_RE = /^Honorable\s+/iu;
const IsoDateSchema = z.iso.date();

/**
 * Parses the Solano County Superior Court Judicial Directory HTML into sitting Judge
 * `DirectoryRow` entries.
 */
export function parseCaSolanoJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const nameParas = $('p').filter((_i, el) => {
    const strong = words($(el).find('strong').first().text());
    return HONORABLE_RE.test(strong);
  });
  if (nameParas.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of nameParas.toArray()) {
    const rawName = words($(el).find('strong').first().text());
    const rawRole = words($(el).next('p').text());
    if (rawName === '' || rawRole === '') continue;

    if (isBlockedJudgeText(rawName) || isBlockedJudgeText(rawRole)) continue;
    if (!/\bjudge\b/iu.test(rawRole)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${rawRole}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_SOLANO_JUDGES.key,
        unit: { state: 'CA', name: 'Solano County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        role: rawRole,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${OFFICE_TITLE} | ${rawName} (${rawRole})`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SOLANO_MAX_JUDGES) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads Solano County Superior Court sitting judges through the fetcher. */
export async function readCaSolanoJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SOLANO_JUDGES.key;
  const file = await fetchBody(ctx, CA_SOLANO_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSolanoJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 12) {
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
