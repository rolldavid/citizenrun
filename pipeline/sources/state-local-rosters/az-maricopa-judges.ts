// Maricopa County Superior Court sitting judges from the Superior Court of Arizona in Maricopa
// County Judicial Biographies directory (`www.superiorcourt.maricopa.gov`).
//
// Reads only the `p.jo` judicial officer name and role label, retaining strictly `Superior Court
// Judge` entries while excluding Court Commissioners, Night Court Commissioners, and Special Water
// Masters. Phone numbers and courtroom locations in sibling columns are never read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-maricopa-superior-judges'] as const;

export const AZ_MARICOPA_JUDGES_URL =
  'https://www.superiorcourt.maricopa.gov/JudicialBiographies/index.asp';

export const AZ_MARICOPA_JUDGES: DirectorySource = {
  key: 'az-maricopa-superior-judges',
  state: 'AZ',
  name: 'Superior Court of Arizona in Maricopa County Judicial Biographies',
  publisher: 'Superior Court of Arizona in Maricopa County',
  url: AZ_MARICOPA_JUDGES_URL,
  hosts: ['www.superiorcourt.maricopa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official directory of sitting Superior Court Judges in Maricopa County, Arizona. Filters strictly to Superior Court Judge entries, excluding appointed Court Commissioners and Special Masters; phone numbers and courtroom locations are never parsed.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** Parses the Maricopa County Judicial Biographies HTML into `DirectoryRow` entries. */
export function parseAzMaricopaJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const entries = $('p.jo').toArray();
  if (entries.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of entries) {
    const block = $(el);
    const rawName = words(block.find('strong').first().text());
    const clone = block.clone();
    clone.find('strong').remove();
    const role = words(clone.text());

    if (role !== 'Superior Court Judge') continue;
    if (rawName === '') continue;

    const normalized = flipLastFirst(rawName);
    const holder = parseJudgeName(normalized);
    if (holder === null) {
      unread.push(`${rawName} | ${role}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const officeTitle = 'Judge of the Superior Court, Maricopa County';
    rows.push(
      directoryRow({
        directory: AZ_MARICOPA_JUDGES.key,
        unit: { state: 'AZ', name: 'Maricopa County', kind: 'county', county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${rawName} (${role})`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Maricopa County Superior Court Judicial Biographies directory through the fetcher. */
export async function readAzMaricopaJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_MARICOPA_JUDGES.key;
  const file = await fetchBody(ctx, AZ_MARICOPA_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAzMaricopaJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 50 || parsed.rows.length > 98) {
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
