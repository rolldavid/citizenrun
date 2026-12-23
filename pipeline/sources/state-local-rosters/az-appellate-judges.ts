// Arizona Supreme Court sitting Justices (`www.azcourts.gov/meetthejustices`) and single-seat
// county Superior Court Presiding Judges (`www.azcourts.gov/pjs` for Apache, Graham, Greenlee,
// and La Paz counties). Skips temporary/acting assignments and retains no contact fields.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-supreme-and-pjs'] as const;

export const AZ_SUPREME_URL = 'https://www.azcourts.gov/meetthejustices';
export const AZ_PJS_URL = 'https://www.azcourts.gov/pjs';

export const AZ_APPELLATE_JUDGES: DirectorySource = {
  key: 'az-supreme-and-pjs',
  state: 'AZ',
  name: 'Arizona Judicial Branch Supreme Court Justices and Presiding Judges',
  publisher: 'Arizona Supreme Court',
  url: AZ_SUPREME_URL,
  hosts: ['www.azcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Arizona Judicial Branch rosters of the 7 sitting Arizona Supreme Court Justices and the Presiding Judges of Arizona single-seat county Superior Courts (Apache, Graham, Greenlee, La Paz). Skips temporary presiding judges.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const SUPREME_HEADING_RE = /^(Chief Justice|Vice Chief Justice|Justice)\s+(.+)$/u;
const PJ_NAME_RE = /^Judge\s+(.+)$/u;

const SINGLE_SEAT_COUNTIES = new Set(['Apache', 'Graham', 'Greenlee', 'La Paz']);

/** Parses the Arizona Supreme Court Meet the Justices HTML into `DirectoryRow` records. */
export function parseAzSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('table td strong').each((_, el) => {
    const text = words($(el).text());
    const match = SUPREME_HEADING_RE.exec(text);
    if (match === null) return;
    const role = match[1] ?? 'Justice';
    const rawName = words(match[2] ?? '');
    if (isBlockedJudgeText(rawName)) return;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(text);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const officeTitle = 'Justice, Arizona Supreme Court';
    rows.push(
      directoryRow({
        directory: AZ_APPELLATE_JUDGES.key,
        unit: { state: 'AZ', name: 'Arizona', kind: null, county: null },
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${text}`,
        readOn: source.readOn,
      }),
    );
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Parses Arizona's Presiding Judges directory for single-seat county Superior Court judges. */
export function parseAzSingleSeatPjsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('div.card-grid--item').toArray();
  if (items.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of items) {
    const card = $(el);
    const countyBase = words(card.find('.card-grid--title').first().text());
    if (!SINGLE_SEAT_COUNTIES.has(countyBase)) continue;

    const paragraphs = card
      .find('.card-grid--content p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter((t) => t !== '');
    const judgeLine = paragraphs.find((t) => PJ_NAME_RE.test(t));
    if (!judgeLine) continue;
    if (isBlockedJudgeText(judgeLine)) continue;

    const match = PJ_NAME_RE.exec(judgeLine);
    const rawName = words(match?.[1] ?? '');
    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${countyBase} | ${judgeLine}`);
      continue;
    }

    const countyName = `${countyBase} County`;
    const officeTitle = `Judge of the Superior Court, ${countyName}`;
    const key = `${countyName}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: AZ_APPELLATE_JUDGES.key,
        unit: { state: 'AZ', name: countyName, kind: 'county', county: null },
        officeTitle,
        holder,
        role: 'Presiding Judge',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${judgeLine}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

/** Reads Arizona Supreme Court Justices and single-seat Superior Court Presiding Judges. */
export async function readAzAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_APPELLATE_JUDGES.key;
  const scFile = await fetchBody(ctx, AZ_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (scFile.kind !== 'ok') return readFailure(directory, scFile);

  const scParsed = parseAzSupremeHtml(new TextDecoder('utf-8').decode(scFile.bytes), {
    sourceUrl: scFile.finalUrl,
    readOn: ctx.today,
  });
  if (scParsed === null || scParsed.rows.length > 7) {
    return { kind: 'format', directory, url: scFile.finalUrl };
  }

  const allRows = [...scParsed.rows];
  const unread = [...scParsed.unread];
  const failed: string[] = [];
  let documents = 1;

  const pjsFile = await fetchBody(ctx, AZ_PJS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (pjsFile.kind === 'ok') {
    documents += 1;
    const pjsParsed = parseAzSingleSeatPjsHtml(new TextDecoder('utf-8').decode(pjsFile.bytes), {
      sourceUrl: pjsFile.finalUrl,
      readOn: ctx.today,
    });
    if (pjsParsed !== null) {
      allRows.push(...pjsParsed.rows);
      unread.push(...pjsParsed.unread);
    }
  } else {
    failed.push(AZ_PJS_URL);
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused: [],
    failed,
    unreadLines: unread,
  };
}
