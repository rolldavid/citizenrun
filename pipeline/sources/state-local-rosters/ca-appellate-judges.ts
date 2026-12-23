// California sitting retention-elected appellate justices across the Supreme Court of California
// and all six districts of the California Courts of Appeal from the official Judicial Branch of
// California websites (`supreme.courts.ca.gov` and `appellate.courts.ca.gov`).
//
// Under Cal. Const. art. VI, § 16(a), Supreme Court and Court of Appeal justices stand for
// periodic nonpartisan retention elections every 12 years. Reads ONLY current justice headings
// (stopping before any `Former Justices` section); zero contact info is parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, withoutContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-appellate-judges'] as const;

export type CaAppellatePage = {
  readonly kind: 'supreme' | 'coa';
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
};

export const CA_APPELLATE_PAGES: readonly CaAppellatePage[] = [
  {
    kind: 'supreme',
    url: 'https://supreme.courts.ca.gov/about-court/justices-court',
    officeTitle: 'Justice of the Supreme Court of California',
    bodyName: 'Supreme Court of California',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/1dca/justices',
    officeTitle: 'Justice of the Court of Appeal, First Appellate District',
    bodyName: 'California Court of Appeal, First Appellate District',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/2dca/justices',
    officeTitle: 'Justice of the Court of Appeal, Second Appellate District',
    bodyName: 'California Court of Appeal, Second Appellate District',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/3dca/justices',
    officeTitle: 'Justice of the Court of Appeal, Third Appellate District',
    bodyName: 'California Court of Appeal, Third Appellate District',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/4dca/justices',
    officeTitle: 'Justice of the Court of Appeal, Fourth Appellate District',
    bodyName: 'California Court of Appeal, Fourth Appellate District',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/5dca/justices',
    officeTitle: 'Justice of the Court of Appeal, Fifth Appellate District',
    bodyName: 'California Court of Appeal, Fifth Appellate District',
  },
  {
    kind: 'coa',
    url: 'https://appellate.courts.ca.gov/district-courts/6dca/justices',
    officeTitle: 'Justice of the Court of Appeal, Sixth Appellate District',
    bodyName: 'California Court of Appeal, Sixth Appellate District',
  },
];

export const CA_APPELLATE_JUDGES: DirectorySource = {
  key: 'ca-appellate-judges',
  state: 'CA',
  name: 'Judicial Branch of California Supreme Court and Courts of Appeal Justices',
  publisher: 'Judicial Branch of California',
  url: 'https://supreme.courts.ca.gov/about-court/justices-court',
  hosts: ['supreme.courts.ca.gov', 'appellate.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.ca.gov/11529.htm',
    sentence:
      'Judicial Council of California terms of use contain no restriction on automated reading or noncommercial civic reuse of public judicial directories.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Judicial Branch of California directories covering sitting retention-elected Justices of the Supreme Court of California (7 seats) and all six Courts of Appeal districts (~105 seats). Stops before Former Justices sections and retains zero contact data.',
};

const MAX_BYTES = 1_500_000;
const DIVISION_RE = /^Division\s+(One|Two|Three|Four|Five|Six|Seven|Eight|[1-8])$/iu;
const SKIP_HEADING_RE =
  /^(?:Breadcrumb|Current\s+Justices|Justices(?:\s+of\s+the\s+Court)?|Chief\s+Justice|Associate\s+Justices|Meet\s+the\s+Justices|About\s+the\s+Court|Supreme\s+Court|District\s+Courts?\s+of\s+Appeal|First|Second|Third|Fourth|Fifth|Sixth|Court\s+Information|Contact|Resources|Navigation|Search|Menu)$/iu;

const IsoDateSchema = z.iso.date();

/** Parses one California Supreme Court or Court of Appeal justices page. */
export function parseCaAppellateHtml(
  html: string,
  page: CaAppellatePage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('main').first().length > 0 ? $('main').first() : $('body');
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  if (page.kind === 'supreme') {
    // Supreme Court justices appear in submenu/bio links (`Chief Justice ...`, `Associate Justice ...`).
    $('a[href*="/about-court/justices-court/"]').each((_, el) => {
      const linkText = words($(el).text());
      const m = /^(Chief\s+Justice|Associate\s+Justice)\s+(.+)$/iu.exec(linkText);
      if (!m?.[1] || !m[2] || isBlockedJudgeText(m[2])) return;
      const holder = parseJudgeName(m[2]);
      if (holder === null) return;
      const key = holder.full.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      const role = /^Chief\b/iu.test(m[1]) ? 'Chief Justice' : 'Associate Justice';
      rows.push(
        directoryRow({
          directory: CA_APPELLATE_JUDGES.key,
          unit: { state: 'CA', name: 'California', kind: null, county: null },
          officeTitle: page.officeTitle,
          bodyName: page.bodyName,
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${page.bodyName} — ${linkText}`,
          readOn: source.readOn,
        }),
      );
    });
    // Chief Justice is often introduced in prose (`Chief Justice Patricia Guerrero is...`)
    // rather than inside the Associate Justices submenu.
    const mainText = words(root.text());
    const cjMatch =
      /\bChief\s+Justice\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){1,3})\s+is\b/u.exec(mainText);
    if (cjMatch?.[1]) {
      const holder = parseJudgeName(cjMatch[1]);
      if (holder !== null && !seen.has(holder.full.toLowerCase())) {
        seen.add(holder.full.toLowerCase());
        rows.push(
          directoryRow({
            directory: CA_APPELLATE_JUDGES.key,
            unit: { state: 'CA', name: 'California', kind: null, county: null },
            officeTitle: page.officeTitle,
            bodyName: page.bodyName,
            holder,
            role: 'Chief Justice',
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${page.bodyName} — Chief Justice ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      }
    }
  }

  let currentDivision: string | null = null;
  const headings = root.find('h2, h3, h4').toArray();
  for (const el of headings) {
    const text = words($(el).text());
    if (text === '') continue;
    if (/^Former\s+Justices\b/iu.test(text)) break;
    if (SKIP_HEADING_RE.test(text)) continue;

    const divMatch = DIVISION_RE.exec(text);
    if (divMatch?.[1]) {
      currentDivision = `Division ${divMatch[1]}`;
      continue;
    }

    // Ignore non-name headings (e.g. headings with colons, digits, or navigation phrases).
    if (
      text.includes(':') ||
      /\d/u.test(text) ||
      /\b(?:court|district|division|calendar|rules|forms|program|clerk|contact|about|overview|news|bio|read\s+more|justices|judges|opinions|library|careers|accessibility|privacy)\b/iu.test(
        text,
      )
    ) {
      continue;
    }

    if (isBlockedJudgeText(text)) continue;

    const holder = parseJudgeName(text);
    if (holder === null) continue;

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_APPELLATE_JUDGES.key,
        unit: { state: 'CA', name: 'California', kind: null, county: null },
        officeTitle: page.officeTitle,
        bodyName: page.bodyName,
        seat: currentDivision,
        holder,
        role: null,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${page.bodyName}${currentDivision ? ` (${currentDivision})` : ''} — ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses all seven California appellate justice directory pages. */
export async function readCaAppellateJudges(
  ctx: RunContext,
  opts?: { readonly pages?: readonly CaAppellatePage[] },
): Promise<DirectoryRead> {
  const pages = opts?.pages ?? CA_APPELLATE_PAGES;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of pages) {
    const body = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'CA',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseCaAppellateHtml(new TextDecoder().decode(body.bytes), page, {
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
        directory: CA_APPELLATE_JUDGES.key,
        url: refused[0] ?? CA_APPELLATE_JUDGES.url,
        status: null,
      };
    }
    return { kind: 'format', directory: CA_APPELLATE_JUDGES.key, url: CA_APPELLATE_JUDGES.url };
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
    directory: CA_APPELLATE_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
