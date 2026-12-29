// Georgia statewide appellate courts: the 9 Justices of the Supreme Court of Georgia
// (`www.gasupreme.gov`) and the 15 Judges of the Court of Appeals of Georgia (`www.gaappeals.gov`).
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ga-supreme-court-justices', 'ga-court-of-appeals-judges'] as const;

export const GA_SUPREME_URL = 'https://www.gasupreme.gov/court-information/biographies/';
export const GA_APPEALS_URL = 'https://www.gaappeals.gov/judges/';

export const GA_APPELLATE_JUDGES: DirectorySource = {
  key: 'ga-appellate-judges',
  state: 'GA',
  name: 'Georgia Appellate Court Rosters (Supreme Court and Court of Appeals)',
  publisher: 'Supreme Court of Georgia and Court of Appeals of Georgia',
  url: GA_SUPREME_URL,
  hosts: ['www.gasupreme.gov', 'www.gaappeals.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.gaappeals.gov/privacy-policy/',
    sentence:
      'The Georgia Court of Appeals Privacy Statement addresses visitor privacy with no restriction on reading published judge rosters; no terms of use page was found on www.gasupreme.gov.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official rosters of the 9 sitting Justices of the Supreme Court of Georgia and 15 sitting Judges of the Court of Appeals of Georgia.',
};

const MAX_BYTES = 2_500_000;
const IsoDateSchema = z.iso.date();

/** Parses the Supreme Court of Georgia biographies index page into `DirectoryRow` records. */
export function parseGaSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('a[href*="/court-information/biographies/justice-"]').each((_, el) => {
    const raw = words($(el).text());
    if (raw === '') return;
    const holder = parseJudgeName(raw);
    if (holder === null) {
      unread.push(raw);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const officeTitle = 'Justice of the Supreme Court of Georgia';
    rows.push(
      directoryRow({
        directory: GA_APPELLATE_JUDGES.key,
        unit: { state: 'GA', name: 'Georgia', kind: null, county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Parses the Court of Appeals of Georgia judges index page into `DirectoryRow` records. */
export function parseGaAppealsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('figure.wp-block-image').each((_, el) => {
    const fig = $(el);
    const caption = words(fig.find('figcaption').first().text());
    const href = fig.find('a').first().attr('href') ?? '';
    if (caption === '' || !href.startsWith('https://www.gaappeals.gov/')) return;
    const holder = parseJudgeName(caption);
    if (holder === null) {
      unread.push(caption);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const officeTitle = 'Judge of the Court of Appeals of Georgia';
    rows.push(
      directoryRow({
        directory: GA_APPELLATE_JUDGES.key,
        unit: { state: 'GA', name: 'Georgia', kind: null, county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads the Georgia Supreme Court and Court of Appeals rosters through the fetcher. */
export async function readGaAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_APPELLATE_JUDGES.key;
  const scFile = await fetchBody(ctx, GA_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'GA',
  });
  if (scFile.kind !== 'ok') return readFailure(directory, scFile);

  const scParsed = parseGaSupremeHtml(new TextDecoder('utf-8').decode(scFile.bytes), {
    sourceUrl: scFile.finalUrl,
    readOn: ctx.today,
  });
  if (scParsed === null || scParsed.rows.length > 9) {
    return { kind: 'format', directory, url: GA_SUPREME_URL };
  }

  const coaFile = await fetchBody(ctx, GA_APPEALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'GA',
  });
  if (coaFile.kind !== 'ok') {
    // When the Court of Appeals host refuses or fails, return the fresh Supreme Court justices
    // so stage 9 refreshes those nine rows while keeping the previously stored fifteen appeals rows.
    const clean = cleanRows(scParsed.rows);
    const isRefused = coaFile.kind === 'refused' || coaFile.kind === 'terms_refused';
    return {
      kind: 'ok',
      directory,
      rows: clean.rows,
      counts: countsOf(clean.rows, 1, clean.droppedContact, scParsed.unread.length),
      refused: isRefused ? [GA_APPEALS_URL] : [],
      failed: isRefused ? [] : [GA_APPEALS_URL],
      unreadLines: [...scParsed.unread],
    };
  }

  const coaParsed = parseGaAppealsHtml(new TextDecoder('utf-8').decode(coaFile.bytes), {
    sourceUrl: coaFile.finalUrl,
    readOn: ctx.today,
  });
  if (coaParsed === null || coaParsed.rows.length > 15) {
    return { kind: 'format', directory, url: GA_APPEALS_URL };
  }

  const allRows = [...scParsed.rows, ...coaParsed.rows];
  const clean = cleanRows(allRows);
  const unread = [...scParsed.unread, ...coaParsed.unread];
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}
