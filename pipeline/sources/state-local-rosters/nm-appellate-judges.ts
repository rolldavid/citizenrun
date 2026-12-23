// New Mexico sitting appellate justices and judges from the official New Mexico Courts websites:
// - New Mexico Supreme Court (`supremecourt.nmcourts.gov/about-this-court/supreme-court-justices/`): 5 justices.
// - New Mexico Court of Appeals (`coa.nmcourts.gov/about/judges/`): 10 judges.
//
// Reads only heading elements naming sitting justices and judges; courthouse addresses, phone
// numbers, mailing addresses, and biographical prose are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['nm-courts-appellate'] as const;

export const NM_SUPREME_URL =
  'https://supremecourt.nmcourts.gov/about-this-court/supreme-court-justices/';
export const NM_COA_URL = 'https://coa.nmcourts.gov/about/judges/';

export const NM_APPELLATE_JUDGES: DirectorySource = {
  key: 'nm-courts-appellate',
  state: 'NM',
  name: 'New Mexico Courts: Supreme Court Justices and Court of Appeals Judges',
  publisher: 'New Mexico Administrative Office of the Courts',
  url: NM_SUPREME_URL,
  hosts: ['supremecourt.nmcourts.gov', 'coa.nmcourts.gov'],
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
    'Official New Mexico Judicial Branch rosters for the Supreme Court (5 justices) and Court of Appeals (10 judges). Parses only judge name headings; omits addresses, phone numbers, and biography text.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 12;
const IsoDateSchema = z.iso.date();

const NAV_HEADING =
  /^(?:About the Courts|Supreme Court|Court of Appeals|District Court|Magistrate Court|Bernalillo County Metropolitan Court|Municipal Court|Probate Court|Chief Judge|Chief Justice|Judges|Supreme Court Justices|Address|Mailing Address|Contact)$/iu;

/** Parses the New Mexico Supreme Court or Court of Appeals roster page into `DirectoryRow` records. */
export function parseNmAppellatePage(
  html: string,
  court: {
    readonly kind: 'supreme' | 'appeals';
    readonly officeTitle: string;
    readonly bodyName: string;
  },
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('h2, h3').each((_, el) => {
    const heading = words($(el).text());
    if (heading === '' || heading.length > 80 || NAV_HEADING.test(heading)) return;
    if (isNonSittingJudicial(heading)) return;

    if (court.kind === 'supreme' && !/^(?:Chief Justice|Justice)\s+/iu.test(heading)) return;

    const role = /^Chief Justice\b/iu.test(heading)
      ? 'Chief Justice'
      : /^Chief Judge\b/iu.test(heading)
        ? 'Chief Judge'
        : court.kind === 'supreme'
          ? 'Justice'
          : 'Judge';

    const holder = parseJudicialHolder(heading);
    if (holder === null) {
      if (/\b(?:Justice|Judge)\b/iu.test(heading)) unread.push(`${court.bodyName} | ${heading}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: NM_APPELLATE_JUDGES.key,
        unit: { state: 'NM', name: 'New Mexico', kind: null, county: null },
        officeTitle: court.officeTitle,
        bodyName: court.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `${court.bodyName} | ${heading}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the New Mexico Supreme Court and Court of Appeals pages. */
export async function readNmAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NM_APPELLATE_JUDGES.key;
  const pages = [
    {
      url: NM_SUPREME_URL,
      kind: 'supreme' as const,
      officeTitle: 'Justice of the New Mexico Supreme Court',
      bodyName: 'New Mexico Supreme Court',
    },
    {
      url: NM_COA_URL,
      kind: 'appeals' as const,
      officeTitle: 'Judge of the New Mexico Court of Appeals',
      bodyName: 'New Mexico Court of Appeals',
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
      state: 'NM',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseNmAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: NM_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: NM_APPELLATE_JUDGES.url };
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
