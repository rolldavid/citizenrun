// Mississippi sitting elected County Chancery Clerks from the Mississippi Chancery Clerks
// Association (MSCHCA) statewide directory (`www.mschca.org/directory/`). Under Miss. Const.
// art. 6, § 168, each of Mississippi's 82 counties elects a Chancery Clerk for a four-year term.
//
// Reads only the county heading (`h2`) and the member name inside the immediately following
// `.et_pb_team_member` card (`.et_pb_member_name` / `h4`); street addresses, P.O. boxes, phone
// numbers, fax numbers, and email addresses are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ms-mschca-chancery-clerks'] as const;

export const MS_MSCHCA_DIRECTORY_URL = 'https://www.mschca.org/directory/';
export const MS_COUNTY_MIN = 78;

export const MS_MSCHCA_CHANCERY_CLERKS: DirectorySource = {
  key: 'ms-mschca-chancery-clerks',
  state: 'MS',
  name: 'Mississippi Chancery Clerks Association Directory',
  publisher: 'Mississippi Chancery Clerks Association',
  url: MS_MSCHCA_DIRECTORY_URL,
  hosts: ['www.mschca.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Single-page statewide directory of sitting elected Mississippi Chancery Clerks across all 82 counties published by MSCHCA. Reads only county headings and clerk names; addresses, phones, faxes, and emails are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,30})$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county)\b/iu;

const SMALL_PARTICLES: ReadonlySet<string> = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseCounty(raw: string): string {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  const titled = cleaned
    .split(/\s+/u)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (lower === 'desoto') return 'DeSoto';
      if (idx > 0 && SMALL_PARTICLES.has(lower)) return lower;
      return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
    })
    .join(' ');
  return `${titled} County`;
}

/**
 * Parses the Mississippi Chancery Clerks Association directory HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` counties are parsed or duplicate counties appear.
 */
export function parseMsMschcaHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = MS_COUNTY_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('.et_pb_text h2').toArray();
  if (headings.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const rawCounty = words($(el).text());
    if (rawCounty === '' || !COUNTY_HEADING_RE.test(rawCounty)) continue;

    const card = $(el).closest('.et_pb_text').next('.et_pb_team_member');
    if (card.length === 0) continue;

    const countyName = titleCaseCounty(rawCounty);
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(
      card.find('.et_pb_member_name, h4').first().text() ||
        card.find('img').first().attr('alt') ||
        '',
    );
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: MS_MSCHCA_CHANCERY_CLERKS.key,
        unit: { state: 'MS', name: countyName, kind: 'county', county: null },
        officeTitle: 'Chancery Clerk',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — Chancery Clerk: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Mississippi Chancery Clerks Association directory through the fetcher. */
export async function readMsMschcaChanceryClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MS_MSCHCA_CHANCERY_CLERKS.key;
  const file = await fetchBody(ctx, MS_MSCHCA_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MS',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMsMschcaHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
