// South Carolina sitting elected County Coroners from the South Carolina Coroners' Association
// (SCCA) statewide contact directory (`https://www.southcarolinacoroners.org/sc-coroners`). Under
// S.C. Code Ann. § 17-5-10, each of South Carolina's 46 counties elects a County Coroner to a
// four-year term.
//
// Reads only the county heading (`<County> County`) and the first `<p>` (coroner full name) inside
// each Wix repeater card; phone numbers, fax numbers, email addresses, and street/P.O. Box
// addresses in subsequent `<p>` tags are completely ignored and never retained.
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
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sc-scca-coroners'] as const;

export const SC_SCCA_CORONERS_URL = 'https://www.southcarolinacoroners.org/sc-coroners';
export const SC_SCCA_MIN_COUNTIES = 42;

export const SC_SCCA_CORONERS: DirectorySource = {
  key: 'sc-scca-coroners',
  state: 'SC',
  name: "South Carolina Coroners' Association: County Coroners Directory",
  publisher: "South Carolina Coroners' Association",
  url: SC_SCCA_CORONERS_URL,
  hosts: ['www.southcarolinacoroners.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    'Single-page statewide directory of sitting elected South Carolina County Coroners across all 46 counties published by SCCA. Reads only county names, coroner names, and county coroner office links; phones, faxes, emails, and addresses are discarded at parse time.',
};

const MAX_BYTES = 2_500_000;
const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,30})\s+County$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|coroner|county|deputy)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps a South Carolina SCCA coroner row to its canonical SC county template title. */
export function scSccaCoronerTitle(unitName: string, role: string): string | null {
  if (role !== 'Coroner') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Coroner`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validCoronerPage(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (
    host === 'southcarolinacoroners.org' ||
    host.endsWith('.southcarolinacoroners.org') ||
    host === 'facebook.com' ||
    host.endsWith('.facebook.com')
  ) {
    return null;
  }
  return url;
}

/**
 * Parses the South Carolina Coroners' Association directory page into sitting County Coroner rows
 * across South Carolina's 46 counties.
 */
export function parseScSccaCoronersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = SC_SCCA_MIN_COUNTIES,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.wixui-repeater__item').toArray();
  if (cards.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const card of cards) {
    const richBlocks = $(card).find('[data-testid="richTextElement"]').toArray();
    if (richBlocks.length < 2) continue;

    let countyName: string | null = null;
    let officePage: string | null = null;
    let rawName: string | null = null;

    for (const block of richBlocks) {
      const headingText = words($(block).text());
      if (countyName === null) {
        const cm = COUNTY_HEADING_RE.exec(headingText);
        if (cm?.[1] !== undefined) {
          const rawCounty = words(cm[1]);
          const canonical = /^Williamburg$/iu.test(rawCounty) ? 'Williamsburg' : rawCounty;
          countyName = `${canonical} County`;
          const href = $(block).find('a[href]').first().attr('href');
          officePage = validCoronerPage(href);
          continue;
        }
      }
      if (/^Coroner['’]?s?\s+Office$/iu.test(headingText)) continue;

      if (countyName !== null) {
        for (const p of $(block).find('p').toArray()) {
          const pHtml = $(p).html() ?? '';
          const firstLine = words(
            load(`<div>${pHtml.split(/<br\b[^>]*>/iu)[0] ?? ''}</div>`).text(),
          );
          if (firstLine === '') continue;
          if (!/^\([pf]\)|@|\d{3}/iu.test(firstLine)) {
            rawName = firstLine.replace(/^Coroner\s+/iu, '');
            break;
          }
        }
        if (rawName !== null) break;
      }
    }

    if (countyName === null) continue;
    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;

    if (rawName === null || rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName ?? 'coroner_not_found'}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: SC_SCCA_CORONERS.key,
        unit: { state: 'SC', name: countyName, kind: 'county', county: null },
        officeTitle: 'Coroner',
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: source.sourceUrl,
        quote: `${countyName} Coroner | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the South Carolina Coroners' Association directory. */
export async function readScSccaCoroners(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SC_SCCA_CORONERS.key;
  const file = await fetchBody(ctx, SC_SCCA_CORONERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SC',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseScSccaCoronersHtml(html, {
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
