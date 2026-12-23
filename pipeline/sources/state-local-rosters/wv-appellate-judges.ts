// West Virginia sitting appellate justices and judges from the official West Virginia Judiciary
// (`www.courtswv.gov`):
// - Supreme Court of Appeals of West Virginia (`/appellate-courts/supreme-court-of-appeals/justices-staff`): 5 justices.
// - Intermediate Court of Appeals of West Virginia (`/appellate-courts/intermediate-court-of-appeals/judges-staff`): 3 judges.
//
// Reads only the justice/judge name in the first column before `<br>` / links; staff names,
// emails, chambers rooms, addresses, and phone numbers are never parsed or retained. Trial courts
// are read separately by `wv-courts.ts`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wv-courts-appellate'] as const;

export const WV_SUPREME_URL =
  'https://www.courtswv.gov/appellate-courts/supreme-court-of-appeals/justices-staff';
export const WV_ICA_URL =
  'https://www.courtswv.gov/appellate-courts/intermediate-court-of-appeals/judges-staff';

export const WV_APPELLATE_JUDGES: DirectorySource = {
  key: 'wv-courts-appellate',
  state: 'WV',
  name: 'West Virginia Judiciary: Supreme Court of Appeals and Intermediate Court of Appeals',
  publisher: 'Supreme Court of Appeals of West Virginia',
  url: WV_SUPREME_URL,
  hosts: ['www.courtswv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official West Virginia Judiciary rosters for the Supreme Court of Appeals (5 justices) and Intermediate Court of Appeals (3 judges). Reads only the judge name before links in column 1; omits staff, emails, addresses, and phones.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 6;
const IsoDateSchema = z.iso.date();

/** Parses one West Virginia appellate court table into `DirectoryRow` records. */
export function parseWvAppellatePage(
  html: string,
  court: { readonly officeTitle: string; readonly bodyName: string; readonly defaultRole: string },
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('table tbody tr').each((_, tr) => {
    const firstTd = $(tr).children('td').first().clone();
    if (firstTd.length === 0) return;
    firstTd.find('a, br').replaceWith(' | ');
    const rawName = words((firstTd.text().split('|')[0] ?? '').trim());
    if (rawName === '' || isNonSittingJudicial(rawName)) return;

    const match = /^(Chief Justice|Justice|Chief Judge|Judge)\s+(.+)$/iu.exec(rawName);
    if (match === null) return;
    const role = words(match[1] ?? court.defaultRole);
    const holder = parseJudicialHolder(match[2] ?? '');
    if (holder === null) {
      unread.push(`${court.bodyName} | ${rawName}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: WV_APPELLATE_JUDGES.key,
        unit: { state: 'WV', name: 'West Virginia', kind: null, county: null },
        officeTitle: court.officeTitle,
        bodyName: court.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `${court.bodyName} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the West Virginia Supreme Court of Appeals and ICA pages. */
export async function readWvAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WV_APPELLATE_JUDGES.key;
  const pages = [
    {
      url: WV_SUPREME_URL,
      officeTitle: 'Justice of the Supreme Court of Appeals of West Virginia',
      bodyName: 'Supreme Court of Appeals of West Virginia',
      defaultRole: 'Justice',
    },
    {
      url: WV_ICA_URL,
      officeTitle: 'Judge of the Intermediate Court of Appeals of West Virginia',
      bodyName: 'Intermediate Court of Appeals of West Virginia',
      defaultRole: 'Judge',
    },
  ];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of pages) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'WV',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseWvAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: WV_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: WV_APPELLATE_JUDGES.url };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
