// Hawaii sitting appellate justices and judges from the Hawaii State Judiciary WordPress REST API
// (`https://www.courts.state.hi.us/wp-json/wp/v2/pages`). Under Haw. Const. art. VI, § 3,
// Supreme Court Justices and Intermediate Court of Appeals Judges serve ten-year appointed terms
// subject to retention by the Judicial Selection Commission.
//
// Reads only Name, Title, and Term dates (`MM/DD/YYYY – MM/DD/YYYY` normalized to strict ISO
// `YYYY-MM-DD`) from `<table class="data_table">`; the Phone Number column is completely skipped.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['hi-judiciary-judges'] as const;

export const HI_SUPREME_API_URL =
  'https://www.courts.state.hi.us/wp-json/wp/v2/pages?slug=justices&_fields=link,content';
export const HI_APPEALS_API_URL =
  'https://www.courts.state.hi.us/wp-json/wp/v2/pages?slug=judges&per_page=20&_fields=link,content';
export const HI_JUDICIARY_MIN_JUDGES = 9;

export const HI_JUDICIARY_JUDGES: DirectorySource = {
  key: 'hi-judiciary-judges',
  state: 'HI',
  name: 'Hawaii State Judiciary: Supreme Court and Intermediate Court of Appeals Roster',
  publisher: 'Hawaii State Judiciary',
  url: 'https://www.courts.state.hi.us/courts/supreme/justices',
  hosts: ['www.courts.state.hi.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'termStart', 'termEnd'],
  notes:
    'Official Hawaii State Judiciary WordPress REST API roster of sitting Hawaii Supreme Court Justices and Intermediate Court of Appeals Judges with ten-year term start and end dates. Phone column is never read.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const TERM_RANGE_RE =
  /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*[-–—]\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/u;

const WpPageSchema = z.object({
  link: z.string(),
  content: z.object({ rendered: z.string() }),
});

function toIsoDate(month: string, day: string, year: string): string | null {
  const fullYear = year.length === 2 ? `20${year}` : year;
  const iso = `${fullYear}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return IsoDateSchema.safeParse(iso).success ? iso : null;
}

/** Parses `MM/DD/YYYY – MM/DD/YYYY` or `MM/DD/YY – MM/DD/YY` into strict ISO dates. */
export function parseHiTermRange(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const m = TERM_RANGE_RE.exec(words(raw));
  if (m === null) return { termStart: null, termEnd: null };
  return {
    termStart: toIsoDate(m[1] ?? '', m[2] ?? '', m[3] ?? ''),
    termEnd: toIsoDate(m[4] ?? '', m[5] ?? '', m[6] ?? ''),
  };
}

/** Parses one Hawaii Judiciary appellate HTML table into sitting justice/judge `DirectoryRow`s. */
export function parseHiCourtTableHtml(
  html: string,
  court: {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly allowedRoleRe: RegExp;
  },
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('table.data_table tr, table tr').each((_, tr) => {
    const cells = $(tr).find('td').toArray();
    if (cells.length < 2) return;

    const rawName = words($(cells[0]).text());
    const roleText = words($(cells[1]).text());
    const termCell = cells.length >= 4 ? words($(cells[3]).text()) : '';
    if (rawName === '' || roleText === '') return;

    if (!court.allowedRoleRe.test(roleText)) return;
    if (isNonSittingJudicial(rawName) || isNonSittingJudicial(roleText)) {
      unread.push(`${court.bodyName} | ${rawName} | ${roleText}`);
      return;
    }

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${court.bodyName} | ${rawName} | ${roleText}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const { termStart, termEnd } = parseHiTermRange(termCell);
    const quote =
      termStart !== null && termEnd !== null
        ? `${court.bodyName} | ${holder.full} | ${roleText} | ${termStart} to ${termEnd}`
        : `${court.bodyName} | ${holder.full} | ${roleText}`;

    rows.push(
      directoryRow({
        directory: HI_JUDICIARY_JUDGES.key,
        unit: { state: 'HI', name: 'Hawaii', kind: null, county: null },
        officeTitle: court.officeTitle,
        bodyName: court.bodyName,
        holder,
        role: roleText,
        termStart,
        termEnd,
        termYears: 10,
        selection: 'appointed',
        sourceUrl: source.sourceUrl,
        quote,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the Hawaii Supreme Court and Intermediate Court of Appeals rosters. */
export async function readHiJudiciaryJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = HI_JUDICIARY_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const targets = [
    {
      apiUrl: HI_SUPREME_API_URL,
      linkMatch: /\/courts\/supreme\/justices/iu,
      officeTitle: 'Hawaii Supreme Court Justice',
      bodyName: 'Hawaii Supreme Court',
      allowedRoleRe: /^(?:Chief|Associate)\s+Justice$/iu,
    },
    {
      apiUrl: HI_APPEALS_API_URL,
      linkMatch: /\/courts\/appeals\/judges/iu,
      officeTitle: 'Hawaii Intermediate Court of Appeals Judge',
      bodyName: 'Hawaii Intermediate Court of Appeals',
      allowedRoleRe: /^(?:Chief|Associate)\s+Judge$/iu,
    },
  ];

  for (const target of targets) {
    const file = await fetchBody(ctx, target.apiUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'HI',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(target.apiUrl);
      else failed.push(target.apiUrl);
      continue;
    }
    documents += 1;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
    } catch {
      failed.push(target.apiUrl);
      continue;
    }
    const pages = z.array(WpPageSchema).safeParse(parsedJson);
    if (!pages.success) {
      failed.push(target.apiUrl);
      continue;
    }
    const page = pages.data.find(
      (p) => target.linkMatch.test(p.link) && p.content.rendered.includes('<table'),
    );
    if (page === undefined) {
      failed.push(target.apiUrl);
      continue;
    }
    const parsed = parseHiCourtTableHtml(page.content.rendered, target, {
      sourceUrl: page.link,
      readOn: ctx.today,
    });
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: HI_JUDICIARY_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < HI_JUDICIARY_MIN_JUDGES) {
    return { kind: 'format', directory, url: HI_JUDICIARY_JUDGES.url };
  }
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
