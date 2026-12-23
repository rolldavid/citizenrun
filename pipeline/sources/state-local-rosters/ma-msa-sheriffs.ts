// Massachusetts sitting elected County Sheriffs from the Massachusetts Sheriffs' Association
// (`https://www.masssheriffs.org/`). Under Mass. Gen. Laws ch. 54, § 159, each of Massachusetts's
// 14 counties elects a County Sheriff to a six-year term.
//
// Reads only the county sheriff heading (`Sheriff <Name>`) from each of the 14 official county
// sheriff pages on `www.masssheriffs.org`; street addresses, phone numbers, social links, and
// biographical prose are never parsed or retained.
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

export const SOURCE_IDS = ['ma-msa-sheriffs'] as const;

export const MA_MSA_BASE_URL = 'https://www.masssheriffs.org/';
export const MA_MSA_MIN_COUNTIES = 12;

export type MaSheriffPage = {
  readonly county: string;
  readonly url: string;
};

export const MA_MSA_COUNTY_PAGES: readonly MaSheriffPage[] = [
  {
    county: 'Barnstable County',
    url: 'https://www.masssheriffs.org/barnstable-county-sheriffs-office',
  },
  {
    county: 'Berkshire County',
    url: 'https://www.masssheriffs.org/berkshire-county-sheriffs-office',
  },
  { county: 'Bristol County', url: 'https://www.masssheriffs.org/bristol-county-sheriffs-office' },
  { county: 'Dukes County', url: 'https://www.masssheriffs.org/dukes-county-sheriffs-office' },
  { county: 'Essex County', url: 'https://www.masssheriffs.org/essex-county-sheriffs-office' },
  {
    county: 'Franklin County',
    url: 'https://www.masssheriffs.org/franklin-county-sheriffs-office',
  },
  { county: 'Hampden County', url: 'https://www.masssheriffs.org/hampden-county-sheriffs-office' },
  {
    county: 'Hampshire County',
    url: 'https://www.masssheriffs.org/hampshire-county-sheriffs-office',
  },
  {
    county: 'Middlesex County',
    url: 'https://www.masssheriffs.org/middlesex-county-sheriffs-office',
  },
  {
    county: 'Nantucket County',
    url: 'https://www.masssheriffs.org/nantucket-county-sheriffs-office',
  },
  { county: 'Norfolk County', url: 'https://www.masssheriffs.org/norfolk-county-sheriffs-office' },
  {
    county: 'Plymouth County',
    url: 'https://www.masssheriffs.org/plymouth-county-sheriffs-office',
  },
  { county: 'Suffolk County', url: 'https://www.masssheriffs.org/suffolk-county-sheriffs-office' },
  {
    county: 'Worcester County',
    url: 'https://www.masssheriffs.org/worcester-county-sheriffs-office',
  },
];

export const MA_MSA_SHERIFFS: DirectorySource = {
  key: 'ma-msa-sheriffs',
  state: 'MA',
  name: "Massachusetts Sheriffs' Association County Sheriffs Directory",
  publisher: "Massachusetts Sheriffs' Association",
  url: MA_MSA_BASE_URL,
  hosts: ['www.masssheriffs.org'],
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
    "Official Massachusetts Sheriffs' Association county directory covering all 14 elected Massachusetts County Sheriffs. Reads only the county sheriff name headings and drops all office addresses and phones.",
};

const MAX_BYTES = 1_500_000;
const SHERIFF_HEADING_RE = /^Sheriff\s+(.+)$/iu;
const SHERIFF_INLINE_RE =
  /\bSheriff\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\s+(?:[A-Za-z]+\s+(?:County\s+)?)?Sheriff['’]?s\s+(?:Office|Department)\b/u;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|department|association|massachusetts)\b/iu;
const IsoDateSchema = z.iso.date();

/** Maps a Massachusetts MSA sheriff row to its canonical MA county template title. */
export function maMsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!/^[A-Za-z]+ County$/u.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses one Massachusetts Sheriffs' Association county page into a sitting Sheriff row. */
export function parseMaMsaCountyHtml(
  html: string,
  county: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { row: null, unread: null };
  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  let rawName: string | null = null;
  for (const el of $('h1, h2, h3, h4, h5, h6, p, strong').toArray()) {
    const inner = $(el).html() ?? '';
    for (const part of inner.split(/<br\b[^>]*>/iu)) {
      const text = words(load(`<div>${part}</div>`).text());
      if (text.length < 10 || text.length > 70) continue;
      const m = SHERIFF_HEADING_RE.exec(text);
      if (m?.[1] === undefined) continue;
      const candidate = words(m[1]).replace(/\s+(?:[A-Za-z]+\s+)?County$/iu, '');
      if (candidate.split(' ').length < 2 || candidate.split(' ').length > 5) continue;
      if (/\b(?:Office|Department|Association)\b/iu.test(candidate)) continue;
      rawName = candidate;
      break;
    }
    if (rawName !== null) break;
  }

  if (rawName === null) {
    const spacedHtml = ($('body').html() ?? '').replace(/>/gu, '> ');
    const bodyText = words(load(`<div>${spacedHtml}</div>`).text());
    const inlineMatch = SHERIFF_INLINE_RE.exec(bodyText);
    if (inlineMatch?.[1] !== undefined) {
      rawName = words(inlineMatch[1]);
    }
  }

  if (rawName === null) {
    return { row: null, unread: `${county} | sheriff_not_found` };
  }
  if (BLOCKED_NAME_RE.test(rawName)) {
    return { row: null, unread: `${county} | Sheriff ${rawName}` };
  }
  const holder = holderName(rawName);
  if (holder === null || hasUnsafeComma(rawName, holder)) {
    return { row: null, unread: `${county} | Sheriff ${rawName}` };
  }

  return {
    row: directoryRow({
      directory: MA_MSA_SHERIFFS.key,
      unit: { state: 'MA', name: county, kind: 'county', county: null },
      officeTitle: 'Sheriff',
      holder,
      selection: 'elected',
      sourceUrl: source.sourceUrl,
      quote: `${county} | Sheriff ${holder.full}`,
      readOn: source.readOn,
    }),
    unread: null,
  };
}

/** Fetches and parses all 14 Massachusetts County Sheriff pages from masssheriffs.org. */
export async function readMaMsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MA_MSA_SHERIFFS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of MA_MSA_COUNTY_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MA',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseMaMsaCountyHtml(html, page.county, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.row !== null) rows.push(parsed.row);
    else if (parsed.unread !== null) unread.push(parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: MA_MSA_BASE_URL };
  const clean = cleanRows(rows);
  if (clean.rows.length < MA_MSA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: MA_MSA_BASE_URL };
  }
  clean.rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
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
