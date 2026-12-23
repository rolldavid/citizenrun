// Denver County Court sitting judges from the court's public Judicial Officers directory.
// Denver's County Court operates separately from the Colorado Judicial Branch trial-court
// pages read by `co-courts.ts`. Retains sitting Judges (including the Presiding Judge)
// and excludes appointed Magistrates and non-incumbent entries. No contact fields are read.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { coPeriod } from './co-courts.ts';
import {
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['co-denver-county-court'] as const;

export const CO_DENVER_COURTS_URL = 'https://www.denvercountycourt.org/judicial-officers/';

export const CO_DENVER_COURTS: DirectorySource = {
  key: 'co-denver-county-court',
  state: 'CO',
  name: 'Denver County Court Judicial Officers',
  publisher: 'County Court of the City and County of Denver',
  url: CO_DENVER_COURTS_URL,
  hosts: ['www.denvercountycourt.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.denvercountycourt.org/privacy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Public Judicial Officers roster of the Denver County Court. Keeps sitting County Court Judges (including Presiding Judge) and excludes appointed Magistrates; no contact data is read.',
};

const PAGE_MAX_BYTES = 2_000_000;
const OFFICER_HEADING = /^(?:Honorable|Hon\.?)\s+(.+?)\s+[–—-]\s+(.+)$/u;
const JUDGE_TITLE = /^(Presiding\s+)?Judge$/iu;
const NAME_CHARS = /^[\p{L} .'’"“”-]+(?:,\s*(?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu;
const NON_INCUMBENT =
  /\b(?:senior|assigned|retir\w*|emeritus|vacan\w*|prior|acting|interim|temporary|former|deceased|resigned|pending|judge|magistrate|clerk|counsel|administrative|court|district|president|honorable|office|staff|tbd|unknown|contact|candidate|elect|bailiff|assistant|probation|pro tem|chief)\b/iu;

/** Builds one validated Denver County Court judge DirectoryRow, or null when ineligible. */
export function coDenverJudge(full: string, rawTitle: string, day: string): DirectoryRow | null {
  if (!coPeriod(day)) return null;
  const cleanTitle = words(rawTitle);
  const titleMatch = JUDGE_TITLE.exec(cleanTitle);
  if (titleMatch === null) return null;

  const cleanName = words(full);
  const parsed = holderName(cleanName);
  if (
    !parsed?.first ||
    !parsed.last ||
    parsed.full !== cleanName ||
    !nameKey(parsed.first, parsed.last) ||
    !NAME_CHARS.test(cleanName) ||
    NON_INCUMBENT.test(cleanName)
  ) {
    return null;
  }

  const isPresiding = titleMatch[1] !== undefined;
  const role = isPresiding ? 'Presiding Judge' : null;
  const normalizedTitle = isPresiding ? 'Presiding Judge' : 'Judge';
  const row = directoryRow({
    directory: CO_DENVER_COURTS.key,
    unit: { state: 'CO', name: 'Denver', kind: 'county', county: null },
    officeTitle: 'County Court Judge',
    bodyName: 'County Court',
    holder: parsed,
    role,
    sourceUrl: CO_DENVER_COURTS_URL,
    quote: ['Denver County Court Judicial Officers', parsed.full, normalizedTitle].join(' … '),
    readOn: day,
  });
  return rowCarriesContact(row) ? null : row;
}

/**
 * Parses the Denver County Court Judicial Officers page.
 * Returns null when the page lacks the expected heading, holds no sitting judges,
 * or contains duplicate judge name keys.
 */
export function parseDenverCourtJudges(html: string, day: string): DirectoryRow[] | null {
  if (!coPeriod(day)) return null;
  const $ = load(html);
  const root = $('main').length > 0 ? $('main').first() : $('.entry-content').first();
  const h1 = words((root.length > 0 ? root.find('h1') : $('h1')).first().text());
  if (!/^Judicial Officers$/iu.test(h1)) return null;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const headings = root.length > 0 ? root.find('h3') : $('h3');

  for (const el of headings.toArray()) {
    const heading = words($(el).text());
    const match = OFFICER_HEADING.exec(heading);
    if (match === null) continue;
    const rawName = words(match[1] ?? '');
    const rawTitle = words(match[2] ?? '');
    if (!JUDGE_TITLE.test(rawTitle)) continue;

    const row = coDenverJudge(rawName, rawTitle, day);
    if (row === null || row.holder === null) return null;
    const key = nameKey(row.holder.first, row.holder.last);
    if (!key || seen.has(key)) return null;
    seen.add(key);
    rows.push(row);
  }

  return rows.length > 0 ? rows : null;
}

/** Fetches and parses the Denver County Court Judicial Officers page through the fetcher. */
export async function readDenverCourtJudges(ctx: RunContext): Promise<DirectoryRead> {
  const key = CO_DENVER_COURTS.key;
  if (!coPeriod(ctx.today)) return { kind: 'deferred', directory: key };
  const fetched = await fetchBody(ctx, CO_DENVER_COURTS_URL, {
    class: 'adapter',
    state: 'CO',
    maxBytes: PAGE_MAX_BYTES,
  });
  if (fetched.kind !== 'ok') return readFailure(key, fetched);

  const html = new TextDecoder('utf-8').decode(fetched.bytes);
  const rows = parseDenverCourtJudges(html, ctx.today);
  if (rows === null) return { kind: 'format', directory: key, url: fetched.finalUrl };

  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
