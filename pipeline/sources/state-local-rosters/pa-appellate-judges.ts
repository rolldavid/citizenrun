// Pennsylvania sitting appellate and Philadelphia Municipal Court judges from the Unified
// Judicial System of Pennsylvania (`www.pacourts.us`):
// - Supreme Court of Pennsylvania (`/courts/supreme-court/supreme-court-justices`)
// - Superior Court of Pennsylvania (`/courts/superior-court/superior-court-judges`)
// - Commonwealth Court of Pennsylvania (`/courts/commonwealth-court-judges`)
// - Philadelphia Municipal Court (`/courts/minor-courts/philadelphia-municipal-court-judges`)
//
// Excludes Senior Judges sections, President Judge Emeritus cards (on Senior benches), addresses,
// phone numbers, and fax numbers. Common Pleas judges are read separately by `pa-common-pleas.ts`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-courts-appellate-municipal'] as const;

export type PaCourtPage = {
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly kind: 'appellate_cards' | 'municipal_table';
};

/** Official Pennsylvania appellate and Philadelphia Municipal Court pages matching `pa/courts.yaml`. */
export const PA_COURT_PAGES: readonly PaCourtPage[] = [
  {
    url: 'https://www.pacourts.us/courts/supreme-court/supreme-court-justices',
    officeTitle: 'Justice of the Supreme Court of Pennsylvania',
    bodyName: 'Supreme Court of Pennsylvania',
    kind: 'appellate_cards',
  },
  {
    url: 'https://www.pacourts.us/courts/superior-court/superior-court-judges',
    officeTitle: 'Judge of the Superior Court of Pennsylvania',
    bodyName: 'Superior Court of Pennsylvania',
    kind: 'appellate_cards',
  },
  {
    url: 'https://www.pacourts.us/courts/commonwealth-court-judges',
    officeTitle: 'Judge of the Commonwealth Court of Pennsylvania',
    bodyName: 'Commonwealth Court of Pennsylvania',
    kind: 'appellate_cards',
  },
  {
    url: 'https://www.pacourts.us/courts/minor-courts/philadelphia-municipal-court-judges',
    officeTitle: 'Judge of the Philadelphia Municipal Court',
    bodyName: 'Philadelphia Municipal Court',
    kind: 'municipal_table',
  },
];

export const PA_APPELLATE_JUDGES: DirectorySource = {
  key: 'pa-courts-appellate-municipal',
  state: 'PA',
  name: 'Unified Judicial System of Pennsylvania: Appellate and Philadelphia Municipal Court Judges',
  publisher: 'Unified Judicial System of Pennsylvania',
  url: PA_COURT_PAGES[0]?.url ?? 'https://www.pacourts.us/',
  hosts: ['www.pacourts.us'],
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
    'Official Unified Judicial System of Pennsylvania rosters for the Supreme Court (7), Superior Court (15), Commonwealth Court (9), and Philadelphia Municipal Court (27). Skips Senior Judges sections and omits all chambers addresses, phones, and faxes.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 45;
const IsoDateSchema = z.iso.date();

/** Parses one Pennsylvania appellate portrait-grid page or Philadelphia Municipal Court table. */
export function parsePaCourtPage(
  html: string,
  page: PaCourtPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  if (page.kind === 'municipal_table') {
    $('table tbody tr, table tr').each((_, tr) => {
      const firstCell = $(tr).find('td[headers="first_column"]').first();
      if (firstCell.length === 0) return;
      const rawName = words(firstCell.find('strong').first().text() || firstCell.text());
      if (rawName === '' || !/^Honorable\b/iu.test(rawName)) return;
      if (isNonSittingJudicial(rawName)) return;
      const holder = parseJudicialHolder(rawName);
      if (holder === null) {
        unread.push(`${page.bodyName} | ${rawName}`);
        return;
      }
      const key = holder.full.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      rows.push(
        directoryRow({
          directory: PA_APPELLATE_JUDGES.key,
          unit: { state: 'PA', name: 'Philadelphia County', kind: 'county', county: null },
          officeTitle: page.officeTitle,
          bodyName: page.bodyName,
          holder,
          sourceUrl: source.sourceUrl,
          quote: `${page.bodyName} | ${rawName}`,
          readOn: source.readOn,
        }),
      );
    });
  } else {
    // Walk h2 headings and portrait links in document order; stop/skip under "Senior" headings.
    let section = '';
    $('h2, a[title]').each((_, el) => {
      const node = $(el);
      if (node.is('h2')) {
        section = words(node.text());
        return;
      }
      if (/\bsenior\b|\bemeritus\b|\bformer\b|\bretired\b/iu.test(section)) return;
      if (!/^(?:Chief Justice|President Judge|Justices|Judges)$/iu.test(section)) return;

      const spanEl = node.find('span').first().clone();
      spanEl.find('br').replaceWith(' ');
      const spanText = words(spanEl.text())
        .replace(/[\u200B-\u200D\uFEFF]/gu, '')
        .trim();
      const attrTitle = words(node.attr('title') ?? '');
      if (spanText === '' || attrTitle === '' || !/\b(?:Justice|Judge)\b/iu.test(spanText)) return;
      // Note: PA Superior Court lists active "President Judge Emeritus" on the commissioned bench
      // under `<h2>Judges</h2>`; check only senior/retired/vacant terms on the card text.
      if (/\b(?:senior|retired|vacant|former|deceased)\b/iu.test(spanText)) return;

      const holder = parseJudicialHolder(attrTitle);
      if (holder === null) {
        unread.push(`${page.bodyName} | ${spanText}`);
        return;
      }
      const key = holder.full.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);

      const role = spanText.toLowerCase().startsWith('chief justice')
        ? 'Chief Justice'
        : spanText.toLowerCase().startsWith('president judge emeritus')
          ? 'President Judge Emeritus'
          : spanText.toLowerCase().startsWith('president judge')
            ? 'President Judge'
            : page.bodyName.includes('Supreme')
              ? 'Justice'
              : 'Judge';

      rows.push(
        directoryRow({
          directory: PA_APPELLATE_JUDGES.key,
          unit: { state: 'PA', name: 'Pennsylvania', kind: null, county: null },
          officeTitle: page.officeTitle,
          bodyName: page.bodyName,
          holder,
          role,
          sourceUrl: source.sourceUrl,
          quote: `${page.bodyName} | ${spanText}`,
          readOn: source.readOn,
        }),
      );
    });
  }

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the Pennsylvania appellate and Philadelphia Municipal Court pages. */
export async function readPaAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_APPELLATE_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of PA_COURT_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'PA',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parsePaCourtPage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: PA_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: PA_APPELLATE_JUDGES.url };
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
