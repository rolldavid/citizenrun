// Iowa sitting appellate justices and judges from the official Iowa Judicial Branch website
// (`www.iowacourts.gov`):
// - Iowa Supreme Court (`/iowa-courts/supreme-court/justices/`): 7 justices.
// - Iowa Court of Appeals (`/iowa-courts/court-of-appeals/judges/`): 9 judges.
//
// Reads only `#staffdirectory_module .cms_list_item` name and title headers; biographies and
// senior/past judge pages are never read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ia-courts-appellate'] as const;

export const IA_SUPREME_URL = 'https://www.iowacourts.gov/iowa-courts/supreme-court/justices/';
export const IA_COA_URL = 'https://www.iowacourts.gov/iowa-courts/court-of-appeals/judges/';

export const IA_APPELLATE_JUDGES: DirectorySource = {
  key: 'ia-courts-appellate',
  state: 'IA',
  name: 'Iowa Judicial Branch: Supreme Court Justices and Court of Appeals Judges',
  publisher: 'Iowa Judicial Branch',
  url: IA_SUPREME_URL,
  hosts: ['www.iowacourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.iowacourts.gov/privacy-policy/',
    sentence:
      'Iowa Judicial Branch privacy policy restricts only commercial resale of submitted user info and allows public reading of judicial directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official Iowa Judicial Branch directories for the Supreme Court (7 justices) and Court of Appeals (9 judges). Parses only #staffdirectory_module name and role headers; omits biographies and contact details.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 12;
const IsoDateSchema = z.iso.date();

/** Parses one Iowa appellate directory page into `DirectoryRow` records. */
export function parseIaAppellatePage(
  html: string,
  court: { readonly officeTitle: string; readonly bodyName: string; readonly defaultRole: string },
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('#staffdirectory_module .cms_list_item').each((_, item) => {
    const rawName = words($(item).find('h2.title_header, h3.title_header').first().text());
    const roleText = words($(item).find('.cms_title').first().text()) || court.defaultRole;
    if (rawName === '' || isNonSittingJudicial(rawName) || isNonSittingJudicial(roleText)) return;

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${court.bodyName} | ${rawName} | ${roleText}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: IA_APPELLATE_JUDGES.key,
        unit: { state: 'IA', name: 'Iowa', kind: null, county: null },
        officeTitle: court.officeTitle,
        bodyName: court.bodyName,
        holder,
        role: roleText,
        sourceUrl: source.sourceUrl,
        quote: `${court.bodyName} | ${rawName} | ${roleText}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the Iowa Supreme Court and Court of Appeals directories. */
export async function readIaAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IA_APPELLATE_JUDGES.key;
  const pages = [
    {
      url: IA_SUPREME_URL,
      officeTitle: 'Justice of the Iowa Supreme Court',
      bodyName: 'Iowa Supreme Court',
      defaultRole: 'Justice',
    },
    {
      url: IA_COA_URL,
      officeTitle: 'Judge of the Iowa Court of Appeals',
      bodyName: 'Iowa Court of Appeals',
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
      state: 'IA',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseIaAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: IA_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: IA_APPELLATE_JUDGES.url };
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
