// Utah sitting judges from the official Utah State Courts judicial biography directories
// (`www.utcourts.gov/en/courts/other-court-info/judges-bios/...`):
// - Utah Supreme Court
// - Utah Court of Appeals
// - Utah Business and Chancery Court
// - First through Eighth Judicial District Courts
// - First through Eighth Judicial District Juvenile Courts
//
// Reads only the `.cmp-teaser__content` title and court-description lines on each official court
// page; omits commissioners, senior judges, and all contact or biography prose.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ut-courts-judges'] as const;

export const UT_JUDGES_BASE = 'https://www.utcourts.gov/en/courts/other-court-info/judges-bios';

export type UtCourtPage = {
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
};

const UT_ORDINALS = [
  ['first', 'First'],
  ['second', 'Second'],
  ['third', 'Third'],
  ['fourth', 'Fourth'],
  ['fifth', 'Fifth'],
  ['sixth', 'Sixth'],
  ['seventh', 'Seventh'],
  ['eighth', 'Eighth'],
] as const;

/** All 19 official Utah judicial roster pages matching `data/templates/ut/courts.yaml`. */
export const UT_COURT_PAGES: readonly UtCourtPage[] = [
  {
    url: `${UT_JUDGES_BASE}/appellate-courts/supreme-court.html`,
    officeTitle: 'Justice of the Utah Supreme Court',
    bodyName: 'Utah Supreme Court',
  },
  {
    url: `${UT_JUDGES_BASE}/appellate-courts/court-of-appeals.html`,
    officeTitle: 'Judge of the Utah Court of Appeals',
    bodyName: 'Utah Court of Appeals',
  },
  {
    url: `${UT_JUDGES_BASE}/business-chancery.html`,
    officeTitle: 'Judge of the Utah Business and Chancery Court',
    bodyName: 'Utah Business and Chancery Court',
  },
  ...UT_ORDINALS.map(([slug, label]): UtCourtPage => ({
    url: `${UT_JUDGES_BASE}/district-courts/${slug}-district-court.html`,
    officeTitle: `Judge of the District Court, ${label} Judicial District`,
    bodyName: `${label} District Court`,
  })),
  ...UT_ORDINALS.map(([slug, label]): UtCourtPage => ({
    url: `${UT_JUDGES_BASE}/juvenile-courts/${slug}-district-juvenile-court.html`,
    officeTitle: `Judge of the Juvenile Court, ${label} Judicial District`,
    bodyName: `${label} District Juvenile Court`,
  })),
];

export const UT_JUDGES: DirectorySource = {
  key: 'ut-courts-judges',
  state: 'UT',
  name: 'Utah State Courts: Appellate, District, Juvenile, and Business & Chancery Judges',
  publisher: 'Utah State Courts',
  url: UT_COURT_PAGES[0]?.url ?? `${UT_JUDGES_BASE}/appellate-courts/supreme-court.html`,
  hosts: ['www.utcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.utcourts.gov/privacy.html',
    sentence:
      'Utah State Courts privacy policy states public access to court records and places no restriction on automated reading of judicial biography directory pages.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official Utah State Courts directory covering all 19 judicial benches (Supreme Court, Court of Appeals, Business & Chancery Court, 8 District Courts, 8 Juvenile Courts). Skips commissioners and senior judges; omits all contact info.',
};

const MAX_HTML_BYTES = 1_000_000;
const MIN_EXPECTED_JUDGES = 100;
const IsoDateSchema = z.iso.date();

const UT_ROLE_PREFIX =
  /^(CHIEF JUSTICE|ASSOCIATE CHIEF JUSTICE|JUSTICE|PRESIDING JUDGE|ASSOCIATE PRESIDING JUDGE|CHIEF JUDGE|JUDGE)\s+(.+)$/iu;

/** Parses one Utah State Courts judge roster page into `DirectoryRow` records. */
export function parseUtCourtPage(
  html: string,
  page: UtCourtPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('.cmp-teaser__content').each((_, el) => {
    const titleText = words($(el).find('.cmp-teaser__title').first().text());
    const descText = words($(el).find('.cmp-teaser__description').first().text());
    if (titleText === '') return;
    // Skip commissioners, senior judges, and non-judge teaser cards.
    if (isNonSittingJudicial(titleText) || isNonSittingJudicial(descText)) return;
    const match = UT_ROLE_PREFIX.exec(titleText);
    if (match === null) return;

    const rawRole = words(match[1] ?? '');
    const rawName = words(match[2] ?? '');
    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${titleText}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const role = rawRole.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());

    rows.push(
      directoryRow({
        directory: UT_JUDGES.key,
        unit: { state: 'UT', name: 'Utah', kind: null, county: null },
        officeTitle: page.officeTitle,
        bodyName: page.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: descText === '' ? `${page.bodyName} | ${titleText}` : `${titleText} | ${descText}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 19 Utah State Courts judicial directories. */
export async function readUtJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = UT_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of UT_COURT_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'UT',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseUtCourtPage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) {
    return { kind: 'fetch_error', directory, url: UT_JUDGES.url };
  }
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: UT_JUDGES.url };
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
