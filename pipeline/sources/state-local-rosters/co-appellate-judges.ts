// Colorado sitting appellate justices and judges from the official Colorado Judicial Branch
// (`www.coloradojudicial.gov`):
// - Colorado Supreme Court (`/supreme-court/supreme-court-judges-and-staff`): 7 justices.
// - Colorado Court of Appeals (`/court-appeals/court-appeals-judges-and-staff`): 22 judges.
//
// Reads only judge name and judicial title fields from Drupal node cards; skips senior judges,
// administrative staff, and all phone numbers or chambers addresses. Trial courts are read
// separately by `co-courts.ts`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['co-courts-appellate'] as const;

export const CO_SUPREME_URL =
  'https://www.coloradojudicial.gov/supreme-court/supreme-court-judges-and-staff';
export const CO_APPEALS_URL =
  'https://www.coloradojudicial.gov/court-appeals/court-appeals-judges-and-staff';

export const CO_APPELLATE_JUDGES: DirectorySource = {
  key: 'co-courts-appellate',
  state: 'CO',
  name: 'Colorado Judicial Branch: Supreme Court Justices and Court of Appeals Judges',
  publisher: 'Colorado Judicial Branch',
  url: CO_SUPREME_URL,
  hosts: ['www.coloradojudicial.gov'],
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
    'Official Colorado Judicial Branch rosters for the Supreme Court (7 justices) and Court of Appeals (22 judges). Parses only name and judicial title fields; skips senior judges, staff, and all phone/address fields.',
};

const MAX_HTML_BYTES = 1_000_000;
const MIN_EXPECTED_JUDGES = 22;
const IsoDateSchema = z.iso.date();

const SUPREME_TITLE = /^(?:Colorado\s+)?Supreme\s+Court\s+(?:Chief\s+)?Justice$/iu;
const APPEALS_TITLE = /^(?:Colorado\s+)?Court\s+of\s+Appeals\s+(?:Chief\s+)?Judge$/iu;

/** Parses one Colorado appellate judges-and-staff page into `DirectoryRow` records. */
export function parseCoAppellatePage(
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
  const titleRx = court.kind === 'supreme' ? SUPREME_TITLE : APPEALS_TITLE;

  // Each judicial officer card has `.field--name-title` and `.field--name-field-contact-title`.
  $('.field--name-field-contact-title').each((_, titleEl) => {
    const roleText = words($(titleEl).find('.field__item').first().text() || $(titleEl).text())
      .replace(/^Title\s+/iu, '')
      .trim();
    if (!titleRx.test(roleText) || isNonSittingJudicial(roleText)) return;

    const card = $(titleEl).closest(
      'article, .views-row, .node, .card, .p-6, div:has(.field--name-title)',
    );
    const rawName = words(card.find('.field--name-title').first().text());
    if (rawName === '' || isNonSittingJudicial(rawName)) return;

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
        directory: CO_APPELLATE_JUDGES.key,
        unit: { state: 'CO', name: 'Colorado', kind: null, county: null },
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

/** Fetches and parses the Colorado Supreme Court and Court of Appeals rosters. */
export async function readCoAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CO_APPELLATE_JUDGES.key;
  const pages = [
    {
      url: CO_SUPREME_URL,
      kind: 'supreme' as const,
      officeTitle: 'Justice of the Colorado Supreme Court',
      bodyName: 'Colorado Supreme Court',
    },
    {
      url: CO_APPEALS_URL,
      kind: 'appeals' as const,
      officeTitle: 'Judge of the Colorado Court of Appeals',
      bodyName: 'Colorado Court of Appeals',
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
      state: 'CO',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseCoAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: CO_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: CO_APPELLATE_JUDGES.url };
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
