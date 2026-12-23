// Florida sitting elected Supervisors of Elections from Florida Supervisors of Elections, Inc.
// (`www.myfloridaelections.com/find-your-county-s-supervisor-of-elections`). Under Fla. Const.
// art. VIII, § 1(d), each of Florida's 67 counties elects a Supervisor of Elections for a
// four-year term.
//
// Reads only the county link, official Supervisor of Elections office URL, and supervisor name
// from each `.accordion-content p` entry; no contact fields exist in this list.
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

export const SOURCE_IDS = ['fl-fse-supervisors'] as const;

export const FL_FSE_SUPERVISORS_URL =
  'https://www.myfloridaelections.com/find-your-county-s-supervisor-of-elections';
export const FL_FSE_COUNTY_COUNT = 67;

export const FL_FSE_SUPERVISORS: DirectorySource = {
  key: 'fl-fse-supervisors',
  state: 'FL',
  name: 'Florida Supervisors of Elections Directory',
  publisher: 'Florida Supervisors of Elections, Inc.',
  url: FL_FSE_SUPERVISORS_URL,
  hosts: ['www.myfloridaelections.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.myfloridaelections.com/privacy-policy',
    sentence:
      'The Florida Supervisors of Elections Privacy Policy addresses visitor privacy with no restriction on automated reading or reuse of published supervisor listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Single-page public directory of all 67 elected Florida county Supervisors of Elections and their official election office websites. Contains only county names, supervisor names, and official office URLs.',
};

const MAX_BYTES = 1_000_000;
const COUNTY_NAME_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|supervisor|county)\b/iu;

const IsoDateSchema = z.iso.date();

/** Maps a Florida FSE supervisor row to its canonical Florida county template title. */
export function flFseSupervisorTitle(unitName: string, role: string): string | null {
  if (role !== 'Supervisor of Elections') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Supervisor of Elections`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Florida Supervisors of Elections accordion HTML into `DirectoryRow` entries.
 * Returns null if county entries are missing, have duplicate counties, or do not match
 * `expectedCount`.
 */
export function parseFlFseSupervisorsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  expectedCount: number | null = FL_FSE_COUNTY_COUNT,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const paragraphs = $('div.accordion-content p').toArray();
  if (paragraphs.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  let matchedCounties = 0;

  for (const el of paragraphs) {
    const p = $(el);
    const link = p.find('a[href]').first();
    const countyRaw = words(link.text());
    const countyMatch = COUNTY_NAME_RE.exec(countyRaw);
    if (countyMatch === null) continue;

    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);
    matchedCounties += 1;

    const fullText = words(p.text());
    const afterCounty = words(fullText.slice(countyRaw.length).replace(/^[,:\-–—\s]+/u, ''));
    const cleanName = words(afterCounty.replace(/\s*\([^)]*\)\s*$/u, ''));

    if (cleanName === '' || BLOCKED_NAME_RE.test(cleanName)) {
      unread.push(`${countyName} | ${afterCounty}`);
      continue;
    }
    const holder = holderName(cleanName);
    if (holder === null || hasUnsafeComma(cleanName, holder)) {
      unread.push(`${countyName} | ${afterCounty}`);
      continue;
    }

    const href = words(link.attr('href') ?? '');
    const officePage = officialUrl(href);

    rows.push(
      directoryRow({
        directory: FL_FSE_SUPERVISORS.key,
        unit: { state: 'FL', name: countyName, kind: 'county', county: null },
        officeTitle: 'Supervisor of Elections',
        holder,
        officePage,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName}, ${cleanName}`,
        readOn: source.readOn,
      }),
    );
  }

  if (expectedCount !== null && matchedCounties !== expectedCount) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Florida Supervisors of Elections directory through the fetcher. */
export async function readFlFseSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_FSE_SUPERVISORS.key;
  const file = await fetchBody(ctx, FL_FSE_SUPERVISORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFlFseSupervisorsHtml(html, {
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
