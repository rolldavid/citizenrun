// Kentucky Supreme Court (7 districts) and Kentucky Court of Appeals (7 districts, 2 divisions
// each) sitting judges from the Kentucky Court of Justice (`www.kycourts.gov`). Complements
// `ky-courts.ts`, which covers Kentucky's Circuit and District Courts.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ky-appellate-judges'] as const;

export const KY_SUPREME_URL = 'https://www.kycourts.gov/Courts/Supreme-Court/Pages/default.aspx';
export const KY_APPEALS_URL = 'https://www.kycourts.gov/Courts/Court-of-Appeals/Pages/default.aspx';

export const KY_APPELLATE_JUDGES: DirectorySource = {
  key: 'ky-appellate-judges',
  state: 'KY',
  name: 'Kentucky Court of Justice Appellate Rosters (Supreme Court and Court of Appeals)',
  publisher: 'Kentucky Court of Justice',
  url: KY_SUPREME_URL,
  hosts: ['www.kycourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'seat', 'selection'],
  notes:
    'Official rosters of sitting Justices of the Supreme Court of Kentucky (7 districts) and Judges of the Court of Appeals of Kentucky (7 appellate districts, 14 seats). Skips vacant seats and retains no contact fields.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const ORDINALS: Readonly<Record<string, string>> = {
  '1st': 'First',
  '2nd': 'Second',
  '3rd': 'Third',
  '4th': 'Fourth',
  '5th': 'Fifth',
  '6th': 'Sixth',
  '7th': 'Seventh',
};

const SUPREME_DIST_RE = /\b([1-7](?:st|nd|rd|th))\s+Supreme\s+Court\s+District\b/iu;
const APPEALS_DIST_RE =
  /\b([1-7](?:st|nd|rd|th))\s+Appellate\s+District(?:\s+(Division\s+[12]))?\b/iu;

function parseCourtCards(
  html: string,
  court: 'supreme' | 'appeals',
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('h3').first().text());
    const heading = card.find('h4').first().clone();
    heading.find('.court-name').remove();
    const role = words(heading.text());
    const districtText = words(card.find('p').first().text());

    if (rawName === '' && districtText === '') continue;

    if (court === 'supreme') {
      const m = SUPREME_DIST_RE.exec(districtText);
      if (m === null) continue;
      const ord = ORDINALS[(m[1] ?? '').toLowerCase()];
      if (!ord) continue;
      if (isBlockedJudgeText(rawName)) continue;

      const holder = parseJudgeName(rawName);
      if (holder === null) {
        unread.push(`${districtText} | ${rawName}`);
        continue;
      }
      const officeTitle = `Justice of the Supreme Court of Kentucky, ${ord} Supreme Court District`;
      const key = `${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: KY_APPELLATE_JUDGES.key,
          unit: { state: 'KY', name: 'Kentucky', kind: null, county: null },
          officeTitle,
          holder,
          role: role || null,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${holder.full}${role ? ` (${role})` : ''}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    const m = APPEALS_DIST_RE.exec(districtText);
    if (m === null) continue;
    const ord = ORDINALS[(m[1] ?? '').toLowerCase()];
    if (!ord) continue;
    if (isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${districtText} | ${rawName}`);
      continue;
    }
    const division = m[2] ? words(m[2]) : null;
    const officeTitle = `Judge of the Court of Appeals of Kentucky, ${ord} Appellate District`;
    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: KY_APPELLATE_JUDGES.key,
        unit: { state: 'KY', name: 'Kentucky', kind: null, county: null },
        officeTitle,
        seat: division,
        holder,
        role: role || null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle}${division ? ` ${division}` : ''} | ${holder.full}${role ? ` (${role})` : ''}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Parses Kentucky Supreme Court roster HTML into `DirectoryRow` records. */
export function parseKySupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  return parseCourtCards(html, 'supreme', source);
}

/** Parses Kentucky Court of Appeals roster HTML into `DirectoryRow` records. */
export function parseKyAppealsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  return parseCourtCards(html, 'appeals', source);
}

/** Reads Kentucky Supreme Court and Court of Appeals rosters through the fetcher. */
export async function readKyAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KY_APPELLATE_JUDGES.key;
  const scFile = await fetchBody(ctx, KY_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KY',
  });
  if (scFile.kind !== 'ok') return readFailure(directory, scFile);

  const coaFile = await fetchBody(ctx, KY_APPEALS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'KY',
  });
  if (coaFile.kind !== 'ok') return readFailure(directory, coaFile);

  const scParsed = parseKySupremeHtml(new TextDecoder('utf-8').decode(scFile.bytes), {
    sourceUrl: scFile.finalUrl,
    readOn: ctx.today,
  });
  const coaParsed = parseKyAppealsHtml(new TextDecoder('utf-8').decode(coaFile.bytes), {
    sourceUrl: coaFile.finalUrl,
    readOn: ctx.today,
  });
  if (scParsed === null || coaParsed === null) {
    return { kind: 'format', directory, url: KY_SUPREME_URL };
  }

  const allRows = [...scParsed.rows, ...coaParsed.rows];
  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  if (allRows.length === 0) return { kind: 'format', directory, url: KY_SUPREME_URL };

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
