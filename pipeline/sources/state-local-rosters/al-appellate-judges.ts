// Alabama sitting appellate justices and judges from the official Alabama Judicial System
// (`judicial.alabama.gov`):
// - Supreme Court of Alabama (`/Appellate/SupremeCourt`): Chief Justice + 8 Associate Justices.
// - Alabama Court of Civil Appeals (`/Appellate/CivilAppeals`): 5 judges.
// - Alabama Court of Criminal Appeals (`/Appellate/CriminalAppeals`): 5 judges.
//
// Reads only the `.archive_widget.list_widget` member list on each appellate page; biographies
// and contact information are never read or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['al-judicial-appellate'] as const;

export type AlAppellatePage = {
  readonly url: string;
  readonly bodyName: string;
  readonly chiefTitle: string;
  readonly memberTitle: string;
};

/** Official Alabama appellate court roster pages matching `data/templates/al/courts.yaml`. */
export const AL_APPELLATE_PAGES: readonly AlAppellatePage[] = [
  {
    url: 'https://judicial.alabama.gov/Appellate/SupremeCourt',
    bodyName: 'Supreme Court of Alabama',
    chiefTitle: 'Chief Justice of the Supreme Court of Alabama',
    memberTitle: 'Associate Justice of the Supreme Court of Alabama',
  },
  {
    url: 'https://judicial.alabama.gov/Appellate/CivilAppeals',
    bodyName: 'Alabama Court of Civil Appeals',
    chiefTitle: 'Judge of the Alabama Court of Civil Appeals',
    memberTitle: 'Judge of the Alabama Court of Civil Appeals',
  },
  {
    url: 'https://judicial.alabama.gov/Appellate/CriminalAppeals',
    bodyName: 'Alabama Court of Criminal Appeals',
    chiefTitle: 'Judge of the Alabama Court of Criminal Appeals',
    memberTitle: 'Judge of the Alabama Court of Criminal Appeals',
  },
];

export const AL_APPELLATE_JUDGES: DirectorySource = {
  key: 'al-judicial-appellate',
  state: 'AL',
  name: 'Alabama Judicial System: Supreme Court, Civil Appeals, and Criminal Appeals',
  publisher: 'Alabama Administrative Office of Courts',
  url: AL_APPELLATE_PAGES[0]?.url ?? 'https://judicial.alabama.gov/Appellate/SupremeCourt',
  hosts: ['judicial.alabama.gov'],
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
    'Official Alabama Judicial System rosters for the Supreme Court (1 Chief Justice + 8 Associate Justices), Court of Civil Appeals (5), and Court of Criminal Appeals (5). Reads only the Members of the Court widget; omits all contact info.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 15;
const IsoDateSchema = z.iso.date();

/** Parses one Alabama appellate court page's `Members of the Court` widget into `DirectoryRow` records. */
export function parseAlAppellatePage(
  html: string,
  page: AlAppellatePage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const widget = $('.archive_widget.list_widget').first();
  if (widget.length === 0) return { rows: [], unread: [] };

  let section = '';
  widget.find('b, strong, a[href*="/CourtMemberBio/"]').each((_, el) => {
    const node = $(el);
    if (node.is('b, strong')) {
      section = words(node.text());
      return;
    }
    const rawName = words(node.text());
    if (rawName === '' || isNonSittingJudicial(rawName) || isNonSittingJudicial(section)) return;

    const isChief = /^(?:Chief Justice|Presiding Judge)$/iu.test(section);
    const officeTitle = isChief ? page.chiefTitle : page.memberTitle;
    const role = isChief
      ? section
      : page.bodyName.includes('Supreme')
        ? 'Associate Justice'
        : 'Judge';

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${section} | ${rawName}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AL_APPELLATE_JUDGES.key,
        unit: { state: 'AL', name: 'Alabama', kind: null, county: null },
        officeTitle,
        bodyName: page.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `${page.bodyName} | ${role} | ${rawName}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 3 Alabama appellate court roster pages. */
export async function readAlAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AL_APPELLATE_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of AL_APPELLATE_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'AL',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseAlAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: AL_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: AL_APPELLATE_JUDGES.url };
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
