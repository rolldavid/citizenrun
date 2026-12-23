// Missouri sitting retention-elected appellate judges across the Supreme Court of Missouri and
// all three districts of the Missouri Court of Appeals (Eastern, Southern, and Western Districts)
// from the official Missouri Judicial Branch directories (`www.courts.mo.gov`).
//
// Under Mo. Const. art. V, § 25, all Supreme Court and Court of Appeals judges stand for periodic
// nonpartisan retention elections every 12 years. Reads ONLY judge biography links on the four
// official court directory pages; zero contact information is parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-appellate-judges'] as const;

export type MoAppellatePage = {
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
};

export const MO_APPELLATE_PAGES: readonly MoAppellatePage[] = [
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=133',
    officeTitle: 'Judge, Supreme Court of Missouri',
    bodyName: 'Supreme Court of Missouri',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=134',
    officeTitle: 'Judge, Missouri Court of Appeals, Eastern District',
    bodyName: 'Missouri Court of Appeals, Eastern District',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=212',
    officeTitle: 'Judge, Missouri Court of Appeals, Southern District',
    bodyName: 'Missouri Court of Appeals, Southern District',
  },
  {
    url: 'https://www.courts.mo.gov/page.jsp?id=229',
    officeTitle: 'Judge, Missouri Court of Appeals, Western District',
    bodyName: 'Missouri Court of Appeals, Western District',
  },
];

export const MO_APPELLATE_JUDGES: DirectorySource = {
  key: 'mo-appellate-judges',
  state: 'MO',
  name: 'Missouri Judicial Branch Supreme Court and Court of Appeals Judges',
  publisher: 'Supreme Court of Missouri',
  url: 'https://www.courts.mo.gov/page.jsp?id=133',
  hosts: ['www.courts.mo.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Official Missouri Judicial Branch directories covering sitting retention-elected judges of the Supreme Court of Missouri (7 seats) and the Eastern, Southern, and Western Districts of the Missouri Court of Appeals (32 seats). Zero contact info retained.',
};

const MAX_BYTES = 1_000_000;
const JUDGE_LINK_RE = /^(Chief\s+(?:Justice|Judge)|Judge|Justice)\s+(.+)$/iu;
const NAV_SKIP_RE =
  /\b(?:commentaries|education|nonpartisan|overview|biographies|former|retired|senior|commissioner)\b/iu;

const IsoDateSchema = z.iso.date();

/** Parses one Missouri appellate judge directory page into `DirectoryRow` records. */
export function parseMoAppellateHtml(
  html: string,
  page: MoAppellatePage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const links = $('a[href*="page.jsp?id="]').toArray();
  if (links.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of links) {
    const text = words($(el).text());
    if (text === '' || NAV_SKIP_RE.test(text)) continue;

    const match = JUDGE_LINK_RE.exec(text);
    if (!match?.[1] || !match[2]) continue;

    const prefix = words(match[1]);
    const rawName = words(match[2]);
    if (isBlockedJudgeText(rawName)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${text}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /^Chief\s+Justice$/iu.test(prefix)
      ? 'Chief Justice'
      : /^Chief\s+Judge$/iu.test(prefix)
        ? 'Chief Judge'
        : null;

    rows.push(
      directoryRow({
        directory: MO_APPELLATE_JUDGES.key,
        unit: { state: 'MO', name: 'Missouri', kind: null, county: null },
        officeTitle: page.officeTitle,
        bodyName: page.bodyName,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${page.bodyName} — ${text}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses all four Missouri appellate judge directory pages. */
export async function readMoAppellateJudges(
  ctx: RunContext,
  opts?: { readonly pages?: readonly MoAppellatePage[] },
): Promise<DirectoryRead> {
  const pages = opts?.pages ?? MO_APPELLATE_PAGES;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of pages) {
    const body = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MO',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseMoAppellateHtml(new TextDecoder().decode(body.bytes), page, {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(page.url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: MO_APPELLATE_JUDGES.key,
        url: refused[0] ?? MO_APPELLATE_JUDGES.url,
        status: null,
      };
    }
    return { kind: 'format', directory: MO_APPELLATE_JUDGES.key, url: MO_APPELLATE_JUDGES.url };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: MO_APPELLATE_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
