// Arkansas sitting appellate justices and judges from the official Arkansas Judiciary website
// (`arcourts.gov`):
// - Arkansas Supreme Court (`/courts/supreme-court/justices`): Chief Justice (Position 1) and
//   Associate Justices Positions 2–7.
// - Arkansas Court of Appeals (`/courts/court-of-appeals/judges`): 12 judges across Districts 1–7.
//
// Reads only justice/judge name, district, and position columns from the Drupal Views tables;
// circuit judges are read separately by `ar-courts.ts`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ar-courts-appellate'] as const;

export const AR_SUPREME_URL = 'https://arcourts.gov/courts/supreme-court/justices';
export const AR_COA_URL = 'https://arcourts.gov/courts/court-of-appeals/judges';

export const AR_APPELLATE_JUDGES: DirectorySource = {
  key: 'ar-courts-appellate',
  state: 'AR',
  name: 'Arkansas Judiciary: Supreme Court Justices and Court of Appeals Judges',
  publisher: 'Arkansas Administrative Office of the Courts',
  url: AR_SUPREME_URL,
  hosts: ['arcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Official Arkansas Judiciary directories for the Supreme Court (7 positions) and Court of Appeals (12 judges across 7 districts). Reads only name, district, and position columns; omits all contact info.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 15;
const IsoDateSchema = z.iso.date();

/** Parses the Arkansas Supreme Court justices table into `DirectoryRow` records. */
export function parseArSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('table tbody tr').each((_, tr) => {
    const text = words(
      $(tr).find('td.views-field-title, td.views-field-title-1, td:nth-child(2)').first().text() ||
        $(tr).text(),
    );
    const match = /^(Chief Justice|Associate Justice)\s+([^,]+),\s*Position\s+([1-7])\b/iu.exec(
      text,
    );
    if (match === null) return;
    const role = words(match[1] ?? '');
    const rawName = words(match[2] ?? '');
    const pos = match[3] ?? '';
    if (isNonSittingJudicial(rawName)) return;

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`AR Supreme | ${text}`);
      return;
    }
    const officeTitle =
      pos === '1' && /^Chief Justice$/iu.test(role)
        ? 'Chief Justice of the Arkansas Supreme Court'
        : `Associate Justice of the Arkansas Supreme Court, Position ${pos}`;

    const key = officeTitle.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AR_APPELLATE_JUDGES.key,
        unit: { state: 'AR', name: 'Arkansas', kind: null, county: null },
        officeTitle,
        bodyName: 'Arkansas Supreme Court',
        seat: `Position ${pos}`,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `Arkansas Supreme Court | ${role} ${rawName}, Position ${pos}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));
  return { rows, unread };
}

/** Parses the Arkansas Court of Appeals judges table into `DirectoryRow` records. */
export function parseArCoaHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('table tbody tr').each((_, tr) => {
    const nameCell = words(
      $(tr).find('td.views-field-title-1, td.views-field-title').first().text(),
    );
    const distCell = words($(tr).find('td.views-field-field-district').first().text());
    const posCell = words($(tr).find('td.views-field-field-position').first().text());
    if (nameCell === '' || distCell === '') return;

    const distMatch = /^District\s+([1-7])$/iu.exec(distCell);
    if (distMatch === null) return;
    const distNum = distMatch[1] ?? '';

    const isChief = /\(Chief Judge\)/iu.test(nameCell);
    const cleanName = words(nameCell.replace(/\s*\(Chief Judge\)\s*/iu, ''));
    if (isNonSittingJudicial(cleanName)) return;

    const holder = parseJudicialHolder(cleanName);
    if (holder === null) {
      unread.push(`AR COA | ${nameCell} | ${distCell}`);
      return;
    }

    const officeTitle = `Judge of the Arkansas Court of Appeals, District ${distNum}`;
    const seat = /^Position\s+[1-9]$/iu.test(posCell) ? posCell : null;
    const key = `${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AR_APPELLATE_JUDGES.key,
        unit: { state: 'AR', name: 'Arkansas', kind: null, county: null },
        officeTitle,
        bodyName: 'Arkansas Court of Appeals',
        seat,
        holder,
        role: isChief ? 'Chief Judge' : 'Judge',
        sourceUrl: source.sourceUrl,
        quote:
          seat === null
            ? `Arkansas Court of Appeals | ${nameCell} | ${distCell}`
            : `Arkansas Court of Appeals | ${nameCell} | ${distCell} | ${seat}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Arkansas Supreme Court and Court of Appeals directories. */
export async function readArAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AR_APPELLATE_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const [url, parser] of [
    [AR_SUPREME_URL, parseArSupremeHtml],
    [AR_COA_URL, parseArCoaHtml],
  ] as const) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'AR',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    const parsed = parser(new TextDecoder('utf-8').decode(file.bytes), {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) failed.push(url);
    else {
      rows.push(...parsed.rows);
      unread.push(...parsed.unread);
    }
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: AR_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: AR_APPELLATE_JUDGES.url };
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
