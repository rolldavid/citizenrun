// Missouri sitting elected County Clerks (Clerks of the County Commission) from the Missouri
// Association of County Clerks and Election Authorities (MACCEA) public membership directory
// (`maccea.org/membership-directory`). Under RSMo § 51.020, Missouri counties elect a Clerk of
// the County Commission for a four-year term.
//
// Reads only each county heading paragraph (`<County> County`) and the Clerk name prefix
// immediately before `, County Clerk` in the following paragraph; street addresses, P.O. boxes,
// phone numbers, and fax numbers are never parsed or retained.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-maccea-clerks'] as const;

export const MO_MACCEA_CLERKS_URL = 'https://maccea.org/membership-directory';
export const MO_MACCEA_MIN_COUNTIES = 100;

export const MO_MACCEA_CLERKS: DirectorySource = {
  key: 'mo-maccea-clerks',
  state: 'MO',
  name: 'Missouri Association of County Clerks and Election Authorities Directory',
  publisher: 'Missouri Association of County Clerks and Election Authorities',
  url: MO_MACCEA_CLERKS_URL,
  hosts: ['maccea.org'],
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
    'Single-page public directory of sitting Missouri County Clerks across Missouri counties published by MACCEA. Reads only the county heading and Clerk name before ", County Clerk"; street addresses, P.O. boxes, phones, and faxes are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const CLERK_LINE_RE = /^([^,\n\r]+(?:,\s*(?:Jr\.?|Sr\.?|II|III|IV|V))?),\s*County\s+Clerk\b/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county|director)\b/iu;

const IsoDateSchema = z.iso.date();

/** Canonical Missouri Clerk of the County Commission template title. */
export function moMacceaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of the County Commission') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Clerk of the County Commission`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeMoCounty(raw: string): string | null {
  const m = COUNTY_HEADING_RE.exec(words(raw));
  if (m?.[1] === undefined) return null;
  const base = words(m[1]);
  if (/^de\s*kalb$/iu.test(base)) return 'DeKalb County';
  if (/^mc\s*donald$/iu.test(base)) return 'McDonald County';
  if (/^st\.?\s+charles$/iu.test(base)) return 'St. Charles County';
  if (/^st\.?\s+clair$/iu.test(base)) return 'St. Clair County';
  if (/^st\.?\s+francois$/iu.test(base)) return 'St. Francois County';
  if (/^st\.?\s+louis$/iu.test(base)) return 'St. Louis County';
  if (/^ste\.?\s+genevieve$/iu.test(base)) return 'Ste. Genevieve County';
  return `${base} County`;
}

/** Parses the MACCEA Membership Directory HTML into `DirectoryRow` entries. */
export function parseMoMacceaClerksHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('p').toArray();
  if (paragraphs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let matchedHeadings = 0;

  for (let i = 0; i < paragraphs.length; i += 1) {
    const p = $(paragraphs[i]);
    const countyName = normalizeMoCounty(p.text());
    if (countyName === null) continue;
    matchedHeadings += 1;

    const next = paragraphs[i + 1];
    if (next === undefined) continue;
    const nextHtml = $(next).html() ?? '';
    const firstSegment = words(
      load(`<span>${nextHtml.split(/<br\s*\/?>/iu)[0] ?? ''}</span>`).text(),
    );
    const match = CLERK_LINE_RE.exec(firstSegment);
    if (match?.[1] === undefined) {
      unread.push(`${countyName} | non_clerk_entry`);
      continue;
    }

    const rawName = words(match[1]);
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | non_sitting`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | invalid_name:${rawName}`);
      continue;
    }

    const key = countyName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: MO_MACCEA_CLERKS.key,
        unit: { state: 'MO', name: countyName, kind: 'county', county: null },
        officeTitle: 'Clerk of the County Commission',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} | County Clerk: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (matchedHeadings === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the MACCEA Missouri County Clerks directory through the fetcher. */
export async function readMoMacceaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_MACCEA_CLERKS.key;
  const file = await fetchBody(ctx, MO_MACCEA_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseMoMacceaClerksHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < MO_MACCEA_MIN_COUNTIES) {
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
    unreadLines: withoutContact(parsed.unread),
  };
}
