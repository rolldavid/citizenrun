// Missouri sitting appellate judges from the official Missouri Courts website (`www.courts.mo.gov`):
// - Supreme Court of Missouri (`/page.jsp?id=2032`): 7 judges.
// - Missouri Court of Appeals, Eastern District (`/page.jsp?id=134`): 14 judges.
// - Missouri Court of Appeals, Southern District (`/page.jsp?id=212`): 7 judges.
// - Missouri Court of Appeals, Western District (`/page.jsp?id=229`): 11 judges.
//
// Reads only sitting Chief Justice / Chief Judge / Judge links on each appellate roster page;
// omits senior judges, clerk staff, and all contact info.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-courts-appellate'] as const;

export type MoAppellatePage = {
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
};

/** Official Missouri appellate court roster pages matching `data/templates/mo/courts.yaml`. */
export const MO_APPELLATE_PAGES: readonly MoAppellatePage[] = [
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=2032',
    officeTitle: 'Judge, Supreme Court of Missouri',
    bodyName: 'Supreme Court of Missouri',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=134',
    officeTitle: 'Judge, Missouri Court of Appeals, Eastern District',
    bodyName: 'Missouri Court of Appeals, Eastern District',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=212',
    officeTitle: 'Judge, Missouri Court of Appeals, Southern District',
    bodyName: 'Missouri Court of Appeals, Southern District',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=229',
    officeTitle: 'Judge, Missouri Court of Appeals, Western District',
    bodyName: 'Missouri Court of Appeals, Western District',
  },
];

export const MO_APPELLATE_JUDGES: DirectorySource = {
  key: 'mo-courts-appellate',
  state: 'MO',
  name: 'Missouri Courts: Supreme Court and Court of Appeals Judges',
  publisher: 'Supreme Court of Missouri',
  url: MO_APPELLATE_PAGES[0]?.url ?? 'https://www.courts.mo.gov/page.jsp?id=2032',
  hosts: ['www.courts.mo.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.mo.gov/page.jsp?id=117',
    sentence:
      'Missouri Courts website privacy policy places no restriction on automated reading of public appellate judge directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official Missouri Courts appellate judge directories covering the Supreme Court (7) and Eastern (14), Southern (7), and Western (11) Districts of the Court of Appeals. Skips senior judges and omits all contact info.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 30;
const IsoDateSchema = z.iso.date();

const MO_JUDGE_HEADING = /^(Chief Justice|Chief Judge|Judge)\s+([A-Z][\p{L}.'’ ,-]{3,70})$/u;
const NAV_NOISE =
  /\b(?:Commentaries|Education|Biographies|Directory|History|Former|Senior|Overview|Panel|Clerk|Rules)\b/iu;

/** Parses one Missouri appellate court page into sitting judge `DirectoryRow` records. */
export function parseMoAppellatePage(
  html: string,
  page: MoAppellatePage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  // Restrict to the main content area so navigation menus are ignored.
  const scope = $('#mainContent, #content, main, .main-content').first();
  const root = scope.length > 0 ? scope : $('body');

  root.find('a, h2, h3, h4, strong, p').each((_, el) => {
    const text = words($(el).text()).replace(/^\d+\s+/u, '');
    if (text === '' || text.length > 90 || NAV_NOISE.test(text) || isNonSittingJudicial(text)) {
      return;
    }
    const match = MO_JUDGE_HEADING.exec(text);
    if (match === null) return;
    const role = match[1] ?? 'Judge';
    const rawName = words(match[2] ?? '');
    if (rawName.split(' ').length < 2) return;

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${text}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MO_APPELLATE_JUDGES.key,
        unit: { state: 'MO', name: 'Missouri', kind: null, county: null },
        officeTitle: page.officeTitle,
        bodyName: page.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `${page.bodyName} | ${text}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 4 Missouri appellate court pages. */
export async function readMoAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_APPELLATE_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of MO_APPELLATE_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'MO',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseMoAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: MO_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: MO_APPELLATE_JUDGES.url };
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
