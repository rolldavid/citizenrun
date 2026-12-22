// Ohio sitting elected County Auditors from the County Auditors' Association of Ohio (CAAO)
// Directory of County Auditors (`caao.org/auditors-directory/`). Under Ohio Revised Code § 319.01,
// each Ohio county elects a County Auditor for a four-year term (Summit County uses a Fiscal
// Officer under its county charter).
//
// Reads only the county heading (`span.org.fn`) and the Auditor contact name (`span.contact-given-name`
// and `span.contact-family-name` inside `.cn-contact-block`) across paginated directory pages;
// street addresses, phone numbers, fax numbers, and email addresses are never parsed or retained.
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

export const SOURCE_IDS = ['oh-caao-auditors'] as const;

export const OH_CAAO_DIRECTORY_URL = 'https://caao.org/auditors-directory/';
export const OH_CAAO_MIN_COUNTIES = 85;
const MAX_PAGES = 10;

export const OH_CAAO_AUDITORS: DirectorySource = {
  key: 'oh-caao-auditors',
  state: 'OH',
  name: "County Auditors' Association of Ohio Directory of County Auditors",
  publisher: "County Auditors' Association of Ohio",
  url: OH_CAAO_DIRECTORY_URL,
  hosts: ['caao.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public paginated directory of Ohio county auditors across Ohio counties. Reads only county name and auditor name from each .cn-entry card; street addresses, phones, faxes, and emails are never parsed or retained.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,40})\s+County$/iu;
const AUDITOR_LABEL_RE = /^(?:County\s+)?Auditor$/iu;
const CREDENTIAL_SUFFIX_RE =
  /(?:,?\s+(?:CPA|CFE|CGFM|Ph\.?D\.?|MBA|MPA|JD|J\.D\.|Esq\.?|Esquire|CFP|CIA|CISA))+$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|auditor|fiscal\s+officer|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps an Ohio CAAO county auditor row to its canonical Ohio county template title. */
export function ohCaaoAuditorTitle(unitName: string, role: string): string | null {
  if (role !== 'Auditor') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Auditor`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Discovers the maximum pagination page number linked on page 1 of the CAAO directory. */
export function maxOhCaaoPage(html: string): number {
  const $ = load(html);
  let maxPage = 1;
  for (const el of $('a[href]').toArray()) {
    const href = ($(el).attr('href') ?? '').trim();
    const match = /\/auditors-directory\/pg\/(\d+)\/?$/iu.exec(href);
    if (match === null) continue;
    const pageNum = Number.parseInt(match[1] ?? '', 10);
    if (Number.isInteger(pageNum) && pageNum > maxPage && pageNum <= MAX_PAGES) {
      maxPage = pageNum;
    }
  }
  return maxPage;
}

/** Parses one HTML page of the CAAO directory into `DirectoryRow` entries. */
export function parseOhCaaoAuditorsPageHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const entries = $('div.cn-entry').toArray();
  if (entries.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of entries) {
    const entry = $(el);
    const countyRaw = words(
      entry.find('h3 span.org.fn').first().text() ||
        entry.find('span.organization-name').first().text(),
    );
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) {
      unread.push(`invalid_county:${countyRaw}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;

    const contact = entry.find('span.cn-contact-block').first();
    const label = words(contact.find('span.contact-label').first().text());
    const given = words(contact.find('span.contact-given-name').first().text());
    const family = words(contact.find('span.contact-family-name').first().text());
    const rawName = words(`${given} ${family}`).replace(CREDENTIAL_SUFFIX_RE, '').trim();

    if (label !== '' && !AUDITOR_LABEL_RE.test(label)) {
      unread.push(`${countyName} | ${label}`);
      continue;
    }
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${label || 'Auditor'}: ${rawName}`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: OH_CAAO_AUDITORS.key,
        unit: { state: 'OH', name: countyName, kind: 'county', county: null },
        officeTitle: 'Auditor',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | Auditor: ${rawName}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Reads all pages of the Ohio CAAO County Auditors directory through the fetcher. */
export async function readOhCaaoAuditors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OH_CAAO_AUDITORS.key;
  const first = await fetchBody(ctx, OH_CAAO_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OH',
  });
  if (first.kind !== 'ok') return readFailure(directory, first);

  const firstHtml = new TextDecoder('utf-8').decode(first.bytes);
  const totalPages = maxOhCaaoPage(firstHtml);
  const firstParsed = parseOhCaaoAuditorsPageHtml(firstHtml, {
    sourceUrl: first.finalUrl,
    readOn: ctx.today,
  });
  if (firstParsed === null) {
    return { kind: 'format', directory, url: first.finalUrl };
  }

  const seen = new Set<string>();
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [...firstParsed.unread];
  for (const row of firstParsed.rows) {
    const key = row.unit.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      allRows.push(row);
    }
  }

  let pagesRead = 1;
  for (let page = 2; page <= totalPages; page += 1) {
    const url = `${OH_CAAO_DIRECTORY_URL}pg/${String(page)}/`;
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'OH',
    });
    if (res.kind !== 'ok') return readFailure(directory, res);
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(res.bytes);
    const parsed = parseOhCaaoAuditorsPageHtml(html, {
      sourceUrl: res.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) return { kind: 'format', directory, url: res.finalUrl };
    allUnread.push(...parsed.unread);
    for (const row of parsed.rows) {
      const key = row.unit.name.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        allRows.push(row);
      }
    }
  }

  if (allRows.length < OH_CAAO_MIN_COUNTIES) {
    return { kind: 'format', directory, url: first.finalUrl };
  }
  allRows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, clean.droppedContact, allUnread.length),
    refused: [],
    failed: [],
    unreadLines: allUnread,
  };
}
