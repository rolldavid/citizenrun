// Maryland sitting retention-elected Supreme Court of Maryland Justices (7) and Appellate Court
// of Maryland Judges (15) from the Maryland Manual On-Line published by the Maryland State
// Archives (`msa.maryland.gov/msa/mdmanual/29ap/html/ap.html` and `30sp/html/sp.html`).
//
// Reads ONLY the sitting justices/judges list with Appellate Judicial Circuit / At Large seat and
// term-end year; excludes former judges, senior judges, committees, staff, and all contact lines.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { decodeManual } from './md.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['md-msa-appellate-judges'] as const;

export const MD_SUPREME_COURT_URL = 'https://msa.maryland.gov/msa/mdmanual/29ap/html/ap.html';
export const MD_APPELLATE_COURT_URL = 'https://msa.maryland.gov/msa/mdmanual/30sp/html/sp.html';

export const MD_MSA_APPELLATE_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MD',
  name: 'Maryland Manual On-Line: Supreme Court and Appellate Court Judges',
  publisher: 'Maryland State Archives',
  url: MD_SUPREME_COURT_URL,
  hosts: ['msa.maryland.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://msa.maryland.gov/msa/mdmanual/html/mmtoc.html',
    sentence:
      'This web site is presented for reference purposes under the doctrine of fair use. When this material is used, in whole or in part, proper citation and credit must be attributed to the Maryland State Archives.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Credit to the Maryland State Archives is required wherever the material is shown. Reads the 7 Supreme Court of Maryland Justices and 15 Appellate Court of Maryland Judges by Appellate Judicial Circuit or At Large seat with term expiration years; excludes senior/former judges and contact info.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const CIRCUIT_ORDINAL: Readonly<Record<string, string>> = Object.freeze({
  '1st': 'First',
  '2nd': 'Second',
  '3rd': 'Third',
  '4th': 'Fourth',
  '5th': 'Fifth',
  '6th': 'Sixth',
  '7th': 'Seventh',
});

function htmlToLines(html: string): string[] {
  const $ = load(html);
  $('script, style').remove();
  const raw = ($('body').html() ?? '')
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6]|tr|center|blockquote|ul|ol)>/giu, '\n');
  return load(`<div>${raw}</div>`)
    .text()
    .split(/\r?\n/u)
    .map((line) => words(line))
    .filter((line) => line !== '');
}

/**
 * Parses either the Supreme Court of Maryland page (`29ap/html/ap.html`) or Appellate Court of
 * Maryland page (`30sp/html/sp.html`) into `DirectoryRow` records.
 */
export function parseMdAppellateHtml(
  html: string,
  court: 'supreme' | 'appellate',
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  const lines = htmlToLines(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const lineRe =
    court === 'supreme'
      ? /^(.+?),\s*(Chief Justice(?:\s*\([^)]*\))?|Justice),\s*([1-7](?:st|nd|rd|th))\s+Appellate Judicial Circuit,?\s*(20\d\d)\s*$/iu
      : /^(.+?),\s*(Chief Judge(?:\s*\([^)]*\))?|Judge),\s*(?:([1-7](?:st|nd|rd|th))\s+Appellate Judicial Circuit|(At Large)),?\s*(20\d\d)\s*$/iu;

  for (const line of lines) {
    const m = lineRe.exec(line);
    if (!m) continue;

    const rawName = words(m[1] ?? '');
    const rawRole = words((m[2] ?? '').replace(/\s*\([^)]*\)/gu, ''));
    const rawCircuit = (m[3] ?? '').toLowerCase();
    const isAtLarge = court === 'appellate' && Boolean(m[4]);
    const termEnd = (court === 'supreme' ? m[4] : m[5]) ?? null;

    if (rawName === '' || isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${court} | ${rawName}`);
      continue;
    }

    let officeTitle: string;
    if (court === 'supreme') {
      const ord = CIRCUIT_ORDINAL[rawCircuit];
      if (!ord) continue;
      officeTitle = `Justice of the Supreme Court of Maryland, ${ord} Appellate Judicial Circuit`;
    } else if (isAtLarge) {
      officeTitle = 'Judge of the Appellate Court of Maryland, At Large';
    } else {
      const ord = CIRCUIT_ORDINAL[rawCircuit];
      if (!ord) continue;
      officeTitle = `Judge of the Appellate Court of Maryland, ${ord} Appellate Judicial Circuit`;
    }

    const bodyName =
      court === 'supreme' ? 'Supreme Court of Maryland' : 'Appellate Court of Maryland';
    const role = /^Chief\b/iu.test(rawRole) ? rawRole : null;

    const dedupKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: MD_MSA_APPELLATE_JUDGES.key,
        unit: { state: 'MD', name: 'Maryland', kind: null, county: null },
        officeTitle,
        bodyName,
        holder,
        role,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}: ${holder.full}${role ? ` (${role})` : ''}${termEnd ? ` (${termEnd})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses both Maryland appellate court pages from the Maryland Manual On-Line. */
export async function readMdMsaAppellateJudges(
  ctx: RunContext,
  opts?: { readonly supremeUrl?: string; readonly appellateUrl?: string },
): Promise<DirectoryRead> {
  const supremeUrl = opts?.supremeUrl ?? MD_SUPREME_COURT_URL;
  const appellateUrl = opts?.appellateUrl ?? MD_APPELLATE_COURT_URL;

  const [supBody, appBody] = await Promise.all([
    fetchBody(ctx, supremeUrl, { class: 'adapter', maxBytes: MAX_BYTES, state: 'MD' }),
    fetchBody(ctx, appellateUrl, { class: 'adapter', maxBytes: MAX_BYTES, state: 'MD' }),
  ]);

  if (supBody.kind !== 'ok') return readFailure(MD_MSA_APPELLATE_JUDGES.key, supBody);
  if (appBody.kind !== 'ok') return readFailure(MD_MSA_APPELLATE_JUDGES.key, appBody);

  const supParsed = parseMdAppellateHtml(decodeManual(supBody.bytes), 'supreme', {
    sourceUrl: supBody.finalUrl,
    readOn: ctx.today,
  });
  const appParsed = parseMdAppellateHtml(decodeManual(appBody.bytes), 'appellate', {
    sourceUrl: appBody.finalUrl,
    readOn: ctx.today,
  });

  if (supParsed === null || appParsed === null) {
    return { kind: 'format', directory: MD_MSA_APPELLATE_JUDGES.key, url: supremeUrl };
  }

  const allRows = [...supParsed.rows, ...appParsed.rows].sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact([...supParsed.unread, ...appParsed.unread]);
  return {
    kind: 'ok',
    directory: MD_MSA_APPELLATE_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 2, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
